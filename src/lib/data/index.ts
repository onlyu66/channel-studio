import {
  GoogleAuthProvider,
  User,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut
} from 'firebase/auth';
import {
  DocumentSnapshot,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  startAfter,
  updateDoc,
  writeBatch
} from 'firebase/firestore';
import {
  FIREBASE_BUDGET_CONSTANTS,
  getFirebaseOptimizationFlags
} from '../../config/firebase.config';
import {
  AgentConfigOverride,
  AgentId,
  AgentOutput,
  CalendarItem,
  Channel,
  MetricEntry,
  PipelineStateSummary,
  PlatformProfile,
  SCHEMA_VERSION,
  WinningItem
} from '../../types/domain';
import {
  deduplicateChannelCalendarItems,
  findObsoleteItemOutputsForPlannerSync,
  reconcileCalendarItemsWithPlannerOutput,
  resolveCalendarItemOriginMeta,
  selectAutoBackfillPlannerOutput
} from '../../utils/contextBuilder';
import { shouldRetryProxyInterceptedResponse } from '../../utils/safeHttpJson';
import { selectExcessUnapprovedOutputIds } from '../../utils/agentJsonImportHelper';
import {
  isResponseFromAwakeApiServer,
  isServerWakeupGatedUrl,
  markApiServerConfirmedAwake,
  waitForApiServerReady
} from '../../utils/serverWakeupGate';
import {
  clearAllTrackedListeners,
  recordFirestoreDelete,
  recordFirestoreRead,
  recordFirestoreRealtimeUpdate,
  recordFirestoreWrite,
  registerActiveFirestoreListener,
  unregisterActiveFirestoreListener
} from '../../utils/firestoreMetrics';
import {
  isFirestoreResourceExhaustedError,
  isFirestoreWriteQuotaExhausted,
  tripFirestoreWriteQuotaCircuitBreaker
} from '../../utils/firestoreWriteGuard';
import {
  FIREBASE_PROJECT_ID,
  FIRESTORE_DATABASE_ID,
   app,
  auth,
  clearFirestoreLocalCacheOnLogout,
  db
} from '../firebase';
import {
  getCachedAgentConfigs,
  getCachedChannels,
  getCachedPipelineState,
  getCachedPlatformProfiles,
  invalidateUserSessionCache,
  removeCachedChannel,
  setCachedAgentConfigs,
  setCachedChannels,
  setCachedPipelineState,
  setCachedPlatformProfiles
} from './cache';
import {
  FirestoreErrorInfo,
  FirestoreHealthMode,
  FirestoreHealthState,
  OperationType,
  clearUnsavedOutputsBuffer,
  enqueueUnsavedAgentOutput,
  extractFirestoreErrorCode,
  getFirestoreHealthState,
  getUnsavedOutputsBuffer,
  handleFirestoreError,
  markFirestoreDegraded,
  markFirestoreHealthy,
  removeUnsavedAgentOutput,
  subscribeFirestoreHealth,
  translateFirestoreErrorToVietnamese
} from './errors';
import {
  UPSTREAM_DEPENDENCIES_BY_AGENT,
  applyReadTimeStalenessToOutputs,
  buildPipelineStateSummary,
  computeChangedChannelFields,
  computeExpireAtIso,
  computeEffectiveOutputStatus,
  computeOutputBasedOnVersions,
  extractItemsFromPipelineStateSummary,
  extractOutputsFromPipelineStateSummary,
  migrateAgentOutputInMemory,
  migrateCalendarItemInMemory,
  migrateChannelInMemory
} from './schemas';

export {
  app,
  db,
  auth,
  FIREBASE_PROJECT_ID,
  FIRESTORE_DATABASE_ID,
  onAuthStateChanged,
  OperationType,
  handleFirestoreError,
  translateFirestoreErrorToVietnamese,
  extractFirestoreErrorCode,
  getFirestoreHealthState,
  subscribeFirestoreHealth,
  markFirestoreDegraded,
  markFirestoreHealthy,
  getUnsavedOutputsBuffer,
  enqueueUnsavedAgentOutput,
  removeUnsavedAgentOutput,
  clearUnsavedOutputsBuffer,
  UPSTREAM_DEPENDENCIES_BY_AGENT,
  computeOutputBasedOnVersions,
  computeEffectiveOutputStatus,
  applyReadTimeStalenessToOutputs,
  buildPipelineStateSummary,
  extractItemsFromPipelineStateSummary,
  extractOutputsFromPipelineStateSummary,
  migrateChannelInMemory,
  migrateAgentOutputInMemory,
  migrateCalendarItemInMemory,
  computeChangedChannelFields,
  computeExpireAtIso,
  invalidateUserSessionCache,
  getCachedChannels,
  getCachedPlatformProfiles,
  getCachedAgentConfigs,
  getCachedPipelineState
};

export type {
  User,
  FirestoreErrorInfo,
  FirestoreHealthMode,
  FirestoreHealthState
};

import {
  GOOGLE_DRIVE_SCOPE,
  registerDriveTokenFallbackProvider,
  revokeCachedDriveToken,
  setDriveAccessToken
} from '../../services/googleDriveService';

// Đăng ký bộ cấp Access Token dự phòng qua Firebase Auth (signInWithPopup + drive.file)
// để kết nối Google Drive hoạt động ổn định ngay cả trên các URL preview động (ais-dev-*.run.app)
// nơi Google Identity Services (gsi/client) có thể báo origin_mismatch hoặc chưa tải xong.
registerDriveTokenFallbackProvider(async (options) => {
  const provider = new GoogleAuthProvider();
  provider.addScope(GOOGLE_DRIVE_SCOPE);
  provider.setCustomParameters({
    prompt: options?.promptConsent ? 'consent' : 'select_account'
  });
  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    return null;
  }
  return {
    accessToken: credential.accessToken,
    expiresInSec: 3500
  };
});

function stripUndefined<T extends object>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

/**
 * Mục 7: Đăng nhập Google ưu tiên Popup; tự động chuyển sang Redirect nếu trình duyệt chặn Popup
 */
export async function loginWithGoogleWithFallback(): Promise<{
  user: User | null;
  usedRedirect: boolean;
  message?: string;
}> {
  const provider = new GoogleAuthProvider();
  provider.addScope(GOOGLE_DRIVE_SCOPE);
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (credential?.accessToken) {
      setDriveAccessToken(credential.accessToken, 3500);
    }
    return { user: result.user, usedRedirect: false };
  } catch (err) {
    const code = extractFirestoreErrorCode(err);
    const rawMsg = err instanceof Error ? err.message : String(err);
    if (
      code.includes('popup-blocked') ||
      code.includes('cancelled-popup-request') ||
      /popup-blocked|cancelled-popup-request/i.test(rawMsg)
    ) {
      await signInWithRedirect(auth, provider);
      return {
        user: null,
        usedRedirect: true,
        message:
          'Trình duyệt đã chặn cửa sổ bật lên (Popup). Hệ thống đang chuyển sang đăng nhập chuyển hướng (Redirect)...'
      };
    }
    throw err;
  }
}

/**
 * Mục 3.7 & Mục 7: Đăng xuất an toàn, hủy toàn bộ listener và dọn sạch bộ nhớ đệm nhạy cảm
 */
export async function logoutAndCleanCache(): Promise<void> {
  unsubscribeAllRealtimeListeners();
  invalidateUserSessionCache();
  revokeCachedDriveToken();
  await signOut(auth);
  await clearFirestoreLocalCacheOnLogout();
}

/**
 * Mục 7: Lấy header xác thực KHÔNG ép làm mới token (getIdToken(false));
 * chỉ ép làm mới 1 lần duy nhất (getIdToken(true)) khi server trả về 401.
 */
export async function getFirebaseAuthHeaders(
  forceRefresh = false
): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json'
  };
  if (auth.currentUser) {
    const token = await auth.currentUser.getIdToken(forceRefresh);
    headers['X-Firebase-Token'] = token;
    headers['Authorization'] = `Bearer ${token}`;
  } else if (typeof window !== 'undefined' && window.__E2E_AUTH_TOKEN__) {
    headers['X-Firebase-Token'] = window.__E2E_AUTH_TOKEN__;
    headers['Authorization'] = `Bearer ${window.__E2E_AUTH_TOKEN__}`;
  } else {
    // Cho phép chạy toàn bộ 12 Agent (bao gồm 6a, 6b, 7b) ngay trong Chế độ cục bộ
    // khi người dùng chưa bấm Đăng nhập Firebase Google hoặc popup bị chặn trong iframe
    headers['X-Firebase-Token'] = 'local_studio_session';
    headers['Authorization'] = 'Bearer local_studio_session';
  }
  return headers;
}

