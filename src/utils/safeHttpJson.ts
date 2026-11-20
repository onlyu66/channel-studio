export interface SafeJsonSuccess<T> {
  ok: true;
  data: T;
  status: number;
}

export interface SafeJsonFailure {
  ok: false;
  error: string;
  isHtml: boolean;
  isTransient: boolean;
  status: number;
  rawSnippet: string;
}

export type SafeJsonResult<T> = SafeJsonSuccess<T> | SafeJsonFailure;

const TRANSIENT_HTTP_STATUSES = new Set([408, 429, 502, 503, 504, 520, 521, 522, 523, 524]);

export function looksLikeHtmlPayload(text: string, contentType?: string | null): boolean {
  if (contentType && /text\/html|application\/xhtml/i.test(contentType)) {
    return true;
  }
  const trimmed = text.trimStart().slice(0, 200).toLowerCase();
  return (
    trimmed.startsWith('<!doctype html') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<head') ||
    trimmed.startsWith('<body') ||
    trimmed.startsWith('<!--')
  );
}

export function extractHtmlTitle(html: string): string {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!match) return '';
  return match[1].replace(/\s+/g, ' ').trim().slice(0, 120);
}

/**
 * Phân tích văn bản phản hồi HTTP thành JSON một cách an toàn, không bao giờ ném ra lỗi kỹ thuật thô
 * kiểu `Unexpected token '<', "<html><hea"... is not valid JSON` khi gặp trang HTML 502/503/504/404/Cloudflare.
 */
export function parseJsonTextSafe<T = Record<string, unknown>>(
  rawText: string,
  status: number,
  options?: {
    serviceLabel?: string;
    contentType?: string | null;
  }
): SafeJsonResult<T> {
  const serviceLabel = options?.serviceLabel?.trim() || 'Máy chủ API';
  const trimmed = (rawText || '').trim();

  if (!trimmed) {
    if (status >= 200 && status < 300) {
      return { ok: true, data: {} as T, status };
    }
    return {
      ok: false,
      error: `${serviceLabel} trả về phản hồi rỗng (HTTP ${status}). Vui lòng thử lại.`,
      isHtml: false,
      isTransient: TRANSIENT_HTTP_STATUSES.has(status),
      status,
      rawSnippet: ''
    };
  }

  try {
    const parsed = JSON.parse(trimmed) as T;
    return { ok: true, data: parsed, status };
  } catch {
    const isHtml = looksLikeHtmlPayload(trimmed, options?.contentType);
    const isTransient = TRANSIENT_HTTP_STATUSES.has(status);
    const htmlTitle = isHtml ? extractHtmlTitle(trimmed) : '';
    const titleSuffix = htmlTitle ? ` (${htmlTitle})` : '';

    let error: string;
    if (status === 401) {
      error = `Phiên đăng nhập chưa hợp lệ hoặc đã hết hạn (HTTP 401). Hãy tải lại trang (F5) hoặc đăng nhập lại.`;
    } else if (status === 403) {
      error = `${serviceLabel} từ chối quyền truy cập (HTTP 403${titleSuffix}). Hãy kiểm tra quyền đăng nhập hoặc thử lại sau.`;
    } else if (status === 404) {
      error = `Không tìm thấy điểm cuối của ${serviceLabel} (HTTP 404). Hãy tải lại trang (F5) để cập nhật phiên bản mới nhất.`;
    } else if (status === 413) {
      error = `Dữ liệu gửi lên ${serviceLabel} quá dung lượng cho phép (HTTP 413). Hãy rút gọn văn bản hoặc giảm kích thước tệp.`;
    } else if (status === 429) {
      error = `${serviceLabel} đang bị giới hạn tần suất (HTTP 429). Vui lòng đợi vài giây rồi thử lại.`;
    } else if (status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 524)) {
      error = `${serviceLabel} tạm thời quá tải hoặc đang khởi động lại (HTTP ${status}${titleSuffix}). Vui lòng thử lại sau vài giây.`;
    } else if (isHtml) {
      error = `${serviceLabel} trả về trang HTML thay vì JSON (HTTP ${status}${titleSuffix}). Có thể máy chủ đang khởi động lại hoặc bị tường lửa/proxy chặn tạm thời — hãy tải lại trang (F5) hoặc thử lại sau vài giây.`;
    } else {
      error = `${serviceLabel} trả về dữ liệu không phải JSON hợp lệ (HTTP ${status}). Vui lòng thử lại.`;
    }

    return {
      ok: false,
      error,
      isHtml,
      isTransient,
      status,
      rawSnippet: trimmed.slice(0, 160)
    };
  }
}

export async function readResponseJsonSafe<T = Record<string, unknown>>(
  res: Response,
  serviceLabel?: string
): Promise<SafeJsonResult<T>> {
  const rawText = await res.text();
  return parseJsonTextSafe<T>(rawText, res.status, {
    serviceLabel,
    contentType: res.headers?.get('content-type')
  });
}

export function looksLikeHtmlBuffer(buf: Uint8Array, contentType?: string | null): boolean {
  if (contentType && /text\/html|application\/xhtml/i.test(contentType)) {
    return true;
  }
  const head = new TextDecoder('utf-8', { fatal: false }).decode(buf.subarray(0, 200));
  return looksLikeHtmlPayload(head, contentType);
}
