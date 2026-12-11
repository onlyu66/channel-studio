import appletConfig from '../../firebase-applet-config.json';
import { DriveFileTypeFolderKey, MediaAssetKind } from '../types/domain';

export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const GOOGLE_DRIVE_SESSION_STORAGE_KEY = 'channel_studio_google_drive_session_v1';
export const GOOGLE_DRIVE_FOLDER_CACHE_STORAGE_KEY = 'channel_studio_drive_folder_cache_v1';
export const GOOGLE_SESSION_EXPIRING_WARNING_MS = 5 * 60 * 1000;
export const ROOT_STUDIO_FOLDER_NAME = 'Channel Studio Assets';

export interface PersistedDriveSession {
  accessToken: string;
  expiryMs: number;
  scope: string;
  connectedAt: string;
}

export type GoogleSessionHealthPhase = 'disconnected' | 'active' | 'expiring_soon' | 'expired';

export interface GoogleSessionStatusSnapshot {
  phase: GoogleSessionHealthPhase;
  connected: boolean;
  expiringSoon: boolean;
  expiredAfterConnect: boolean;
  expiryMs: number;
  remainingMs: number;
  remainingSeconds: number;
  remainingMinutes: number;
  formattedRemainingVi: string;
  warningMessageVi: string | null;
}

let cachedAccessToken: string | null = null;
let cachedTokenExpiryMs = 0;
let hadPreviousDriveSession = false;
const driveConnectionListeners = new Set<(connected: boolean) => void>();
const googleSessionStatusListeners = new Set<(status: GoogleSessionStatusSnapshot) => void>();
let sessionTickTimer: ReturnType<typeof setInterval> | null = null;

// Mutex theo đường dẫn thư mục tránh tạo trùng (Mục 5.4)
const folderCreationLocks = new Map<string, Promise<string>>();
// Bộ nhớ đệm folderId theo khóa `${parentId || 'root'}::${folderName}` để giảm 75% lượt gọi API tìm kiếm thư mục khi đồng bộ hàng loạt
const folderIdMemoryCache = new Map<string, string>();
// Tập hợp các folderId đã được xác minh tồn tại & chưa bị xóa trong phiên chạy hiện tại (tránh tin tưởng mù quáng cache cũ từ localStorage)
const verifiedSessionFolderIds = new Set<string>();
// Tập hợp các folderId vừa được khởi tạo mới tinh trong phiên hiện tại (chắc chắn chưa chứa tệp cũ)
const newlyCreatedSessionFolderIds = new Set<string>();
// Map theo vai trò trong cùng parentId (`${parentId}::role::${roleKey}`) để tái sử dụng & PATCH tên nếu đổi trạng thái trong cùng phiên
const sessionRoleFolderCache = new Map<string, { id: string; name: string }>();
// Cache metadata thư mục thực tế trên Google Drive (`name`, `appProperties`) để kiểm toán đúng thư mục con thực tế
const remoteFolderMetaCache = new Map<
  string,
  { name?: string; appProperties?: Record<string, string> }
>();
// Bộ cung cấp Access Token dự phòng (ví dụ Firebase Auth GoogleAuthProvider signInWithPopup) khi GIS gặp lỗi origin_mismatch hoặc chưa sẵn sàng
export type DriveTokenFallbackProvider = (options?: {
  promptConsent?: boolean;
  forceRefresh?: boolean;
}) => Promise<{ accessToken: string; expiresInSec?: number } | null>;
let driveTokenFallbackProvider: DriveTokenFallbackProvider | null = null;

export function registerDriveTokenFallbackProvider(
  provider: DriveTokenFallbackProvider | null
): void {
  driveTokenFallbackProvider = provider;
}

// Khóa đơn chống gọi chồng chéo cửa sổ GIS requestAccessToken gây treo hàng loạt
let inFlightTokenRequest: Promise<string> | null = null;
let hasLoadedFolderCacheFromStorage = false;
// Cache Blob URL theo driveFileId để phát video/audio trực tiếp không dính lỗi 403/ORB (Mục 5.4)
const mediaBlobUrlCache = new Map<string, string>();

const DRIVE_API_TIMEOUT_MS = 25_000;
const DRIVE_UPLOAD_TIMEOUT_MS = 180_000;

async function fetchWithTimeout(
  url: string,
  init: RequestInit | undefined,
  timeoutMs: number
): Promise<Response> {
  if (typeof AbortController === 'undefined' || init?.signal) {
    return fetch(url, init);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal
    });
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') {
      throw new Error(
        `Kết nối tới Google Drive quá thời gian chờ (${Math.round(timeoutMs / 1000)}s). Vui lòng kiểm tra mạng và thử lại.`
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function isTokenStillValid(token: string | null, expiryMs: number, nowMs = Date.now()): boolean {
  return Boolean(token && Number.isFinite(expiryMs) && nowMs < expiryMs - 30_000);
}

/**
 * Tính toán trạng thái phiên đăng nhập / kết nối Google (thuần khiết, dễ kiểm thử đơn vị):
 * - 'disconnected': Chưa từng kết nối trong phiên
 * - 'active': Đang kết nối ổn định (còn > 5 phút)
 * - 'expiring_soon': Sắp hết hạn (30 giây < thời gian còn lại <= 5 phút)
 * - 'expired': Đã từng kết nối nhưng vừa hết hạn (<= 30 giây còn lại)
 */
export function computeGoogleSessionStatus(params: {
  token: string | null;
  expiryMs: number;
  hadPreviousSession?: boolean;
  nowMs?: number;
  warningThresholdMs?: number;
}): GoogleSessionStatusSnapshot {
  const now = typeof params.nowMs === 'number' ? params.nowMs : Date.now();
  const warnThreshold =
    typeof params.warningThresholdMs === 'number' && params.warningThresholdMs > 30_000
      ? params.warningThresholdMs
      : GOOGLE_SESSION_EXPIRING_WARNING_MS;

  const token = typeof params.token === 'string' ? params.token.trim() : '';
  const expiryMs = Number(params.expiryMs) || 0;

  if (!token || expiryMs <= 0) {
    if (params.hadPreviousSession) {
      return {
        phase: 'expired',
        connected: false,
        expiringSoon: false,
        expiredAfterConnect: true,
        expiryMs: 0,
        remainingMs: 0,
        remainingSeconds: 0,
        remainingMinutes: 0,
        formattedRemainingVi: 'Đã hết hạn',
        warningMessageVi:
          'Phiên đăng nhập Google đã hết hạn. Hãy bấm "Làm mới phiên" để tiếp tục đồng bộ mà không mất dữ liệu đang làm việc.'
      };
    }
    return {
      phase: 'disconnected',
      connected: false,
      expiringSoon: false,
      expiredAfterConnect: false,
      expiryMs: 0,
      remainingMs: 0,
      remainingSeconds: 0,
      remainingMinutes: 0,
      formattedRemainingVi: 'Chưa kết nối',
      warningMessageVi: null
    };
  }

  const rawRemainingMs = expiryMs - now;
  if (rawRemainingMs <= 30_000) {
    return {
      phase: 'expired',
      connected: false,
      expiringSoon: false,
      expiredAfterConnect: true,
      expiryMs,
      remainingMs: 0,
      remainingSeconds: 0,
      remainingMinutes: 0,
      formattedRemainingVi: 'Đã hết hạn',
      warningMessageVi:
        'Phiên đăng nhập Google đã hết hạn. Hãy bấm "Làm mới phiên" để tiếp tục đồng bộ mà không mất dữ liệu đang làm việc.'
    };
  }

  const remainingSeconds = Math.max(1, Math.ceil(rawRemainingMs / 1000));
  const remainingMinutes = Math.max(1, Math.ceil(remainingSeconds / 60));

  if (rawRemainingMs <= warnThreshold) {
    const formattedRemainingVi =
      remainingSeconds < 90
        ? `Còn ${remainingSeconds} giây`
        : `Còn ~${remainingMinutes} phút`;
    return {
      phase: 'expiring_soon',
      connected: true,
      expiringSoon: true,
      expiredAfterConnect: false,
      expiryMs,
      remainingMs: rawRemainingMs,
      remainingSeconds,
      remainingMinutes,
      formattedRemainingVi,
      warningMessageVi: `Phiên đăng nhập Google sắp hết hạn (${formattedRemainingVi.toLowerCase()}). Làm mới phiên ngay để không bị gián đoạn hoặc mất dữ liệu đang làm việc.`
    };
  }

  return {
    phase: 'active',
    connected: true,
    expiringSoon: false,
    expiredAfterConnect: false,
    expiryMs,
    remainingMs: rawRemainingMs,
    remainingSeconds,
    remainingMinutes,
    formattedRemainingVi: `Còn ${remainingMinutes} phút`,
    warningMessageVi: null
  };
}

function saveDriveSessionToStorage(accessToken: string, expiryMs: number): void {
  const payload: PersistedDriveSession = {
    accessToken,
    expiryMs,
    scope: GOOGLE_DRIVE_SCOPE,
    connectedAt: new Date().toISOString()
  };
  const serialized = JSON.stringify(payload);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(GOOGLE_DRIVE_SESSION_STORAGE_KEY, serialized);
    }
  } catch {
    // ignore localStorage write errors
  }
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(GOOGLE_DRIVE_SESSION_STORAGE_KEY, serialized);
    }
  } catch {
    // ignore sessionStorage write errors
  }
}

function clearDriveSessionFromStorage(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(GOOGLE_DRIVE_SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore localStorage errors
  }
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(GOOGLE_DRIVE_SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore sessionStorage errors
  }
}

export function restoreDriveSessionFromStorage(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    const raw =
      window.localStorage?.getItem(GOOGLE_DRIVE_SESSION_STORAGE_KEY) ||
      window.sessionStorage?.getItem(GOOGLE_DRIVE_SESSION_STORAGE_KEY);
    if (!raw) return false;

    const parsed = JSON.parse(raw) as Partial<PersistedDriveSession>;
    const token = typeof parsed?.accessToken === 'string' ? parsed.accessToken.trim() : '';
    const expiryMs = Number(parsed?.expiryMs) || 0;

    if (token) {
      hadPreviousDriveSession = true;
    }

    if (isTokenStillValid(token, expiryMs)) {
      cachedAccessToken = token;
      cachedTokenExpiryMs = expiryMs;
      return true;
    }

    clearDriveSessionFromStorage();
    cachedAccessToken = null;
    cachedTokenExpiryMs = 0;
    return false;
  } catch {
    return false;
  }
}

export function getGoogleSessionStatus(nowMs?: number): GoogleSessionStatusSnapshot {
  if (!isTokenStillValid(cachedAccessToken, cachedTokenExpiryMs, nowMs)) {
    restoreDriveSessionFromStorage();
  }
  return computeGoogleSessionStatus({
    token: cachedAccessToken,
    expiryMs: cachedTokenExpiryMs,
    hadPreviousSession: hadPreviousDriveSession,
    nowMs
  });
}

let lastEmittedSessionSignature: string | null = null;

export function buildGoogleSessionBroadcastSignature(
  status: Pick<
    GoogleSessionStatusSnapshot,
    'phase' | 'connected' | 'expiringSoon' | 'expiredAfterConnect' | 'formattedRemainingVi'
  >
): string {
  return [
    status.phase,
    status.connected ? '1' : '0',
    status.expiringSoon ? '1' : '0',
    status.expiredAfterConnect ? '1' : '0',
    status.formattedRemainingVi
  ].join('|');
}

function notifyDriveConnectionListeners(force = true): void {
  const status = computeGoogleSessionStatus({
    token: cachedAccessToken,
    expiryMs: cachedTokenExpiryMs,
    hadPreviousSession: hadPreviousDriveSession
  });
  const sig = buildGoogleSessionBroadcastSignature(status);
  if (!force && lastEmittedSessionSignature === sig) {
    return;
  }
  lastEmittedSessionSignature = sig;
  for (const listener of driveConnectionListeners) {
    try {
      listener(status.connected);
    } catch {
      // ignore listener errors
    }
  }
  for (const statusListener of googleSessionStatusListeners) {
    try {
      statusListener(status);
    } catch {
      // ignore listener errors
    }
  }
}

function ensureSessionTickTimer(): void {
  if (typeof window === 'undefined') return;
  if (googleSessionStatusListeners.size === 0 && driveConnectionListeners.size === 0) {
    if (sessionTickTimer !== null) {
      clearInterval(sessionTickTimer);
      sessionTickTimer = null;
    }
    return;
  }
  if (sessionTickTimer === null) {
    sessionTickTimer = setInterval(() => {
      if (cachedAccessToken) {
        if (!isTokenStillValid(cachedAccessToken, cachedTokenExpiryMs)) {
          cachedAccessToken = null;
          cachedTokenExpiryMs = 0;
          clearDriveSessionFromStorage();
          notifyDriveConnectionListeners(true);
          return;
        }
        notifyDriveConnectionListeners(false);
        return;
      }
      if (hadPreviousDriveSession) {
        // Chỉ phát thông báo hết hạn đúng 1 lần, không spam re-render mỗi 10s sau khi phiên đã hết hạn
        notifyDriveConnectionListeners(false);
      }
    }, 10_000);
  }
}

export function setDriveAccessToken(accessToken: string, expiresInSec = 3500): void {
  const trimmed = String(accessToken || '').trim();
  if (!trimmed) {
    revokeCachedDriveToken();
    return;
  }
  const ttlSec = Number.isFinite(expiresInSec) && expiresInSec > 0 ? expiresInSec : 3500;
  cachedAccessToken = trimmed;
  cachedTokenExpiryMs = Date.now() + ttlSec * 1000;
  hadPreviousDriveSession = true;
  saveDriveSessionToStorage(cachedAccessToken, cachedTokenExpiryMs);
  notifyDriveConnectionListeners();
}

/**
 * Mô phỏng việc tải lại trang (xóa biến RAM cục bộ và đọc lại từ bộ nhớ trình duyệt)
 */
export function reloadDriveSessionFromStorage(): boolean {
  cachedAccessToken = null;
  cachedTokenExpiryMs = 0;
  const restored = restoreDriveSessionFromStorage();
  notifyDriveConnectionListeners();
  return restored;
}

export function subscribeDriveConnectionState(
  listener: (connected: boolean) => void
): () => void {
  driveConnectionListeners.add(listener);
  ensureSessionTickTimer();
  try {
    listener(hasValidDriveToken());
  } catch {
    // ignore
  }
  return () => {
    driveConnectionListeners.delete(listener);
    ensureSessionTickTimer();
  };
}

export function subscribeGoogleSessionStatus(
  listener: (status: GoogleSessionStatusSnapshot) => void
): () => void {
  googleSessionStatusListeners.add(listener);
  ensureSessionTickTimer();
  try {
    listener(getGoogleSessionStatus());
  } catch {
    // ignore
  }
  return () => {
    googleSessionStatusListeners.delete(listener);
    ensureSessionTickTimer();
  };
}

// Tự động khôi phục phiên kết nối Google Drive ngay khi nạp module (sau khi reload ứng dụng)
if (typeof window !== 'undefined') {
  restoreDriveSessionFromStorage();
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('storage', (event: StorageEvent) => {
      if (event.key === GOOGLE_DRIVE_SESSION_STORAGE_KEY || event.key === null) {
        reloadDriveSessionFromStorage();
      }
    });
  }
}

export function getConfiguredGoogleClientId(): string {
  const envClientId =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_GOOGLE_DRIVE_CLIENT_ID
      ? String(import.meta.env.VITE_GOOGLE_DRIVE_CLIENT_ID)
      : '';
  if (envClientId && !envClientId.includes('MY_')) {
    return envClientId;
  }
  return (appletConfig as { oAuthClientId?: string }).oAuthClientId || '';
}

export function hasValidDriveToken(): boolean {
  if (isTokenStillValid(cachedAccessToken, cachedTokenExpiryMs)) {
    return true;
  }
  if (restoreDriveSessionFromStorage()) {
    return true;
  }
  if (cachedAccessToken !== null || cachedTokenExpiryMs !== 0) {
    cachedAccessToken = null;
    cachedTokenExpiryMs = 0;
  }
  return false;
}

export function getCachedDriveAccessToken(): string | null {
  return hasValidDriveToken() ? cachedAccessToken : null;
}