function waitAbortable(ms: number, signal?: AbortSignal | null): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function fetchWithFirebaseAuth(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  // Đảm bảo máy chủ Express đã thực sự thức dậy (/healthz -> 200 JSON + X-Channel-Studio-Api: 1)
  // TRƯỚC KHI cho phép gửi các lệnh thực thi Agent/Media (chặn hoàn toàn lỗi HTTP 200 Starting Server...)
  if (isServerWakeupGatedUrl(input)) {
    const wakeup = await waitForApiServerReady({ signal: init?.signal });
    if (!wakeup.ready) {
      if (wakeup.reason === 'aborted') {
        const abortErr = new Error(wakeup.errorMessage || 'Yêu cầu đã bị hủy.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      throw new Error(
        wakeup.errorMessage ||
          'Máy chủ API chưa sẵn sàng sau khi chờ khởi động. Hãy tải lại trang (F5) rồi thử lại.'
      );
    }
  }

  const baseHeaders = await getFirebaseAuthHeaders(false);
  const executeFetch = (authHeaders: Record<string, string>) =>
    fetch(input, {
      credentials: init?.credentials ?? 'same-origin',
      ...init,
      headers: {
        ...authHeaders,
        ...(init?.headers || {})
      }
    });

  let response = await executeFetch(baseHeaders);

  // Lớp bảo vệ thứ 2: nếu máy chủ vừa khởi động lại đúng khoảnh khắc giữa /healthz và lệnh gọi API
  // (proxy trả HTML không có X-Channel-Studio-Api: 1 -> Express chưa hề nhận request)
  // thì chờ /healthz xác nhận máy chủ thức dậy hẳn rồi mới gửi lại 1 lần sạch sẽ.
  const canReplayBody =
    typeof ReadableStream === 'undefined' || !(init?.body instanceof ReadableStream);
  if (canReplayBody && shouldRetryProxyInterceptedResponse(response) && !init?.signal?.aborted) {
    const wakeup = await waitForApiServerReady({
      signal: init?.signal,
      forceProbe: true
    });
    if (wakeup.ready && !init?.signal?.aborted) {
      response = await executeFetch(baseHeaders);
    }
  }

  if (isResponseFromAwakeApiServer(response)) {
    markApiServerConfirmedAwake();
  }

  if (response.status === 401 && auth.currentUser) {
    const refreshedHeaders = await getFirebaseAuthHeaders(true);
    return executeFetch(refreshedHeaders);
  }

  return response;
}

/**
 * Mục 3.1: Đọc tài liệu tóm tắt channels/{id}/state/pipeline (1 lần đọc duy nhất khi mở kênh)
 */
const autoInitializedStateDocPaths = new Set<string>();

export async function loadChannelPipelineStateSummary(
  uid: string,
  channelOrId: Channel | string,
  options?: { forceRefresh?: boolean }
): Promise<{
  summary: PipelineStateSummary;
  outputs: AgentOutput[];
  items: CalendarItem[];
}> {
  const channelId = typeof channelOrId === 'string' ? channelOrId : channelOrId.id;
  const channelName = typeof channelOrId === 'string' ? channelOrId : channelOrId.name;
  const channelPlatformId =
    typeof channelOrId === 'string' ? 'default' : channelOrId.platformId;

  if (!options?.forceRefresh) {
    const cached = getCachedPipelineState(uid, channelId);
    if (cached) {
      return {
        summary: cached,
        outputs: applyReadTimeStalenessToOutputs(
          extractOutputsFromPipelineStateSummary(cached, channelPlatformId),
          channelPlatformId
        ),
        items: extractItemsFromPipelineStateSummary(cached, uid)
      };
    }
  }

  const stateDocPath = `users/${uid}/channels/${channelId}/state/pipeline`;
  let stateDocReadErrored = false;
  try {
    const snap = await getDoc(doc(db, stateDocPath));
    recordFirestoreRead(1, {
      fromCache: snap.metadata?.fromCache,
      operationLabel: `Đọc state/pipeline (${channelName})`
    });

    if (snap.exists()) {
      const rawSummary = snap.data() as PipelineStateSummary;
      const extractedItems = extractItemsFromPipelineStateSummary(rawSummary, uid);
      const summary: PipelineStateSummary =
        extractedItems.length > 0
          ? {
              ...rawSummary,
              calendarSummary: extractedItems.slice(
                0,
                FIREBASE_BUDGET_CONSTANTS.CALENDAR_PAGE_LIMIT
              ),
              calendarCounts: {
                idea: extractedItems.filter((i) => i.status === 'idea').length,
                in_progress: extractedItems.filter((i) => i.status === 'in_progress').length,
                ready: extractedItems.filter((i) => i.status === 'ready').length,
                published: extractedItems.filter((i) => i.status === 'published').length,
                total: extractedItems.length
              }
            }
          : rawSummary;
      setCachedPipelineState(uid, channelId, summary);
      markFirestoreHealthy();
      return {
        summary,
        outputs: applyReadTimeStalenessToOutputs(
          extractOutputsFromPipelineStateSummary(summary, channelPlatformId),
          channelPlatformId
        ),
        items: extractedItems
      };
    }
  } catch (err) {
    stateDocReadErrored = true;
    console.warn('Could not read state/pipeline directly, falling back:', err);
  }

  // Fallback tương thích ngược cho kênh cũ chưa có tài liệu state/pipeline:
  const outPath = `users/${uid}/channels/${channelId}/outputs`;
  const itemPath = `users/${uid}/channels/${channelId}/items`;
  let existingOutputs: AgentOutput[] = [];
  let existingItems: CalendarItem[] = [];

  try {
    const outSnap = await getDocs(
      query(collection(db, outPath), limit(FIREBASE_BUDGET_CONSTANTS.DEFAULT_LIST_LIMIT))
    );
    recordFirestoreRead(Math.max(1, outSnap.docs.length), {
      fromCache: outSnap.metadata?.fromCache
    });
    existingOutputs = outSnap.docs.map((d) =>
      migrateAgentOutputInMemory(d.data() as Record<string, any>, uid)
    );
  } catch {
    // ignore
  }

  try {
    const itemSnap = await getDocs(
      query(collection(db, itemPath), limit(FIREBASE_BUDGET_CONSTANTS.CALENDAR_PAGE_LIMIT))
    );
    recordFirestoreRead(Math.max(1, itemSnap.docs.length), {
      fromCache: itemSnap.metadata?.fromCache
    });
    existingItems = itemSnap.docs.map((d) =>
      migrateCalendarItemInMemory(d.data() as Record<string, any>, uid)
    );
  } catch {
    // ignore
  }

  const builtSummary = buildPipelineStateSummary({
    ownerId: uid,
    channelId,
    platformId: channelPlatformId,
    outputs: existingOutputs,
    items: existingItems
  });

  // Chỉ tự khởi tạo state/pipeline TỐI ĐA 1 lần/kênh/phiên khi doc thực sự chưa tồn tại (không ghi khi getDoc lỗi hoặc đã hết quota ghi)
  if (
    !stateDocReadErrored &&
    !isFirestoreWriteQuotaExhausted() &&
    !autoInitializedStateDocPaths.has(stateDocPath)
  ) {
    autoInitializedStateDocPaths.add(stateDocPath);
    try {
      await setDoc(doc(db, stateDocPath), stripUndefined(builtSummary));
      recordFirestoreWrite(1, { operationLabel: 'Khởi tạo state/pipeline' });
    } catch (initErr) {
      if (isFirestoreResourceExhaustedError(initErr)) {
        tripFirestoreWriteQuotaCircuitBreaker();
      }
      // ignore if rules not yet deployed or quota exhausted
    }
  }

  setCachedPipelineState(uid, channelId, builtSummary);
  return {
    summary: builtSummary,
    outputs: applyReadTimeStalenessToOutputs(
      existingOutputs.length > 0
        ? existingOutputs
        : extractOutputsFromPipelineStateSummary(builtSummary, channelPlatformId),
      channelPlatformId
    ),
    items: existingItems.length > 0 ? existingItems : extractItemsFromPipelineStateSummary(builtSummary, uid)
  };
}

/**
 * Mục 3.1: Dựng lại tài liệu state/pipeline từ outputs và items (chỉ chạy khi người dùng bấm "Đồng bộ lại trạng thái")
 */
export async function rebuildPipelineStateSummaryFromCollections(params: {
  uid: string;
  channel: Channel;
}): Promise<{
  summary: PipelineStateSummary;
  outputs: AgentOutput[];
  items: CalendarItem[];
}> {
  const { uid, channel } = params;
  const outPath = `users/${uid}/channels/${channel.id}/outputs`;
  const itemPath = `users/${uid}/channels/${channel.id}/items`;

  const outSnap = await getDocs(
    query(collection(db, outPath), limit(FIREBASE_BUDGET_CONSTANTS.DEFAULT_LIST_LIMIT))
  );
  recordFirestoreRead(Math.max(1, outSnap.docs.length), {
    fromCache: outSnap.metadata?.fromCache,
    operationLabel: 'Đồng bộ lại trạng thái (đọc outputs)'
  });
  const loadedOutputs = outSnap.docs.map((d) =>
    migrateAgentOutputInMemory(d.data() as Record<string, any>, uid)
  );

  const itemSnap = await getDocs(
    query(collection(db, itemPath), limit(FIREBASE_BUDGET_CONSTANTS.CALENDAR_PAGE_LIMIT))
  );
  recordFirestoreRead(Math.max(1, itemSnap.docs.length), {
    fromCache: itemSnap.metadata?.fromCache,
    operationLabel: 'Đồng bộ lại trạng thái (đọc items)'
  });
  const rawLoadedItems = itemSnap.docs.map((d) =>
    migrateCalendarItemInMemory(d.data() as Record<string, any>, uid)
  );
  const plannerCandidates = loadedOutputs
    .filter((o) => o.channelId === channel.id && o.agentId === 'planner' && (o.itemId ?? null) === null)
    .sort((a, b) => b.version - a.version);
  const chosenPlanner =
    selectAutoBackfillPlannerOutput(plannerCandidates, rawLoadedItems.length) || null;

  const {
    items: reconciledItems,
    itemsToPersist,
    duplicateIdsToDelete
  } = reconcileCalendarItemsWithPlannerOutput({
    existingItems: rawLoadedItems,
    plannerOutput: chosenPlanner,
    ownerId: uid,
    channelId: channel.id,
    defaultFormatId: 'standard'
  });

  const summary = buildPipelineStateSummary({
    ownerId: uid,
    channelId: channel.id,
    platformId: channel.platformId,
    outputs: loadedOutputs,
    items: reconciledItems
  });

  const finalItems =
    reconciledItems.length > 0
      ? reconciledItems
      : extractItemsFromPipelineStateSummary(summary, uid);

  const stateDocPath = `users/${uid}/channels/${channel.id}/state/pipeline`;
  const batch = writeBatch(db);
  let writeCount = 1;
  batch.set(doc(db, stateDocPath), stripUndefined(summary));

  for (const item of itemsToPersist) {
    const normalizedItem = stripUndefined({
      ...migrateCalendarItemInMemory(item as Record<string, any>, uid),
      ownerId: uid,
      channelId: channel.id,
      platformIdAtCreation: item.platformIdAtCreation || channel.platformId,
      schemaVersion: SCHEMA_VERSION
    });
    batch.set(
      doc(db, `users/${uid}/channels/${channel.id}/items/${normalizedItem.id}`),
      normalizedItem,
      { merge: true }
    );
    writeCount += 1;
  }

  for (const dupId of duplicateIdsToDelete) {
    batch.delete(doc(db, `users/${uid}/channels/${channel.id}/items/${dupId}`));
  }

  await batch.commit();
  recordFirestoreWrite(writeCount, {
    operationLabel: 'Đồng bộ lại trạng thái (ghi state/pipeline)'
  });
  if (duplicateIdsToDelete.length > 0) {
    recordFirestoreDelete(duplicateIdsToDelete.length);
  }

  setCachedPipelineState(uid, channel.id, summary);
  markFirestoreHealthy('Đã đồng bộ lại tài liệu trạng thái state/pipeline thành công.');

  return {
    summary,
    outputs: applyReadTimeStalenessToOutputs(loadedOutputs, channel.platformId),
    items: finalItems.sort((a, b) => a.day - b.day)
  };
}

/**
 * Mục 3.5: Phân trang danh sách Lịch nội dung bằng limit + startAfter (không dùng offset)
 */
export async function loadChannelCalendarItemsPaginated(params: {
  uid: string;
  channelId: string;
  pageSize?: number;
  afterDoc?: DocumentSnapshot | null;
}): Promise<{
  items: CalendarItem[];
  lastDoc: DocumentSnapshot | null;
  hasMore: boolean;
}> {
  const { uid, channelId, pageSize = FIREBASE_BUDGET_CONSTANTS.CALENDAR_PAGE_LIMIT, afterDoc } =
    params;
  const itemPath = `users/${uid}/channels/${channelId}/items`;
  try {
    const q = afterDoc
      ? query(collection(db, itemPath), orderBy('day', 'asc'), startAfter(afterDoc), limit(pageSize))
      : query(collection(db, itemPath), orderBy('day', 'asc'), limit(pageSize));
    const snap = await getDocs(q);
    recordFirestoreRead(Math.max(1, snap.docs.length), {
      fromCache: snap.metadata?.fromCache,
      operationLabel: '7. Mở Lịch nội dung'
    });
    const items = snap.docs.map((d) =>
      migrateCalendarItemInMemory(d.data() as Record<string, any>, uid)
    );
    const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
    return {
      items,
      lastDoc,
      hasMore: snap.docs.length === pageSize
    };
  } catch {
    const fallbackSnap = await getDocs(query(collection(db, itemPath), limit(pageSize)));
    recordFirestoreRead(Math.max(1, fallbackSnap.metadata ? fallbackSnap.docs.length : 1), {
      fromCache: fallbackSnap.metadata?.fromCache,
      operationLabel: '7. Mở Lịch nội dung'
    });
    const items = fallbackSnap.docs.map((d) =>
      migrateCalendarItemInMemory(d.data() as Record<string, any>, uid)
    );
    return {
      items,
      lastDoc: fallbackSnap.docs[fallbackSnap.docs.length - 1] || null,
      hasMore: fallbackSnap.docs.length === pageSize
    };
  }
}

/**
 * Mục 3.1 & 3.5: Chỉ tải lịch sử phiên bản của một bước khi người dùng bấm mở "Lịch sử phiên bản"
 */
export async function loadStepVersionHistoryPaginated(params: {
  uid: string;
  channelId: string;
  agentId?: AgentId;
  itemId?: string | null;
  pageSize?: number;
  afterDoc?: DocumentSnapshot | null;
}): Promise<{
  outputs: AgentOutput[];
  items: AgentOutput[];
  lastDoc: DocumentSnapshot | null;
  hasMore: boolean;
}> {
  const {
    uid,
    channelId,
    agentId,
    itemId,
    pageSize = FIREBASE_BUDGET_CONSTANTS.VERSION_HISTORY_LIMIT,
    afterDoc
  } = params;
  const outPath = `users/${uid}/channels/${channelId}/outputs`;
  try {
    const q = afterDoc
      ? query(
          collection(db, outPath),
          orderBy('createdAt', 'desc'),
          startAfter(afterDoc),
          limit(pageSize)
        )
      : query(collection(db, outPath), orderBy('createdAt', 'desc'), limit(pageSize));
    const snap = await getDocs(q);
    recordFirestoreRead(Math.max(1, snap.docs.length), {
      fromCache: snap.metadata?.fromCache,
      operationLabel: '8. Mở lịch sử phiên bản của một bước'
    });
    const all = snap.docs.map((d) =>
      migrateAgentOutputInMemory(d.data() as Record<string, any>, uid)
    );
    const filtered = all.filter((o) => {
      if (agentId && o.agentId !== agentId) return false;
      if (itemId !== undefined && (o.itemId ?? null) !== (itemId ?? null)) return false;
      return true;
    });
    return {
      outputs: filtered,
      items: filtered,
      lastDoc: snap.docs[snap.docs.length - 1] || null,
      hasMore: snap.docs.length === pageSize
    };
  } catch {
    const snap = await getDocs(query(collection(db, outPath), limit(pageSize)));
    recordFirestoreRead(Math.max(1, snap.docs.length), {
      fromCache: snap.metadata?.fromCache,
      operationLabel: '8. Mở lịch sử phiên bản của một bước'
    });
    const all = snap.docs.map((d) =>
      migrateAgentOutputInMemory(d.data() as Record<string, any>, uid)
    );
    const filtered = all.filter((o) => {
      if (agentId && o.agentId !== agentId) return false;
      if (itemId !== undefined && (o.itemId ?? null) !== (itemId ?? null)) return false;
      return true;
    });
    return {
      outputs: filtered,
      items: filtered,
      lastDoc: snap.docs[snap.docs.length - 1] || null,
      hasMore: snap.docs.length === pageSize
    };
  }
}

function withFirestoreWriteTimeout<T>(promise: Promise<T>, timeoutMs = 2500): Promise<T | void> {
  return Promise.race([
    promise,
    new Promise<void>((resolve) => {
      setTimeout(() => resolve(), timeoutMs);
    })
  ]);
}

/**
 * Mục 3.3, Mục 4 & Mục 5: Lưu kết quả Agent + cập nhật state/pipeline + dọn phiên bản nháp cũ trong 1 writeBatch.
 * Nếu Firestore lỗi, tự động lưu vào Local Recovery Buffer để không bao giờ mất kết quả Gemini đã trả phí!
 */
export async function saveOutputAndSyncStateAtomically(params: {
  uid: string;
  output?: AgentOutput;
  newOutput?: AgentOutput;
  channel: Channel;
  allChannelOutputs: AgentOutput[];
  allChannelItems?: CalendarItem[];
  allChannelItemsCount?: number;
  winningCount?: number;
  metricsCount?: number;
}): Promise<{
  savedToFirestore: boolean;
  bufferedLocally: boolean;
  prunedOutputIds: string[];
  summary: PipelineStateSummary;
}> {
  const { uid, channel, allChannelOutputs } = params;
  const cachedState = getCachedPipelineState(uid, channel.id);
  const allChannelItems =
    params.allChannelItems && params.allChannelItems.length > 0
      ? params.allChannelItems
      : cachedState?.calendarSummary || [];
  const output = (params.output || params.newOutput)!;
  const flags = getFirebaseOptimizationFlags();

  const normalizedOutput: AgentOutput = stripUndefined({
    ...migrateAgentOutputInMemory(output as Record<string, any>, uid),
    ownerId: uid,
    schemaVersion: SCHEMA_VERSION,
    platformIdAtCreation: output.platformIdAtCreation || channel.platformId
  });

  const mergedOutputs = [
    ...allChannelOutputs.filter((o) => o.id !== normalizedOutput.id),
    normalizedOutput
  ];

  // Mục 5: Dọn phiên bản cũ chưa duyệt của cùng (channelId, agentId, itemId), giữ tối đa 5 bản gần nhất + bản đã duyệt
  const sameStepUnapproved = mergedOutputs
    .filter(
      (o) =>
        o.channelId === channel.id &&
        o.agentId === normalizedOutput.agentId &&
        (o.itemId ?? null) === (normalizedOutput.itemId ?? null) &&
        o.status !== 'approved' &&
        o.id !== normalizedOutput.id
    )
    .sort((a, b) => b.version - a.version);

  const maxUnapproved = FIREBASE_BUDGET_CONSTANTS.MAX_VERSIONS_PER_AGENT_STEP;
  const toPrune = sameStepUnapproved.slice(maxUnapproved);
  const prunedOutputIds = toPrune.map((o) => o.id);

  const remainingOutputs = mergedOutputs.filter((o) => !prunedOutputIds.includes(o.id));
  const summary = buildPipelineStateSummary({
    ownerId: uid,
    channelId: channel.id,
    platformId: channel.platformId,
    outputs: remainingOutputs,
    items: allChannelItems,
    winningCount: params.winningCount ?? cachedState?.winningCount,
    metricsCount: params.metricsCount ?? cachedState?.metricsCount
  });

  setCachedPipelineState(uid, channel.id, summary);

  try {
    if (flags.enableBatchWrites) {
      const batch = writeBatch(db);
      const outRef = doc(
        db,
        `users/${uid}/channels/${channel.id}/outputs/${normalizedOutput.id}`
      );
      batch.set(outRef, normalizedOutput);

      let writeCount = 1;
      if (flags.enablePipelineStateSummaryDoc && normalizedOutput.itemId === null) {
        const stateRef = doc(db, `users/${uid}/channels/${channel.id}/state/pipeline`);
        batch.set(stateRef, stripUndefined(summary));
        writeCount += 1;
      }

      for (const oldOut of toPrune) {
        batch.delete(doc(db, `users/${uid}/channels/${channel.id}/outputs/${oldOut.id}`));
      }

      await withFirestoreWriteTimeout(batch.commit());
      recordFirestoreWrite(writeCount);
      if (toPrune.length > 0) {
        recordFirestoreDelete(toPrune.length);
      }
    } else {
      await withFirestoreWriteTimeout(
        setDoc(
          doc(db, `users/${uid}/channels/${channel.id}/outputs/${normalizedOutput.id}`),
          normalizedOutput
        )
      );
      recordFirestoreWrite(1);
    }

    removeUnsavedAgentOutput(normalizedOutput.id);
    markFirestoreHealthy();
    return {
      savedToFirestore: true,
      bufferedLocally: false,
      prunedOutputIds,
      summary
    };
  } catch (err) {
    // Mục 4: Giữ kết quả Gemini trong bộ đệm cục bộ để người dùng không mất tiền/lượt chạy
    enqueueUnsavedAgentOutput(normalizedOutput, err);
    return {
      savedToFirestore: false,
      bufferedLocally: true,
      prunedOutputIds: [],
      summary
    };
  }
}

interface PruneFirestoreItemOutputsContext {
  plannerVersion?: number;
  plannerCreatedAt?: string | null;
  resetItemIds: string[];
  deletedItemIds: string[];
  plannerItemIds: string[];
}

const MEDIA_ASSET_SUBCOLLECTION_AGENTS = new Set<string>([
  'image_gen',
  'video_gen',
  'video_edit',
  'post_publisher'
]);

async function purgeObsoleteFirestoreItemOutputs(params: {
  uid: string;
  channelId: string;
  outputIdsToDelete?: string[];
  protectedOutputIds?: Iterable<string>;
  pruneContext?: PruneFirestoreItemOutputsContext;
}): Promise<number> {
  const { uid, channelId, outputIdsToDelete = [], pruneContext } = params;
  const protectedIds = new Set<string>(params.protectedOutputIds || []);
  const idsToDelete = new Set<string>(
    outputIdsToDelete.filter((id) => Boolean(id) && !protectedIds.has(id))
  );
  const mediaOutputIds = new Set<string>();

  if (pruneContext) {
    try {
      const existingSnap = await getDocs(
        collection(db, `users/${uid}/channels/${channelId}/outputs`)
      );
      recordFirestoreRead(Math.max(1, existingSnap.docs.length), {
        fromCache: existingSnap.metadata?.fromCache,
        operationLabel: 'Dọn kết quả sản xuất (Script/Media) thuộc plan cũ trên Firestore'
      });
      const firestoreOutputs = existingSnap.docs.map((docSnap) => {
        const raw = docSnap.data() as Record<string, any>;
        return {
          id: docSnap.id,
          channelId: String(raw?.channelId || channelId),
          itemId: typeof raw?.itemId === 'string' && raw.itemId.trim() ? raw.itemId : null,
          agentId: String(raw?.agentId || ''),
          status: (raw?.status || 'draft') as AgentOutput['status'],
          createdAt: typeof raw?.createdAt === 'string' ? raw.createdAt : '',
          basedOn: raw?.basedOn && typeof raw.basedOn === 'object' ? raw.basedOn : undefined
        };
      });
      const detected = findObsoleteItemOutputsForPlannerSync({
        outputs: firestoreOutputs,
        channelId,
        plannerOutput: {
          version: pruneContext.plannerVersion,
          createdAt: pruneContext.plannerCreatedAt
        },
        resetItemIds: pruneContext.resetItemIds,
        deletedItemIds: pruneContext.deletedItemIds,
        plannerItemIds: pruneContext.plannerItemIds
      });
      for (const out of firestoreOutputs) {
        if (protectedIds.has(out.id)) continue;
        if (detected.obsoleteOutputIdSet.has(out.id) || idsToDelete.has(out.id)) {
          idsToDelete.add(out.id);
          if (MEDIA_ASSET_SUBCOLLECTION_AGENTS.has(out.agentId)) {
            mediaOutputIds.add(out.id);
          }
        }
      }
    } catch {
      // Bỏ qua lỗi đọc mạng khi dọn bổ sung để không chặn việc lưu kế hoạch mới
    }
  }

  if (idsToDelete.size === 0) return 0;

  const refsToDelete: ReturnType<typeof doc>[] = [];
  for (const mediaOutId of mediaOutputIds) {
    try {
      const assetsSnap = await getDocs(
        collection(db, `users/${uid}/channels/${channelId}/outputs/${mediaOutId}/assets`)
      );
      if (assetsSnap.docs.length > 0) {
        recordFirestoreRead(assetsSnap.docs.length, {
          fromCache: assetsSnap.metadata?.fromCache,
          operationLabel: 'Dọn siêu dữ liệu tệp media của plan cũ trên Firestore'
        });
        for (const assetDoc of assetsSnap.docs) {
          refsToDelete.push(
            doc(
              db,
              `users/${uid}/channels/${channelId}/outputs/${mediaOutId}/assets/${assetDoc.id}`
            )
          );
        }
      }
    } catch {
      // ignore
    }
  }

  for (const outId of idsToDelete) {
    refsToDelete.push(doc(db, `users/${uid}/channels/${channelId}/outputs/${outId}`));
  }

  const MAX_BATCH_DELETE_OPS = 400;
  let totalDeleted = 0;
  for (let i = 0; i < refsToDelete.length; i += MAX_BATCH_DELETE_OPS) {
    const chunk = refsToDelete.slice(i, i + MAX_BATCH_DELETE_OPS);
    const delBatch = writeBatch(db);
    for (const ref of chunk) {
      delBatch.delete(ref);
    }
    await withFirestoreWriteTimeout(delBatch.commit());
    recordFirestoreDelete(chunk.length);
    totalDeleted += chunk.length;
  }
  return totalDeleted;
}

/**
 * Mục 3.2 & 3.3: Duyệt một phiên bản đầu ra Agent (và đồng bộ các mục lịch nếu là Planner) + cập nhật state/pipeline trong 1 writeBatch duy nhất.
 * Khi enableReadTimeStaleness = true, KHÔNG ghi đè hàng loạt tài liệu phụ thuộc sang 'stale' (tiết kiệm N lệnh ghi)!
 */
export async function approveOutputAndSyncStateAtomically(params: {
  uid: string;
  targetOutput?: AgentOutput;
  approvedOutput?: AgentOutput;
  previousApprovedSameStep?: AgentOutput[];
  previousApprovedSameAgent?: AgentOutput[];
  staleDownstreamOutputs?: AgentOutput[];
  channel: Channel;
  updatedOutputs?: AgentOutput[];
  allChannelOutputs?: AgentOutput[];
  allChannelOutputsAfterApproval?: AgentOutput[];
  allChannelItems?: CalendarItem[];
  itemsToSave?: CalendarItem[];
  duplicateIdsToDelete?: string[];
  pruneStaleFirestorePlannerItems?: boolean;
  outputIdsToDelete?: string[];
  pruneFirestoreOutputsContext?: PruneFirestoreItemOutputsContext;
  allChannelItemsCount?: number;
  winningCount?: number;
  metricsCount?: number;
}): Promise<PipelineStateSummary> {
  const {
    uid,
    channel,
    itemsToSave = [],
    pruneStaleFirestorePlannerItems = false,
    outputIdsToDelete = [],
    pruneFirestoreOutputsContext
  } = params;
  const cachedState = getCachedPipelineState(uid, channel.id);
  const allChannelItems =
    params.allChannelItems && params.allChannelItems.length > 0
      ? params.allChannelItems
      : itemsToSave.length > 0
        ? itemsToSave
        : cachedState?.calendarSummary || [];
  const previousApprovedSameStep =
    params.previousApprovedSameStep || params.previousApprovedSameAgent || [];
  const targetOutput = (params.targetOutput || params.approvedOutput)!;
  const updatedOutputs =
    params.updatedOutputs ||
    params.allChannelOutputsAfterApproval ||
    params.allChannelOutputs ||
    [targetOutput];
  const flags = getFirebaseOptimizationFlags();
  const nowIso = targetOutput.approvedAt || new Date().toISOString();

  const normalizedApprovedOutput: AgentOutput = stripUndefined({
    ...migrateAgentOutputInMemory(targetOutput as Record<string, any>, uid),
    ownerId: uid,
    status: 'approved',
    approvedAt: nowIso,
    ...(targetOutput.basedOn ? { basedOn: targetOutput.basedOn } : {}),
    platformIdAtCreation: targetOutput.platformIdAtCreation || channel.platformId,
    schemaVersion: SCHEMA_VERSION
  });

  const previousApprovedIdSet = new Set(
    previousApprovedSameStep
      .filter((prev) => prev.id !== normalizedApprovedOutput.id)
      .map((prev) => prev.id)
  );

  const outputsBeforePrune = [
    ...updatedOutputs
      .filter((o) => o.id !== normalizedApprovedOutput.id)
      .map((o) => (previousApprovedIdSet.has(o.id) ? { ...o, status: 'draft' as const } : o)),
    normalizedApprovedOutput
  ];

  // Dọn phiên bản cũ chưa duyệt của cùng (channelId, agentId, itemId) vượt quá MAX_VERSIONS_PER_AGENT_STEP (5),
  // đảm bảo khi Import JSON hoặc chỉnh sửa thủ công lặp lại nhiều lần (isNewOutput: true) không phình Firestore.
  const prunedDraftOutputIds = selectExcessUnapprovedOutputIds({
    outputs: outputsBeforePrune,
    channelId: channel.id,
    agentId: normalizedApprovedOutput.agentId,
    itemId: normalizedApprovedOutput.itemId ?? null,
    keepApprovedId: normalizedApprovedOutput.id,
    maxUnapproved: FIREBASE_BUDGET_CONSTANTS.MAX_VERSIONS_PER_AGENT_STEP
  });
  const prunedDraftOutputIdSet = new Set(prunedDraftOutputIds);

  const outputsForSummary = outputsBeforePrune.filter((o) => !prunedDraftOutputIdSet.has(o.id));

  const { items: dedupedChannelItems, duplicateIdsToDelete: dedupedDups } =
    deduplicateChannelCalendarItems(allChannelItems);
  const activeItemIds = new Set<string>([
    ...dedupedChannelItems.map((i) => i.id),
    ...itemsToSave.map((i) => i.id)
  ]);
  const staleFirestorePlannerIds: string[] = [];
  if (pruneStaleFirestorePlannerItems) {
    try {
      const existingSnap = await getDocs(
        collection(db, `users/${uid}/channels/${channel.id}/items`)
      );
      recordFirestoreRead(Math.max(1, existingSnap.docs.length), {
        fromCache: existingSnap.metadata?.fromCache,
        operationLabel: 'Dọn mục lịch Planner cũ trên Firestore'
      });
      for (const docSnap of existingSnap.docs) {
        if (activeItemIds.has(docSnap.id)) continue;
        const raw = docSnap.data() as Record<string, unknown>;
        const originMeta = resolveCalendarItemOriginMeta({
          id: docSnap.id,
          channelId: String(raw?.channelId || channel.id),
          origin:
            raw?.origin === 'manual' || raw?.origin === 'adapter' || raw?.origin === 'planner'
              ? raw.origin
              : 'planner'
        });
        if (originMeta.kind === 'planner') {
          staleFirestorePlannerIds.push(docSnap.id);
        }
      }
    } catch {
      // Bỏ qua lỗi đọc mạng khi dọn bổ sung để không chặn việc lưu kế hoạch mới
    }
  }
  const duplicateIdsToDelete = Array.from(
    new Set([
      ...(params.duplicateIdsToDelete || []),
      ...dedupedDups,
      ...staleFirestorePlannerIds
    ])
  ).filter((id) => !activeItemIds.has(id));

  const summary = buildPipelineStateSummary({
    ownerId: uid,
    channelId: channel.id,
    platformId: channel.platformId,
    outputs: outputsForSummary,
    items: dedupedChannelItems,
    winningCount: params.winningCount ?? cachedState?.winningCount,
    metricsCount: params.metricsCount ?? cachedState?.metricsCount
  });

  setCachedPipelineState(uid, channel.id, summary);

  if (flags.enableBatchWrites) {
    const batch = writeBatch(db);
    let writeCount = 0;

    // 1. Ghi/cập nhật bản được chọn sang approved (dùng set merge để an toàn kể cả khi tài liệu chưa từng lưu)
    const targetRef = doc(
      db,
      `users/${uid}/channels/${channel.id}/outputs/${normalizedApprovedOutput.id}`
    );
    batch.set(targetRef, normalizedApprovedOutput, { merge: true });
    writeCount += 1;

    // 2. Hạ bản approved cũ của CÙNG bước (cùng agentId & itemId) về draft (bỏ qua nếu đã nằm trong danh sách cắt gọn)
    for (const prev of previousApprovedSameStep) {
      if (prev.id === normalizedApprovedOutput.id || prunedDraftOutputIdSet.has(prev.id)) continue;
      const normalizedPrev: AgentOutput = stripUndefined({
        ...migrateAgentOutputInMemory(prev as Record<string, any>, uid),
        ownerId: uid,
        status: 'draft',
        schemaVersion: SCHEMA_VERSION
      });
      batch.set(
        doc(db, `users/${uid}/channels/${channel.id}/outputs/${prev.id}`),
        normalizedPrev,
        { merge: true }
      );
      writeCount += 1;
    }

    // 2b. Xóa các bản nháp cũ dư thừa vượt MAX_VERSIONS_PER_AGENT_STEP trong cùng writeBatch nguyên tử
    for (const prunedId of prunedDraftOutputIds) {
      batch.delete(doc(db, `users/${uid}/channels/${channel.id}/outputs/${prunedId}`));
    }

    // 3. Nếu đang duyệt Planner kèm danh sách mục lịch 30 ngày cần đồng bộ -> ghi chung trong cùng 1 writeBatch nguyên tử!
    for (const item of itemsToSave) {
      const normalizedItem = stripUndefined({
        ...migrateCalendarItemInMemory(item as Record<string, any>, uid),
        ownerId: uid,
        channelId: channel.id,
        platformIdAtCreation: item.platformIdAtCreation || channel.platformId,
        schemaVersion: SCHEMA_VERSION
      });
      const itemRef = doc(db, `users/${uid}/channels/${channel.id}/items/${normalizedItem.id}`);
      batch.set(itemRef, normalizedItem, { merge: true });
      writeCount += 1;
    }

    for (const dupId of duplicateIdsToDelete) {
      batch.delete(doc(db, `users/${uid}/channels/${channel.id}/items/${dupId}`));
    }

    // 4. Cập nhật tài liệu tóm tắt state/pipeline
    if (flags.enablePipelineStateSummaryDoc && normalizedApprovedOutput.itemId === null) {
      const stateRef = doc(db, `users/${uid}/channels/${channel.id}/state/pipeline`);
      batch.set(stateRef, stripUndefined(summary));
      writeCount += 1;
    }

    await withFirestoreWriteTimeout(batch.commit());
    recordFirestoreWrite(writeCount);
    const totalBatchDeletes = duplicateIdsToDelete.length + prunedDraftOutputIds.length;
    if (totalBatchDeletes > 0) {
      recordFirestoreDelete(totalBatchDeletes);
    }
  } else {
    // Chế độ Baseline (không gộp batch)
    await withFirestoreWriteTimeout(
      setDoc(
        doc(db, `users/${uid}/channels/${channel.id}/outputs/${normalizedApprovedOutput.id}`),
        normalizedApprovedOutput,
        { merge: true }
      )
    );
    recordFirestoreWrite(1);
    for (const prev of previousApprovedSameStep) {
      if (prev.id === normalizedApprovedOutput.id || prunedDraftOutputIdSet.has(prev.id)) continue;
      const normalizedPrev: AgentOutput = stripUndefined({
        ...migrateAgentOutputInMemory(prev as Record<string, any>, uid),
        ownerId: uid,
        status: 'draft',
        schemaVersion: SCHEMA_VERSION
      });
      await withFirestoreWriteTimeout(
        setDoc(
          doc(db, `users/${uid}/channels/${channel.id}/outputs/${prev.id}`),
          normalizedPrev,
          { merge: true }
        )
      );
      recordFirestoreWrite(1);
    }
    for (const prunedId of prunedDraftOutputIds) {
      await withFirestoreWriteTimeout(
        deleteDoc(doc(db, `users/${uid}/channels/${channel.id}/outputs/${prunedId}`))
      );
      recordFirestoreDelete(1);
    }
    for (const item of itemsToSave) {
      const normalizedItem = stripUndefined({
        ...migrateCalendarItemInMemory(item as Record<string, any>, uid),
        ownerId: uid,
        channelId: channel.id,
        platformIdAtCreation: item.platformIdAtCreation || channel.platformId,
        schemaVersion: SCHEMA_VERSION
      });
      await withFirestoreWriteTimeout(
        setDoc(
          doc(db, `users/${uid}/channels/${channel.id}/items/${normalizedItem.id}`),
          normalizedItem,
          { merge: true }
        )
      );
      recordFirestoreWrite(1);
    }
    for (const dupId of duplicateIdsToDelete) {
      await withFirestoreWriteTimeout(
        deleteDoc(doc(db, `users/${uid}/channels/${channel.id}/items/${dupId}`))
      );
      recordFirestoreDelete(1);
    }
  }

  if (outputIdsToDelete.length > 0 || pruneFirestoreOutputsContext) {
    await purgeObsoleteFirestoreItemOutputs({
      uid,
      channelId: channel.id,
      outputIdsToDelete,
      protectedOutputIds: [normalizedApprovedOutput.id],
      pruneContext: pruneFirestoreOutputsContext
    });
  }

  removeUnsavedAgentOutput(normalizedApprovedOutput.id);
  markFirestoreHealthy();
  return summary;
}

/**
 * Mục 3.3: Đồng bộ 30 mục lịch từ Planner bằng 1 writeBatch duy nhất (thay vì 30 lệnh setDoc rời rạc)
 */
export async function syncPlannerItemsBatchAtomically(params: {
  uid: string;
  channel: Channel;
  itemsToWrite?: CalendarItem[];
  itemsToSave?: CalendarItem[];
  duplicateIdsToDelete?: string[];
  pruneStaleFirestorePlannerItems?: boolean;
  outputIdsToDelete?: string[];
  pruneFirestoreOutputsContext?: PruneFirestoreItemOutputsContext;
  allChannelOutputs: AgentOutput[];
  allChannelItems?: CalendarItem[];
  plannerOutput?: AgentOutput;
  previousApprovedPlanners?: AgentOutput[];
  totalChannelItemsCount?: number;
  winningCount?: number;
  metricsCount?: number;
}): Promise<PipelineStateSummary | void> {
  const {
    uid,
    channel,
    allChannelOutputs,
    plannerOutput,
    previousApprovedPlanners = [],
    pruneStaleFirestorePlannerItems = false,
    outputIdsToDelete = [],
    pruneFirestoreOutputsContext
  } = params;
  const itemsToWrite = params.itemsToWrite || params.itemsToSave || [];
  const cachedState = getCachedPipelineState(uid, channel.id);
  const allChannelItems =
    params.allChannelItems && params.allChannelItems.length > 0
      ? params.allChannelItems
      : itemsToWrite.length > 0
        ? itemsToWrite
        : cachedState?.calendarSummary || [];
  if (
    itemsToWrite.length === 0 &&
    allChannelItems.length === 0 &&
    (params.duplicateIdsToDelete?.length ?? 0) === 0
  ) {
    return;
  }

  const isPromotingNewPlanner =
    Boolean(plannerOutput) && plannerOutput?.status === 'approved';

  // Đảm bảo không ghi đè nhầm bản approved do closure cũ, nhưng CHO PHÉP hạ bản Planner cũ về draft
  // và đánh dấu stale các bước phụ thuộc khi một bản Planner mới hơn vừa được duyệt/đồng bộ
  const cachedOutputs = cachedState
    ? extractOutputsFromPipelineStateSummary(cachedState, channel.platformId)
    : [];
  const mergedOutputsMap = new Map<string, AgentOutput>();
  for (const co of cachedOutputs) {
    mergedOutputsMap.set(co.id, co);
  }
  for (const ao of allChannelOutputs) {
    const existing = mergedOutputsMap.get(ao.id);
    const isDemotedOlderPlanner =
      isPromotingNewPlanner &&
      ao.agentId === 'planner' &&
      (ao.itemId ?? null) === null &&
      ao.id !== plannerOutput?.id;
    const isMarkedStale = ao.status === 'stale';
    if (
      existing &&
      existing.status === 'approved' &&
      ao.status !== 'approved' &&
      !isDemotedOlderPlanner &&
      !isMarkedStale
    ) {
      mergedOutputsMap.set(ao.id, existing);
    } else {
      mergedOutputsMap.set(ao.id, ao);
    }
  }
  if (plannerOutput) {
    const existingPlanner = mergedOutputsMap.get(plannerOutput.id);
    const effectiveStatus =
      plannerOutput.status === 'approved' || existingPlanner?.status === 'approved'
        ? 'approved'
        : plannerOutput.status;
    mergedOutputsMap.set(plannerOutput.id, {
      ...plannerOutput,
      ownerId: uid,
      status: effectiveStatus,
      approvedAt:
        effectiveStatus === 'approved'
          ? plannerOutput.approvedAt || existingPlanner?.approvedAt || new Date().toISOString()
          : plannerOutput.approvedAt
    });
    if (effectiveStatus === 'approved') {
      for (const [id, out] of mergedOutputsMap.entries()) {
        if (
          id !== plannerOutput.id &&
          out.agentId === 'planner' &&
          (out.itemId ?? null) === null &&
          out.status === 'approved'
        ) {
          mergedOutputsMap.set(id, { ...out, ownerId: uid, status: 'draft' });
        }
      }
    }
  }

  const { items: dedupedChannelItems, duplicateIdsToDelete: dedupedDups } =
    deduplicateChannelCalendarItems(allChannelItems);
  const activeItemIds = new Set<string>([
    ...dedupedChannelItems.map((i) => i.id),
    ...itemsToWrite.map((i) => i.id)
  ]);
  const staleFirestorePlannerIds: string[] = [];
  if (pruneStaleFirestorePlannerItems) {
    try {
      const existingSnap = await getDocs(
        collection(db, `users/${uid}/channels/${channel.id}/items`)
      );
      recordFirestoreRead(Math.max(1, existingSnap.docs.length), {
        fromCache: existingSnap.metadata?.fromCache,
        operationLabel: 'Dọn mục lịch Planner cũ trên Firestore'
      });
      for (const docSnap of existingSnap.docs) {
        if (activeItemIds.has(docSnap.id)) continue;
        const raw = docSnap.data() as Record<string, unknown>;
        const originMeta = resolveCalendarItemOriginMeta({
          id: docSnap.id,
          channelId: String(raw?.channelId || channel.id),
          origin:
            raw?.origin === 'manual' || raw?.origin === 'adapter' || raw?.origin === 'planner'
              ? raw.origin
              : 'planner'
        });
        if (originMeta.kind === 'planner') {
          staleFirestorePlannerIds.push(docSnap.id);
        }
      }
    } catch {
      // Bỏ qua lỗi đọc mạng khi dọn bổ sung để không chặn việc lưu kế hoạch mới
    }
  }
  const duplicateIdsToDelete = Array.from(
    new Set([
      ...(params.duplicateIdsToDelete || []),
      ...dedupedDups,
      ...staleFirestorePlannerIds
    ])
  ).filter((id) => !activeItemIds.has(id));

  const summary = buildPipelineStateSummary({
    ownerId: uid,
    channelId: channel.id,
    platformId: channel.platformId,
    outputs: Array.from(mergedOutputsMap.values()),
    items: dedupedChannelItems,
    winningCount: params.winningCount ?? cachedState?.winningCount,
    metricsCount: params.metricsCount ?? cachedState?.metricsCount
  });

  setCachedPipelineState(uid, channel.id, summary);

  const batch = writeBatch(db);
  let writeCount = 0;

  // Đồng bộ trạng thái Planner mới được duyệt và hạ các bản Planner cũ về draft ngay trong cùng 1 writeBatch
  if (plannerOutput && plannerOutput.status === 'approved') {
    const normalizedPlanner = stripUndefined({
      ...migrateAgentOutputInMemory(plannerOutput as Record<string, any>, uid),
      ownerId: uid,
      status: 'approved' as const,
      approvedAt: plannerOutput.approvedAt || new Date().toISOString(),
      platformIdAtCreation: plannerOutput.platformIdAtCreation || channel.platformId,
      schemaVersion: SCHEMA_VERSION
    });
    batch.set(
      doc(db, `users/${uid}/channels/${channel.id}/outputs/${normalizedPlanner.id}`),
      normalizedPlanner,
      { merge: true }
    );
    writeCount += 1;

    for (const prev of previousApprovedPlanners) {
      if (prev.id === normalizedPlanner.id) continue;
      const normalizedPrev = stripUndefined({
        ...migrateAgentOutputInMemory(prev as Record<string, any>, uid),
        ownerId: uid,
        status: 'draft' as const,
        schemaVersion: SCHEMA_VERSION
      });
      batch.set(
        doc(db, `users/${uid}/channels/${channel.id}/outputs/${prev.id}`),
        normalizedPrev,
        { merge: true }
      );
      writeCount += 1;
    }
  }

  for (const item of itemsToWrite) {
    const normalizedItem = stripUndefined({
      ...migrateCalendarItemInMemory(item as Record<string, any>, uid),
      ownerId: uid,
      channelId: channel.id,
      platformIdAtCreation: item.platformIdAtCreation || channel.platformId,
      schemaVersion: SCHEMA_VERSION
    });
    const itemRef = doc(db, `users/${uid}/channels/${channel.id}/items/${normalizedItem.id}`);
    batch.set(itemRef, normalizedItem, { merge: true });
    writeCount += 1;
  }

  for (const dupId of duplicateIdsToDelete) {
    batch.delete(doc(db, `users/${uid}/channels/${channel.id}/items/${dupId}`));
  }

  if (getFirebaseOptimizationFlags().enablePipelineStateSummaryDoc) {
    const stateRef = doc(db, `users/${uid}/channels/${channel.id}/state/pipeline`);
    batch.set(stateRef, stripUndefined(summary));
    writeCount += 1;
  }

  if (writeCount > 0 || duplicateIdsToDelete.length > 0) {
    await withFirestoreWriteTimeout(batch.commit());
    if (writeCount > 0) {
      recordFirestoreWrite(writeCount, { operationLabel: 'Đồng bộ Lịch 30 ngày (writeBatch)' });
    }
    if (duplicateIdsToDelete.length > 0) {
      recordFirestoreDelete(duplicateIdsToDelete.length);
    }
  }
  if (outputIdsToDelete.length > 0 || pruneFirestoreOutputsContext) {
    await purgeObsoleteFirestoreItemOutputs({
      uid,
      channelId: channel.id,
      outputIdsToDelete,
      protectedOutputIds: plannerOutput ? [plannerOutput.id] : [],
      pruneContext: pruneFirestoreOutputsContext
    });
  }

  markFirestoreHealthy();
  return summary;
}

/**
 * Mục 4: Đồng bộ lại toàn bộ các AgentOutput đang nằm trong Local Recovery Buffer lên Firestore
 */
export async function flushUnsavedOutputsToFirestore(uid: string): Promise<{
  syncedCount: number;
  remainingCount: number;
}> {
  const buffered = getUnsavedOutputsBuffer();
  if (buffered.length === 0) {
    return { syncedCount: 0, remainingCount: 0 };
  }

  let syncedCount = 0;
  const batch = writeBatch(db);
  for (const out of buffered) {
    const outRef = doc(db, `users/${uid}/channels/${out.channelId}/outputs/${out.id}`);
    batch.set(
      outRef,
      stripUndefined({
        ...out,
        ownerId: uid,
        schemaVersion: SCHEMA_VERSION
      })
    );
    syncedCount += 1;
  }

  await batch.commit();
  recordFirestoreWrite(syncedCount, { operationLabel: 'Đồng bộ lại kết quả từ Recovery Buffer' });
  clearUnsavedOutputsBuffer();
  markFirestoreHealthy('Đã đồng bộ toàn bộ kết quả lưu tạm lên Firestore.');
  return { syncedCount, remainingCount: 0 };
}

/**
 * Mục 3.6: Quản lý tối đa 2 Listener realtime (1 cho danh sách channels, 1 cho state/pipeline của kênh đang chọn)
 */
let activeChannelsUnsub: (() => void) | null = null;
let activeChannelsUid: string | null = null;
let latestOnChannelsSnapshot: ((channels: Channel[]) => void) | null = null;
let activePipelineStateUnsub: (() => void) | null = null;

export function unsubscribeAllRealtimeListeners(): void {
  if (activeChannelsUnsub) {
    activeChannelsUnsub();
    activeChannelsUnsub = null;
    activeChannelsUid = null;
    latestOnChannelsSnapshot = null;
    unregisterActiveFirestoreListener('listener_channels');
  }
  if (activePipelineStateUnsub) {
    activePipelineStateUnsub();
    activePipelineStateUnsub = null;
    unregisterActiveFirestoreListener('listener_pipeline_state');
  }
  clearAllTrackedListeners();
}

export function subscribeSelectiveWorkspaceListeners(params: {
  uid: string;
  activeChannelId: string | null;
  onChannelsSnapshot?: (channels: Channel[]) => void;
  onChannelsUpdate?: (channels: Channel[]) => void;
  onPipelineStateSnapshot?: (summary: PipelineStateSummary) => void;
  onPipelineStateUpdate?: (summary: PipelineStateSummary) => void;
}): () => void {
  const flags = getFirebaseOptimizationFlags();
  if (!flags.enableSelectiveListeners || !auth.currentUser) {
    unsubscribeAllRealtimeListeners();
    return () => undefined;
  }

  const { uid, activeChannelId } = params;
  const onChannelsSnapshot = params.onChannelsSnapshot || params.onChannelsUpdate;
  const onPipelineStateSnapshot = params.onPipelineStateSnapshot || params.onPipelineStateUpdate;

  // Nếu đổi tài khoản (uid khác), hủy listener danh sách kênh cũ trước khi đăng ký mới
  if (activeChannelsUnsub && activeChannelsUid !== uid) {
    activeChannelsUnsub();
    activeChannelsUnsub = null;
    activeChannelsUid = null;
    latestOnChannelsSnapshot = null;
    unregisterActiveFirestoreListener('listener_channels');
  }

  if (onChannelsSnapshot) {
    latestOnChannelsSnapshot = onChannelsSnapshot;
  }

  // Listener 1: Danh sách kênh của người dùng (tối đa 50 kênh) — giữ ổn định theo uid, không hủy/đọc lại khi chỉ đổi kênh đang chọn
  if (!activeChannelsUnsub && onChannelsSnapshot) {
    const channelsPath = `users/${uid}/channels`;
    const q = query(
      collection(db, channelsPath),
      limit(FIREBASE_BUDGET_CONSTANTS.DEFAULT_LIST_LIMIT)
    );
    activeChannelsUid = uid;
    registerActiveFirestoreListener('listener_channels', channelsPath);
    activeChannelsUnsub = onSnapshot(
      q,
      (snap) => {
        const changes = snap.docChanges().length;
        recordFirestoreRealtimeUpdate(changes, {
          fromCache: snap.metadata.fromCache,
          operationLabel: 'Realtime: Danh sách kênh'
        });
        const list = snap.docs.map((d) =>
          migrateChannelInMemory(d.data() as Record<string, any>, uid)
        );
        setCachedChannels(uid, list);
        latestOnChannelsSnapshot?.(list);
      },
      (err) => {
        markFirestoreDegraded(err);
      }
    );
  }

  // Listener 2: Tài liệu state/pipeline của đúng kênh đang mở (hủy ngay listener kênh cũ khi đổi kênh)
  if (activePipelineStateUnsub) {
    activePipelineStateUnsub();
    activePipelineStateUnsub = null;
    unregisterActiveFirestoreListener('listener_pipeline_state');
  }

  let currentPipelineUnsub: (() => void) | null = null;
  if (activeChannelId && onPipelineStateSnapshot && flags.enablePipelineStateSummaryDoc) {
    const statePath = `users/${uid}/channels/${activeChannelId}/state/pipeline`;
    registerActiveFirestoreListener('listener_pipeline_state', statePath);
    currentPipelineUnsub = onSnapshot(
      doc(db, statePath),
      (snap) => {
        if (!snap.exists()) return;
        recordFirestoreRealtimeUpdate(1, {
          fromCache: snap.metadata.fromCache,
          operationLabel: 'Realtime: state/pipeline'
        });
        const summary = snap.data() as PipelineStateSummary;
        setCachedPipelineState(uid, activeChannelId, summary);
        onPipelineStateSnapshot(summary);
      },
      (err) => {
        markFirestoreDegraded(err);
      }
    );
    activePipelineStateUnsub = currentPipelineUnsub;
  }

  return () => {
    if (currentPipelineUnsub && activePipelineStateUnsub === currentPipelineUnsub) {
      activePipelineStateUnsub();
      activePipelineStateUnsub = null;
      unregisterActiveFirestoreListener('listener_pipeline_state');
    }
  };
}

/**
 * Mục 4.2 & 4.3 (v2.3): Quản lý siêu dữ liệu DriveMediaAsset (outputs/{outputId}/assets/{assetId})
 * và Cấu hình Chế độ Sản xuất & Ngân sách (budgetConfig/current)
 */
const VALID_ASSET_AGENT_IDS = new Set([
  'research',
  'strategy',
  'planner',
  'script',
  'packaging',
  'production',
  'image_gen',
  'video_gen',
  'video_edit',
  'qa',
  'post_publisher',
  'analytics',
  'adapter'
]);

const VALID_ASSET_KINDS = new Set(['image', 'video', 'audio', 'subtitle', 'manifest']);
const VALID_ASSET_SOURCES = new Set([
  'api_generated',
  'manual_imported',
  'canvas_composite',
  'timeline_export'
]);
const VALID_SYNC_STATUSES = new Set([
  'local_only',
  'queued',
  'uploading',
  'synced',
  'failed'
]);

function sanitizeFirestoreDocId(rawId: string | undefined | null, fallbackPrefix: string): string {
  const cleaned = String(rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  return cleaned.length >= 1 ? cleaned : `${fallbackPrefix}_${Date.now().toString(36)}`;
}

function clampOptStr(
  val: unknown,
  maxLen: number
): string | null | undefined {
  if (val === undefined) return undefined;
  if (val === null) return null;
  const s = String(val);
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function defaultMimeTypeForKind(kind: string): string {
  switch (kind) {
    case 'image':
      return 'image/png';
    case 'video':
      return 'video/mp4';
    case 'audio':
      return 'audio/wav';
    case 'subtitle':
      return 'text/plain';
    case 'manifest':
      return 'application/json';
    default:
      return 'application/octet-stream';
  }
}

export function sanitizeDriveMediaAssetForFirestore(params: {
  uid: string;
  channelId: string;
  outputId: string;
  asset: import('../../types/domain').DriveMediaAsset;
}): Record<string, unknown> {
  const { uid, channelId, outputId, asset } = params;
  const nowIso = new Date().toISOString();

  const safeChannelId = sanitizeFirestoreDocId(channelId || asset.channelId, 'ch');
  const safeOutputId = sanitizeFirestoreDocId(outputId || asset.outputId, 'out');
  const safeAssetId = sanitizeFirestoreDocId(asset.id, 'asset');

  const kind = VALID_ASSET_KINDS.has(asset.kind) ? asset.kind : 'video';
  const source = VALID_ASSET_SOURCES.has(asset.source) ? asset.source : 'manual_imported';
  const agentId = VALID_ASSET_AGENT_IDS.has(asset.agentId)
    ? asset.agentId
    : kind === 'image'
      ? 'image_gen'
      : 'video_gen';

  const rawFileName = String(asset.fileName || asset.driveFileName || `${safeAssetId}.${kind}`).trim();
  const safeFileName = (rawFileName.length >= 1 ? rawFileName : `${safeAssetId}.${kind}`).slice(
    0,
    500
  );

  const rawMime = String(asset.mimeType || '').trim();
  const safeMimeType = (
    rawMime.length >= 3 ? rawMime : defaultMimeTypeForKind(kind)
  ).slice(0, 128);

  const rawSize = Number(asset.sizeBytes);
  const safeSizeBytes =
    Number.isFinite(rawSize) && rawSize >= 0 ? Math.min(rawSize, 5368709120) : 0;

  const syncStatus = VALID_SYNC_STATUSES.has(asset.driveSyncStatus)
    ? asset.driveSyncStatus
    : 'local_only';

  return stripUndefined({
    id: safeAssetId,
    ownerId: uid,
    channelId: safeChannelId,
    itemId: clampOptStr(asset.itemId, 128),
    outputId: safeOutputId,
    agentId,
    sceneNumber:
      typeof asset.sceneNumber === 'number' && Number.isFinite(asset.sceneNumber)
        ? asset.sceneNumber
        : null,
    slotKey: clampOptStr(asset.slotKey, 128) || 'media_slot',
    kind,
    source,
    productionModeAtCreation: clampOptStr(asset.productionModeAtCreation, 64) || 'manual_all',
    fileName: safeFileName,
    driveFileName: clampOptStr(asset.driveFileName, 500),
    driveTypeFolderName: clampOptStr(asset.driveTypeFolderName, 200),
    driveRelativePath: clampOptStr(asset.driveRelativePath, 1000),
    mimeType: safeMimeType,
    sizeBytes: safeSizeBytes,
    width:
      typeof asset.width === 'number' && Number.isFinite(asset.width) ? asset.width : undefined,
    height:
      typeof asset.height === 'number' && Number.isFinite(asset.height) ? asset.height : undefined,
    durationSec:
      typeof asset.durationSec === 'number' && Number.isFinite(asset.durationSec)
        ? asset.durationSec
        : undefined,
    aspectRatio: clampOptStr(asset.aspectRatio, 32),
    fitMode: clampOptStr(asset.fitMode, 32),
    overlayTextVi: clampOptStr(asset.overlayTextVi, 5000),
    driveFileId: clampOptStr(asset.driveFileId, 256) ?? null,
    driveFolderId: clampOptStr(asset.driveFolderId, 256) ?? null,
    driveChannelFolderId: clampOptStr(asset.driveChannelFolderId, 256) ?? null,
    driveDayFolderId: clampOptStr(asset.driveDayFolderId, 256) ?? null,
    driveFolderWebViewLink: clampOptStr(asset.driveFolderWebViewLink, 1000) ?? null,
    driveWebViewLink: clampOptStr(asset.driveWebViewLink, 1000) ?? null,
    driveSyncStatus: syncStatus,
    driveError: clampOptStr(asset.driveError, 5000) ?? null,
    promptUsed: clampOptStr(asset.promptUsed, 20000),
    modelUsed: clampOptStr(asset.modelUsed, 256),
    estimatedCostUsd:
      typeof asset.estimatedCostUsd === 'number' && Number.isFinite(asset.estimatedCostUsd)
        ? asset.estimatedCostUsd
        : undefined,
    createdAt: clampOptStr(asset.createdAt, 64) || nowIso,
    updatedAt: nowIso,
    schemaVersion: SCHEMA_VERSION
  });
}

export const MEDIA_READ_CACHE_TTL_MS = 3 * 60 * 1000;

const outputMediaAssetsCache = new Map<
  string,
  { fetchedAtMs: number; items: import('../../types/domain').DriveMediaAsset[] }
>();
const outputMediaAssetsInFlight = new Map<
  string,
  Promise<import('../../types/domain').DriveMediaAsset[]>
>();

const channelBudgetConfigCache = new Map<
  string,
  { fetchedAtMs: number; config: import('../../types/domain').ChannelBudgetConfig | null }
>();
const channelBudgetConfigInFlight = new Map<
  string,
  Promise<import('../../types/domain').ChannelBudgetConfig | null>
>();

export function clearMediaReadCachesForTest(): void {
  outputMediaAssetsCache.clear();
  outputMediaAssetsInFlight.clear();
  channelBudgetConfigCache.clear();
  channelBudgetConfigInFlight.clear();
}

export async function loadOutputDriveMediaAssets(params: {
  uid: string;
  channelId: string;
  outputId: string;
  forceRefresh?: boolean;
}): Promise<import('../../types/domain').DriveMediaAsset[]> {
  const { uid, channelId, outputId, forceRefresh = false } = params;
  const effectiveUid = auth.currentUser?.uid || uid;
  if (!auth.currentUser || !effectiveUid || effectiveUid === 'local' || !channelId || !outputId) {
    return [];
  }
  const cacheKey = `${effectiveUid}::${channelId}::${outputId}`;
  const now = Date.now();
  if (!forceRefresh) {
    const cached = outputMediaAssetsCache.get(cacheKey);
    if (cached && now - cached.fetchedAtMs < MEDIA_READ_CACHE_TTL_MS) {
      return cached.items;
    }
    const existing = outputMediaAssetsInFlight.get(cacheKey);
    if (existing) {
      return existing;
    }
  }

  const assetsPath = `users/${effectiveUid}/channels/${channelId}/outputs/${outputId}/assets`;
  const task = (async () => {
    try {
      const snap = await getDocs(query(collection(db, assetsPath), limit(100)));
      recordFirestoreRead(Math.max(1, snap.docs.length), {
        fromCache: snap.metadata?.fromCache,
        operationLabel: 'Đọc danh sách tài sản Drive của Output'
      });
      const items = snap.docs.map((d) => d.data() as import('../../types/domain').DriveMediaAsset);
      outputMediaAssetsCache.set(cacheKey, { fetchedAtMs: Date.now(), items });
      return items;
    } catch {
      return [];
    }
  })().finally(() => {
    outputMediaAssetsInFlight.delete(cacheKey);
  });

  outputMediaAssetsInFlight.set(cacheKey, task);
  return task;
}

export async function saveOutputDriveMediaAsset(params: {
  uid: string;
  channelId: string;
  outputId: string;
  asset: import('../../types/domain').DriveMediaAsset;
  silent?: boolean;
}): Promise<void> {
  const { uid, channelId, outputId, asset, silent = false } = params;
  const effectiveUid = auth.currentUser?.uid || uid;
  if (!auth.currentUser || !effectiveUid || effectiveUid === 'local') {
    return;
  }
  const payload = sanitizeDriveMediaAssetForFirestore({
    uid: effectiveUid,
    channelId,
    outputId,
    asset
  });
  outputMediaAssetsCache.delete(`${effectiveUid}::${channelId}::${outputId}`);
  outputMediaAssetsCache.delete(`${effectiveUid}::${payload.channelId}::${payload.outputId}`);
  const assetPath = `users/${effectiveUid}/channels/${payload.channelId}/outputs/${payload.outputId}/assets/${payload.id}`;
  try {
    await setDoc(doc(db, assetPath), payload);
    recordFirestoreWrite(1, { operationLabel: 'Lưu siêu dữ liệu DriveMediaAsset' });
  } catch (firstErr) {
    try {
      await auth.currentUser.getIdToken(true);
      await setDoc(doc(db, assetPath), payload);
      recordFirestoreWrite(1, { operationLabel: 'Lưu siêu dữ liệu DriveMediaAsset' });
    } catch (retryErr) {
      if (!silent) {
        handleFirestoreError(retryErr || firstErr, OperationType.WRITE, assetPath);
      }
    }
  }
}

export async function deleteOutputDriveMediaAssetDoc(params: {
  uid: string;
  channelId: string;
  outputId: string;
  assetId: string;
  silent?: boolean;
}): Promise<void> {
  const { uid, channelId, outputId, assetId, silent = false } = params;
  const effectiveUid = auth.currentUser?.uid || uid;
  if (!auth.currentUser || !effectiveUid || effectiveUid === 'local') {
    return;
  }
  const safeChannelId = sanitizeFirestoreDocId(channelId, 'ch');
  const safeOutputId = sanitizeFirestoreDocId(outputId, 'out');
  const safeAssetId = sanitizeFirestoreDocId(assetId, 'asset');
  outputMediaAssetsCache.delete(`${effectiveUid}::${channelId}::${outputId}`);
  outputMediaAssetsCache.delete(`${effectiveUid}::${safeChannelId}::${safeOutputId}`);
  const assetPath = `users/${effectiveUid}/channels/${safeChannelId}/outputs/${safeOutputId}/assets/${safeAssetId}`;
  try {
    await deleteDoc(doc(db, assetPath));
    recordFirestoreDelete(1);
  } catch (err) {
    if (!silent) {
      handleFirestoreError(err, OperationType.DELETE, assetPath);
    }
  }
}

export async function loadChannelBudgetConfigDoc(params: {
  uid: string;
  channelId: string;
  forceRefresh?: boolean;
}): Promise<import('../../types/domain').ChannelBudgetConfig | null> {
  const { uid, channelId, forceRefresh = false } = params;
  const effectiveUid = auth.currentUser?.uid || uid;
  if (!auth.currentUser || !effectiveUid || effectiveUid === 'local' || !channelId) return null;
  const cacheKey = `${effectiveUid}::${channelId}`;
  const now = Date.now();
  if (!forceRefresh) {
    const cached = channelBudgetConfigCache.get(cacheKey);
    if (cached && now - cached.fetchedAtMs < MEDIA_READ_CACHE_TTL_MS) {
      return cached.config;
    }
    const existing = channelBudgetConfigInFlight.get(cacheKey);
    if (existing) {
      return existing;
    }
  }

  const path = `users/${effectiveUid}/channels/${channelId}/budgetConfig/current`;
  const task = (async () => {
    try {
      const snap = await getDoc(doc(db, path));
      recordFirestoreRead(1, {
        fromCache: snap.metadata?.fromCache,
        operationLabel: 'Đọc cấu hình Chế độ Sản xuất (budgetConfig/current)'
      });
      const cfg = snap.exists()
        ? (snap.data() as import('../../types/domain').ChannelBudgetConfig)
        : null;
      channelBudgetConfigCache.set(cacheKey, { fetchedAtMs: Date.now(), config: cfg });
      return cfg;
    } catch {
      return null;
    }
  })().finally(() => {
    channelBudgetConfigInFlight.delete(cacheKey);
  });

  channelBudgetConfigInFlight.set(cacheKey, task);
  return task;
}

export async function saveChannelBudgetConfigDoc(params: {
  uid: string;
  channelId: string;
  config: import('../../types/domain').ChannelBudgetConfig;
}): Promise<void> {
  const { uid, channelId, config } = params;
  const effectiveUid = auth.currentUser?.uid || uid;
  if (!auth.currentUser || !effectiveUid || effectiveUid === 'local' || !channelId) return;
  const path = `users/${effectiveUid}/channels/${channelId}/budgetConfig/current`;
  const payload = stripUndefined({
    id: 'current',
    ownerId: effectiveUid,
    channelId,
    productionMode: config.productionMode || 'manual_all',
    allowHighRes: Boolean(config.allowHighRes),
    allowPremiumTts: Boolean(config.allowPremiumTts),
    monthlyBudgetCapUsd: Number(config.monthlyBudgetCapUsd) || 0,
    singleVideoCapUsd: Number(config.singleVideoCapUsd) || 0,
    dailyBudgetCapUsd: Number(config.dailyBudgetCapUsd) || 0,
    effectiveFrom: clampOptStr(config.effectiveFrom, 64),
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString()
  });
  try {
    await setDoc(doc(db, path), payload);
    channelBudgetConfigCache.set(`${effectiveUid}::${channelId}`, {
      fetchedAtMs: Date.now(),
      config: payload as unknown as import('../../types/domain').ChannelBudgetConfig
    });
    recordFirestoreWrite(1, { operationLabel: 'Lưu Chế độ Sản xuất (budgetConfig/current)' });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}


