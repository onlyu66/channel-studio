export interface GeminiQuotaViolation {
  quotaMetric?: string;
  quotaId?: string;
  quotaValue?: string;
  model?: string;
  location?: string;
  labelVi: string;
}

export interface ParsedGeminiQuotaError {
  statusCode: number | null;
  rpcStatus: string | null;
  googleMessage: string;
  violations: GeminiQuotaViolation[];
  retryDelayRaw: string | null;
  retryAfterSeconds: number | null;
  retryAfterMs: number | null;
  isDailyLimit: boolean;
  isZeroLimit: boolean;
}

function sanitizeSecrets(text: string): string {
  return text
    .replace(/([?&]key=)[^&\s"']+/gi, '$1***')
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, 'AIza***');
}

export function parseRetryDelayToMs(rawDelay: string | null | undefined): number | null {
  if (!rawDelay) return null;
  const trimmed = rawDelay.trim();
  if (!trimmed) return null;

  // Format: "1m30.5s" or "2m 10s"
  const minSecMatch = trimmed.match(/(\d+(?:\.\d+)?)\s*m(?:in(?:ute)?s?)?\s*(\d+(?:\.\d+)?)?\s*s?/i);
  if (minSecMatch && /m/i.test(trimmed) && !/ms$/i.test(trimmed)) {
    const mins = Number(minSecMatch[1]) || 0;
    const secs = Number(minSecMatch[2]) || 0;
    const totalMs = Math.round((mins * 60 + secs) * 1000);
    return totalMs > 0 ? totalMs : null;
  }

  // Format: "42.318s" or "42 seconds" or "42s"
  const secMatch = trimmed.match(/(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)\b/i);
  if (secMatch) {
    const secs = Number(secMatch[1]);
    return Number.isFinite(secs) && secs > 0 ? Math.round(secs * 1000) : null;
  }

  // Format: "1500ms"
  const msMatch = trimmed.match(/(\d+(?:\.\d+)?)\s*ms\b/i);
  if (msMatch) {
    const ms = Number(msMatch[1]);
    return Number.isFinite(ms) && ms > 0 ? Math.round(ms) : null;
  }

  return null;
}

export function formatWaitDurationVi(seconds: number): string {
  const safe = Math.max(1, Math.ceil(seconds));
  if (safe < 60) {
    return `${safe} giây`;
  }
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return rem > 0 ? `${mins} phút ${rem} giây` : `${mins} phút`;
}

function shortMetricName(metric?: string): string {
  if (!metric) return '';
  return metric.replace(/^generativelanguage\.googleapis\.com\//i, '').trim();
}

export function describeQuotaMetricVi(metric?: string, quotaId?: string): string {
  const combined = `${metric || ''} ${quotaId || ''}`.toLowerCase();
  const tierTag = combined.includes('free_tier') || combined.includes('freetier') ? ' · Free Tier' : '';

  if (combined.includes('grounding') || combined.includes('search')) {
    if (combined.includes('perday') || combined.includes('per_day') || combined.includes('daily')) {
      return `Google Search Grounding/ngày${tierTag}`;
    }
    return `Google Search Grounding/phút${tierTag}`;
  }
  if (combined.includes('token')) {
    const isInput = combined.includes('input');
    if (combined.includes('perday') || combined.includes('per_day') || combined.includes('daily')) {
      return `${isInput ? 'Token đầu vào/ngày' : 'Token/ngày'} (TPD${tierTag})`;
    }
    return `${isInput ? 'Token đầu vào/phút' : 'Token/phút'} (TPM${tierTag})`;
  }
  if (combined.includes('request')) {
    if (combined.includes('perday') || combined.includes('per_day') || combined.includes('daily')) {
      return `Lượt gọi/ngày (RPD${tierTag})`;
    }
    if (combined.includes('perminute') || combined.includes('per_minute')) {
      return `Lượt gọi/phút (RPM${tierTag})`;
    }
    return `Số lượt gọi API${tierTag}`;
  }
  return `Hạn mức Gemini API${tierTag}`;
}

function tryParseEmbeddedJson(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1));
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore malformed JSON slice
  }
  return null;
}

export function isQuota429Error(err: unknown): boolean {
  const status = Number((err as { status?: number; code?: number })?.status || 0);
  const rawMsg = err instanceof Error ? err.message : String(err || '');
  return status === 429 || /\b429\b|RESOURCE_EXHAUSTED|quota exceeded|rate limit/i.test(rawMsg);
}

/**
 * Phân tích lỗi 429 / RESOURCE_EXHAUSTED từ Google Gemini SDK (@google/genai)
 * để trích xuất chính xác chỉ số quota (RPM/TPM/RPD/Search), giới hạn, thời gian chờ (retryDelay)
 * và thông điệp gốc từ Google.
 */