export function revokeCachedDriveToken(options?: { keepPreviousSessionFlag?: boolean }): void {
  cachedAccessToken = null;
  cachedTokenExpiryMs = 0;
  verifiedSessionFolderIds.clear();
  newlyCreatedSessionFolderIds.clear();
  sessionRoleFolderCache.clear();
  if (!options?.keepPreviousSessionFlag) {
    hadPreviousDriveSession = false;
  }
  clearDriveSessionFromStorage();
  for (const url of mediaBlobUrlCache.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
  mediaBlobUrlCache.clear();
  notifyDriveConnectionListeners();
}

/**
 * Yêu cầu cấp Access Token Google Drive với phạm vi hẹp `https://www.googleapis.com/auth/drive.file`.
 * Chỉ kích hoạt khi người dùng chủ động bấm nút "Kết nối Google Drive (2TB Google AI Pro)", "Làm mới phiên", hoặc "Lưu lên Drive".
 */
export async function requestGoogleDriveAccessToken(options?: {
  promptConsent?: boolean;
  forceRefresh?: boolean;
}): Promise<string> {
  if (
    !options?.promptConsent &&
    !options?.forceRefresh &&
    hasValidDriveToken() &&
    cachedAccessToken
  ) {
    notifyDriveConnectionListeners();
    return cachedAccessToken;
  }

  if (inFlightTokenRequest) {
    return inFlightTokenRequest;
  }

  const tryFallbackToken = async (primaryError: Error): Promise<string> => {
    if (!driveTokenFallbackProvider) {
      throw primaryError;
    }
    const fallbackResult = await driveTokenFallbackProvider(options);
    if (fallbackResult?.accessToken) {
      setDriveAccessToken(
        fallbackResult.accessToken,
        Number(fallbackResult.expiresInSec) || 3500
      );
      return fallbackResult.accessToken;
    }
    throw primaryError;
  };

  const clientId = getConfiguredGoogleClientId();
  const gsi =
    typeof window !== 'undefined'
      ? (window as unknown as {
          google?: {
            accounts?: {
              oauth2?: {
                initTokenClient: (cfg: {
                  client_id: string;
                  scope: string;
                  prompt?: string;
                  callback: (resp: {
                    access_token?: string;
                    expires_in?: number;
                    error?: string;
                    error_description?: string;
                  }) => void;
                  error_callback?: (err: { type?: string; message?: string }) => void;
                }) => { requestAccessToken: (overrideConfig?: { prompt?: string }) => void };
              };
            };
          };
        }).google?.accounts?.oauth2
      : undefined;

  if (!clientId || !gsi) {
    const missingErr = new Error(
      !clientId
        ? 'Chưa tìm thấy oAuthClientId cho Google Drive trong cấu hình ứng dụng.'
        : 'Thư viện Google Identity Services (gsi/client) đang tải. Vui lòng đợi 2 giây rồi bấm lại.'
    );
    const fallbackTask = tryFallbackToken(missingErr).finally(() => {
      if (inFlightTokenRequest === fallbackTask) {
        inFlightTokenRequest = null;
      }
    });
    inFlightTokenRequest = fallbackTask;
    return fallbackTask;
  }

  const task = new Promise<string>((resolve, reject) => {
    let settled = false;
    const timeoutMs = options?.promptConsent ? 60_000 : 25_000;
    const timeoutHandle = setTimeout(() => {
      if (settled) return;
      settled = true;
      const err = new Error(
        'Hết thời gian chờ xác thực Google Drive (cửa sổ đăng nhập có thể bị chặn hoặc đã đóng). Vui lòng bấm "Kết nối Google Drive" và thử lại.'
      ) as Error & { allowFallback?: boolean };
      err.allowFallback = true;
      reject(err);
    }, timeoutMs);

    const finalizeResolve = (token: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutHandle);
      resolve(token);
    };

    const finalizeReject = (err: Error, allowFallback = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutHandle);
      (err as Error & { allowFallback?: boolean }).allowFallback = allowFallback;
      reject(err);
    };

    try {
      const tokenClient = gsi.initTokenClient({
        client_id: clientId,
        scope: GOOGLE_DRIVE_SCOPE,
        callback: (response) => {
          if (response.error || !response.access_token) {
            const errCode = String(response.error || '').toLowerCase();
            const isExplicitUserCancel =
              errCode === 'access_denied' || errCode === 'popup_closed_by_user';
            finalizeReject(
              new Error(
                response.error_description ||
                  response.error ||
                  'Người dùng đã từ chối hoặc đóng cửa sổ cấp quyền Google Drive.'
              ),
              !isExplicitUserCancel
            );
            return;
          }
          const expiresInSec = Number(response.expires_in) || 3500;
          setDriveAccessToken(response.access_token, expiresInSec);
          finalizeResolve(response.access_token);
        },
        error_callback: (err) => {
          const errType = String(err?.type || '').toLowerCase();
          const isExplicitClose = errType === 'popup_closed';
          finalizeReject(
            new Error(
              err?.message ||
                `Không thể mở cửa sổ ủy quyền Google Drive (${err?.type || 'popup_error'}).`
            ),
            !isExplicitClose
          );
        }
      });

      tokenClient.requestAccessToken({
        prompt: options?.promptConsent ? 'consent' : ''
      });
    } catch (err) {
      finalizeReject(
        err instanceof Error
          ? err
          : new Error('Không thể khởi tạo phiên xác thực Google Drive.'),
        true
      );
    }
  })
    .catch(async (err: unknown) => {
      const primaryError =
        err instanceof Error
          ? err
          : new Error('Không thể xác thực Google Drive.');
      const allowFallback = Boolean(
        (err as { allowFallback?: boolean })?.allowFallback
      );
      if (allowFallback && driveTokenFallbackProvider) {
        return tryFallbackToken(primaryError);
      }
      throw primaryError;
    })
    .finally(() => {
      if (inFlightTokenRequest === task) {
        inFlightTokenRequest = null;
      }
    });

  inFlightTokenRequest = task;
  return task;
}

/**
 * Làm mới phiên kết nối Google Drive tại chỗ (In-place Session Refresh)
 * mà không cần tải lại trang và không làm mất bất kỳ dữ liệu đang làm việc nào.
 */
export async function refreshGoogleDriveSession(): Promise<string> {
  return requestGoogleDriveAccessToken({
    promptConsent: false,
    forceRefresh: true
  });
}

async function fetchDriveWithAuth(
  url: string,
  init?: RequestInit,
  retryOn401 = true,
  timeoutMs = DRIVE_API_TIMEOUT_MS
): Promise<Response> {
  const token = await requestGoogleDriveAccessToken();
  const headers = new Headers(init?.headers || {});
  headers.set('Authorization', `Bearer ${token}`);

  const res = await fetchWithTimeout(
    url,
    {
      ...init,
      headers
    },
    timeoutMs
  );

  if (res.status === 401 && retryOn401) {
    revokeCachedDriveToken({ keepPreviousSessionFlag: true });
    const freshToken = await requestGoogleDriveAccessToken({
      promptConsent: false,
      forceRefresh: true
    });
    headers.set('Authorization', `Bearer ${freshToken}`);
    return fetchWithTimeout(
      url,
      {
        ...init,
        headers
      },
      timeoutMs
    );
  }

  return res;
}

export interface DriveFileTypeFolderMeta {
  key: DriveFileTypeFolderKey;
  labelVi: string;
  shortLabelVi: string;
  descriptionVi: string;
  kinds: MediaAssetKind[];
}

export const DRIVE_FILE_TYPE_FOLDERS: readonly DriveFileTypeFolderMeta[] = [
  {
    key: '01_Hinh_Anh',
    labelVi: '01_Hinh_Anh (Ảnh bìa & Phân cảnh)',
    shortLabelVi: '01_Hinh_Anh',
    descriptionVi: 'Chứa ảnh bìa (Cover), ảnh tĩnh từng cảnh (Keyframe) và ảnh đã chèn chữ Tiếng Việt Canvas.',
    kinds: ['image']
  },
  {
    key: '02_Video_Canh_Quay',
    labelVi: '02_Video_Canh_Quay (Video Clips)',
    shortLabelVi: '02_Video_Canh_Quay',
    descriptionVi: 'Chứa các đoạn video chuyển động (Google Flow / Veo) tương ứng từng phân cảnh.',
    kinds: ['video']
  },
  {
    key: '03_Am_Thanh',
    labelVi: '03_Am_Thanh (Giọng đọc & Nhạc nền)',
    shortLabelVi: '03_Am_Thanh',
    descriptionVi: 'Chứa file giọng đọc chính (Master Voiceover .wav/.mp3) và nhạc nền (Background Music).',
    kinds: ['audio']
  },
  {
    key: '04_Phu_De_Va_Ban_Dung',
    labelVi: '04_Phu_De_Va_Ban_Dung (Video Hoàn chỉnh, .SRT, EDL & FCPXML)',
    shortLabelVi: '04_Phu_De_Va_Ban_Dung',
    descriptionVi:
      'Chứa tệp video bản dựng hoàn chỉnh (Final Master Video), phụ đề tiếng Việt (.srt), kịch bản dựng (assembly_manifest.json) và tệp timeline dự án (.fcpxml).',
    kinds: ['subtitle', 'manifest']
  }
] as const;

export function resolveDriveFileTypeFolder(
  kindOrSubfolder?: MediaAssetKind | 'images' | 'audio' | 'videos' | DriveFileTypeFolderKey | string,
  slotKey?: string
): DriveFileTypeFolderMeta {
  const normalizedSlot = String(slotKey || '').trim().toLowerCase();
  const normalized = String(kindOrSubfolder || '').trim().toLowerCase();
  if (
    normalizedSlot === 'final_master_video' ||
    normalizedSlot === 'project_edl_xml' ||
    normalizedSlot === 'subtitles_srt' ||
    normalizedSlot === 'assembly_manifest' ||
    normalized === '04_phu_de_va_ban_dung' ||
    normalized.includes('final_master_video') ||
    normalized.includes('project_edl_xml') ||
    /\.(srt|fcpxml|xml|edl|json)$/i.test(normalized)
  ) {
    return DRIVE_FILE_TYPE_FOLDERS[3];
  }
  if (
    normalized === 'image' ||
    normalized === 'images' ||
    normalized === '01_hinh_anh' ||
    normalized.startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(normalized)
  ) {
    return DRIVE_FILE_TYPE_FOLDERS[0];
  }
  if (
    normalized === 'video' ||
    normalized === 'videos' ||
    normalized === '02_video_canh_quay' ||
    normalized.startsWith('video/') ||
    /\.(mp4|mov|webm|mkv|avi)$/i.test(normalized)
  ) {
    return DRIVE_FILE_TYPE_FOLDERS[1];
  }
  if (
    normalized === 'audio' ||
    normalized === '03_am_thanh' ||
    normalized.startsWith('audio/') ||
    /\.(wav|mp3|m4a|ogg|aac|flac)$/i.test(normalized)
  ) {
    return DRIVE_FILE_TYPE_FOLDERS[2];
  }
  return DRIVE_FILE_TYPE_FOLDERS[3];
}

// Bộ nhớ ánh xạ channelId -> tên hiển thị của Dự án Kênh để getDriveFolderStructure(channelId, date) luôn phân giải được tên kênh chuẩn
const channelProjectNameRegistry = new Map<string, string>([
  ['ch_initial_1', 'Kênh Nội dung Chính']
]);

export function registerChannelDriveName(channelId: string, channelName: string): void {
  const cleanId = String(channelId || '').trim();
  const cleanName = String(channelName || '').trim();
  if (cleanId && cleanName && cleanName !== cleanId) {
    channelProjectNameRegistry.set(cleanId, cleanName);
  }
}

function lookupChannelNameFromStorage(channelIdOrName: string): string {
  const key = String(channelIdOrName || '').trim();
  if (!key) return 'Du_An_Kenh_Mac_Dinh';
  const registered = channelProjectNameRegistry.get(key);
  if (registered) return registered;

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      for (const stateKey of ['channel_studio_local_workspace_v1', 'channel_studio_local_state_v1']) {
        const localStateRaw = window.localStorage.getItem(stateKey);
        if (localStateRaw) {
          const parsed = JSON.parse(localStateRaw) as {
            channels?: Array<{ id?: string; name?: string }>;
          };
          const found = parsed?.channels?.find((c) => c.id === key && c.name);
          if (found?.name) {
            channelProjectNameRegistry.set(key, found.name);
            return found.name;
          }
        }
      }
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const storageKey = window.localStorage.key(i);
        if (storageKey && storageKey.includes('channels')) {
          const rawList = window.localStorage.getItem(storageKey);
          if (rawList) {
            const list = JSON.parse(rawList) as Array<{ id?: string; name?: string }>;
            if (Array.isArray(list)) {
              const found = list.find((c) => c?.id === key && c?.name);
              if (found?.name) {
                channelProjectNameRegistry.set(key, found.name);
                return found.name;
              }
            }
          }
        }
      }
    }
  } catch {
    // ignore storage parse errors
  }

  return key;
}

export function resolveRegisteredChannelDriveName(
  channelId: string,
  preferredName?: string | null
): string {
  const cleanId = String(channelId || '').trim();
  const cleanPreferred = String(preferredName || '').trim();
  if (cleanPreferred && cleanPreferred !== cleanId) {
    if (cleanId) {
      registerChannelDriveName(cleanId, cleanPreferred);
    }
    return cleanPreferred;
  }
  return cleanId ? lookupChannelNameFromStorage(cleanId) : 'Du_An_Kenh_Mac_Dinh';
}

