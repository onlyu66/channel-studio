export const FIRESTORE_QUOTA_EXHAUSTED_MESSAGE_VI =
  'Firestore đã hết hạn mức ghi miễn phí hôm nay (reset lúc 15:00 giờ VN) — bạn có thể Copy JSON tạm hoặc chạy Firestore Emulator dưới localhost';

export const FIRESTORE_WRITE_GUARD_WINDOW_MS = 10_000;
export const FIRESTORE_WRITE_GUARD_THRESHOLD = 15;

interface GuardWriteRecord {
  ts: number;
  caller: string;
  count: number;
}

declare global {
  interface Window {
    __firestoreWriteCount?: number;
  }
}

let writeQuotaExhaustedThisSession = false;
let totalTrackedWrites = 0;
let recentWriteRecords: GuardWriteRecord[] = [];
let lastGuardWarningTs = 0;

function isViteDevMode(): boolean {
  try {
    return Boolean((import.meta as { env?: { DEV?: boolean } })?.env?.DEV);
  } catch {
    return false;
  }
}

export function isFirestoreWriteQuotaExhausted(): boolean {
  return writeQuotaExhaustedThisSession;
}

export function tripFirestoreWriteQuotaCircuitBreaker(): void {
  writeQuotaExhaustedThisSession = true;
}

export function resetFirestoreWriteQuotaCircuitBreakerForTest(): void {
  writeQuotaExhaustedThisSession = false;
}

/**
 * Nhận diện lỗi hết hạn mức ghi Firestore (`resource-exhausted` / Free daily write units exceeded),
 * hỗ trợ cả lỗi Firebase gốc lẫn lỗi bọc JSON từ `handleFirestoreError`.
 */
export function isFirestoreResourceExhaustedError(err: unknown): boolean {
  if (!err) return false;

  if (typeof err === 'object') {
    const code = String((err as { code?: unknown }).code || '').toLowerCase();
    if (code === 'resource-exhausted' || code === 'firestore/resource-exhausted') {
      return true;
    }
  }

  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : (() => {
            try {
              return JSON.stringify(err);
            } catch {
              return String(err);
            }
          })();

  const lower = rawMsg.toLowerCase();
  if (
    lower.includes('resource-exhausted') ||
    lower.includes('resource_exhausted') ||
    lower.includes('free daily write units') ||
    lower.includes('daily write units per project') ||
    lower.includes('quota exceeded')
  ) {
    return true;
  }

  return false;
}

/**
 * Giám sát lượt ghi Firestore ở môi trường dev (`import.meta.env.DEV`).
 * Cập nhật `window.__firestoreWriteCount` và cảnh báo `console.warn('[FirestoreWriteGuard]')`
 * nếu vượt quá 15 lượt ghi trong vòng 10 giây.
 */
export function trackFirestoreWriteForDevGuard(
  callerName: string,
  writeCount = 1,
  options?: { nowMs?: number; forceEnable?: boolean }
): { warned: boolean; countInLast10s: number; totalSessionWrites: number } {
  const safeCount = Number.isFinite(writeCount) && writeCount > 0 ? Math.floor(writeCount) : 0;
  if (safeCount <= 0) {
    return { warned: false, countInLast10s: 0, totalSessionWrites: totalTrackedWrites };
  }

  const enabled = options?.forceEnable ?? isViteDevMode();
  if (!enabled) {
    return { warned: false, countInLast10s: 0, totalSessionWrites: totalTrackedWrites };
  }

  const nowMs = options?.nowMs ?? Date.now();
  const safeCaller = String(callerName || 'unknown').trim() || 'unknown';

  totalTrackedWrites += safeCount;
  if (typeof window !== 'undefined') {
    window.__firestoreWriteCount = (window.__firestoreWriteCount || 0) + safeCount;
  }

  recentWriteRecords.push({ ts: nowMs, caller: safeCaller, count: safeCount });
  const cutoff = nowMs - FIRESTORE_WRITE_GUARD_WINDOW_MS;
  recentWriteRecords = recentWriteRecords.filter((rec) => rec.ts >= cutoff);

  const countInLast10s = recentWriteRecords.reduce((sum, rec) => sum + rec.count, 0);
  const warned = countInLast10s > FIRESTORE_WRITE_GUARD_THRESHOLD;

  if (warned && (options?.forceEnable || nowMs - lastGuardWarningTs >= 1500)) {
    lastGuardWarningTs = nowMs;
    const callersSummary: Record<string, number> = {};
    for (const rec of recentWriteRecords) {
      callersSummary[rec.caller] = (callersSummary[rec.caller] || 0) + rec.count;
    }
    console.warn(
      `[FirestoreWriteGuard] Phát hiện ${countInLast10s} lượt ghi trong 10 giây (ngưỡng ${FIRESTORE_WRITE_GUARD_THRESHOLD}) từ "${safeCaller}".`,
      {
        caller: safeCaller,
        countInLast10s,
        totalSessionWrites:
          typeof window !== 'undefined' && typeof window.__firestoreWriteCount === 'number'
            ? window.__firestoreWriteCount
            : totalTrackedWrites,
        callersInWindow: callersSummary
      }
    );
  }

  return { warned, countInLast10s, totalSessionWrites: totalTrackedWrites };
}

export function resetFirestoreWriteGuardForTest(): void {
  totalTrackedWrites = 0;
  recentWriteRecords = [];
  lastGuardWarningTs = 0;
  if (typeof window !== 'undefined') {
    window.__firestoreWriteCount = 0;
  }
}
