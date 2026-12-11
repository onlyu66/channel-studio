import {
  CHANNEL_STUDIO_API_HEADER,
  extractHtmlTitle,
  isAuthRedirectResponse,
  looksLikeHtmlPayload
} from './safeHttpJson';

export interface ServerWakeupResult {
  ready: boolean;
  attempts: number;
  waitedMs: number;
  reason?: 'awake' | 'timeout' | 'aborted' | 'auth_redirect';
  errorMessage?: string;
}

export interface WaitForApiServerReadyOptions {
  signal?: AbortSignal | null;
  forceProbe?: boolean;
  maxWaitMs?: number;
  pollDelaysMs?: number[];
  healthUrl?: string;
  fetcher?: (url: string, init?: RequestInit) => Promise<Response>;
  nowMs?: () => number;
}

const DEFAULT_MAX_WAIT_MS = 35_000;
const DEFAULT_POLL_DELAYS_MS = [
  1200, 1500, 2000, 2000, 2500, 2500, 3000, 3000, 3000, 3000, 3000, 3000, 3000
];

let lastServerAwakeAtMs = 0;
let inFlightWakeupProbe: Promise<ServerWakeupResult> | null = null;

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

function resolveRequestUrlString(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.pathname + input.search;
  return input.url || '';
}

/**
 * Xác định các endpoint thực thi AI/Media cần đảm bảo máy chủ Express đã thực sự thức dậy
 * (trả về /api/ready 200 JSON kèm X-Channel-Studio-Api: 1) trước khi gửi yêu cầu POST.
 */
export function isServerWakeupGatedUrl(input: RequestInfo | URL): boolean {
  const url = resolveRequestUrlString(input);
  return (
    /\/api\/agent\/run(?:\?|$)/i.test(url) ||
    /\/api\/gemini\/ping(?:\?|$)/i.test(url) ||
    /\/api\/media\/(?:image|tts|tts-free|music|video\/jobs|continuity-audit)(?:\/|\?|$)/i.test(url)
  );
}

/**
 * Kiểm tra xem phản hồi HTTP có chắc chắn đến từ Express API của Channel Studio hay không.
 */
export function isResponseFromAwakeApiServer(
  res: Pick<Response, 'headers'>
): boolean {
  return res.headers?.get(CHANNEL_STUDIO_API_HEADER) === '1';
}

export function markApiServerConfirmedAwake(nowMs: () => number = Date.now): void {
  lastServerAwakeAtMs = nowMs();
}

export function getLastApiServerAwakeAtMs(): number {
  return lastServerAwakeAtMs;
}

export function resetServerWakeupStateForTest(): void {
  lastServerAwakeAtMs = 0;
  inFlightWakeupProbe = null;
}

async function probeHealthOnce(params: {
  healthUrl: string;
  signal?: AbortSignal | null;
  fetcher: (url: string, init?: RequestInit) => Promise<Response>;
  nowMs: () => number;
}): Promise<{ ok: boolean; authRedirect: boolean }> {
  const { healthUrl, signal, fetcher, nowMs } = params;
  const separator = healthUrl.includes('?') ? '&' : '?';
  const probeUrl = `${healthUrl}${separator}_wake=${nowMs()}`;

  try {
    const res = await fetcher(probeUrl, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      signal: signal ?? undefined
    });

    if (isAuthRedirectResponse({ redirected: res.redirected, url: res.url })) {
      return { ok: false, authRedirect: true };
    }

    const contentType = res.headers?.get('content-type') || '';
    const hasApiHeader = isResponseFromAwakeApiServer(res);
    const rawText = await res.text().catch(() => '');

    if (looksLikeHtmlPayload(rawText, contentType)) {
      const htmlTitle = extractHtmlTitle(rawText);
      if (
        isAuthRedirectResponse({
          redirected: res.redirected,
          url: res.url,
          htmlTitle,
          bodySnippet: rawText.slice(0, 500)
        })
      ) {
        return { ok: false, authRedirect: true };
      }
      return { ok: false, authRedirect: false };
    }

    if (res.status === 200) {
      try {
        const parsed = JSON.parse(rawText) as { status?: string; service?: string };
        if (
          parsed?.status === 'ok' &&
          (hasApiHeader || parsed?.service === 'channel-studio')
        ) {
          return { ok: true, authRedirect: false };
        }
      } catch {
        return { ok: false, authRedirect: false };
      }
    }

    return { ok: false, authRedirect: false };
  } catch {
    return { ok: false, authRedirect: false };
  }
}