function sanitizeDriveSlugSegment(raw: string, fallback: string, maxLength = 60): string {
  const cleaned = String(raw || '')
    .replace(/[\\/:*?"<>|#%&{}~$!`'@+=]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, maxLength).replace(/^_+|_+$/g, '');
}

/**
 * Chuẩn hóa tên Thư mục Dự án Kênh hiện tại (Tầng 1) theo định dạng `Tên_Dự_Án_Kênh`
 */
export function formatDriveProjectChannelFolderName(channelNameOrId: string): string {
  const resolved = lookupChannelNameFromStorage(channelNameOrId);
  return sanitizeDriveSlugSegment(resolved, 'Du_An_Kenh_Mac_Dinh', 75);
}

/**
 * Chuẩn hóa ngày bất kỳ (Date, chuỗi ISO, chuỗi YYYY-MM-DD, DD/MM/YYYY hoặc timestamp)
 * về đúng định dạng thư mục `YYYY-MM-DD`.
 */
export function formatDriveDateFolderName(
  dateInput?: Date | string | number | null,
  fallbackNow: Date = new Date()
): string {
  if (typeof dateInput === 'string') {
    const trimmed = dateInput.trim();
    // Khớp trực tiếp YYYY-MM-DD hoặc chuỗi ISO bắt đầu bằng YYYY-MM-DD
    const isoPrefixMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
    if (isoPrefixMatch) {
      return `${isoPrefixMatch[1]}-${isoPrefixMatch[2]}-${isoPrefixMatch[3]}`;
    }
    // Khớp YYYY/MM/DD
    const slashYmdMatch = /^(\d{4})\/(\d{2})\/(\d{2})/.exec(trimmed);
    if (slashYmdMatch) {
      return `${slashYmdMatch[1]}-${slashYmdMatch[2]}-${slashYmdMatch[3]}`;
    }
    // Khớp DD/MM/YYYY hoặc DD-MM-YYYY
    const dmyMatch = /^(\d{2})[/-](\d{2})[/-](\d{4})$/.exec(trimmed);
    if (dmyMatch) {
      return `${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]}`;
    }
    const parsedMs = Date.parse(trimmed);
    if (Number.isFinite(parsedMs)) {
      const vnDate = new Date(parsedMs + 7 * 3600 * 1000);
      const y = vnDate.getUTCFullYear();
      const m = String(vnDate.getUTCMonth() + 1).padStart(2, '0');
      const d = String(vnDate.getUTCDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }

  if (dateInput instanceof Date && Number.isFinite(dateInput.getTime())) {
    const vnDate = new Date(dateInput.getTime() + 7 * 3600 * 1000);
    const y = vnDate.getUTCFullYear();
    const m = String(vnDate.getUTCMonth() + 1).padStart(2, '0');
    const d = String(vnDate.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  if (typeof dateInput === 'number' && Number.isFinite(dateInput) && dateInput > 100_000_000_000) {
    const vnDate = new Date(dateInput + 7 * 3600 * 1000);
    const y = vnDate.getUTCFullYear();
    const m = String(vnDate.getUTCMonth() + 1).padStart(2, '0');
    const d = String(vnDate.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  const vnFallback = new Date(fallbackNow.getTime() + 7 * 3600 * 1000);
  const y = vnFallback.getUTCFullYear();
  const m = String(vnFallback.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vnFallback.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Chuẩn hóa tên Thư mục Ngày lịch (tương thích ngược & hỗ trợ định dạng YYYY-MM-DD)
 */
export function formatDriveDayFolderName(
  dayOrDate?: number | string | Date | null,
  topicOrFallbackDate?: string | Date
): string {
  if (
    dayOrDate instanceof Date ||
    (typeof dayOrDate === 'string' && /\d{4}[-/]\d{2}[-/]\d{2}/.test(dayOrDate))
  ) {
    return formatDriveDateFolderName(dayOrDate);
  }
  if (
    typeof topicOrFallbackDate === 'string' &&
    /^\d{4}-\d{2}-\d{2}/.test(topicOrFallbackDate.trim())
  ) {
    return formatDriveDateFolderName(topicOrFallbackDate);
  }
  return formatDriveDateFolderName(
    topicOrFallbackDate instanceof Date ? topicOrFallbackDate : undefined
  );
}

export type DriveContentStatusPrefix = '01_Idea' | '02_Draft' | '03_Final';
export type DriveContentStatusBaseFolderName = 'Idea' | 'Draft' | 'Final';
export type DriveContentStatusNumericPrefix = '01_' | '02_' | '03_';
export type DriveContentStatusStage = 'idea' | 'draft' | 'final';

export interface DriveContentStatusMeta {
  prefix: DriveContentStatusPrefix;
  numericPrefix: DriveContentStatusNumericPrefix;
  baseFolderName: DriveContentStatusBaseFolderName;
  stage: DriveContentStatusStage;
  stageOrder: 1 | 2 | 3;
  shortLabelVi: string;
  unprefixedShortLabelVi: string;
  labelVi: string;
  descriptionVi: string;
}

export const DRIVE_CONTENT_STATUS_PREFIXES: DriveContentStatusMeta[] = [
  {
    prefix: '01_Idea',
    numericPrefix: '01_',
    baseFolderName: 'Idea',
    stage: 'idea',
    stageOrder: 1,
    shortLabelVi: '01_Idea (Ý tưởng)',
    unprefixedShortLabelVi: 'Idea (Ý tưởng)',
    labelVi: '01_Idea · Ý tưởng & Phác thảo',
    descriptionVi: 'Giai đoạn lên ý tưởng, phác thảo kịch bản hoặc thử nghiệm tài sản đầu vào.'
  },
  {
    prefix: '02_Draft',
    numericPrefix: '02_',
    baseFolderName: 'Draft',
    stage: 'draft',
    stageOrder: 2,
    shortLabelVi: '02_Draft (Bản nháp)',
    unprefixedShortLabelVi: 'Draft (Bản nháp)',
    labelVi: '02_Draft · Đang sản xuất / Chờ duyệt',
    descriptionVi:
      'Giai đoạn đang sản xuất hình ảnh, giọng đọc, video clip hoặc chờ kiểm duyệt chất lượng (QA).'
  },
  {
    prefix: '03_Final',
    numericPrefix: '03_',
    baseFolderName: 'Final',
    stage: 'final',
    stageOrder: 3,
    shortLabelVi: '03_Final (Hoàn thiện)',
    unprefixedShortLabelVi: 'Final (Hoàn thiện)',
    labelVi: '03_Final · Đã duyệt / Sẵn sàng đăng',
    descriptionVi:
      'Phiên bản hoàn thiện đã duyệt QA, sẵn sàng xuất bản hoặc đã đăng lên nền tảng.'
  }
];

/**
 * Kiểm tra xem chuỗi đầu vào có phải là tên loại/trạng thái nội dung (`Idea`, `Draft`, `Final`, `01_Idea`, `02_Draft`, `03_Final`, ...) hay không.
 */
export function isDriveContentStageInput(input?: string | null): boolean {
  const raw = String(input || '')
    .trim()
    .toLowerCase();
  if (!raw) return false;
  return (
    raw === 'idea' ||
    raw === '01_idea' ||
    raw === 'draft' ||
    raw === '02_draft' ||
    raw === 'final' ||
    raw === '03_final' ||
    raw === 'in_progress' ||
    raw === 'awaiting_approval' ||
    raw === 'stale' ||
    raw === 'producing' ||
    raw === 'review' ||
    raw === 'ready' ||
    raw === 'published' ||
    raw === 'approved' ||
    raw === 'done' ||
    raw === 'completed'
  );
}

/**
 * Tự động chuẩn hóa trạng thái nội dung (`CalendarItemStatus`, `AgentOutput['status']`, hoặc chuỗi tùy chỉnh)
 * sang nhãn tiền tố thư mục chuẩn: `'01_Idea'` | `'02_Draft'` | `'03_Final'`.
 */
export function resolveDriveContentStatusMeta(
  statusOrInput?: string | null
): DriveContentStatusMeta {
  const raw = String(statusOrInput || '')
    .trim()
    .toLowerCase();

  if (
    raw === '03_final' ||
    raw === 'final' ||
    raw === 'ready' ||
    raw === 'published' ||
    raw === 'approved' ||
    raw === 'done' ||
    raw === 'completed' ||
    raw.startsWith('03_')
  ) {
    return DRIVE_CONTENT_STATUS_PREFIXES[2];
  }

  if (
    raw === '02_draft' ||
    raw === 'draft' ||
    raw === 'in_progress' ||
    raw === 'awaiting_approval' ||
    raw === 'stale' ||
    raw === 'producing' ||
    raw === 'review' ||
    raw.startsWith('02_')
  ) {
    return DRIVE_CONTENT_STATUS_PREFIXES[1];
  }

  return DRIVE_CONTENT_STATUS_PREFIXES[0];
}

/**
 * Chuẩn hóa tên thư mục theo loại/trạng thái nội dung (`Idea`, `Draft`, `Final`):
 * - Khi bật tiền tố metadata (`enableMetadataPrefix = true`): tự động ghép `'01_'`, `'02_'`, `'03_'` -> `'01_Idea'`, `'02_Draft'`, `'03_Final'`.
 * - Khi tắt tiền tố metadata (`enableMetadataPrefix = false`): trả về tên thuần -> `'Idea'`, `'Draft'`, `'Final'`.
 */
export function formatDriveContentTypeFolderName(
  contentTypeOrStatus?: string | null,
  enableMetadataPrefix = true
): string {
  const meta = resolveDriveContentStatusMeta(contentTypeOrStatus);
  return enableMetadataPrefix
    ? `${meta.numericPrefix}${meta.baseFolderName}`
    : meta.baseFolderName;
}

/**
 * Gỡ bỏ tiền tố trạng thái (`01_Idea_`, `02_Draft_`, `03_Final_`) và tiền tố số thứ tự (`01_`, `02_`, `03_`, `04_`)
 * khỏi tên thư mục khi người dùng tắt chế độ tiền tố (ví dụ: `01_Idea_01_Hinh_Anh` -> `Hinh_Anh`, `02_Video_Canh_Quay` -> `Video_Canh_Quay`, `01_Idea` -> `Idea`).
 */
export function stripDriveMetadataPrefixes(folderName: string): string {
  const raw = String(folderName || '').trim();
  if (!raw) return '';
  const withoutStatus = raw.replace(/^(01_Idea|02_Draft|03_Final)_+/i, '');
  // Gỡ tiền tố số '01_', '02_', '03_', '04_' ở đầu tên thư mục loại tệp (nhưng giữ nguyên chuỗi ngày YYYY-MM-DD)
  if (/^\d{4}-\d{2}-\d{2}/.test(withoutStatus)) {
    return withoutStatus;
  }
  return withoutStatus.replace(/^0[1-9]_+/, '') || withoutStatus;
}

const GOOGLE_DRIVE_PREFIX_PREF_STORAGE_KEY = 'channel_studio_drive_prefix_prefs_v1';
let globalDriveMetadataPrefixEnabled = true;
const channelDriveMetadataPrefixMap = new Map<string, boolean>();
let hasLoadedPrefixPrefFromStorage = false;
const driveMetadataPrefixListeners = new Set<
  (enabled: boolean, channelId?: string | null) => void
>();

function ensurePrefixPrefsLoaded(): void {
  if (hasLoadedPrefixPrefFromStorage) return;
  hasLoadedPrefixPrefFromStorage = true;
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const raw = window.localStorage.getItem(GOOGLE_DRIVE_PREFIX_PREF_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        globalEnabled?: boolean;
        byChannel?: Record<string, boolean>;
      };
      if (typeof parsed?.globalEnabled === 'boolean') {
        globalDriveMetadataPrefixEnabled = parsed.globalEnabled;
      }
      if (parsed?.byChannel && typeof parsed.byChannel === 'object') {
        for (const [k, v] of Object.entries(parsed.byChannel)) {
          if (typeof v === 'boolean' && k.trim()) {
            channelDriveMetadataPrefixMap.set(k.trim(), v);
          }
        }
      }
    }
  } catch {
    // ignore storage errors
  }
}

function persistPrefixPrefsToStorage(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const byChannel: Record<string, boolean> = {};
    for (const [k, v] of channelDriveMetadataPrefixMap.entries()) {
      byChannel[k] = v;
    }
    window.localStorage.setItem(
      GOOGLE_DRIVE_PREFIX_PREF_STORAGE_KEY,
      JSON.stringify({
        globalEnabled: globalDriveMetadataPrefixEnabled,
        byChannel
      })
    );
  } catch {
    // ignore storage errors
  }
}

/**
 * Kiểm tra xem quy ước đặt tên tiền tố Metadata (`01_`, `02_`, `03_`) cho thư mục Google Drive có đang bật hay không.
 * Mặc định: `true` (bật tiền tố `01_Idea`, `02_Draft`, `03_Final` & `01_Hinh_Anh`, `02_Video_Canh_Quay`...).
 */
export function isDriveMetadataPrefixEnabled(channelId?: string | null): boolean {
  ensurePrefixPrefsLoaded();
  const cleanId = String(channelId || '').trim();
  if (cleanId && channelDriveMetadataPrefixMap.has(cleanId)) {
    return channelDriveMetadataPrefixMap.get(cleanId)!;
  }
  return globalDriveMetadataPrefixEnabled;
}

/**
 * Bật/tắt quy ước đặt tên tiền tố Metadata (`01_`, `02_`, `03_`) cho thư mục Google Drive
 * từ màn hình 'Hồ sơ kênh' (Channel Profile) hoặc 'Nền tảng' (Platform).
 */
export function setDriveMetadataPrefixEnabled(
  enabled: boolean,
  channelId?: string | null
): void {
  ensurePrefixPrefsLoaded();
  const nextVal = Boolean(enabled);
  globalDriveMetadataPrefixEnabled = nextVal;
  const cleanId = String(channelId || '').trim();
  if (cleanId) {
    channelDriveMetadataPrefixMap.set(cleanId, nextVal);
  }
  for (const existingKey of Array.from(channelDriveMetadataPrefixMap.keys())) {
    if (!cleanId || existingKey === cleanId) {
      channelDriveMetadataPrefixMap.set(existingKey, nextVal);
    }
  }
  persistPrefixPrefsToStorage();
  for (const listener of driveMetadataPrefixListeners) {
    try {
      listener(nextVal, cleanId || null);
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeDriveMetadataPrefixPreference(
  listener: (enabled: boolean, channelId?: string | null) => void
): () => void {
  ensurePrefixPrefsLoaded();
  driveMetadataPrefixListeners.add(listener);
  return () => {
    driveMetadataPrefixListeners.delete(listener);
  };
}

export function resetDriveMetadataPrefixPreferenceForTest(): void {
  globalDriveMetadataPrefixEnabled = true;
  channelDriveMetadataPrefixMap.clear();
  hasLoadedPrefixPrefFromStorage = false;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(GOOGLE_DRIVE_PREFIX_PREF_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

/**
 * Tự động gán tiền tố trạng thái nội dung (`01_Idea`, `02_Draft`, `03_Final`) vào tên thư mục con.
 * Nếu `enableMetadataPrefix = false`, hàm tự động loại bỏ tiền tố `01_`, `02_`, `03_`, `04_` để trả về tên thư mục thuần.
 */
export function formatDriveSubfolderWithStatusPrefix(
  subfolderName: string,
  statusOrInput?: string | null,
  enableMetadataPrefix = true
): string {
  const rawSub = String(subfolderName || '').trim();
  if (!rawSub) {
    return formatDriveContentTypeFolderName(statusOrInput, enableMetadataPrefix);
  }
  if (isDriveContentStageInput(rawSub)) {
    return formatDriveContentTypeFolderName(rawSub, enableMetadataPrefix);
  }
  if (!enableMetadataPrefix) {
    return stripDriveMetadataPrefixes(rawSub);
  }
  const meta = resolveDriveContentStatusMeta(statusOrInput);
  const cleanedBase = rawSub.replace(/^(01_Idea|02_Draft|03_Final)_+/i, '');

  if (!cleanedBase) {
    return meta.prefix;
  }
  return `${meta.prefix}_${cleanedBase}`;
}

export interface DriveSubfolderMetadata {
  folderName: string;
  prefixedFolderName: string;
  folderRole: 'root' | 'channel' | 'date' | 'status' | 'file_type';
  statusPrefix: DriveContentStatusPrefix;
  statusStage: DriveContentStatusStage;
  statusLabelVi: string;
  enableMetadataPrefix: boolean;
  description: string;
  appProperties: Record<string, string>;
}

/**
 * Xây dựng bộ siêu dữ liệu (metadata: `description` & `appProperties`) kèm tên tiền tố trạng thái
 * để tự động gắn vào thư mục con trên Google Drive khi tạo hoặc cập nhật.
 */
export function buildDriveSubfolderMetadata(params: {
  folderName: string;
  folderRole: 'root' | 'channel' | 'date' | 'status' | 'file_type';
  channelId: string;
  channelFolderName: string;
  dateFolderName: string;
  contentStatus?: string | null;
  fileTypeKey?: DriveFileTypeFolderKey;
  day?: number;
  topic?: string;
  enableMetadataPrefix?: boolean;
}): DriveSubfolderMetadata {
  const statusMeta = resolveDriveContentStatusMeta(params.contentStatus);
  const enableMetadataPrefix =
    typeof params.enableMetadataPrefix === 'boolean'
      ? params.enableMetadataPrefix
      : isDriveMetadataPrefixEnabled(params.channelId);

  const prefixedFolderName =
    params.folderRole === 'root' || params.folderRole === 'channel'
      ? params.folderName
      : params.folderRole === 'status'
        ? formatDriveContentTypeFolderName(statusMeta.prefix, enableMetadataPrefix)
        : formatDriveSubfolderWithStatusPrefix(
            params.folderName,
            statusMeta.prefix,
            enableMetadataPrefix
          );

  const effectiveFolderName =
    params.folderRole === 'status'
      ? formatDriveContentTypeFolderName(statusMeta.prefix, enableMetadataPrefix)
      : params.folderRole === 'file_type' && !enableMetadataPrefix
        ? stripDriveMetadataPrefixes(params.folderName)
        : params.folderName;

  const roleLabelVi =
    params.folderRole === 'root'
      ? 'Thư mục gốc Channel Studio'
      : params.folderRole === 'channel'
        ? `Thư mục Dự án Kênh (${params.channelFolderName})`
        : params.folderRole === 'date'
          ? `Thư mục Ngày (${params.dateFolderName})`
          : params.folderRole === 'status'
            ? `Thư mục Trạng thái (${formatDriveContentTypeFolderName(statusMeta.prefix, enableMetadataPrefix)})`
            : `Thư mục Loại tệp (${params.fileTypeKey || effectiveFolderName})`;

  const topicSuffix = params.topic ? ` · Chủ đề: ${String(params.topic).slice(0, 60)}` : '';
  const prefixTag = enableMetadataPrefix ? `[${statusMeta.prefix}] ` : '[Không tiền tố] ';
  const description = `${prefixTag}${roleLabelVi} · Kênh: ${params.channelFolderName} · Ngày: ${params.dateFolderName} · Trạng thái: ${statusMeta.shortLabelVi}${topicSuffix}`;

  const appProperties: Record<string, string> = {
    studioApp: clampDriveAppPropertyValue('studioApp', 'ChannelStudio'),
    channelId: clampDriveAppPropertyValue(
      'channelId',
      String(params.channelId || params.channelFolderName)
    ),
    channelFolder: clampDriveAppPropertyValue(
      'channelFolder',
      String(params.channelFolderName)
    ),
    dateFolder: clampDriveAppPropertyValue(
      'dateFolder',
      String(params.dateFolderName)
    ),
    statusPrefix: clampDriveAppPropertyValue('statusPrefix', statusMeta.prefix),
    statusStage: clampDriveAppPropertyValue('statusStage', statusMeta.stage),
    folderRole: clampDriveAppPropertyValue('folderRole', params.folderRole),
    prefixConvention: clampDriveAppPropertyValue(
      'prefixConvention',
      enableMetadataPrefix ? '01_02_03_prefixed' : 'unprefixed'
    ),
    prefixedName: clampDriveAppPropertyValue(
      'prefixedName',
      String(prefixedFolderName)
    )
  };
  if (params.fileTypeKey) {
    appProperties.fileTypeKey = clampDriveAppPropertyValue(
      'fileTypeKey',
      params.fileTypeKey
    );
  }
  if (typeof params.day === 'number' && Number.isFinite(params.day)) {
    appProperties.calendarDay = clampDriveAppPropertyValue(
      'calendarDay',
      String(params.day)
    );
  }

  return {
    folderName: effectiveFolderName,
    prefixedFolderName,
    folderRole: params.folderRole,
    statusPrefix: statusMeta.prefix,
    statusStage: statusMeta.stage,
    statusLabelVi: statusMeta.labelVi,
    enableMetadataPrefix,
    description,
    appProperties
  };
}

export interface DriveFolderStructureOptions {
  channelName?: string;
  fileType?: MediaAssetKind | DriveFileTypeFolderKey | 'images' | 'audio' | 'videos' | string;
  /** Loại/giai đoạn nội dung để định danh thư mục con (`'Idea'`, `'Draft'`, `'Final'` -> `'01_Idea'`, `'02_Draft'`, `'03_Final'` khi bật tiền tố) */
  contentType?: string | null;
  day?: number;
  topic?: string;
  /** Trạng thái nội dung để tự động gán nhãn tiền tố (`'01_Idea'`, `'02_Draft'`, `'03_Final'` hoặc `'idea'`, `'in_progress'`, `'ready'`, `'published'`) */
  contentStatus?: string | null;
  /** Nếu true, áp dụng trực tiếp tiền tố trạng thái (`01_Idea_...`, `02_Draft_...`, `03_Final_...`) vào tên thư mục con khi tạo đường dẫn */
  useStatusPrefixInFolderName?: boolean;
  /** Bật/tắt quy ước đặt tên tiền tố (`01_`, `02_`, `03_`) cho thư mục con Google Drive (mặc định đọc từ cài đặt Kênh/Nền tảng) */
  enableMetadataPrefix?: boolean;
  /** Alias tương thích cho `enableMetadataPrefix` */
  metadataPrefixEnabled?: boolean;
  /** Alias tương thích cho `enableMetadataPrefix` */
  useMetadataPrefix?: boolean;
}

export interface DriveFolderStructureByContentTypeEntry {
  stage: DriveContentStatusStage;
  stageOrder: 1 | 2 | 3;
  baseFolderName: DriveContentStatusBaseFolderName;
  numericPrefix: DriveContentStatusNumericPrefix | '';
  statusPrefix: DriveContentStatusPrefix;
  /** Tên thư mục theo cài đặt tiền tố: `'01_Idea' | '02_Draft' | '03_Final'` (khi bật) hoặc `'Idea' | 'Draft' | 'Final'` (khi tắt) */
  folderName: string;
  enableMetadataPrefix: boolean;
  labelVi: string;
  shortLabelVi: string;
  /** Đường dẫn chuẩn 3 tầng theo loại nội dung: `Tên_Dự_Án_Kênh / YYYY-MM-DD / <01_Idea|Idea>` */
  structurePath: string;
  /** Đường dẫn từ thư mục gốc: `Channel Studio Assets / Tên_Dự_Án_Kênh / YYYY-MM-DD / <01_Idea|Idea>` */
  fullDrivePath: string;
  /** Mảng 3 phân đoạn thư mục: `[Tên_Dự_Án_Kênh, YYYY-MM-DD, <01_Idea|Idea>]` */
  pathSegments: [string, string, string];
  /** Siêu dữ liệu (metadata) tự động gán cho thư mục trạng thái nội dung */
  folderMetadata: DriveSubfolderMetadata;
}

export interface DriveFolderStructureByTypeEntry {
  typeFolderKey: DriveFileTypeFolderKey;
  /** Tên thư mục loại tệp thực tế (có `'01_'`, `'02_'`, `'03_'`, `'04_'` khi bật tiền tố, hoặc bỏ tiền tố khi tắt) */
  typeFolderName: string;
  labelVi: string;
  shortLabelVi: string;
  statusPrefix: DriveContentStatusPrefix;
  enableMetadataPrefix: boolean;
  /** Tên thư mục loại tệp đã gắn tiền tố trạng thái (hoặc đã bỏ tiền tố `01_`, `02_`, `03_` khi tắt cài đặt) */
  prefixedTypeFolderName: string;
  /** Đường dẫn chuẩn 3 tầng: `Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp` */
  structurePath: string;
  /** Đường dẫn kèm tiền tố trạng thái: `Tên_Dự_Án_Kênh / YYYY-MM-DD / <01_Idea|02_Draft|03_Final>_Loại_Tệp` */
  statusPrefixedStructurePath: string;
  /** Đường dẫn từ thư mục gốc: `Channel Studio Assets / Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp` */
  fullDrivePath: string;
  /** Mảng 3 phân đoạn thư mục: `[Tên_Dự_Án_Kênh, YYYY-MM-DD, Loại_Tệp]` */
  pathSegments: [string, string, DriveFileTypeFolderKey];
  /** Siêu dữ liệu (metadata) tự động gán cho thư mục con trên Google Drive */
  folderMetadata: DriveSubfolderMetadata;
}

export interface DriveFolderStructure {
  rootFolderName: string;
  channelId: string;
  /** Tên thư mục Dự án Kênh chuẩn hóa: `Tên_Dự_Án_Kênh` */
  channelFolderName: string;
  /** Tên thư mục Ngày chuẩn hóa: `YYYY-MM-DD` */
  dateFolderName: string;
  /** Alias tương thích cho `dateFolderName` (`YYYY-MM-DD`) */
  dayFolderName: string;
  /** Tên thư mục Loại tệp chuẩn hóa (`01_Hinh_Anh`, `02_Video_Canh_Quay`, `03_Am_Thanh`, `04_Phu_De_Va_Ban_Dung`) */
  typeFolderKey: DriveFileTypeFolderKey;
  /** Tên thư mục con đang áp dụng theo cài đặt tiền tố (`01_Idea`/`Idea` hoặc `01_Hinh_Anh`/`Hinh_Anh`) */
  typeFolderName: string;
  typeFolderLabelVi: string;
  /** Trạng thái bật/tắt quy ước tiền tố ('01_', '02_', '03_') */
  enableMetadataPrefix: boolean;
  /** Tiền tố trạng thái nội dung chuẩn: `'01_Idea' | '02_Draft' | '03_Final'` */
  statusPrefix: DriveContentStatusPrefix;
  statusStage: DriveContentStatusStage;
  statusLabelVi: string;
  statusShortLabelVi: string;
  /** Tên gốc của loại nội dung: `'Idea' | 'Draft' | 'Final'` */
  contentTypeBaseFolderName: DriveContentStatusBaseFolderName;
  /** Tiền tố số thứ tự của loại nội dung: `'01_' | '02_' | '03_'` khi bật metadata, hoặc `''` khi tắt */
  contentTypeNumericPrefix: DriveContentStatusNumericPrefix | '';
  /** Tên thư mục loại nội dung theo cài đặt metadata: `'01_Idea' | '02_Draft' | '03_Final'` (khi bật) hoặc `'Idea' | 'Draft' | 'Final'` (khi tắt) */
  contentTypeFolderName: string;
  /** Đường dẫn 3 tầng theo loại nội dung: `Tên_Dự_Án_Kênh / YYYY-MM-DD / <01_Idea|02_Draft|03_Final | Idea|Draft|Final>` */
  contentTypeStructurePath: string;
  /** Đường dẫn đầy đủ theo loại nội dung từ thư mục gốc */
  contentTypeFullDrivePath: string;
  /** Mảng 3 phân đoạn theo loại nội dung: `[Tên_Dự_Án_Kênh, YYYY-MM-DD, contentTypeFolderName]` */
  contentTypePathSegments: [string, string, string];
  /** Tên thư mục ngày kèm tiền tố trạng thái: ví dụ `01_Idea_2026-11-15` (hoặc `2026-11-15` khi tắt tiền tố) */
  prefixedDateFolderName: string;
  /** Tên thư mục loại tệp kèm tiền tố trạng thái: ví dụ `01_Idea_01_Hinh_Anh` (hoặc `Hinh_Anh` khi tắt tiền tố) */
  prefixedTypeFolderName: string;
  /** Đường dẫn chuẩn hóa theo đúng cấu trúc `Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp` */
  structurePath: string;
  /** Đường dẫn kèm tiền tố trạng thái ở thư mục con: `Tên_Dự_Án_Kênh / YYYY-MM-DD / <01_Idea|02_Draft|03_Final>_Loại_Tệp` */
  statusPrefixedStructurePath: string;
  /** Đường dẫn đầy đủ tính từ thư mục gốc `Channel Studio Assets / Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp` */
  fullDrivePath: string;
  /** Mảng 3 tầng thư mục `[Tên_Dự_Án_Kênh, YYYY-MM-DD, Loại_Tệp]` */
  pathSegments: [string, string, DriveFileTypeFolderKey];
  /** Siêu dữ liệu (metadata) gắn cho thư mục Ngày và thư mục Loại tệp */
  channelFolderMetadata: DriveSubfolderMetadata;
  dateFolderMetadata: DriveSubfolderMetadata;
  folderMetadata: DriveSubfolderMetadata;
  /** Phân loại chi tiết cho cả 3 giai đoạn nội dung (`01_Idea`, `02_Draft`, `03_Final` hoặc `Idea`, `Draft`, `Final`) */
  byContentType: Record<DriveContentStatusStage, DriveFolderStructureByContentTypeEntry>;
  /** Phân loại chi tiết cho cả 4 nhóm Loại_Tệp trong cùng ngày `YYYY-MM-DD` */
  byFileType: Record<DriveFileTypeFolderKey, DriveFolderStructureByTypeEntry>;
}

/**
 * Hàm tiện ích chuẩn hóa cấu trúc thư mục Google Drive theo định dạng khoa học:
 * `Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp` kèm tự động gán nhãn tiền tố metadata (`01_`, `02_`, `03_`)
 * dựa trên loại/giai đoạn nội dung (`01_Idea`, `02_Draft`, `03_Final` khi bật, hoặc `Idea`, `Draft`, `Final` khi tắt).
 */
export function getDriveFolderStructure(
  channelId: string,
  date?: Date | string | number | null,
  fileTypeOrOptions?:
    | MediaAssetKind
    | DriveFileTypeFolderKey
    | DriveContentStatusStage
    | DriveContentStatusPrefix
    | DriveContentStatusBaseFolderName
    | 'images'
    | 'audio'
    | 'videos'
    | string
    | boolean
    | DriveFolderStructureOptions,
  enableMetadataPrefixArg?: boolean
): DriveFolderStructure {
  let options: DriveFolderStructureOptions;
  if (typeof fileTypeOrOptions === 'boolean') {
    options = { enableMetadataPrefix: fileTypeOrOptions };
  } else if (typeof fileTypeOrOptions === 'object' && fileTypeOrOptions !== null) {
    options = { ...fileTypeOrOptions };
  } else if (typeof fileTypeOrOptions === 'string' && isDriveContentStageInput(fileTypeOrOptions)) {
    options = {
      contentType: fileTypeOrOptions,
      contentStatus: fileTypeOrOptions
    };
  } else {
    options = { fileType: fileTypeOrOptions };
  }

  if (typeof enableMetadataPrefixArg === 'boolean') {
    options.enableMetadataPrefix = enableMetadataPrefixArg;
  }

  const explicitChannelName = options.channelName?.trim();
  const effectiveChannelName =
    explicitChannelName && explicitChannelName !== channelId ? explicitChannelName : undefined;

  if (effectiveChannelName && channelId) {
    registerChannelDriveName(channelId, effectiveChannelName);
  }

  const rawChannelSource = effectiveChannelName || lookupChannelNameFromStorage(channelId);
  const channelFolderName = formatDriveProjectChannelFolderName(rawChannelSource);
  const dateFolderName = formatDriveDateFolderName(date);

  const isDirectContentTypeMode =
    Boolean(options.contentType && !options.fileType) ||
    Boolean(options.fileType && isDriveContentStageInput(options.fileType));

  const statusSource =
    options.contentType ||
    options.contentStatus ||
    (isDirectContentTypeMode ? options.fileType : undefined);
  const statusMeta = resolveDriveContentStatusMeta(statusSource);
  const primaryTypeMeta = resolveDriveFileTypeFolder(
    isDirectContentTypeMode ? 'image' : options.fileType || 'image'
  );
  const normalizedChannelId = String(channelId || '').trim() || channelFolderName;

  const explicitEnablePrefix =
    typeof options.enableMetadataPrefix === 'boolean'
      ? options.enableMetadataPrefix
      : typeof options.metadataPrefixEnabled === 'boolean'
        ? options.metadataPrefixEnabled
        : typeof options.useMetadataPrefix === 'boolean'
          ? options.useMetadataPrefix
          : undefined;

  const enableMetadataPrefix =
    typeof explicitEnablePrefix === 'boolean'
      ? explicitEnablePrefix
      : isDriveMetadataPrefixEnabled(normalizedChannelId);

  const prefixedDateFolderName = formatDriveSubfolderWithStatusPrefix(
    dateFolderName,
    statusMeta.prefix,
    enableMetadataPrefix
  );

  const channelFolderMetadata = buildDriveSubfolderMetadata({
    folderName: channelFolderName,
    folderRole: 'channel',
    channelId: normalizedChannelId,
    channelFolderName,
    dateFolderName,
    contentStatus: statusMeta.prefix,
    day: options.day,
    topic: options.topic,
    enableMetadataPrefix
  });

  const dateFolderMetadata = buildDriveSubfolderMetadata({
    folderName: dateFolderName,
    folderRole: 'date',
    channelId: normalizedChannelId,
    channelFolderName,
    dateFolderName,
    contentStatus: statusMeta.prefix,
    day: options.day,
    topic: options.topic,
    enableMetadataPrefix
  });

  const byContentType = {} as Record<
    DriveContentStatusStage,
    DriveFolderStructureByContentTypeEntry
  >;
  for (const stageMeta of DRIVE_CONTENT_STATUS_PREFIXES) {
    const folderName = formatDriveContentTypeFolderName(
      stageMeta.prefix,
      enableMetadataPrefix
    );
    const numericPrefix = enableMetadataPrefix ? stageMeta.numericPrefix : '';
    const structurePath = `${channelFolderName} / ${dateFolderName} / ${folderName}`;
    const fullDrivePath = `${ROOT_STUDIO_FOLDER_NAME} / ${structurePath}`;
    const statusMetadata = buildDriveSubfolderMetadata({
      folderName,
      folderRole: 'status',
      channelId: normalizedChannelId,
      channelFolderName,
      dateFolderName,
      contentStatus: stageMeta.prefix,
      day: options.day,
      topic: options.topic,
      enableMetadataPrefix
    });

    byContentType[stageMeta.stage] = {
      stage: stageMeta.stage,
      stageOrder: stageMeta.stageOrder,
      baseFolderName: stageMeta.baseFolderName,
      numericPrefix,
      statusPrefix: stageMeta.prefix,
      folderName,
      enableMetadataPrefix,
      labelVi: stageMeta.labelVi,
      shortLabelVi: enableMetadataPrefix
        ? stageMeta.shortLabelVi
        : stageMeta.unprefixedShortLabelVi,
      structurePath,
      fullDrivePath,
      pathSegments: [channelFolderName, dateFolderName, folderName],
      folderMetadata: statusMetadata
    };
  }

  const byFileType = {} as Record<DriveFileTypeFolderKey, DriveFolderStructureByTypeEntry>;
  for (const meta of DRIVE_FILE_TYPE_FOLDERS) {
    const prefixedTypeFolderName = formatDriveSubfolderWithStatusPrefix(
      meta.key,
      statusMeta.prefix,
      enableMetadataPrefix
    );
    const typeFolderName = enableMetadataPrefix
      ? meta.key
      : stripDriveMetadataPrefixes(meta.key);
    const effectiveTypeSegment = !enableMetadataPrefix
      ? prefixedTypeFolderName
      : options.useStatusPrefixInFolderName
        ? prefixedTypeFolderName
        : meta.key;
    const structurePath = `${channelFolderName} / ${dateFolderName} / ${effectiveTypeSegment}`;
    const statusPrefixedStructurePath = `${channelFolderName} / ${dateFolderName} / ${prefixedTypeFolderName}`;
    const fullDrivePath = `${ROOT_STUDIO_FOLDER_NAME} / ${structurePath}`;
    const typeMetadata = buildDriveSubfolderMetadata({
      folderName: effectiveTypeSegment,
      folderRole: 'file_type',
      channelId: normalizedChannelId,
      channelFolderName,
      dateFolderName,
      contentStatus: statusMeta.prefix,
      fileTypeKey: meta.key,
      day: options.day,
      topic: options.topic,
      enableMetadataPrefix
    });

    byFileType[meta.key] = {
      typeFolderKey: meta.key,
      typeFolderName,
      labelVi: meta.labelVi,
      shortLabelVi: meta.shortLabelVi,
      statusPrefix: statusMeta.prefix,
      enableMetadataPrefix,
      prefixedTypeFolderName,
      structurePath,
      statusPrefixedStructurePath,
      fullDrivePath,
      pathSegments: [channelFolderName, dateFolderName, meta.key],
      folderMetadata: typeMetadata
    };
  }

  const selectedEntry = byFileType[primaryTypeMeta.key];
  const selectedContentTypeEntry = byContentType[statusMeta.stage];

  const effectiveStructurePath = isDirectContentTypeMode
    ? selectedContentTypeEntry.structurePath
    : selectedEntry.structurePath;
  const effectiveStatusPrefixedStructurePath = isDirectContentTypeMode
    ? selectedContentTypeEntry.structurePath
    : selectedEntry.statusPrefixedStructurePath;
  const effectiveFullDrivePath = isDirectContentTypeMode
    ? selectedContentTypeEntry.fullDrivePath
    : selectedEntry.fullDrivePath;
  const effectivePrefixedTypeFolderName = isDirectContentTypeMode
    ? selectedContentTypeEntry.folderName
    : selectedEntry.prefixedTypeFolderName;
  const effectiveTypeFolderName = isDirectContentTypeMode
    ? selectedContentTypeEntry.folderName
    : selectedEntry.typeFolderName;
  const effectivePathSegments = (isDirectContentTypeMode
    ? selectedContentTypeEntry.pathSegments
    : selectedEntry.pathSegments) as [string, string, DriveFileTypeFolderKey];
  const effectiveFolderMetadata = isDirectContentTypeMode
    ? selectedContentTypeEntry.folderMetadata
    : selectedEntry.folderMetadata;

  return {
    rootFolderName: ROOT_STUDIO_FOLDER_NAME,
    channelId: normalizedChannelId,
    channelFolderName,
    dateFolderName,
    dayFolderName: dateFolderName,
    typeFolderKey: primaryTypeMeta.key,
    typeFolderName: effectiveTypeFolderName,
    typeFolderLabelVi: primaryTypeMeta.labelVi,
    enableMetadataPrefix,
    statusPrefix: statusMeta.prefix,
    statusStage: statusMeta.stage,
    statusLabelVi: statusMeta.labelVi,
    statusShortLabelVi: enableMetadataPrefix
      ? statusMeta.shortLabelVi
      : statusMeta.unprefixedShortLabelVi,
    contentTypeBaseFolderName: statusMeta.baseFolderName,
    contentTypeNumericPrefix: selectedContentTypeEntry.numericPrefix,
    contentTypeFolderName: selectedContentTypeEntry.folderName,
    contentTypeStructurePath: selectedContentTypeEntry.structurePath,
    contentTypeFullDrivePath: selectedContentTypeEntry.fullDrivePath,
    contentTypePathSegments: selectedContentTypeEntry.pathSegments,
    prefixedDateFolderName,
    prefixedTypeFolderName: effectivePrefixedTypeFolderName,
    structurePath: effectiveStructurePath,
    statusPrefixedStructurePath: effectiveStatusPrefixedStructurePath,
    fullDrivePath: effectiveFullDrivePath,
    pathSegments: effectivePathSegments,
    channelFolderMetadata,
    dateFolderMetadata,
    folderMetadata: effectiveFolderMetadata,
    byContentType,
    byFileType
  };
}

/**
 * Chuẩn hóa tên Tệp tin lưu trong Thư mục Loại tệp:
 * `Ngay01_<slotKey>_<ten_goc>.<ext>` giúp nhìn vào file biết ngay thuộc Ngày nào, Cảnh nào và Loại nào.
 */
export function buildStandardizedDriveFileName(params: {
  day: number;
  slotKey: string;
  originalFileName: string;
  kind: MediaAssetKind;
}): string {
  const safeDayPrefix = `Ngay${String(Math.max(1, Number(params.day) || 1)).padStart(2, '0')}`;
  const cleanSlot = sanitizeDriveSlugSegment(params.slotKey || params.kind, params.kind, 32).toLowerCase();

  const rawOriginal = String(params.originalFileName || '').trim();
  const extMatch = /\.([a-zA-Z0-9]{2,8})$/.exec(rawOriginal);
  const defaultExt =
    params.kind === 'image'
      ? 'png'
      : params.kind === 'video'
        ? 'mp4'
        : params.kind === 'audio'
          ? 'wav'
          : params.kind === 'subtitle'
            ? 'srt'
            : 'json';
  const ext = (extMatch ? extMatch[1] : defaultExt).toLowerCase();
  const baseWithoutExt = extMatch ? rawOriginal.slice(0, -extMatch[0].length) : rawOriginal;

  let cleanBase = sanitizeDriveSlugSegment(baseWithoutExt, '', 36);
  // Tránh lặp lại tiền tố nếu tên gốc đã chứa NgayXX hoặc slotKey
  const lowerBase = cleanBase.toLowerCase();
  if (
    lowerBase === cleanSlot ||
    lowerBase === `day_${Number(params.day) || 1}_${cleanSlot}` ||
    lowerBase.startsWith(`${safeDayPrefix.toLowerCase()}_${cleanSlot}`)
  ) {
    cleanBase = '';
  }

  return cleanBase
    ? `${safeDayPrefix}_${cleanSlot}_${cleanBase}.${ext}`
    : `${safeDayPrefix}_${cleanSlot}.${ext}`;
}

export interface DriveAssetHierarchyPreview {
  rootFolderName: string;
  channelFolderName: string;
  dateFolderName: string;
  dayFolderName: string;
  typeFolderKey: DriveFileTypeFolderKey;
  typeFolderLabelVi: string;
  statusPrefix: DriveContentStatusPrefix;
  prefixedDateFolderName: string;
  prefixedTypeFolderName: string;
  driveFileName: string;
  /** Đường dẫn 3 tầng chuẩn: `Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp` */
  structurePath: string;
  /** Đường dẫn 3 tầng kèm tiền tố trạng thái: `Tên_Dự_Án_Kênh / YYYY-MM-DD / <01_Idea|02_Draft|03_Final>_Loại_Tệp` */
  statusPrefixedStructurePath: string;
  /** Đường dẫn từ thư mục gốc: `Channel Studio Assets / Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp` */
  relativeFolderPath: string;
  /** Đường dẫn đầy đủ kèm tên tệp chuẩn hóa */
  relativePath: string;
}

/**
 * Xây dựng thông tin phân bổ đường dẫn cho một tài sản Media dựa trên `getDriveFolderStructure(channelId, date)`:
 * `Channel Studio Assets / Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp / <Ten_File_Chuan_Hoa>`
 */
export function buildDriveAssetHierarchyPreview(params: {
  channelId?: string;
  channelName: string;
  date?: Date | string | number | null;
  day: number;
  topic: string;
  kind: MediaAssetKind;
  slotKey: string;
  originalFileName: string;
  contentStatus?: string | null;
}): DriveAssetHierarchyPreview {
  const resolvedTypeFolderKey = resolveDriveFileTypeFolder(params.kind, params.slotKey).key;
  const structure = getDriveFolderStructure(
    params.channelId || params.channelName,
    params.date,
    {
      channelName: params.channelName,
      fileType: resolvedTypeFolderKey,
      day: params.day,
      topic: params.topic,
      contentStatus: params.contentStatus
    }
  );
  const driveFileName = buildStandardizedDriveFileName({
    day: params.day,
    slotKey: params.slotKey,
    originalFileName: params.originalFileName,
    kind: params.kind
  });
  const relativeFolderPath = structure.fullDrivePath;
  const relativePath = `${relativeFolderPath} / ${driveFileName}`;

  return {
    rootFolderName: structure.rootFolderName,
    channelFolderName: structure.channelFolderName,
    dateFolderName: structure.dateFolderName,
    dayFolderName: structure.dateFolderName,
    typeFolderKey: structure.typeFolderKey,
    typeFolderLabelVi: structure.typeFolderLabelVi,
    statusPrefix: structure.statusPrefix,
    prefixedDateFolderName: structure.prefixedDateFolderName,
    prefixedTypeFolderName: structure.prefixedTypeFolderName,
    driveFileName,
    structurePath: structure.structurePath,
    statusPrefixedStructurePath: structure.statusPrefixedStructurePath,
    relativeFolderPath,
    relativePath
  };
}

function ensureFolderCacheLoaded(): void {
  if (hasLoadedFolderCacheFromStorage) return;
  hasLoadedFolderCacheFromStorage = true;
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const raw = window.localStorage.getItem(GOOGLE_DRIVE_FOLDER_CACHE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, string>;
    if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string' && v.trim()) {
          folderIdMemoryCache.set(k, v.trim());
        }
      }
    }
  } catch {
    // ignore
  }
}

function persistFolderCacheToStorage(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const obj: Record<string, string> = {};
    for (const [k, v] of folderIdMemoryCache.entries()) {
      obj[k] = v;
    }
    window.localStorage.setItem(GOOGLE_DRIVE_FOLDER_CACHE_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // ignore
  }
}

export function clearDriveFolderCacheForTest(): void {
  folderIdMemoryCache.clear();
  verifiedSessionFolderIds.clear();
  newlyCreatedSessionFolderIds.clear();
  sessionRoleFolderCache.clear();
  remoteFolderMetaCache.clear();
  folderCreationLocks.clear();
  inFlightTokenRequest = null;
  hasLoadedFolderCacheFromStorage = false;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(GOOGLE_DRIVE_FOLDER_CACHE_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export function getCachedDriveFolderId(
  folderName: string,
  parentId?: string | null
): string | null {
  ensureFolderCacheLoaded();
  const lockKey = `${parentId || 'root'}::${folderName}`;
  return folderIdMemoryCache.get(lockKey) || null;
}

export function clearVerifiedSessionFolderIds(folderIds?: string[]): void {
  if (!folderIds || folderIds.length === 0) {
    verifiedSessionFolderIds.clear();
    newlyCreatedSessionFolderIds.clear();
    sessionRoleFolderCache.clear();
    return;
  }
  for (const id of folderIds) {
    if (id) {
      verifiedSessionFolderIds.delete(id);
      newlyCreatedSessionFolderIds.delete(id);
      for (const [rk, rv] of Array.from(sessionRoleFolderCache.entries())) {
        if (rv.id === id || rk.startsWith(`${id}::`)) {
          sessionRoleFolderCache.delete(rk);
        }
      }
    }
  }
}

export function invalidateCachedFolderId(folderId: string): void {
  if (!folderId) return;
  ensureFolderCacheLoaded();
  verifiedSessionFolderIds.delete(folderId);
  newlyCreatedSessionFolderIds.delete(folderId);
  remoteFolderMetaCache.delete(folderId);
  const childPrefix = `${folderId}::`;
  for (const [rk, rv] of Array.from(sessionRoleFolderCache.entries())) {
    if (rv.id === folderId || rk.startsWith(childPrefix)) {
      sessionRoleFolderCache.delete(rk);
    }
  }
  let removed = false;
  for (const [k, v] of Array.from(folderIdMemoryCache.entries())) {
    if (v === folderId || k.startsWith(childPrefix)) {
      folderIdMemoryCache.delete(k);
      if (v) {
        verifiedSessionFolderIds.delete(v);
        newlyCreatedSessionFolderIds.delete(v);
        remoteFolderMetaCache.delete(v);
      }
      removed = true;
    }
  }
  if (removed) {
    persistFolderCacheToStorage();
  }
}

const utf8TextEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

function getUtf8ByteLength(input: string): number {
  if (utf8TextEncoder) {
    return utf8TextEncoder.encode(input).length;
  }
  return encodeURIComponent(input).replace(/%[0-9A-F]{2}/gi, '_').length;
}

/**
 * Giới hạn giá trị `appProperties[key]` của Google Drive API v3 sao cho tổng số byte UTF-8 của
 * `key + value` không bao giờ vượt quá giới hạn cứng 124 byte của Google Drive (mặc định dùng trần an toàn 120 byte),
 * đặc biệt tránh lỗi HTTP 400 với tên kênh tiếng Việt có dấu (3 byte/ký tự).
 */
export function clampDriveAppPropertyValue(
  key: string,
  rawValue: string,
  maxTotalBytes = 120
): string {
  const value = String(rawValue ?? '');
  const keyBytes = getUtf8ByteLength(String(key ?? ''));
  const maxValueBytes = Math.max(0, maxTotalBytes - keyBytes);
  if (maxValueBytes === 0 || value.length === 0) return '';
  if (getUtf8ByteLength(value) <= maxValueBytes) return value;

  let result = '';
  let usedBytes = 0;
  for (const ch of value) {
    const chBytes = getUtf8ByteLength(ch);
    if (usedBytes + chBytes > maxValueBytes) break;
    result += ch;
    usedBytes += chBytes;
  }
  return result;
}

/**
 * Chuẩn hóa `mimeType` trước khi tải lên Google Drive API v3:
 * loại bỏ tham số hậu tố như `;codecs=vp9,opus` hoặc `;charset=utf-8` (dễ gây lỗi 400 Invalid MIME type).
 */
export function sanitizeDriveUploadMimeType(
  rawMimeType?: string | null,
  fallbackBlobType?: string | null
): string {
  const candidate = String(rawMimeType || fallbackBlobType || '').trim();
  const base = candidate.split(';')[0].trim().toLowerCase();
  if (base && /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(base)) {
    return base;
  }
  return 'application/octet-stream';
}

function escapeDriveQueryName(name: string): string {
  return name.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function verifyCachedFolderExistsOnDrive(
  folderId: string,
  expectedParentId?: string,
  options?: { bypassSessionCache?: boolean; retryOn401?: boolean }
): Promise<boolean> {
  if (!folderId) return false;
  if (!options?.bypassSessionCache && verifiedSessionFolderIds.has(folderId)) {
    return true;
  }
  try {
    const res = await fetchDriveWithAuth(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        folderId
      )}?fields=id,trashed,parents`,
      undefined,
      options?.retryOn401 ?? true,
      12_000
    );
    if (!res.ok) {
      return false;
    }
    const info = (await res.json()) as {
      id?: string;
      trashed?: boolean;
      parents?: string[];
    };
    if (!info?.id || info.trashed) {
      return false;
    }
    if (
      expectedParentId &&
      Array.isArray(info.parents) &&
      !info.parents.includes(expectedParentId)
    ) {
      return false;
    }
    verifiedSessionFolderIds.add(folderId);
    return true;
  } catch {
    return false;
  }
}

export type DriveRemoteFolderState = 'alive' | 'deleted' | 'uncertain';

/**
 * Kiểm tra trạng thái thực tế của một thư mục trên Google Drive (bỏ qua cache phiên hiện tại)
 * để phát hiện trường hợp người dùng tự xóa/chuyển vào thùng rác trực tiếp trên drive.google.com.
 */
export async function verifyDriveFolderStillAliveRemote(
  folderId: string,
  options?: {
    retryOn401?: boolean;
    promptConsent?: boolean;
    checkedFolderStates?: Map<string, DriveRemoteFolderState>;
    maxAncestorDepth?: number;
  }
): Promise<DriveRemoteFolderState> {
  if (!folderId) return 'deleted';
  const existingState = options?.checkedFolderStates?.get(folderId);
  if (existingState) {
    return existingState;
  }
  if (!options?.promptConsent && !hasValidDriveToken()) {
    return 'uncertain';
  }
  try {
    const res = await fetchDriveWithAuth(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        folderId
      )}?fields=id,name,trashed,explicitlyTrashed,parents,appProperties`,
      undefined,
      options?.retryOn401 ?? false,
      10_000
    );
    if (res.status === 404) {
      invalidateCachedFolderId(folderId);
      options?.checkedFolderStates?.set(folderId, 'deleted');
      return 'deleted';
    }
    if (res.status === 401 || res.status === 403 || !res.ok) {
      return 'uncertain';
    }
    const info = (await res.json()) as {
      id?: string;
      name?: string;
      trashed?: boolean;
      explicitlyTrashed?: boolean;
      parents?: string[];
      appProperties?: Record<string, string>;
    };
    if (info?.trashed || info?.explicitlyTrashed) {
      invalidateCachedFolderId(folderId);
      options?.checkedFolderStates?.set(folderId, 'deleted');
      return 'deleted';
    }

    // Kiểm tra đệ quy các thư mục cha (tối đa 3 tầng: Loại tệp -> Ngày -> Kênh -> Gốc)
    // vì trên Google Drive khi xóa thư mục cha, thư mục con có thể chưa bật cờ trashed ngay lập tức.
    const maxDepth = options?.maxAncestorDepth ?? 3;
    if (maxDepth > 0 && Array.isArray(info?.parents) && info.parents.length > 0) {
      for (const parentId of info.parents) {
        if (!parentId || parentId === 'root' || parentId === folderId) continue;
        const parentState = await verifyDriveFolderStillAliveRemote(parentId, {
          retryOn401: options?.retryOn401,
          promptConsent: options?.promptConsent,
          checkedFolderStates: options?.checkedFolderStates,
          maxAncestorDepth: maxDepth - 1
        });
        if (parentState === 'deleted') {
          invalidateCachedFolderId(folderId);
          options?.checkedFolderStates?.set(folderId, 'deleted');
          return 'deleted';
        }
      }
    }

    if (info?.id) {
      verifiedSessionFolderIds.add(folderId);
      if (info.name || info.appProperties) {
        remoteFolderMetaCache.set(folderId, {
          name: info.name,
          appProperties: info.appProperties
        });
      }
      options?.checkedFolderStates?.set(folderId, 'alive');
      return 'alive';
    }
    return 'uncertain';
  } catch {
    return 'uncertain';
  }
}

const VALID_TYPE_FOLDER_KEYS: readonly DriveFileTypeFolderKey[] = [
  '01_Hinh_Anh',
  '02_Video_Canh_Quay',
  '03_Am_Thanh',
  '04_Phu_De_Va_Ban_Dung'
];

function inferTypeFolderKeyFromMeta(meta?: {
  name?: string;
  appProperties?: Record<string, string>;
}): DriveFileTypeFolderKey | null {
  if (!meta) return null;
  const propKey = meta.appProperties?.fileTypeKey as DriveFileTypeFolderKey | undefined;
  if (propKey && VALID_TYPE_FOLDER_KEYS.includes(propKey)) {
    return propKey;
  }
  const rawName = (meta.name || '').trim();
  if (!rawName) return null;
  const stripped = stripDriveMetadataPrefixes(rawName);
  for (const key of VALID_TYPE_FOLDER_KEYS) {
    if (rawName === key || rawName.endsWith(key)) return key;
    const unprefixed = key.replace(/^0[1-4]_/, '');
    if (stripped === unprefixed || stripped === key) return key;
  }
  return null;
}

/**
 * Xác định thư mục loại tệp thực tế (`01_Hinh_Anh`..`04_Phu_De_Va_Ban_Dung`) của một `folderId`
 * trực tiếp từ metadata Google Drive (ưu tiên cache đã lấy khi xác minh thư mục còn sống).
 */
export async function resolveRemoteDriveFolderTypeKey(
  folderId: string | null | undefined,
  options?: { retryOn401?: boolean; promptConsent?: boolean }
): Promise<DriveFileTypeFolderKey | null> {
  if (!folderId) return null;
  const cached = remoteFolderMetaCache.get(folderId);
  if (cached) {
    return inferTypeFolderKeyFromMeta(cached);
  }
  if (!options?.promptConsent && !hasValidDriveToken()) {
    return null;
  }
  try {
    const res = await fetchDriveWithAuth(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        folderId
      )}?fields=id,name,trashed,appProperties`,
      undefined,
      options?.retryOn401 ?? false,
      8_000
    );
    if (!res.ok) return null;
    const info = (await res.json()) as {
      id?: string;
      name?: string;
      trashed?: boolean;
      appProperties?: Record<string, string>;
    };
    if (info?.trashed) return null;
    if (info?.name || info?.appProperties) {
      remoteFolderMetaCache.set(folderId, {
        name: info.name,
        appProperties: info.appProperties
      });
    }
    return inferTypeFolderKeyFromMeta(info);
  } catch {
    return null;
  }
}

export interface DriveFileVerificationResult {
  exists: boolean;
  uncertain?: boolean;
  reason?:
    | 'ok'
    | 'not_found'
    | 'trashed'
    | 'parent_deleted'
    | 'auth_error'
    | 'network_error';
  trashedFolderIds?: string[];
  fileMeta?: {
    id: string;
    name?: string;
    sizeBytes?: number;
    mimeType?: string;
    parentFolderId?: string | null;
  };
}

export interface DiscoveredRemoteDriveFile {
  driveFileId: string;
  name: string;
  sizeBytes?: number;
  mimeType?: string;
  folderId: string | null;
}

/**
 * Kiểm tra xem tệp (`driveFileId`) và các thư mục cha của nó có còn tồn tại & chưa bị xóa (`trashed !== true`)
 * trên Google Drive hay không. Không tự động bật popup OAuth nếu chưa truyền `promptConsent`.
 */
export async function verifyDriveFileExistsOnDrive(
  driveFileId: string,
  options?: {
    folderIdsToVerify?: Array<string | null | undefined>;
    retryOn401?: boolean;
    promptConsent?: boolean;
    checkedFolderStates?: Map<string, DriveRemoteFolderState>;
  }
): Promise<DriveFileVerificationResult> {
  if (!driveFileId) {
    return { exists: false, reason: 'not_found' };
  }
  if (driveFileId.startsWith('sim_drive_')) {
    return { exists: true, uncertain: true, reason: 'ok' };
  }
  if (!options?.promptConsent && !hasValidDriveToken()) {
    return { exists: true, uncertain: true, reason: 'auth_error' };
  }

  try {
    const res = await fetchDriveWithAuth(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        driveFileId
      )}?fields=id,name,size,mimeType,trashed,explicitlyTrashed,parents`,
      undefined,
      options?.retryOn401 ?? false,
      10_000
    );

    if (res.status === 404) {
      return { exists: false, reason: 'not_found' };
    }
    if (res.status === 401 || res.status === 403) {
      return { exists: true, uncertain: true, reason: 'auth_error' };
    }
    if (!res.ok) {
      return { exists: true, uncertain: true, reason: 'network_error' };
    }

    const info = (await res.json()) as {
      id?: string;
      name?: string;
      size?: string | number;
      mimeType?: string;
      trashed?: boolean;
      explicitlyTrashed?: boolean;
      parents?: string[];
    };

    if (info?.trashed || info?.explicitlyTrashed) {
      return { exists: false, reason: 'trashed' };
    }

    // Ưu tiên kiểm tra chuỗi thư mục cha thực tế (`info.parents`) mà Google Drive trả về cho tệp này
    // (hàm `verifyDriveFolderStillAliveRemote` tự động đệ quy ngược lên 3 cấp cha: Loại tệp -> Ngày -> Kênh -> Gốc).
    // Chỉ fallback sang `options?.folderIdsToVerify` khi phản hồi không kèm `parents` (ví dụ môi trường mock tối giản),
    // tránh việc ID thư mục cũ trong cache đã xóa làm báo nhầm rằng tệp mới tải lên đã bị xóa.
    const actualParents = Array.isArray(info?.parents)
      ? info.parents.filter((id): id is string => Boolean(id && id.trim()))
      : [];
    const candidateFolderIds =
      actualParents.length > 0
        ? Array.from(new Set(actualParents))
        : Array.from(
            new Set(
              (options?.folderIdsToVerify || []).filter((id): id is string =>
                Boolean(id && id.trim())
              )
            )
          );

    const trashedFolderIds: string[] = [];
    for (const folderId of candidateFolderIds) {
      let folderState = options?.checkedFolderStates?.get(folderId);
      if (!folderState) {
        folderState = await verifyDriveFolderStillAliveRemote(folderId, {
          retryOn401: options?.retryOn401,
          promptConsent: options?.promptConsent,
          checkedFolderStates: options?.checkedFolderStates
        });
        options?.checkedFolderStates?.set(folderId, folderState);
      }
      if (folderState === 'deleted') {
        trashedFolderIds.push(folderId);
      }
    }

    if (trashedFolderIds.length > 0) {
      return {
        exists: false,
        reason: 'parent_deleted',
        trashedFolderIds
      };
    }

    if (!info?.id) {
      return { exists: true, uncertain: true, reason: 'ok' };
    }

    return {
      exists: true,
      reason: 'ok',
      fileMeta: {
        id: info.id,
        name: info.name,
        sizeBytes: info.size !== undefined ? Number(info.size) || undefined : undefined,
        mimeType: info.mimeType,
        parentFolderId: actualParents[0] || null
      }
    };
  } catch {
    return { exists: true, uncertain: true, reason: 'network_error' };
  }
}

/**
 * Tìm tệp đã tồn tại sẵn và còn sống (`trashed = false`, thư mục cha chưa bị xóa) trên Google Drive
 * khớp với tên tệp chuẩn hóa (`driveFileName` / `fileName`) hoặc mô tả ô vị trí (`Ô: <slotKey>`)
 * để khôi phục trạng thái `synced` cho các tệp đang hiển thị `local_only` / `failed` trong ứng dụng.
 */
export async function discoverExistingRemoteDriveFileForAsset(params: {
  candidateFileNames: Array<string | null | undefined>;
  slotKey?: string;
  originalFileName?: string;
  structureHint?: string | null;
  preferredFolderId?: string | null;
  retryOn401?: boolean;
  promptConsent?: boolean;
  checkedFolderStates?: Map<string, DriveRemoteFolderState>;
}): Promise<DiscoveredRemoteDriveFile | null> {
  if (!params.promptConsent && !hasValidDriveToken()) {
    return null;
  }

  const cleanNames = Array.from(
    new Set(
      (params.candidateFileNames || [])
        .map((n) => (n || '').trim())
        .filter((n) => n.length > 0)
    )
  );

  if (cleanNames.length === 0 && !params.slotKey) {
    return null;
  }

  try {
    // Lưu ý Google Drive API v3: `description` KHÔNG phải là trường hợp lệ trong truy vấn `q=`
    // (dùng `description contains` sẽ bị Drive trả HTTP 400 Invalid Value).
    // Thay vào đó dùng các toán tử hợp lệ: `name =`, `name contains`, và `appProperties has`, sau đó lọc chi tiết theo `description` & `appProperties` trong JS.
    const queryClauses = cleanNames.map((n) => `name = '${escapeDriveQueryName(n)}'`);
    const safeSlotPropValue = params.slotKey
      ? clampDriveAppPropertyValue('csSlotKey', params.slotKey)
      : '';
    if (safeSlotPropValue) {
      queryClauses.push(
        `appProperties has { key='csSlotKey' and value='${escapeDriveQueryName(safeSlotPropValue)}' }`
      );
      if (params.slotKey && params.slotKey.length >= 4) {
        queryClauses.push(`name contains '${escapeDriveQueryName(params.slotKey)}'`);
      }
    }
    const filterExpr =
      queryClauses.length === 1 ? queryClauses[0] : `(${queryClauses.join(' or ')})`;
    const q = `mimeType != 'application/vnd.google-apps.folder' and trashed = false and ${filterExpr}`;
    const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      q
    )}&fields=files(id,name,size,mimeType,description,appProperties,parents,trashed,explicitlyTrashed,modifiedTime)&orderBy=modifiedTime desc&pageSize=25`;

    const res = await fetchDriveWithAuth(
      searchUrl,
      undefined,
      params.retryOn401 ?? false,
      10_000
    );
    if (!res.ok) {
      return null;
    }

    const data = (await res.json()) as {
      files?: Array<{
        id?: string;
        name?: string;
        size?: string | number;
        mimeType?: string;
        description?: string;
        appProperties?: Record<string, string>;
        parents?: string[];
        trashed?: boolean;
        explicitlyTrashed?: boolean;
      }>;
    };

    const files = Array.isArray(data.files) ? data.files : [];
    if (files.length === 0) {
      return null;
    }

    const cleanNameSet = new Set(cleanNames);
    const slotToken = params.slotKey ? `Ô: ${params.slotKey}` : '';
    const origNameToken = params.originalFileName
      ? `Tên gốc: ${params.originalFileName}`
      : '';
    const structToken = params.structureHint
      ? `Cấu trúc: ${params.structureHint}`
      : '';

    const matchingCandidates = files.filter((f) => {
      if (!f?.id || f.trashed || f.explicitlyTrashed) return false;
      const isExactStandardizedName = Boolean(
        f.name && cleanNameSet.has(f.name) && f.name !== params.originalFileName
      );
      if (isExactStandardizedName) return true;

      const desc = f.description || '';
      const matchesSlot =
        (slotToken && desc.includes(slotToken)) ||
        Boolean(safeSlotPropValue && f.appProperties?.csSlotKey === safeSlotPropValue);
      if (matchesSlot) {
        if (structToken && desc.includes(structToken)) return true;
        if (origNameToken && desc.includes(origNameToken)) return true;
        if (f.name && cleanNameSet.has(f.name)) return true;
        if (
          params.preferredFolderId &&
          Array.isArray(f.parents) &&
          f.parents.includes(params.preferredFolderId)
        ) {
          return true;
        }
      }

      if (f.name && cleanNameSet.has(f.name)) {
        if (
          params.preferredFolderId &&
          Array.isArray(f.parents) &&
          f.parents.includes(params.preferredFolderId)
        ) {
          return true;
        }
        // Chấp nhận khớp theo tên tệp nếu không có mô tả đối lập với slotKey hiện tại
        if (!slotToken || !desc.includes('Ô: ') || desc.includes(slotToken)) {
          return true;
        }
      }
      return false;
    });

    // Ưu tiên tệp nằm trong đúng preferredFolderId hoặc khớp tên chuẩn hóa đầu tiên
    matchingCandidates.sort((a, b) => {
      const aPref =
        params.preferredFolderId &&
        Array.isArray(a.parents) &&
        a.parents.includes(params.preferredFolderId)
          ? 1
          : 0;
      const bPref =
        params.preferredFolderId &&
        Array.isArray(b.parents) &&
        b.parents.includes(params.preferredFolderId)
          ? 1
          : 0;
      if (bPref !== aPref) return bPref - aPref;

      const aPrimaryName = a.name && a.name === cleanNames[0] ? 1 : 0;
      const bPrimaryName = b.name && b.name === cleanNames[0] ? 1 : 0;
      return bPrimaryName - aPrimaryName;
    });

    for (const candidate of matchingCandidates) {
      if (!candidate.id) continue;
      const parents = Array.isArray(candidate.parents)
        ? candidate.parents.filter((p): p is string => Boolean(p && p.trim()))
        : [];
      let parentDeleted = false;
      for (const parentId of parents) {
        let folderState = params.checkedFolderStates?.get(parentId);
        if (!folderState) {
          folderState = await verifyDriveFolderStillAliveRemote(parentId, {
            retryOn401: params.retryOn401,
            promptConsent: params.promptConsent,
            checkedFolderStates: params.checkedFolderStates
          });
          params.checkedFolderStates?.set(parentId, folderState);
        }
        if (folderState === 'deleted') {
          parentDeleted = true;
          break;
        }
      }
      if (parentDeleted) {
        continue;
      }

      return {
        driveFileId: candidate.id,
        name: candidate.name || cleanNames[0] || params.originalFileName || 'drive_asset',
        sizeBytes:
          candidate.size !== undefined ? Number(candidate.size) || undefined : undefined,
        mimeType: candidate.mimeType,
        folderId: parents[0] || params.preferredFolderId || null
      };
    }

    return null;
  } catch {
    return null;
  }
}

async function getOrCreateSingleFolder(
  folderName: string,
  parentId?: string,
  metadata?: Pick<DriveSubfolderMetadata, 'description' | 'appProperties'>
): Promise<string> {
  ensureFolderCacheLoaded();
  const lockKey = `${parentId || 'root'}::${folderName}`;

  const inFlight = folderCreationLocks.get(lockKey);
  if (inFlight) {
    return inFlight;
  }

  const cachedId = folderIdMemoryCache.get(lockKey);
  if (cachedId && verifiedSessionFolderIds.has(cachedId)) {
    return cachedId;
  }

  const task = (async () => {
    try {
      const existingCached = folderIdMemoryCache.get(lockKey);
      if (existingCached) {
        const stillValid = await verifyCachedFolderExistsOnDrive(existingCached, parentId);
        if (stillValid) {
          return existingCached;
        }
        invalidateCachedFolderId(existingCached);
      }

      const targetRole = metadata?.appProperties?.folderRole;
      const targetFileTypeKey = metadata?.appProperties?.fileTypeKey;
      const targetDateFolderName =
        metadata?.appProperties?.dateFolder || metadata?.appProperties?.dateFolderName;
      const roleSemanticKey =
        parentId && (targetFileTypeKey || targetRole === 'date')
          ? `${parentId}::role::${targetFileTypeKey || targetDateFolderName || stripDriveMetadataPrefixes(folderName)}`
          : null;

      if (roleSemanticKey) {
        const cachedRoleFolder = sessionRoleFolderCache.get(roleSemanticKey);
        if (cachedRoleFolder && verifiedSessionFolderIds.has(cachedRoleFolder.id)) {
          if (cachedRoleFolder.name !== folderName || metadata?.appProperties) {
            void fetchDriveWithAuth(
              `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(cachedRoleFolder.id)}`,
              {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  name: folderName,
                  ...(metadata?.description ? { description: metadata.description } : {}),
                  ...(metadata?.appProperties ? { appProperties: metadata.appProperties } : {})
                })
              },
              false,
              10_000
            ).catch(() => undefined);
          }
          sessionRoleFolderCache.set(roleSemanticKey, { id: cachedRoleFolder.id, name: folderName });
          folderIdMemoryCache.set(lockKey, cachedRoleFolder.id);
          persistFolderCacheToStorage();
          return cachedRoleFolder.id;
        }
      }

      const safeName = escapeDriveQueryName(folderName);
      const parentClause = parentId
        ? ` and '${parentId}' in parents`
        : ` and 'root' in parents`;
      const q = `mimeType = 'application/vnd.google-apps.folder' and name = '${safeName}' and trashed = false${parentClause}`;
      const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        q
      )}&fields=files(id,name,appProperties)&pageSize=5`;

      const listRes = await fetchDriveWithAuth(searchUrl);
      if (listRes.ok) {
        const data = (await listRes.json()) as {
          files?: Array<{ id: string; name: string; appProperties?: Record<string, string> }>;
        };
        if (data.files && data.files.length > 0 && data.files[0].id) {
          const foundId = data.files[0].id;
          folderIdMemoryCache.set(lockKey, foundId);
          verifiedSessionFolderIds.add(foundId);
          if (roleSemanticKey) {
            sessionRoleFolderCache.set(roleSemanticKey, { id: foundId, name: folderName });
          }
          persistFolderCacheToStorage();
          return foundId;
        }
      }

      // Chống tạo trùng thư mục khi đổi tiền tố trạng thái (01_Idea -> 02_Draft -> 03_Final)
      // hoặc bật/tắt tiền tố metadata: dò các thư mục con trong cùng parentId khớp vai trò (fileTypeKey / dateFolderName).
      // Bỏ qua truy vấn Drive nếu parentId vừa mới tạo tinh trong phiên hiện tại (mọi thư mục con đã được theo dõi trong sessionRoleFolderCache).
      if (parentId && (targetFileTypeKey || targetRole === 'date') && !newlyCreatedSessionFolderIds.has(parentId)) {
        const siblingQ = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and '${parentId}' in parents`;
        const siblingRes = await fetchDriveWithAuth(
          `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
            siblingQ
          )}&fields=files(id,name,appProperties)&pageSize=40`,
          undefined,
          false,
          10_000
        );
        if (siblingRes.ok) {
          const sibData = (await siblingRes.json()) as {
            files?: Array<{ id?: string; name?: string; appProperties?: Record<string, string> }>;
          };
          const strippedTarget = stripDriveMetadataPrefixes(folderName);
          const matchedSibling = (sibData.files || []).find((f) => {
            if (!f?.id) return false;
            if (targetFileTypeKey && f.appProperties?.fileTypeKey === targetFileTypeKey) {
              return true;
            }
            if (
              targetRole === 'date' &&
              targetDateFolderName &&
              (f.appProperties?.dateFolder === targetDateFolderName ||
                f.appProperties?.dateFolderName === targetDateFolderName)
            ) {
              return true;
            }
            if (f.name && stripDriveMetadataPrefixes(f.name) === strippedTarget) {
              return true;
            }
            return false;
          });

          if (matchedSibling?.id) {
            const reuseId = matchedSibling.id;
            // Cập nhật tên & metadata cho thư mục hiện có thay vì tạo thư mục trùng
            if (matchedSibling.name !== folderName || metadata?.appProperties) {
              void fetchDriveWithAuth(
                `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(reuseId)}`,
                {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    name: folderName,
                    ...(metadata?.description ? { description: metadata.description } : {}),
                    ...(metadata?.appProperties ? { appProperties: metadata.appProperties } : {})
                  })
                },
                false,
                10_000
              ).catch(() => undefined);
            }
            folderIdMemoryCache.set(lockKey, reuseId);
            verifiedSessionFolderIds.add(reuseId);
            if (roleSemanticKey) {
              sessionRoleFolderCache.set(roleSemanticKey, { id: reuseId, name: folderName });
            }
            persistFolderCacheToStorage();
            return reuseId;
          }
        }
      }

      const createRes = await fetchDriveWithAuth('https://www.googleapis.com/drive/v3/files', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          name: folderName,
          mimeType: 'application/vnd.google-apps.folder',
          ...(parentId ? { parents: [parentId] } : {}),
          ...(metadata?.description ? { description: metadata.description } : {}),
          ...(metadata?.appProperties ? { appProperties: metadata.appProperties } : {})
        })
      });

      if (!createRes.ok) {
        const errText = await createRes.text();
        throw new Error(`Không thể tạo thư mục Google Drive "${folderName}": ${errText}`);
      }

      const created = (await createRes.json()) as { id: string };
      folderIdMemoryCache.set(lockKey, created.id);
      verifiedSessionFolderIds.add(created.id);
      newlyCreatedSessionFolderIds.add(created.id);
      if (roleSemanticKey) {
        sessionRoleFolderCache.set(roleSemanticKey, { id: created.id, name: folderName });
      }
      persistFolderCacheToStorage();
      return created.id;
    } finally {
      folderCreationLocks.delete(lockKey);
    }
  })();

  folderCreationLocks.set(lockKey, task);
  return task;
}

/**
 * Cập nhật nhãn siêu dữ liệu (`description`, `appProperties`) và/hoặc đổi tên tiền tố trạng thái
 * (`01_Idea` -> `02_Draft` -> `03_Final`) cho một thư mục đã tồn tại trên Google Drive.
 */
export async function updateDriveFolderStatusMetadata(params: {
  folderId: string;
  newFolderName?: string;
  contentStatus: string;
  channelId: string;
  channelFolderName: string;
  dateFolderName: string;
  folderRole?: 'channel' | 'date' | 'status' | 'file_type';
  fileTypeKey?: DriveFileTypeFolderKey;
}): Promise<{ id: string; name?: string; statusPrefix: DriveContentStatusPrefix }> {
  const builtMeta = buildDriveSubfolderMetadata({
    folderName: params.newFolderName || params.dateFolderName,
    folderRole: params.folderRole || 'date',
    channelId: params.channelId,
    channelFolderName: params.channelFolderName,
    dateFolderName: params.dateFolderName,
    contentStatus: params.contentStatus,
    fileTypeKey: params.fileTypeKey
  });

  const patchBody: Record<string, unknown> = {
    description: builtMeta.description,
    appProperties: builtMeta.appProperties
  };
  if (params.newFolderName) {
    patchBody.name = params.newFolderName;
  }

  const res = await fetchDriveWithAuth(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(params.folderId)}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(patchBody)
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(
      `Không thể cập nhật nhãn metadata cho thư mục Google Drive "${params.folderId}": ${errText}`
    );
  }

  const data = (await res.json()) as { id?: string; name?: string };
  return {
    id: data.id || params.folderId,
    name: data.name || params.newFolderName,
    statusPrefix: builtMeta.statusPrefix
  };
}

export interface ResolvedDriveFolderHierarchy {
  rootFolderId: string;
  channelFolderId: string;
  dateFolderId: string;
  dayFolderId: string;
  typeFolderId: string;
  channelFolderName: string;
  dateFolderName: string;
  dayFolderName: string;
  typeFolderKey: DriveFileTypeFolderKey;
  enableMetadataPrefix: boolean;
  statusPrefix: DriveContentStatusPrefix;
  prefixedDateFolderName: string;
  prefixedTypeFolderName: string;
  folderMetadata: DriveSubfolderMetadata;
  /** Đường dẫn chuẩn 3 tầng: `Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp` */
  structurePath: string;
  /** Đường dẫn đầy đủ tính từ thư mục gốc: `Channel Studio Assets / Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp` */
  relativeFolderPath: string;
}

/**
 * Tự động kiểm tra sự tồn tại và tạo cấu trúc thư mục trên Google Drive theo chuẩn
 * `getDriveFolderStructure(channelId, date)` -> `Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp`
 * kèm tự động gán nhãn metadata (`01_Idea`, `02_Draft`, `03_Final`) trước khi tải tệp lên.
 */
export async function ensureDriveFolderStructure(params: {
  channelId: string;
  date?: Date | string | number | null;
  channelName?: string;
  fileType?: MediaAssetKind | DriveFileTypeFolderKey | 'images' | 'audio' | 'videos' | string;
  day?: number;
  topic?: string;
  contentStatus?: string | null;
  useStatusPrefixInFolderName?: boolean;
  enableMetadataPrefix?: boolean;
}): Promise<ResolvedDriveFolderHierarchy> {
  const structure = getDriveFolderStructure(params.channelId, params.date, {
    channelName: params.channelName,
    fileType: params.fileType,
    day: params.day,
    topic: params.topic,
    contentStatus: params.contentStatus,
    useStatusPrefixInFolderName: params.useStatusPrefixInFolderName,
    enableMetadataPrefix: params.enableMetadataPrefix
  });

  const rootFolderId = await getOrCreateSingleFolder(ROOT_STUDIO_FOLDER_NAME);
  const channelFolderId = await getOrCreateSingleFolder(
    structure.channelFolderName,
    rootFolderId,
    structure.channelFolderMetadata
  );
  const dateFolderId = await getOrCreateSingleFolder(
    structure.dateFolderName,
    channelFolderId,
    structure.dateFolderMetadata
  );
  const targetTypeFolderName = !structure.enableMetadataPrefix
    ? structure.prefixedTypeFolderName
    : params.useStatusPrefixInFolderName
      ? structure.prefixedTypeFolderName
      : structure.typeFolderKey;
  const typeFolderId = await getOrCreateSingleFolder(
    targetTypeFolderName,
    dateFolderId,
    structure.folderMetadata
  );

  return {
    rootFolderId,
    channelFolderId,
    dateFolderId,
    dayFolderId: dateFolderId,
    typeFolderId,
    channelFolderName: structure.channelFolderName,
    dateFolderName: structure.dateFolderName,
    dayFolderName: structure.dateFolderName,
    typeFolderKey: structure.typeFolderKey,
    enableMetadataPrefix: structure.enableMetadataPrefix,
    statusPrefix: structure.statusPrefix,
    prefixedDateFolderName: structure.prefixedDateFolderName,
    prefixedTypeFolderName: structure.prefixedTypeFolderName,
    folderMetadata: structure.folderMetadata,
    structurePath: structure.structurePath,
    relativeFolderPath: structure.fullDrivePath
  };
}

/**
 * Tạo và trả về đầy đủ ID của cấu trúc thư mục trên Google Drive dựa trên `getDriveFolderStructure`:
 * Tầng 0: `Channel Studio Assets`
 * Tầng 1 (Dự án Kênh): `Tên_Dự_Án_Kênh`
 * Tầng 2 (Ngày): `YYYY-MM-DD`
 * Tầng 3 (Loại tệp): `01_Hinh_Anh` | `02_Video_Canh_Quay` | `03_Am_Thanh` | `04_Phu_De_Va_Ban_Dung`
 */
export async function ensureChannelItemDriveFolderHierarchy(params: {
  channelId?: string;
  channelName: string;
  date?: Date | string | number | null;
  day: number;
  topic: string;
  kindOrSubfolder?: MediaAssetKind | 'images' | 'audio' | 'videos' | DriveFileTypeFolderKey | string;
  contentStatus?: string | null;
  useStatusPrefixInFolderName?: boolean;
  enableMetadataPrefix?: boolean;
}): Promise<ResolvedDriveFolderHierarchy> {
  return ensureDriveFolderStructure({
    channelId: params.channelId || params.channelName,
    channelName: params.channelName,
    date: params.date,
    day: params.day,
    topic: params.topic,
    fileType: params.kindOrSubfolder || 'image',
    contentStatus: params.contentStatus,
    useStatusPrefixInFolderName: params.useStatusPrefixInFolderName,
    enableMetadataPrefix: params.enableMetadataPrefix
  });
}

/**
 * Khởi tạo trước (Pre-warm) cây thư mục `Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp`
 * kèm metadata trạng thái (`01_Idea`, `02_Draft`, `03_Final`)
 * giúp việc đồng bộ hàng loạt không phải truy vấn lặp lại các thư mục cha.
 */
export async function prewarmChannelDayDriveFolders(params: {
  channelId?: string;
  channelName: string;
  date?: Date | string | number | null;
  day: number;
  topic: string;
  kinds?: MediaAssetKind[];
  typeFolderKeys?: DriveFileTypeFolderKey[];
  assetDescriptors?: Array<{
    kind: MediaAssetKind;
    slotKey?: string;
    driveTypeFolderName?: DriveFileTypeFolderKey;
  }>;
  contentStatus?: string | null;
  useStatusPrefixInFolderName?: boolean;
  enableMetadataPrefix?: boolean;
}): Promise<{
  rootFolderId: string;
  channelFolderId: string;
  dateFolderId: string;
  dayFolderId: string;
  typeFolderIds: Partial<Record<DriveFileTypeFolderKey, string>>;
  structure: DriveFolderStructure;
}> {
  const structure = getDriveFolderStructure(
    params.channelId || params.channelName,
    params.date,
    {
      channelName: params.channelName,
      day: params.day,
      topic: params.topic,
      contentStatus: params.contentStatus,
      useStatusPrefixInFolderName: params.useStatusPrefixInFolderName,
      enableMetadataPrefix: params.enableMetadataPrefix
    }
  );
  const rootFolderId = await getOrCreateSingleFolder(ROOT_STUDIO_FOLDER_NAME);
  const channelFolderId = await getOrCreateSingleFolder(
    structure.channelFolderName,
    rootFolderId,
    structure.channelFolderMetadata
  );
  const dateFolderId = await getOrCreateSingleFolder(
    structure.dateFolderName,
    channelFolderId,
    structure.dateFolderMetadata
  );

  const resolvedKeysFromDescriptors = (params.assetDescriptors || []).map(
    (d) => d.driveTypeFolderName || resolveDriveFileTypeFolder(d.kind, d.slotKey).key
  );
  const resolvedKeysFromExplicit = params.typeFolderKeys || [];
  const resolvedKeysFromKinds = (params.kinds || []).map((k) => resolveDriveFileTypeFolder(k).key);

  const combinedTypeKeys = [
    ...resolvedKeysFromExplicit,
    ...resolvedKeysFromDescriptors,
    ...resolvedKeysFromKinds
  ];

  const targetTypeKeys = Array.from(
    new Set(
      combinedTypeKeys.length > 0
        ? combinedTypeKeys
        : ([
            '01_Hinh_Anh',
            '02_Video_Canh_Quay',
            '03_Am_Thanh',
            '04_Phu_De_Va_Ban_Dung'
          ] as DriveFileTypeFolderKey[])
    )
  );

  const typeFolderIds: Partial<Record<DriveFileTypeFolderKey, string>> = {};
  for (const typeKey of targetTypeKeys) {
    const typeEntry = structure.byFileType[typeKey];
    const targetTypeFolderName = !structure.enableMetadataPrefix
      ? typeEntry?.prefixedTypeFolderName || stripDriveMetadataPrefixes(typeKey)
      : params.useStatusPrefixInFolderName
        ? typeEntry?.prefixedTypeFolderName || typeKey
        : typeKey;
    const id = await getOrCreateSingleFolder(
      targetTypeFolderName,
      dateFolderId,
      typeEntry?.folderMetadata
    );
    typeFolderIds[typeKey] = id;
  }

  return {
    rootFolderId,
    channelFolderId,
    dateFolderId,
    dayFolderId: dateFolderId,
    typeFolderIds,
    structure
  };
}

/**
 * Tạo cấu trúc thư mục chuẩn trên Google Drive cá nhân (2TB Google AI Pro):
 * `Channel Studio Assets / Tên_Dự_Án_Kênh / YYYY-MM-DD / (01_Hinh_Anh | 02_Video_Canh_Quay | 03_Am_Thanh | 04_Phu_De_Va_Ban_Dung)`
 */
export async function ensureChannelItemDriveFolder(params: {
  channelId?: string;
  channelName: string;
  date?: Date | string | number | null;
  day: number;
  topic: string;
  subfolder?:
    | 'images'
    | 'audio'
    | 'videos'
    | MediaAssetKind
    | DriveFileTypeFolderKey;
}): Promise<string> {
  if (!params.subfolder) {
    const structure = getDriveFolderStructure(
      params.channelId || params.channelName,
      params.date,
      {
        channelName: params.channelName,
        day: params.day,
        topic: params.topic
      }
    );
    const rootFolderId = await getOrCreateSingleFolder(ROOT_STUDIO_FOLDER_NAME);
    const channelFolderId = await getOrCreateSingleFolder(
      structure.channelFolderName,
      rootFolderId
    );
    return getOrCreateSingleFolder(structure.dateFolderName, channelFolderId);
  }
  const hierarchy = await ensureChannelItemDriveFolderHierarchy({
    channelId: params.channelId,
    channelName: params.channelName,
    date: params.date,
    day: params.day,
    topic: params.topic,
    kindOrSubfolder: params.subfolder
  });
  return hierarchy.typeFolderId;
}

/**
 * Tìm các tệp chưa bị xóa (`trashed = false`) đã tồn tại sẵn trong thư mục đích trên Google Drive
 * khớp với `fileName` hoặc cùng `slotKey` (`Ô: <slotKey>`) để ghi đè trực tiếp (`PATCH`), tránh tạo thêm bản trùng lặp.
 */
async function findExistingSlotFilesInDriveFolder(params: {
  folderId: string;
  fileName: string;
  slotKey?: string;
}): Promise<Array<{ id: string; name: string; parentId: string }>> {
  if (!params.folderId) return [];
  try {
    const q = `'${params.folderId}' in parents and mimeType != 'application/vnd.google-apps.folder' and trashed = false`;
    const listUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
      q
    )}&fields=files(id,name,description,appProperties,parents,modifiedTime)&orderBy=modifiedTime desc&pageSize=30`;
    const res = await fetchDriveWithAuth(listUrl, undefined, false, 12_000);
    if (!res.ok) return [];
    const data = (await res.json()) as {
      files?: Array<{
        id?: string;
        name?: string;
        description?: string;
        appProperties?: Record<string, string>;
        parents?: string[];
      }>;
    };
    const candidates = Array.isArray(data.files) ? data.files : [];
    const slotMarker = params.slotKey ? `Ô: ${params.slotKey}` : '';
    const safeSlotPropValue = params.slotKey
      ? clampDriveAppPropertyValue('csSlotKey', params.slotKey)
      : '';
    const slotRegex = params.slotKey
      ? new RegExp(`Ô:\\s*${params.slotKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s|$|·)`)
      : null;

    const matched = candidates.filter((f) => {
      if (!f?.id) return false;
      if (f.name && f.name === params.fileName) return true;
      if (safeSlotPropValue && f.appProperties?.csSlotKey === safeSlotPropValue) return true;
      if (slotMarker && f.description && slotRegex && slotRegex.test(f.description)) return true;
      return false;
    });

    // Ưu tiên tệp trùng đúng tên file lên đầu, sau đó tới các bản cùng slotKey
    matched.sort((a, b) => {
      const aExact = a.name === params.fileName ? 1 : 0;
      const bExact = b.name === params.fileName ? 1 : 0;
      return bExact - aExact;
    });

    return matched
      .filter((m): m is { id: string; name?: string; parents?: string[] } => Boolean(m.id))
      .map((m) => ({
        id: m.id,
        name: m.name || params.fileName,
        parentId: (Array.isArray(m.parents) && m.parents[0]) || params.folderId
      }));
  } catch {
    return [];
  }
}

/**
 * Tải tệp Media lên Google Drive:
 * - Tự động kiểm tra sự tồn tại / khởi tạo thư mục theo `getDriveFolderStructure(channelId, date)`
 *   (`Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp`) nếu chưa truyền `folderId` hoặc khi thư mục đích bị xóa trên Drive (404).
 * - Tệp <= 4MB: dùng `uploadType=multipart`
 * - Tệp > 4MB: dùng `uploadType=resumable`
 * - Nếu đã có `replaceExistingFileId` hoặc tìm thấy tệp cùng tên / cùng `slotKey` trong thư mục đích:
 *   **Ghi đè trực tiếp (`PATCH`)** lên đúng tệp cũ (cập nhật nội dung, tên tệp và metadata, giữ Drive gọn 1 tệp duy nhất,
 *   chỉ fallback sang `POST` nếu tệp cũ đã bị xóa hẳn trên Drive).
 */
export async function uploadBlobToGoogleDrive(params: {
  blob: Blob;
  fileName: string;
  mimeType: string;
  folderId?: string;
  channelId?: string;
  channelName?: string;
  date?: Date | string | number | null;
  day?: number;
  topic?: string;
  fileType?: MediaAssetKind | DriveFileTypeFolderKey | 'images' | 'audio' | 'videos' | string;
  contentStatus?: string | null;
  description?: string;
  slotKey?: string;
  replaceExistingFileId?: string | null;
  replaceExistingParentFolderId?: string | null;
  additionalCleanupFileIds?: string[];
}): Promise<{
  driveFileId: string;
  name: string;
  sizeBytes: number;
  mimeType: string;
  folderId: string;
  channelFolderId?: string;
  dayFolderId?: string;
  structurePath?: string;
  relativeFolderPath?: string;
}> {
  const { blob, fileName, mimeType, description } = params;
  const safeMimeType = sanitizeDriveUploadMimeType(mimeType, blob?.type);
  const MULTIPART_LIMIT_BYTES = 4.5 * 1024 * 1024;
  const fileAppProperties: Record<string, string> = {
    studioApp: 'ChannelStudio'
  };
  if (params.slotKey) {
    fileAppProperties.csSlotKey = clampDriveAppPropertyValue('csSlotKey', params.slotKey);
  }
  if (params.channelId) {
    fileAppProperties.csChannelId = clampDriveAppPropertyValue('csChannelId', params.channelId);
  }

  let resolvedHierarchy: ResolvedDriveFolderHierarchy | null = null;
  let targetFolderId = params.folderId || '';

  if (targetFolderId && !verifiedSessionFolderIds.has(targetFolderId)) {
    const exists = await verifyCachedFolderExistsOnDrive(targetFolderId);
    if (!exists) {
      invalidateCachedFolderId(targetFolderId);
      targetFolderId = '';
    }
  }

  if (!targetFolderId) {
    resolvedHierarchy = await ensureDriveFolderStructure({
      channelId: params.channelId || params.channelName || 'Du_An_Kenh_Mac_Dinh',
      channelName: params.channelName,
      date: params.date,
      day: params.day,
      topic: params.topic,
      fileType: resolveDriveFileTypeFolder(
        params.fileType || safeMimeType || fileName,
        params.slotKey
      ).key,
      contentStatus: params.contentStatus
    });
    targetFolderId = resolvedHierarchy.typeFolderId;
  }

  let effectiveReplaceFileId = params.replaceExistingFileId || null;
  let effectiveReplaceParentFolderId = params.replaceExistingParentFolderId || null;
  const extraDuplicateFileIds = new Set<string>(
    (params.additionalCleanupFileIds || []).filter((id) => Boolean(id && id !== effectiveReplaceFileId))
  );

  // Nếu local chưa giữ ID file cũ nhưng thư mục đích đã tồn tại trước đó, dò nhanh trong thư mục đích
  // xem có tệp cùng tên hoặc cùng slotKey hay không để ghi đè sạch sẽ thay vì tạo tệp trùng lặp.
  if (!effectiveReplaceFileId && targetFolderId && !newlyCreatedSessionFolderIds.has(targetFolderId)) {
    const existingMatches = await findExistingSlotFilesInDriveFolder({
      folderId: targetFolderId,
      fileName,
      slotKey: params.slotKey
    });
    if (existingMatches.length > 0) {
      effectiveReplaceFileId = existingMatches[0].id;
      effectiveReplaceParentFolderId = existingMatches[0].parentId || targetFolderId;
      for (const extra of existingMatches.slice(1)) {
        if (extra.id !== effectiveReplaceFileId) {
          extraDuplicateFileIds.add(extra.id);
        }
      }
    }
  }

  const sendUploadRequest = async (opts: {
    mode: 'create' | 'overwrite';
    activeFolderId: string;
    existingFileId?: string;
    previousParentFolderId?: string | null;
  }): Promise<{
    driveFileId: string;
    name: string;
    sizeBytes: number;
    mimeType: string;
    trashed?: boolean;
  }> => {
    const isOverwrite = opts.mode === 'overwrite' && Boolean(opts.existingFileId);
    const method: 'POST' | 'PATCH' = isOverwrite ? 'PATCH' : 'POST';

    // Lưu ý Google Drive v3 API: PATCH không được phép chứa `parents` trong JSON body;
    // nếu chuyển thư mục cha cần dùng query `addParents` & `removeParents`.
    const metadata = isOverwrite
      ? {
          name: fileName,
          mimeType: safeMimeType,
          appProperties: fileAppProperties,
          ...(description ? { description: description.slice(0, 1000) } : {})
        }
      : {
          name: fileName,
          mimeType: safeMimeType,
          parents: [opts.activeFolderId],
          appProperties: fileAppProperties,
          ...(description ? { description: description.slice(0, 1000) } : {})
        };

    const parentMoveParams =
      isOverwrite &&
      opts.previousParentFolderId &&
      opts.previousParentFolderId !== opts.activeFolderId
        ? `&addParents=${encodeURIComponent(opts.activeFolderId)}&removeParents=${encodeURIComponent(
            opts.previousParentFolderId
          )}`
        : '';

    const baseUploadEndpoint = isOverwrite
      ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
          opts.existingFileId!
        )}`
      : 'https://www.googleapis.com/upload/drive/v3/files';

    if (blob.size <= MULTIPART_LIMIT_BYTES) {
      const boundary = `-------channelstudio_${Date.now().toString(36)}`;
      const metaPart =
        `--${boundary}\r\n` +
        `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
        `${JSON.stringify(metadata)}\r\n` +
        `--${boundary}\r\n` +
        `Content-Type: ${safeMimeType}\r\n\r\n`;
      const closeDelimiter = `\r\n--${boundary}--`;

      const multipartBody = new Blob([metaPart, blob, closeDelimiter], {
        type: `multipart/related; boundary=${boundary}`
      });

      const res = await fetchDriveWithAuth(
        `${baseUploadEndpoint}?uploadType=multipart&fields=id,name,size,mimeType,trashed${parentMoveParams}`,
        {
          method,
          headers: {
            'Content-Type': `multipart/related; boundary=${boundary}`
          },
          body: multipartBody
        },
        true,
        DRIVE_UPLOAD_TIMEOUT_MS
      );

      if (!res.ok) {
        const errText = await res.text();
        const err = new Error(
          `Tải tệp lên Google Drive thất bại (${res.status}): ${errText}`
        ) as Error & { status?: number };
        err.status = res.status;
        throw err;
      }

      const data = (await res.json()) as {
        id: string;
        name: string;
        size?: string;
        mimeType?: string;
        trashed?: boolean;
      };
      return {
        driveFileId: data.id || opts.existingFileId || '',
        name: data.name || fileName,
        sizeBytes: Number(data.size) || blob.size,
        mimeType: data.mimeType || safeMimeType,
        trashed: Boolean(data.trashed)
      };
    }

    // Resumable upload cho tệp > 4.5MB (hỗ trợ cả tạo mới POST và ghi đè trực tiếp PATCH)
    const initRes = await fetchDriveWithAuth(
      `${baseUploadEndpoint}?uploadType=resumable&fields=id,name,size,mimeType,trashed${parentMoveParams}`,
      {
        method,
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': safeMimeType,
          'X-Upload-Content-Length': String(blob.size)
        },
        body: JSON.stringify(metadata)
      },
      true,
      DRIVE_API_TIMEOUT_MS
    );

    if (!initRes.ok) {
      const errText = await initRes.text();
      const err = new Error(
        `Khởi tạo tải lên Resumable thất bại (${initRes.status}): ${errText}`
      ) as Error & { status?: number };
      err.status = initRes.status;
      throw err;
    }

    const uploadUrl = initRes.headers.get('Location');
    if (!uploadUrl) {
      throw new Error('Google Drive không trả về URL phiên tải lên Resumable.');
    }

    const putRes = await fetchWithTimeout(
      uploadUrl,
      {
        method: 'PUT',
        headers: {
          'Content-Type': safeMimeType
        },
        body: blob
      },
      DRIVE_UPLOAD_TIMEOUT_MS
    );

    if (!putRes.ok) {
      const errText = await putRes.text();
      const err = new Error(
        `Gửi nội dung Resumable lên Google Drive thất bại (${putRes.status}): ${errText}`
      ) as Error & { status?: number };
      err.status = putRes.status;
      throw err;
    }

    const uploaded = (await putRes.json()) as {
      id: string;
      name: string;
      size?: string;
      mimeType?: string;
      trashed?: boolean;
    };
    return {
      driveFileId: uploaded.id || opts.existingFileId || '',
      name: uploaded.name || fileName,
      sizeBytes: Number(uploaded.size) || blob.size,
      mimeType: uploaded.mimeType || safeMimeType,
      trashed: Boolean(uploaded.trashed)
    };
  };

  let uploadedResult: {
    driveFileId: string;
    name: string;
    sizeBytes: number;
    mimeType: string;
    trashed?: boolean;
  } | null = null;

  if (effectiveReplaceFileId) {
    try {
      const overwritten = await sendUploadRequest({
        mode: 'overwrite',
        activeFolderId: targetFolderId,
        existingFileId: effectiveReplaceFileId,
        previousParentFolderId: effectiveReplaceParentFolderId
      });
      if (!overwritten.trashed && overwritten.driveFileId) {
        uploadedResult = overwritten;
      }
    } catch (err) {
      const status = (err as { status?: number })?.status;
      // Nếu PATCH có addParents/removeParents bị 400 (do previousParentFolderId cũ đã đổi trên Drive),
      // thử ghi đè trực tiếp không kèm parentMoveParams trước khi fallback sang tạo tệp mới để tránh tạo bản trùng.
      if (
        status === 400 &&
        effectiveReplaceParentFolderId &&
        effectiveReplaceParentFolderId !== targetFolderId
      ) {
        try {
          const retriedOverwrite = await sendUploadRequest({
            mode: 'overwrite',
            activeFolderId: targetFolderId,
            existingFileId: effectiveReplaceFileId,
            previousParentFolderId: null
          });
          if (!retriedOverwrite.trashed && retriedOverwrite.driveFileId) {
            uploadedResult = retriedOverwrite;
          }
        } catch (retryErr) {
          const retryStatus = (retryErr as { status?: number })?.status;
          if (retryStatus !== 404 && retryStatus !== 403 && retryStatus !== 400) {
            throw retryErr;
          }
        }
      } else if (status !== 404 && status !== 403 && status !== 400) {
        throw err;
      }
    }
  }

  if (!uploadedResult) {
    try {
      uploadedResult = await sendUploadRequest({
        mode: 'create',
        activeFolderId: targetFolderId
      });
    } catch (err) {
      const status = (err as { status?: number })?.status;
      // Nếu thư mục cũ trong cache đã bị xóa trên Google Drive (404 / 403), xóa cache toàn bộ và tái tạo cấu trúc thư mục chuẩn trước khi thử lại
      if ((status === 404 || status === 403) && (params.channelId || params.channelName)) {
        invalidateCachedFolderId(targetFolderId);
        verifiedSessionFolderIds.clear();
        resolvedHierarchy = await ensureDriveFolderStructure({
          channelId: params.channelId || params.channelName || 'Du_An_Kenh_Mac_Dinh',
          channelName: params.channelName,
          date: params.date,
          day: params.day,
          topic: params.topic,
          fileType: resolveDriveFileTypeFolder(
            params.fileType || mimeType || fileName,
            params.slotKey
          ).key,
          contentStatus: params.contentStatus
        });
        targetFolderId = resolvedHierarchy.typeFolderId;
        uploadedResult = await sendUploadRequest({
          mode: 'create',
          activeFolderId: targetFolderId
        });
      } else {
        throw err;
      }
    }
  }

  newlyCreatedSessionFolderIds.delete(targetFolderId);

  // Chỉ dọn các bản trùng lặp dư thừa khác nếu thực sự tạo file mới khác ID hoặc có bản trùng từ trước
  if (
    effectiveReplaceFileId &&
    uploadedResult.driveFileId !== effectiveReplaceFileId
  ) {
    extraDuplicateFileIds.add(effectiveReplaceFileId);
  }

  if (hasValidDriveToken() && extraDuplicateFileIds.size > 0) {
    for (const dupId of extraDuplicateFileIds) {
      if (dupId && dupId !== uploadedResult.driveFileId) {
        void moveDriveFileToTrash(dupId, { retryOn401: false }).catch(() => undefined);
      }
    }
  }

  return {
    driveFileId: uploadedResult.driveFileId,
    name: uploadedResult.name,
    sizeBytes: uploadedResult.sizeBytes,
    mimeType: uploadedResult.mimeType,
    folderId: targetFolderId,
    channelFolderId: resolvedHierarchy?.channelFolderId,
    dayFolderId: resolvedHierarchy?.dayFolderId,
    structurePath: resolvedHierarchy?.structurePath,
    relativeFolderPath: resolvedHierarchy?.relativeFolderPath
  };
}

