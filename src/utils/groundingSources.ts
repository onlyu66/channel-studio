import { AgentResultPayload, GroundingSource } from '../types/domain';

const PLACEHOLDER_HOSTNAMES = new Set([
  'example.com',
  'www.example.com',
  'example.org',
  'www.example.org',
  'example.net',
  'www.example.net',
  'test.com',
  'www.test.com',
  'domain.com',
  'www.domain.com',
  'yourdomain.com',
  'www.yourdomain.com',
  'website.com',
  'www.website.com',
  'yourwebsite.com',
  'placeholder.com',
  'www.placeholder.com',
  'url.com',
  'www.url.com',
  'link.com',
  'www.link.com',
  'foo.com',
  'bar.com',
  'localhost',
  '127.0.0.1',
  '0.0.0.0'
]);

const PLACEHOLDER_HOST_PREFIXES = ['fake.', 'dummy.', 'sample.', 'placeholder.'];

const GROUNDING_REDIRECT_HOST = 'vertexaisearch.cloud.google.com';

export interface ValidatedExternalUrl {
  valid: boolean;
  normalizedUrl: string;
  domain: string;
  isGroundingRedirect: boolean;
  reason?: string;
}

/**
 * Chuẩn hóa và kiểm tra URL web công khai thực tế (chỉ cho phép http/https,
 * có tên miền công khai hợp lệ, loại bỏ chuỗi văn bản thường, đường dẫn tương đối,
 * URL mẫu/giả định như example.com, https://..., template {slug}).
 */
export function normalizeAndValidateExternalUrl(rawUrl: unknown): ValidatedExternalUrl {
  if (typeof rawUrl !== 'string') {
    return { valid: false, normalizedUrl: '', domain: '', isGroundingRedirect: false, reason: 'not_string' };
  }

  let cleaned = rawUrl.trim();
  if (!cleaned) {
    return { valid: false, normalizedUrl: '', domain: '', isGroundingRedirect: false, reason: 'empty' };
  }

  // Gỡ dấu ngoặc bao quanh nếu AI viết dạng <https://...> hoặc (https://...)
  if (
    (cleaned.startsWith('<') && cleaned.endsWith('>')) ||
    (cleaned.startsWith('(') && cleaned.endsWith(')')) ||
    (cleaned.startsWith('[') && cleaned.endsWith(']'))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }

  // Loại bỏ URL có ký tự placeholder / khoảng trắng / dấu ba chấm TRƯỚC khi gỡ dấu câu cuối
  if (
    /\s/.test(cleaned) ||
    cleaned.includes('...') ||
    cleaned.includes('…') ||
    /[{}<>]/.test(cleaned)
  ) {
    return { valid: false, normalizedUrl: '', domain: '', isGroundingRedirect: false, reason: 'placeholder_syntax' };
  }

  // Gỡ dấu câu thừa cuối chuỗi (chỉ sau khi đã chắc chắn không phải dấu ba chấm '...')
  cleaned = cleaned.replace(/[.,;!?]+$/g, '').trim();

  // Chỉ chấp nhận URL có giao thức http:// hoặc https:// (không tự ghép để tránh biến văn bản thường thành link)
  if (!/^https?:\/\//i.test(cleaned)) {
    return { valid: false, normalizedUrl: '', domain: '', isGroundingRedirect: false, reason: 'missing_protocol' };
  }

  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return { valid: false, normalizedUrl: '', domain: '', isGroundingRedirect: false, reason: 'invalid_url' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, normalizedUrl: '', domain: '', isGroundingRedirect: false, reason: 'disallowed_protocol' };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || !host.includes('.') || host.startsWith('.') || host.endsWith('.')) {
    return { valid: false, normalizedUrl: '', domain: '', isGroundingRedirect: false, reason: 'invalid_host' };
  }

  // Loại bỏ địa chỉ IP nội bộ / tên miền placeholder
  if (
    PLACEHOLDER_HOSTNAMES.has(host) ||
    PLACEHOLDER_HOST_PREFIXES.some((prefix) => host.startsWith(prefix)) ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.invalid') ||
    host.endsWith('.example') ||
    host.endsWith('.test') ||
    /^10\.\d+\.\d+\.\d+$/.test(host) ||
    /^192\.168\.\d+\.\d+$/.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+$/.test(host)
  ) {
    return { valid: false, normalizedUrl: '', domain: '', isGroundingRedirect: false, reason: 'placeholder_or_local_host' };
  }

  const tld = host.split('.').pop() || '';
  if (tld.length < 2 || !/^[a-z0-9-]+$/i.test(tld)) {
    return { valid: false, normalizedUrl: '', domain: '', isGroundingRedirect: false, reason: 'invalid_tld' };
  }

  const displayDomain = host.replace(/^www\./i, '');
  const isGroundingRedirect =
    host === GROUNDING_REDIRECT_HOST && parsed.pathname.includes('grounding-api-redirect');

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    domain: displayDomain,
    isGroundingRedirect
  };
}

