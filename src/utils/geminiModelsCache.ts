import type { GeminiModelsDiscoveryResponse } from '../types/domain';
import { fetchWithFirebaseAuth } from '../firebase';

export const CLIENT_GEMINI_MODELS_CACHE_TTL_MS = 15 * 60 * 1000;

interface CachedModelsEntry {
  fetchedAtMs: number;
  data: GeminiModelsDiscoveryResponse;
}

let cachedEntry: CachedModelsEntry | null = null;
let inFlightPromise: Promise<GeminiModelsDiscoveryResponse | null> | null = null;

export interface FetchGeminiModelsOptions {
  forceRefresh?: boolean;
  fetcher?: (url: string) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
  nowMs?: () => number;
}

/**
 * Shared session cache + in-flight deduplicator for `GET /api/gemini/models`.
 * Prevents CleanFrameStudioPanel, PhonicStudioPanel, and ModelDiscoveryPanel
 * from repeatedly calling Gemini `models.list` silently on every mount or tab switch.
 */
export async function fetchGeminiModelsCached(
  options: FetchGeminiModelsOptions = {}
): Promise<GeminiModelsDiscoveryResponse | null> {
  const { forceRefresh = false, fetcher, nowMs = Date.now } = options;
  const now = nowMs();

  if (
    !forceRefresh &&
    cachedEntry &&
    now - cachedEntry.fetchedAtMs < CLIENT_GEMINI_MODELS_CACHE_TTL_MS
  ) {
    return cachedEntry.data;
  }

  if (!forceRefresh && inFlightPromise) {
    return inFlightPromise;
  }

  const url = forceRefresh ? '/api/gemini/models?refresh=1' : '/api/gemini/models';
  const runFetch = async (): Promise<GeminiModelsDiscoveryResponse | null> => {
    const res = fetcher
      ? await fetcher(url)
      : await fetchWithFirebaseAuth(url, { method: 'GET' });
    const body = (await res.json().catch(() => null)) as
      | (GeminiModelsDiscoveryResponse & { error?: unknown })
      | { ok?: false; error?: string | { code?: string | number; message?: string } }
      | null;
    if (!res.ok || !body?.ok) {
      const rawErr = body?.error as
        | string
        | { code?: string | number; message?: string }
        | undefined;
      const errMsg =
        typeof rawErr === 'string'
          ? rawErr
          : rawErr && typeof rawErr === 'object' && typeof rawErr.message === 'string'
            ? `${rawErr.code ? `[${rawErr.code}] ` : ''}${rawErr.message}`
            : `Không thể tải danh sách model từ Gemini API (HTTP ${res.status}).`;
      throw new Error(errMsg);
    }
    const payload = body as GeminiModelsDiscoveryResponse;
    cachedEntry = {
      fetchedAtMs: nowMs(),
      data: payload
    };
    return payload;
  };

  if (forceRefresh) {
    return runFetch();
  }

  const promise = runFetch().finally(() => {
    if (inFlightPromise === promise) {
      inFlightPromise = null;
    }
  });
  inFlightPromise = promise;
  return promise;
}

/**
 * Call after admin updates or resets runtime model tier overrides so the next
 * read reflects the newly applied server tier configuration.
 */
export function invalidateGeminiModelsClientCache(): void {
  cachedEntry = null;
}

export function clearGeminiModelsClientCacheForTest(): void {
  cachedEntry = null;
  inFlightPromise = null;
}