/**
 * Cổng chờ khởi động máy chủ (Server Wake-Up Gate):
 * Luôn kiểm tra GET /api/ready trước khi cho phép gửi POST /api/agent/run (hoặc tạo media).
 * Lưu ý: KHÔNG dùng /healthz từ trình duyệt vì Google Frontend (GFE) chặn /healthz bằng 404 ở tầng edge.
 * Nếu container Cloud Run đang ngủ và proxy trả trang HTML "Starting Server...",
 * hàm sẽ chờ máy chủ thức dậy hoàn toàn (tối đa 35 giây) rồi mới cho phép chạy Agent,
 * tuyệt đối không gửi POST khi máy chủ chưa sẵn sàng.
 */
export async function waitForApiServerReady(
  options: WaitForApiServerReadyOptions = {}
): Promise<ServerWakeupResult> {
  const {
    signal,
    maxWaitMs = DEFAULT_MAX_WAIT_MS,
    pollDelaysMs = DEFAULT_POLL_DELAYS_MS,
    healthUrl = '/api/ready',
    fetcher = fetch,
    nowMs = Date.now
  } = options;

  if (signal?.aborted) {
    return {
      ready: false,
      attempts: 0,
      waitedMs: 0,
      reason: 'aborted',
      errorMessage: 'Yêu cầu đã bị hủy trong lúc chờ máy chủ khởi động.'
    };
  }

  // Nếu có một tiến trình kiểm tra thức dậy mặc định đang chạy song song (không dùng custom fetcher/signal), gộp lại để không bắn trùng /api/ready
  const canShareInFlight = !options.fetcher && !signal && !options.forceProbe;
  if (canShareInFlight && inFlightWakeupProbe) {
    return inFlightWakeupProbe;
  }

  const runProbeLoop = async (): Promise<ServerWakeupResult> => {
    const startedAt = nowMs();
    let attempts = 0;

    for (let idx = 0; idx <= pollDelaysMs.length; idx++) {
      if (signal?.aborted) {
        return {
          ready: false,
          attempts,
          waitedMs: Math.max(0, nowMs() - startedAt),
          reason: 'aborted',
          errorMessage: 'Yêu cầu đã bị hủy trong lúc chờ máy chủ khởi động.'
        };
      }

      attempts += 1;
      const probe = await probeHealthOnce({ healthUrl, signal, fetcher, nowMs });

      if (probe.ok) {
        markApiServerConfirmedAwake(nowMs);
        return {
          ready: true,
          attempts,
          waitedMs: Math.max(0, nowMs() - startedAt),
          reason: 'awake'
        };
      }

      if (probe.authRedirect) {
        return {
          ready: false,
          attempts,
          waitedMs: Math.max(0, nowMs() - startedAt),
          reason: 'auth_redirect',
          errorMessage:
            'Phiên truy cập ứng dụng đã hết hạn hoặc bị chuyển hướng sang trang đăng nhập. Hãy tải lại trang (F5) rồi bấm Chạy Agent lại.'
        };
      }

      const elapsed = Math.max(0, nowMs() - startedAt);
      if (idx >= pollDelaysMs.length || elapsed >= maxWaitMs) {
        break;
      }

      const nextDelay = Math.min(pollDelaysMs[idx], Math.max(100, maxWaitMs - elapsed));
      const stillAlive = await waitAbortable(nextDelay, signal);
      if (!stillAlive) {
        return {
          ready: false,
          attempts,
          waitedMs: Math.max(0, nowMs() - startedAt),
          reason: 'aborted',
          errorMessage: 'Yêu cầu đã bị hủy trong lúc chờ máy chủ khởi động.'
        };
      }
    }

    const totalWaitedSec = Math.max(1, Math.round(Math.max(0, nowMs() - startedAt) / 1000));
    return {
      ready: false,
      attempts,
      waitedMs: Math.max(0, nowMs() - startedAt),
      reason: 'timeout',
      errorMessage: `Máy chủ API vẫn đang khởi động lại (đã chờ ${totalWaitedSec} giây) nên hệ thống chưa gửi lệnh chạy Agent. Hãy tải lại trang (F5) rồi thử lại.`
    };
  };

  if (canShareInFlight) {
    const promise = runProbeLoop().finally(() => {
      if (inFlightWakeupProbe === promise) {
        inFlightWakeupProbe = null;
      }
    });
    inFlightWakeupProbe = promise;
    return promise;
  }

  return runProbeLoop();
}