/**
 * Kiểm tra liệu một chuỗi có phải URL Google Search Grounding redirect tạm thời hay không.
 */
export function isGoogleGroundingRedirectUrl(url: string): boolean {
  const check = normalizeAndValidateExternalUrl(url);
  return check.valid && check.isGroundingRedirect;
}

function buildCanonicalDedupeKey(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    // Giữ nguyên query cho grounding redirect hoặc trang video/bài viết dùng query id (như youtube watch?v=...)
    const keptParams = new URLSearchParams();
    parsed.searchParams.forEach((value, key) => {
      const lowerKey = key.toLowerCase();
      if (
        lowerKey.startsWith('utm_') ||
        lowerKey === 'fbclid' ||
        lowerKey === 'gclid' ||
        lowerKey === 'ref'
      ) {
        return;
      }
      keptParams.append(key, value);
    });
    const qs = keptParams.toString();
    return `${host}${pathname}${qs ? `?${qs}` : ''}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

function cleanSourceTitle(rawTitle: unknown, fallbackDomain: string, fallbackUrl: string): string {
  const t = typeof rawTitle === 'string' ? rawTitle.trim() : '';
  if (!t) return fallbackDomain || fallbackUrl;
  // Nếu title chỉ là link redirect dài ngoằng của vertexaisearch -> hiển thị tên miền hoặc nhãn dễ đọc
  if (t.includes(GROUNDING_REDIRECT_HOST)) {
    return fallbackDomain && fallbackDomain !== GROUNDING_REDIRECT_HOST
      ? fallbackDomain
      : 'Nguồn xác thực từ Google Search';
  }
  return t;
}

/**
 * Trích xuất toàn bộ nguồn xác thực từ candidate.groundingMetadata của Gemini SDK
 * (hỗ trợ web, retrievedContext, maps và maps reviewSnippets).
 */
export function extractGroundingSourcesFromMetadata(groundingMetadata: unknown): GroundingSource[] {
  if (!groundingMetadata || typeof groundingMetadata !== 'object') return [];
  const meta = groundingMetadata as {
    groundingChunks?: Array<{
      web?: { uri?: string; title?: string };
      retrievedContext?: { uri?: string; title?: string };
      maps?: {
        uri?: string;
        title?: string;
        placeAnswerSources?: {
          reviewSnippets?: Array<{ uri?: string; title?: string }>;
        };
      };
    }>;
  };

  const chunks = meta.groundingChunks;
  if (!Array.isArray(chunks) || chunks.length === 0) return [];

  const deduped = new Map<string, GroundingSource>();

  const pushVerified = (
    rawUri: unknown,
    rawTitle: unknown,
    origin: 'google_search' | 'google_maps'
  ) => {
    const check = normalizeAndValidateExternalUrl(rawUri);
    if (!check.valid) return;
    const key = buildCanonicalDedupeKey(check.normalizedUrl);
    if (deduped.has(key)) return;
    deduped.set(key, {
      title: cleanSourceTitle(rawTitle, check.domain, check.normalizedUrl),
      url: check.normalizedUrl,
      domain: check.domain,
      verified: true,
      origin
    });
  };

  for (const chunk of chunks) {
    if (!chunk || typeof chunk !== 'object') continue;
    if (chunk.web?.uri) {
      pushVerified(chunk.web.uri, chunk.web.title, 'google_search');
    }
    if (chunk.retrievedContext?.uri) {
      pushVerified(chunk.retrievedContext.uri, chunk.retrievedContext.title, 'google_search');
    }
    if (chunk.maps?.uri) {
      pushVerified(chunk.maps.uri, chunk.maps.title, 'google_maps');
    }
    const reviewSnippets = chunk.maps?.placeAnswerSources?.reviewSnippets;
    if (Array.isArray(reviewSnippets)) {
      for (const snippet of reviewSnippets) {
        if (snippet?.uri) {
          pushVerified(snippet.uri, snippet.title || chunk.maps?.title, 'google_maps');
        }
      }
    }
  }

  return Array.from(deduped.values());
}

/**
 * Giải mã URL chuyển hướng tạm thời của Google Grounding
 * (https://vertexaisearch.cloud.google.com/grounding-api-redirect/...)
 * sang URL đích thực tế vĩnh viễn qua header Location (HEAD/GET redirect: 'manual').
 * Nếu không giải mã được hoặc quá thời gian chờ, giữ nguyên URL grounding gốc để không mất nguồn.
 */
export async function resolveGroundingRedirectUrls(
  sources: GroundingSource[],
  options?: {
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    maxToResolve?: number;
  }
): Promise<GroundingSource[]> {
  if (!Array.isArray(sources) || sources.length === 0) return [];

  const fetchFn = options?.fetchImpl || (typeof fetch === 'function' ? fetch : undefined);
  const timeoutMs = options?.timeoutMs ?? 2500;
  const maxToResolve = options?.maxToResolve ?? 12;

  const resolveSingle = async (src: GroundingSource, index: number): Promise<GroundingSource> => {
    const baseCheck = normalizeAndValidateExternalUrl(src.url);
    if (!baseCheck.valid) return src;

    if (!fetchFn || !baseCheck.isGroundingRedirect || index >= maxToResolve) {
      return {
        ...src,
        url: baseCheck.normalizedUrl,
        domain: src.domain || baseCheck.domain
      };
    }

    const tryResolveWithMethod = async (method: 'HEAD' | 'GET'): Promise<string | null> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const resp = await fetchFn(baseCheck.normalizedUrl, {
          method,
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; ChannelStudioBot/1.0)'
          }
        });
        const loc = resp.headers?.get('location');
        if (loc) {
          // Chuyển đổi relative location nếu có
          const absLoc = new URL(loc, baseCheck.normalizedUrl).toString();
          const locCheck = normalizeAndValidateExternalUrl(absLoc);
          if (locCheck.valid && !locCheck.isGroundingRedirect) {
            return locCheck.normalizedUrl;
          }
        }
        // Trường hợp fetch tự follow hoặc trả URL cuối trực tiếp
        if (resp.url && resp.url !== baseCheck.normalizedUrl) {
          const finalCheck = normalizeAndValidateExternalUrl(resp.url);
          if (finalCheck.valid && !finalCheck.isGroundingRedirect) {
            return finalCheck.normalizedUrl;
          }
        }
        return null;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    };

    const resolvedUrl = (await tryResolveWithMethod('HEAD')) || (await tryResolveWithMethod('GET'));
    if (resolvedUrl) {
      const resolvedCheck = normalizeAndValidateExternalUrl(resolvedUrl);
      if (resolvedCheck.valid) {
        return {
          ...src,
          url: resolvedCheck.normalizedUrl,
          domain: resolvedCheck.domain,
          title: cleanSourceTitle(src.title, resolvedCheck.domain, resolvedCheck.normalizedUrl),
          verified: true,
          origin: src.origin || 'google_search'
        };
      }
    }

    return {
      ...src,
      url: baseCheck.normalizedUrl,
      domain: src.domain || baseCheck.domain
    };
  };

  const resolvedList = await Promise.all(sources.map((s, idx) => resolveSingle(s, idx)));

  // Khử trùng lặp lần cuối sau khi đã giải mã redirect sang URL đích
  const deduped = new Map<string, GroundingSource>();
  for (const item of resolvedList) {
    const check = normalizeAndValidateExternalUrl(item.url);
    if (!check.valid) continue;
    const key = buildCanonicalDedupeKey(check.normalizedUrl);
    if (!deduped.has(key)) {
      deduped.set(key, {
        ...item,
        url: check.normalizedUrl,
        domain: item.domain || check.domain
      });
    }
  }

  return Array.from(deduped.values());
}

/**
 * Đối soát và hợp nhất danh sách nguồn cuối cùng của Agent theo nguyên tắc chống bịa link:
 * 1. Nếu Agent KHÔNG bật tìm kiếm web (`searchEnabled === false`) và không có groundingChunks -> trả về `[]`
 *    (tuyệt đối không để LLM tự bịa URL khi chưa từng truy vấn web).
 * 2. Nếu có nguồn thực tế từ Google Search/Maps Grounding (`groundingSources.length > 0`) -> CHỈ dùng
 *    các nguồn đã xác thực từ Grounding (loại bỏ hoàn toàn URL do LLM tự viết thêm trong JSON).
 *    Nếu tiêu đề trong JSON trùng chính xác URL hoặc cùng tên miền dễ đọc hơn, có thể mượn tiêu đề nhưng
 *    luôn giữ nguyên URL thật từ Grounding.
 * 3. Nếu `searchEnabled === true` nhưng API không trả `groundingChunks` -> lọc nghiêm ngặt các URL hợp lệ
 *    từ `modelSources`, loại bỏ toàn bộ chuỗi không phải URL / tên miền giả định (example.com, ...),
 *    và gắn `verified: false, origin: 'model_cited'` để giao diện hiển thị minh bạch.
 */
export function reconcileAgentGroundingSources(params: {
  searchEnabled: boolean;
  groundingSources: GroundingSource[];
  modelSources: GroundingSource[];
}): GroundingSource[] {
  const { searchEnabled, groundingSources, modelSources } = params;

  // Chuẩn hóa & khử trùng danh sách groundingSources thực tế
  const verifiedMap = new Map<string, GroundingSource>();
  for (const gs of groundingSources || []) {
    const check = normalizeAndValidateExternalUrl(gs?.url);
    if (!check.valid) continue;
    const key = buildCanonicalDedupeKey(check.normalizedUrl);
    if (!verifiedMap.has(key)) {
      verifiedMap.set(key, {
        title: cleanSourceTitle(gs.title, check.domain, check.normalizedUrl),
        url: check.normalizedUrl,
        domain: gs.domain || check.domain,
        verified: true,
        origin: gs.origin || 'google_search'
      });
    }
  }

  // Trường hợp 1: Có nguồn thực tế từ Google Search/Maps Grounding -> Ưu tiên tuyệt đối 100% nguồn thật
  if (verifiedMap.size > 0) {
    // Mượn tiêu đề đẹp từ modelSources CHỈ KHI trùng chính xác URL thật đã xác thực
    const modelTitleByKey = new Map<string, string>();
    for (const ms of modelSources || []) {
      const check = normalizeAndValidateExternalUrl(ms?.url);
      if (!check.valid) continue;
      const key = buildCanonicalDedupeKey(check.normalizedUrl);
      const t = typeof ms.title === 'string' ? ms.title.trim() : '';
      if (t && !/^https?:\/\//i.test(t) && !modelTitleByKey.has(key)) {
        modelTitleByKey.set(key, t);
      }
    }

    return Array.from(verifiedMap.entries()).map(([key, src]) => {
      const betterTitle = modelTitleByKey.get(key);
      if (betterTitle && (src.title === src.domain || src.title === src.url)) {
        return { ...src, title: betterTitle };
      }
      return src;
    });
  }

  // Trường hợp 2: Agent không bật Search -> không bao giờ cho phép nguồn bịa từ trí nhớ mô hình
  if (!searchEnabled) {
    return [];
  }

  // Trường hợp 3: Agent có bật Search nhưng không nhận được groundingChunks (ví dụ mock test hoặc model bỏ qua tool)
  // Chỉ giữ lại các URL công khai hợp lệ, loại bỏ hoàn toàn placeholder/chữ thường và đánh dấu rõ chưa qua Search Grounding
  const citedMap = new Map<string, GroundingSource>();
  for (const ms of modelSources || []) {
    const check = normalizeAndValidateExternalUrl(ms?.url);
    if (!check.valid) continue;
    const key = buildCanonicalDedupeKey(check.normalizedUrl);
    if (!citedMap.has(key)) {
      citedMap.set(key, {
        title: cleanSourceTitle(ms.title, check.domain, check.normalizedUrl),
        url: check.normalizedUrl,
        domain: check.domain,
        verified: false,
        origin: 'model_cited'
      });
    }
  }

  return Array.from(citedMap.values());
}

/**
 * Làm sạch trường `url` trong bảng `platform.competitors` của Research Agent:
 * - Giữ nguyên URL hợp lệ (đã chuẩn hóa).
 * - Nếu URL là giả định/không hợp lệ (example.com, "Chưa có", "@tenkenh"...):
 *   + Nếu tìm thấy nguồn thực tế trong `verifiedGroundingSources` có tiêu đề/URL khớp tên đối thủ -> gắn URL thật đó.
 *   + Ngược lại xóa sạch thành "" để UI hiển thị trung thực "Chưa có link trực tiếp" + nút tìm trên Google.
 */
export function sanitizeResearchCompetitorUrls(
  result: AgentResultPayload,
  verifiedGroundingSources: GroundingSource[] = []
): AgentResultPayload {
  const competitors = result?.platform?.competitors;
  if (!Array.isArray(competitors) || competitors.length === 0) {
    return result;
  }

  const normalizedVerified = verifiedGroundingSources
    .map((s) => ({
      ...s,
      check: normalizeAndValidateExternalUrl(s.url)
    }))
    .filter((s) => s.check.valid);

  const sanitizedCompetitors = competitors.map((comp) => {
    if (!comp || typeof comp !== 'object') return comp;
    const record = comp as Record<string, unknown>;
    const rawUrl = record.url;
    const urlCheck = normalizeAndValidateExternalUrl(rawUrl);

    if (urlCheck.valid) {
      // Nếu đã bật Google Search và có groundingSources nhưng URL đối thủ không nằm trong bất kỳ domain nào được tìm thấy
      // thì vẫn giữ URL nếu là đường dẫn công khai thật (tránh xóa nhầm kênh thật đã biết) — chỉ xóa các URL giả định/không hợp lệ
      return {
        ...record,
        url: urlCheck.normalizedUrl
      };
    }

    // Thử khớp tên đối thủ với danh sách nguồn thực tế từ Google Search Grounding
    const compName = String(record.name || '')
      .toLowerCase()
      .replace(/[^a-z0-9\u00C0-\u1EF9]+/gi, ' ')
      .trim();
    if (compName.length >= 3 && normalizedVerified.length > 0) {
      const compactName = compName.replace(/\s+/g, '');
      const matched = normalizedVerified.find((src) => {
        const haystack = `${src.title} ${src.check.normalizedUrl}`.toLowerCase();
        return haystack.includes(compName) || (compactName.length >= 4 && haystack.includes(compactName));
      });
      if (matched) {
        return {
          ...record,
          url: matched.check.normalizedUrl
        };
      }
    }

    return {
      ...record,
      url: ''
    };
  });

  return {
    ...result,
    platform: {
      ...result.platform,
      competitors: sanitizedCompetitors
    }
  };
}

/**
 * Tạo liên kết tìm kiếm Google minh bạch khi một đối thủ chưa có URL trực tiếp đã xác thực.
 */
export function buildGoogleSearchLookupUrl(query: string, platformName?: string): string {
  const cleanedQuery = [query.trim(), platformName?.trim()].filter(Boolean).join(' ');
  return `https://www.google.com/search?q=${encodeURIComponent(cleanedQuery)}`;
}