/**
 * Tải luồng nhị phân từ Google Drive (`alt=media`) kèm Bearer token và chuyển thành `Blob URL`
 * để phát trong `<img src>`, `<audio src>`, `<video src>` mà không cần mở quyền công khai (`anyone`).
 */
export async function loadDriveFileAsBlobUrl(driveFileId: string): Promise<string> {
  const cached = mediaBlobUrlCache.get(driveFileId);
  if (cached) return cached;

  const res = await fetchDriveWithAuth(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?alt=media`
  );
  if (!res.ok) {
    const err = new Error(
      `Không thể tải luồng tệp từ Google Drive (${res.status}).`
    ) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  mediaBlobUrlCache.set(driveFileId, objectUrl);
  return objectUrl;
}

export function rememberLocalBlobUrlForDriveFile(
  driveFileId: string,
  blob: Blob,
  options?: { forceReplace?: boolean }
): string {
  const existing = mediaBlobUrlCache.get(driveFileId);
  if (existing) {
    if (!options?.forceReplace) {
      return existing;
    }
    try {
      URL.revokeObjectURL(existing);
    } catch {
      // ignore
    }
    mediaBlobUrlCache.delete(driveFileId);
  }
  const url = URL.createObjectURL(blob);
  mediaBlobUrlCache.set(driveFileId, url);
  return url;
}

export function revokeDriveFileBlobCache(driveFileId: string): void {
  if (!driveFileId) return;
  const cachedUrl = mediaBlobUrlCache.get(driveFileId);
  if (cachedUrl) {
    try {
      URL.revokeObjectURL(cachedUrl);
    } catch {
      // ignore
    }
    mediaBlobUrlCache.delete(driveFileId);
  }
}

/**
 * Chuyển tệp trên Google Drive vào thùng rác (`trashed: true`)
 */
export async function moveDriveFileToTrash(
  driveFileId: string,
  options?: { retryOn401?: boolean }
): Promise<void> {
  const res = await fetchDriveWithAuth(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ trashed: true })
    },
    options?.retryOn401 ?? true
  );
  if (!res.ok && res.status !== 404) {
    const errText = await res.text();
    throw new Error(`Không thể chuyển tệp trên Google Drive vào thùng rác (${res.status}): ${errText}`);
  }
  revokeDriveFileBlobCache(driveFileId);
}

/**
 * Tải luồng nhị phân (`Blob`) từ Google Drive (`alt=media`) để khôi phục bộ nhớ cục bộ (IndexedDB)
 * khi người dùng chuyển trình duyệt hoặc mất cache cục bộ.
 */
export async function downloadDriveFileBlob(driveFileId: string): Promise<Blob> {
  const res = await fetchDriveWithAuth(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?alt=media`
  );
  if (!res.ok) {
    const err = new Error(
      `Không thể tải tệp nhị phân từ Google Drive (${res.status}).`
    ) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return res.blob();
}

/**
 * Di chuyển một tệp đã tồn tại trên Google Drive sang đúng thư mục chuẩn (`addParents` / `removeParents`)
 * mà không cần tải lại dữ liệu nhị phân.
 */
export async function moveDriveFileToFolder(params: {
  driveFileId: string;
  targetFolderId: string;
  previousParentFolderId?: string | null;
  newFileName?: string;
}): Promise<{ id: string; parents: string[]; name?: string }> {
  const { driveFileId, targetFolderId, previousParentFolderId, newFileName } = params;
  let removeParents = previousParentFolderId || '';
  if (!removeParents) {
    try {
      const metaRes = await fetchDriveWithAuth(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?fields=parents`,
        undefined,
        false,
        10_000
      );
      if (metaRes.ok) {
        const meta = (await metaRes.json()) as { parents?: string[] };
        if (Array.isArray(meta.parents)) {
          removeParents = meta.parents.filter((p) => p && p !== targetFolderId).join(',');
        }
      }
    } catch {
      // ignore lookup failure, still attach addParents
    }
  } else if (removeParents === targetFolderId) {
    removeParents = '';
  }

  const queryParts = [
    `addParents=${encodeURIComponent(targetFolderId)}`,
    'fields=id,name,parents'
  ];
  if (removeParents) {
    queryParts.push(`removeParents=${encodeURIComponent(removeParents)}`);
  }

  const patchRes = await fetchDriveWithAuth(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?${queryParts.join('&')}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newFileName ? { name: newFileName } : {})
    },
    true,
    DRIVE_API_TIMEOUT_MS
  );

  if (!patchRes.ok) {
    const errText = await patchRes.text();
    throw new Error(`Không thể di chuyển tệp trên Google Drive (${patchRes.status}): ${errText}`);
  }

  const data = (await patchRes.json()) as { id?: string; name?: string; parents?: string[] };
  return {
    id: data.id || driveFileId,
    name: data.name,
    parents: Array.isArray(data.parents) ? data.parents : [targetFolderId]
  };
}

export interface DriveDuplicateFolderGroup {
  scope: 'date' | 'file_type';
  parentFolderId: string;
  parentFolderLabel: string;
  normalizedKey: string;
  canonicalFolderId: string;
  canonicalFolderName: string;
  duplicateFolders: Array<{
    id: string;
    name: string;
    fileCount: number;
  }>;
}

/**
 * Rà soát cây thư mục của một kênh trên Google Drive để phát hiện thư mục Ngày (`YYYY-MM-DD`)
 * hoặc 4 thư mục con (`01_Hinh_Anh`..`04_Phu_De_Va_Ban_Dung`) bị trùng lặp.
 */
export async function inspectChannelDriveDuplicateFolders(params: {
  channelId: string;
  channelName: string;
}): Promise<{
  checked: boolean;
  channelFolderId: string | null;
  duplicateGroups: DriveDuplicateFolderGroup[];
}> {
  if (!hasValidDriveToken()) {
    return { checked: false, channelFolderId: null, duplicateGroups: [] };
  }

  const baseStruct = getDriveFolderStructure(params.channelId, undefined, {
    channelName: params.channelName
  });

  const listSubfolders = async (
    parentId: string
  ): Promise<
    Array<{
      id: string;
      name: string;
      modifiedTime?: string;
      appProperties?: Record<string, string>;
    }>
  > => {
    const q = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and '${parentId}' in parents`;
    const res = await fetchDriveWithAuth(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
        q
      )}&fields=files(id,name,modifiedTime,appProperties)&orderBy=createdTime asc&pageSize=60`,
      undefined,
      false,
      10_000
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      files?: Array<{
        id?: string;
        name?: string;
        modifiedTime?: string;
        appProperties?: Record<string, string>;
      }>;
    };
    return (data.files || []).filter((f): f is { id: string; name: string; modifiedTime?: string; appProperties?: Record<string, string> } =>
      Boolean(f?.id && f?.name)
    );
  };

  const countDirectChildren = async (folderId: string): Promise<number> => {
    const q = `'${folderId}' in parents and trashed = false`;
    const res = await fetchDriveWithAuth(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=50`,
      undefined,
      false,
      8_000
    );
    if (!res.ok) return 0;
    const data = (await res.json()) as { files?: Array<{ id?: string }> };
    return Array.isArray(data.files) ? data.files.length : 0;
  };

  let rootId = getCachedDriveFolderId(ROOT_STUDIO_FOLDER_NAME, null);
  if (!rootId) {
    const rootSearchQ = `mimeType = 'application/vnd.google-apps.folder' and name = '${escapeDriveQueryName(
      ROOT_STUDIO_FOLDER_NAME
    )}' and trashed = false and 'root' in parents`;
    const rootRes = await fetchDriveWithAuth(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(rootSearchQ)}&fields=files(id)&pageSize=1`,
      undefined,
      false,
      10_000
    );
    if (rootRes.ok) {
      const rootData = (await rootRes.json()) as { files?: Array<{ id?: string }> };
      rootId = rootData.files?.[0]?.id || null;
    }
  }
  if (!rootId) {
    return { checked: true, channelFolderId: null, duplicateGroups: [] };
  }

  let channelFolderId = getCachedDriveFolderId(baseStruct.channelFolderName, rootId);
  if (!channelFolderId) {
    const chFolders = await listSubfolders(rootId);
    const matchedCh = chFolders.find(
      (f) =>
        f.name === baseStruct.channelFolderName ||
        f.appProperties?.channelId === params.channelId
    );
    channelFolderId = matchedCh?.id || null;
  }
  if (!channelFolderId) {
    return { checked: true, channelFolderId: null, duplicateGroups: [] };
  }

  const duplicateGroups: DriveDuplicateFolderGroup[] = [];
  const dateFolders = await listSubfolders(channelFolderId);

  // 1. Kiểm tra trùng lặp thư mục Ngày (YYYY-MM-DD)
  const dateBuckets = new Map<string, typeof dateFolders>();
  for (const df of dateFolders) {
    const normDateKey =
      df.appProperties?.dateFolder ||
      df.appProperties?.dateFolderName ||
      stripDriveMetadataPrefixes(df.name);
    const arr = dateBuckets.get(normDateKey) || [];
    arr.push(df);
    dateBuckets.set(normDateKey, arr);
  }

  for (const [normKey, bucket] of dateBuckets.entries()) {
    if (bucket.length > 1) {
      const canonical = bucket[0];
      const dups = await Promise.all(
        bucket.slice(1).map(async (d) => ({
          id: d.id,
          name: d.name,
          fileCount: await countDirectChildren(d.id)
        }))
      );
      duplicateGroups.push({
        scope: 'date',
        parentFolderId: channelFolderId,
        parentFolderLabel: baseStruct.channelFolderName,
        normalizedKey: normKey,
        canonicalFolderId: canonical.id,
        canonicalFolderName: canonical.name,
        duplicateFolders: dups
      });
    }

    // 2. Kiểm tra trùng lặp 4 thư mục con (01_Hinh_Anh .. 04_Phu_De_Va_Ban_Dung) trong từng thư mục Ngày
    const canonicalDateFolder = bucket[0];
    const typeFolders = await listSubfolders(canonicalDateFolder.id);
    const typeBuckets = new Map<string, typeof typeFolders>();
    for (const tf of typeFolders) {
      const normTypeKey =
        tf.appProperties?.fileTypeKey || stripDriveMetadataPrefixes(tf.name);
      const arr = typeBuckets.get(normTypeKey) || [];
      arr.push(tf);
      typeBuckets.set(normTypeKey, arr);
    }

    for (const [typeKey, tBucket] of typeBuckets.entries()) {
      if (tBucket.length > 1) {
        const canonicalType = tBucket[0];
        const dups = await Promise.all(
          tBucket.slice(1).map(async (d) => ({
            id: d.id,
            name: d.name,
            fileCount: await countDirectChildren(d.id)
          }))
        );
        duplicateGroups.push({
          scope: 'file_type',
          parentFolderId: canonicalDateFolder.id,
          parentFolderLabel: `${baseStruct.channelFolderName} / ${canonicalDateFolder.name}`,
          normalizedKey: typeKey,
          canonicalFolderId: canonicalType.id,
          canonicalFolderName: canonicalType.name,
          duplicateFolders: dups
        });
      }
    }
  }

  return { checked: true, channelFolderId, duplicateGroups };
}

/**
 * Hợp nhất các tệp từ thư mục trùng lặp vào thư mục chuẩn duy nhất rồi chuyển thư mục dư vào thùng rác.
 * CHỈ gọi sau khi người dùng xác nhận rõ ràng trong hộp thoại xác nhận.
 */
export async function mergeAndTrashDuplicateDriveFolderGroup(
  group: DriveDuplicateFolderGroup
): Promise<{ movedFilesCount: number; trashedFoldersCount: number }> {
  let movedFilesCount = 0;
  let trashedFoldersCount = 0;

  for (const dup of group.duplicateFolders) {
    const q = `'${dup.id}' in parents and trashed = false`;
    const listRes = await fetchDriveWithAuth(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=100`,
      undefined,
      true,
      12_000
    );
    if (listRes.ok) {
      const data = (await listRes.json()) as { files?: Array<{ id?: string; name?: string }> };
      for (const child of data.files || []) {
        if (!child?.id) continue;
        await moveDriveFileToFolder({
          driveFileId: child.id,
          targetFolderId: group.canonicalFolderId,
          previousParentFolderId: dup.id
        });
        movedFilesCount += 1;
      }
    }
    await moveDriveFileToTrash(dup.id, { retryOn401: true });
    invalidateCachedFolderId(dup.id);
    trashedFoldersCount += 1;
  }

  return { movedFilesCount, trashedFoldersCount };
}