export function parseGeminiQuotaErrorDetails(err: unknown): ParsedGeminiQuotaError {
  const rawMessageOrig = err instanceof Error ? err.message : String(err || '');
  const rawMessage = sanitizeSecrets(rawMessageOrig).trim();
  const errObj = (err && typeof err === 'object' ? err : {}) as Record<string, unknown>;

  let statusCode: number | null =
    typeof errObj.status === 'number' && Number.isFinite(errObj.status) ? errObj.status : null;
  let rpcStatus: string | null = null;
  let googleMessage = rawMessage;
  let retryDelayRaw: string | null = null;
  let retryAfterMs: number | null =
    typeof errObj.retryAfterMs === 'number' && errObj.retryAfterMs > 0
      ? Math.round(errObj.retryAfterMs)
      : null;

  const violations: GeminiQuotaViolation[] = [];
  const seenKeys = new Set<string>();

  const pushViolation = (v: {
    quotaMetric?: string;
    quotaId?: string;
    quotaValue?: string;
    model?: string;
    location?: string;
  }) => {
    const dedupeKey = `${shortMetricName(v.quotaMetric)}|${v.quotaId || ''}|${v.quotaValue || ''}|${v.model || ''}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    violations.push({
      ...v,
      labelVi: describeQuotaMetricVi(v.quotaMetric, v.quotaId)
    });
  };

  // 1. Inspect embedded JSON payload (supports single or double-wrapped @google/genai JSON errors)
  const extractFromErrorPayload = (payload: Record<string, unknown>, depth = 0) => {
    if (depth > 2) return;
    const errorNode =
      payload.error && typeof payload.error === 'object'
        ? (payload.error as Record<string, unknown>)
        : payload;

    if (typeof errorNode.code === 'number') {
      statusCode = errorNode.code;
    }
    if (typeof errorNode.status === 'string' && errorNode.status.trim()) {
      rpcStatus = errorNode.status.trim();
    }
    if (typeof errorNode.message === 'string' && errorNode.message.trim()) {
      const cleanedInner = sanitizeSecrets(errorNode.message).trim();
      const nested = tryParseEmbeddedJson(cleanedInner);
      if (nested && nested.error) {
        extractFromErrorPayload(nested, depth + 1);
      } else {
        googleMessage = cleanedInner;
      }
    }

    const details = Array.isArray(errorNode.details) ? errorNode.details : [];
    for (const item of details) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const typeStr = String(rec['@type'] || '');

      if (typeStr.includes('QuotaFailure') || Array.isArray(rec.violations)) {
        const list = Array.isArray(rec.violations) ? rec.violations : [];
        for (const vRaw of list) {
          if (!vRaw || typeof vRaw !== 'object') continue;
          const v = vRaw as Record<string, unknown>;
          const dims =
            v.quotaDimensions && typeof v.quotaDimensions === 'object'
              ? (v.quotaDimensions as Record<string, unknown>)
              : {};
          pushViolation({
            quotaMetric: typeof v.quotaMetric === 'string' ? v.quotaMetric : undefined,
            quotaId: typeof v.quotaId === 'string' ? v.quotaId : undefined,
            quotaValue:
              v.quotaValue !== undefined && v.quotaValue !== null
                ? String(v.quotaValue)
                : undefined,
            model: typeof dims.model === 'string' ? dims.model : undefined,
            location: typeof dims.location === 'string' ? dims.location : undefined
          });
        }
      }

      if (typeStr.includes('RetryInfo') || typeof rec.retryDelay === 'string') {
        if (typeof rec.retryDelay === 'string' && rec.retryDelay.trim()) {
          retryDelayRaw = rec.retryDelay.trim();
          const parsedMs = parseRetryDelayToMs(retryDelayRaw);
          if (parsedMs && (!retryAfterMs || parsedMs > retryAfterMs)) {
            retryAfterMs = parsedMs;
          }
        }
      }
    }
  };

  const embedded = tryParseEmbeddedJson(rawMessage);
  if (embedded) {
    extractFromErrorPayload(embedded);
  }
  if (Array.isArray(errObj.details)) {
    extractFromErrorPayload({ details: errObj.details });
  }

  // 2. Parse inline metric lines from Google's text message if not already captured
  // Example: "* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 5, model: gemini-4-hydrogen"
  const metricLineRegex =
    /Quota exceeded for (?:quota )?metric:?\s*['"]?([a-zA-Z0-9._/-]+)['"]?(?:,\s*limit:\s*([0-9]+))?(?:,\s*model:\s*([a-zA-Z0-9._-]+))?/gi;
  let mMatch: RegExpExecArray | null;
  while ((mMatch = metricLineRegex.exec(googleMessage)) !== null) {
    const metric = mMatch[1];
    const limitVal = mMatch[2];
    const modelDim = mMatch[3];
    // Avoid duplicating if QuotaFailure already captured exact same metric & limit
    const alreadyExists = violations.some(
      (v) =>
        shortMetricName(v.quotaMetric) === shortMetricName(metric) &&
        (!limitVal || v.quotaValue === limitVal)
    );
    if (!alreadyExists) {
      pushViolation({
        quotaMetric: metric,
        quotaValue: limitVal,
        model: modelDim
      });
    }
  }

  // 3. Parse inline "Please retry in 42.318s." or "retry after 30s"
  const retryTextMatch = googleMessage.match(
    /(?:please\s+)?retry\s+(?:in|after)\s+([0-9]+(?:\.[0-9]+)?\s*(?:ms|s|sec|secs|seconds?|m(?:\s*[0-9]+(?:\.[0-9]+)?s?)?))/i
  );
  if (retryTextMatch) {
    const matchedRaw = retryTextMatch[1].trim();
    if (!retryDelayRaw) {
      retryDelayRaw = matchedRaw;
    }
    const parsedMs = parseRetryDelayToMs(matchedRaw);
    if (parsedMs && (!retryAfterMs || parsedMs > retryAfterMs)) {
      retryAfterMs = parsedMs;
    }
  }

  if (!retryDelayRaw && retryAfterMs && retryAfterMs > 0) {
    retryDelayRaw = `${Math.ceil(retryAfterMs / 1000)}s`;
  }

  const retryAfterSeconds =
    retryAfterMs && retryAfterMs > 0 ? Math.max(1, Math.ceil(retryAfterMs / 1000)) : null;

  if (!rpcStatus && /RESOURCE_EXHAUSTED/i.test(rawMessage)) {
    rpcStatus = 'RESOURCE_EXHAUSTED';
  }
  if (!statusCode && (/\b429\b/.test(rawMessage) || rpcStatus === 'RESOURCE_EXHAUSTED')) {
    statusCode = 429;
  }

  const isDailyLimit =
    violations.some((v) =>
      /perday|per_day|daily/i.test(`${v.quotaId || ''} ${v.quotaMetric || ''}`)
    ) ||
    /perday|per_day|daily\s+(?:quota|limit|request)/i.test(googleMessage);
  const isZeroLimit =
    violations.some((v) => v.quotaValue === '0') ||
    /\blimit:\s*0\b/i.test(googleMessage);

  return {
    statusCode,
    rpcStatus,
    googleMessage,
    violations,
    retryDelayRaw,
    retryAfterSeconds,
    retryAfterMs,
    isDailyLimit,
    isZeroLimit
  };
}

/**
 * Tạo thông báo lỗi 429 tiếng Việt rõ ràng kèm đầy đủ chỉ số quota, giới hạn,
 * thời gian chờ (retryDelay) và chi tiết gốc từ Google API.
 */
export function formatGeminiQuotaErrorMessage(
  targetModel: string,
  err: unknown,
  extraHint?: string
): { message: string; details: ParsedGeminiQuotaError } {
  const details = parseGeminiQuotaErrorDetails(err);
  const statusTag = details.rpcStatus ? `Quota 429 · ${details.rpcStatus}` : 'Quota 429';
  const lines: string[] = [
    `Model "${targetModel}" hết hạn mức gọi Gemini API (${statusTag}).`
  ];

  if (details.violations.length > 0) {
    for (const v of details.violations.slice(0, 3)) {
      const limitPart =
        v.quotaValue !== undefined
          ? v.quotaValue === '0'
            ? ' — giới hạn: 0 (model/tính năng chưa được cấp quota trên gói hiện tại)'
            : ` — giới hạn: ${v.quotaValue}`
          : '';
      const rawIds = [v.quotaId, shortMetricName(v.quotaMetric)].filter(Boolean).join(' | ');
      const idSuffix = rawIds ? ` [${rawIds}]` : '';
      lines.push(`• Chỉ số bị chặn: ${v.labelVi}${limitPart}${idSuffix}`);
    }
  }

  if (details.retryAfterSeconds !== null) {
    const rawPart = details.retryDelayRaw ? ` (retryDelay: ${details.retryDelayRaw})` : '';
    lines.push(`• Thời gian chờ Google yêu cầu: ${formatWaitDurationVi(details.retryAfterSeconds)}${rawPart}`);
  }

  // Condense excessive whitespace in Google's original message while keeping it readable & truthful
  const compactGoogleMsg = details.googleMessage
    .replace(/\r\n/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
  if (compactGoogleMsg) {
    const truncated =
      compactGoogleMsg.length > 420 ? `${compactGoogleMsg.slice(0, 417)}...` : compactGoogleMsg;
    lines.push(`• Chi tiết gốc từ Google: ${truncated}`);
  }

  if (extraHint) {
    lines.push(`• Gợi ý: ${extraHint}`);
  } else if (details.isZeroLimit) {
    lines.push(
      '• Gợi ý: Gói API hiện tại có giới hạn = 0 cho model/chỉ số này. Hãy đổi sang model khác khả dụng trong Cài đặt agent hoặc nâng cấp gói Billing.'
    );
  } else if (details.isDailyLimit) {
    lines.push(
      '• Gợi ý: Đã chạm trần lượt trong ngày (RPD — reset theo giờ Thái Bình Dương PT). Hãy đổi sang model khác trong Cài đặt agent hoặc bật Chế độ tiết kiệm.'
    );
  } else {
    lines.push(
      '• Gợi ý: Đợi hết thời gian chờ rồi bấm Thử lại, hoặc bật Chế độ tiết kiệm / đổi cấu hình model trong Cài đặt agent.'
    );
  }

  return {
    message: lines.join('\n'),
    details
  };
}