/**
 * Phân loại danh sách `sources` khi hiển thị trên UI (an toàn cả với dữ liệu cũ đã lưu trong Firestore).
 */
export function classifySourcesForDisplay(sources: GroundingSource[] | undefined | null): {
  verifiedSources: Array<GroundingSource & { domain: string }>;
  unverifiedCitedSources: Array<GroundingSource & { domain: string }>;
  droppedInvalidCount: number;
} {
  if (!Array.isArray(sources) || sources.length === 0) {
    return { verifiedSources: [], unverifiedCitedSources: [], droppedInvalidCount: 0 };
  }

  const verifiedSources: Array<GroundingSource & { domain: string }> = [];
  const unverifiedCitedSources: Array<GroundingSource & { domain: string }> = [];
  const seenKeys = new Set<string>();
  let droppedInvalidCount = 0;

  for (const src of sources) {
    if (!src || typeof src !== 'object') {
      droppedInvalidCount += 1;
      continue;
    }
    const check = normalizeAndValidateExternalUrl(src.url);
    if (!check.valid) {
      droppedInvalidCount += 1;
      continue;
    }
    const key = buildCanonicalDedupeKey(check.normalizedUrl);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    const isVerified =
      src.verified === true ||
      src.origin === 'google_search' ||
      src.origin === 'google_maps' ||
      check.isGroundingRedirect;

    const entry: GroundingSource & { domain: string } = {
      title: cleanSourceTitle(src.title, check.domain, check.normalizedUrl),
      url: check.normalizedUrl,
      domain: src.domain || check.domain,
      verified: isVerified,
      origin: src.origin || (isVerified ? 'google_search' : 'model_cited')
    };

    if (isVerified) {
      verifiedSources.push(entry);
    } else {
      unverifiedCitedSources.push(entry);
    }
  }

  return { verifiedSources, unverifiedCitedSources, droppedInvalidCount };
}
