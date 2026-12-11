// src/utils/geminiQuotaError.ts
function sanitizeSecrets(text) {
  return text.replace(/([?&]key=)[^&\s"']+/gi, "$1***").replace(/AIza[0-9A-Za-z\-_]{20,}/g, "AIza***");
}
function parseRetryDelayToMs(rawDelay) {
  if (!rawDelay) return null;
  const trimmed = rawDelay.trim();
  if (!trimmed) return null;
  const minSecMatch = trimmed.match(/(\d+(?:\.\d+)?)\s*m(?:in(?:ute)?s?)?\s*(\d+(?:\.\d+)?)?\s*s?/i);
  if (minSecMatch && /m/i.test(trimmed) && !/ms$/i.test(trimmed)) {
    const mins = Number(minSecMatch[1]) || 0;
    const secs = Number(minSecMatch[2]) || 0;
    const totalMs = Math.round((mins * 60 + secs) * 1e3);
    return totalMs > 0 ? totalMs : null;
  }
  const secMatch = trimmed.match(/(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)\b/i);
  if (secMatch) {
    const secs = Number(secMatch[1]);
    return Number.isFinite(secs) && secs > 0 ? Math.round(secs * 1e3) : null;
  }
  const msMatch = trimmed.match(/(\d+(?:\.\d+)?)\s*ms\b/i);
  if (msMatch) {
    const ms = Number(msMatch[1]);
    return Number.isFinite(ms) && ms > 0 ? Math.round(ms) : null;
  }
  return null;
}
function formatWaitDurationVi(seconds) {
  const safe = Math.max(1, Math.ceil(seconds));
  if (safe < 60) {
    return `${safe} gi\xE2y`;
  }
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return rem > 0 ? `${mins} ph\xFAt ${rem} gi\xE2y` : `${mins} ph\xFAt`;
}
function shortMetricName(metric) {
  if (!metric) return "";
  return metric.replace(/^generativelanguage\.googleapis\.com\//i, "").trim();
}
function describeQuotaMetricVi(metric, quotaId) {
  const combined = `${metric || ""} ${quotaId || ""}`.toLowerCase();
  const tierTag = combined.includes("free_tier") || combined.includes("freetier") ? " \xB7 Free Tier" : "";
  if (combined.includes("grounding") || combined.includes("search")) {
    if (combined.includes("perday") || combined.includes("per_day") || combined.includes("daily")) {
      return `Google Search Grounding/ng\xE0y${tierTag}`;
    }
    return `Google Search Grounding/ph\xFAt${tierTag}`;
  }
  if (combined.includes("token")) {
    const isInput = combined.includes("input");
    if (combined.includes("perday") || combined.includes("per_day") || combined.includes("daily")) {
      return `${isInput ? "Token \u0111\u1EA7u v\xE0o/ng\xE0y" : "Token/ng\xE0y"} (TPD${tierTag})`;
    }
    return `${isInput ? "Token \u0111\u1EA7u v\xE0o/ph\xFAt" : "Token/ph\xFAt"} (TPM${tierTag})`;
  }
  if (combined.includes("request")) {
    if (combined.includes("perday") || combined.includes("per_day") || combined.includes("daily")) {
      return `L\u01B0\u1EE3t g\u1ECDi/ng\xE0y (RPD${tierTag})`;
    }
    if (combined.includes("perminute") || combined.includes("per_minute")) {
      return `L\u01B0\u1EE3t g\u1ECDi/ph\xFAt (RPM${tierTag})`;
    }
    return `S\u1ED1 l\u01B0\u1EE3t g\u1ECDi API${tierTag}`;
  }
  return `H\u1EA1n m\u1EE9c Gemini API${tierTag}`;
}
function tryParseEmbeddedJson(raw) {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1));
    if (parsed && typeof parsed === "object") {
      return parsed;
    }
  } catch {
  }
  return null;
}
function isQuota429Error(err) {
  const status = Number(err?.status || 0);
  const rawMsg = err instanceof Error ? err.message : String(err || "");
  return status === 429 || /\b429\b|RESOURCE_EXHAUSTED|quota exceeded|rate limit/i.test(rawMsg);
}
function parseGeminiQuotaErrorDetails(err) {
  const rawMessageOrig = err instanceof Error ? err.message : String(err || "");
  const rawMessage = sanitizeSecrets(rawMessageOrig).trim();
  const errObj = err && typeof err === "object" ? err : {};
  let statusCode = typeof errObj.status === "number" && Number.isFinite(errObj.status) ? errObj.status : null;
  let rpcStatus = null;
  let googleMessage = rawMessage;
  let retryDelayRaw = null;
  let retryAfterMs = typeof errObj.retryAfterMs === "number" && errObj.retryAfterMs > 0 ? Math.round(errObj.retryAfterMs) : null;
  const violations = [];
  const seenKeys = /* @__PURE__ */ new Set();
  const pushViolation = (v) => {
    const dedupeKey = `${shortMetricName(v.quotaMetric)}|${v.quotaId || ""}|${v.quotaValue || ""}|${v.model || ""}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    violations.push({
      ...v,
      labelVi: describeQuotaMetricVi(v.quotaMetric, v.quotaId)
    });
  };
  const extractFromErrorPayload = (payload, depth = 0) => {
    if (depth > 2) return;
    const errorNode = payload.error && typeof payload.error === "object" ? payload.error : payload;
    if (typeof errorNode.code === "number") {
      statusCode = errorNode.code;
    }
    if (typeof errorNode.status === "string" && errorNode.status.trim()) {
      rpcStatus = errorNode.status.trim();
    }
    if (typeof errorNode.message === "string" && errorNode.message.trim()) {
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
      if (!item || typeof item !== "object") continue;
      const rec = item;
      const typeStr = String(rec["@type"] || "");
      if (typeStr.includes("QuotaFailure") || Array.isArray(rec.violations)) {
        const list = Array.isArray(rec.violations) ? rec.violations : [];
        for (const vRaw of list) {
          if (!vRaw || typeof vRaw !== "object") continue;
          const v = vRaw;
          const dims = v.quotaDimensions && typeof v.quotaDimensions === "object" ? v.quotaDimensions : {};
          pushViolation({
            quotaMetric: typeof v.quotaMetric === "string" ? v.quotaMetric : void 0,
            quotaId: typeof v.quotaId === "string" ? v.quotaId : void 0,
            quotaValue: v.quotaValue !== void 0 && v.quotaValue !== null ? String(v.quotaValue) : void 0,
            model: typeof dims.model === "string" ? dims.model : void 0,
            location: typeof dims.location === "string" ? dims.location : void 0
          });
        }
      }
      if (typeStr.includes("RetryInfo") || typeof rec.retryDelay === "string") {
        if (typeof rec.retryDelay === "string" && rec.retryDelay.trim()) {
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
  const metricLineRegex = /Quota exceeded for (?:quota )?metric:?\s*['"]?([a-zA-Z0-9._/-]+)['"]?(?:,\s*limit:\s*([0-9]+))?(?:,\s*model:\s*([a-zA-Z0-9._-]+))?/gi;
  let mMatch;
  while ((mMatch = metricLineRegex.exec(googleMessage)) !== null) {
    const metric = mMatch[1];
    const limitVal = mMatch[2];
    const modelDim = mMatch[3];
    const alreadyExists = violations.some(
      (v) => shortMetricName(v.quotaMetric) === shortMetricName(metric) && (!limitVal || v.quotaValue === limitVal)
    );
    if (!alreadyExists) {
      pushViolation({
        quotaMetric: metric,
        quotaValue: limitVal,
        model: modelDim
      });
    }
  }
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
    retryDelayRaw = `${Math.ceil(retryAfterMs / 1e3)}s`;
  }
  const retryAfterSeconds = retryAfterMs && retryAfterMs > 0 ? Math.max(1, Math.ceil(retryAfterMs / 1e3)) : null;
  if (!rpcStatus && /RESOURCE_EXHAUSTED/i.test(rawMessage)) {
    rpcStatus = "RESOURCE_EXHAUSTED";
  }
  if (!statusCode && (/\b429\b/.test(rawMessage) || rpcStatus === "RESOURCE_EXHAUSTED")) {
    statusCode = 429;
  }
  const isDailyLimit = violations.some(
    (v) => /perday|per_day|daily/i.test(`${v.quotaId || ""} ${v.quotaMetric || ""}`)
  ) || /perday|per_day|daily\s+(?:quota|limit|request)/i.test(googleMessage);
  const isZeroLimit = violations.some((v) => v.quotaValue === "0") || /\blimit:\s*0\b/i.test(googleMessage);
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
function formatGeminiQuotaErrorMessage(targetModel, err, extraHint) {
  const details = parseGeminiQuotaErrorDetails(err);
  const statusTag = details.rpcStatus ? `Quota 429 \xB7 ${details.rpcStatus}` : "Quota 429";
  const lines = [
    `Model "${targetModel}" h\u1EBFt h\u1EA1n m\u1EE9c g\u1ECDi Gemini API (${statusTag}).`
  ];
  if (details.violations.length > 0) {
    for (const v of details.violations.slice(0, 3)) {
      const limitPart = v.quotaValue !== void 0 ? v.quotaValue === "0" ? " \u2014 gi\u1EDBi h\u1EA1n: 0 (model/t\xEDnh n\u0103ng ch\u01B0a \u0111\u01B0\u1EE3c c\u1EA5p quota tr\xEAn g\xF3i hi\u1EC7n t\u1EA1i)" : ` \u2014 gi\u1EDBi h\u1EA1n: ${v.quotaValue}` : "";
      const rawIds = [v.quotaId, shortMetricName(v.quotaMetric)].filter(Boolean).join(" | ");
      const idSuffix = rawIds ? ` [${rawIds}]` : "";
      lines.push(`\u2022 Ch\u1EC9 s\u1ED1 b\u1ECB ch\u1EB7n: ${v.labelVi}${limitPart}${idSuffix}`);
    }
  }
  if (details.retryAfterSeconds !== null) {
    const rawPart = details.retryDelayRaw ? ` (retryDelay: ${details.retryDelayRaw})` : "";
    lines.push(`\u2022 Th\u1EDDi gian ch\u1EDD Google y\xEAu c\u1EA7u: ${formatWaitDurationVi(details.retryAfterSeconds)}${rawPart}`);
  }
  const compactGoogleMsg = details.googleMessage.replace(/\r\n/g, "\n").replace(/\n{2,}/g, "\n").trim();
  if (compactGoogleMsg) {
    const truncated = compactGoogleMsg.length > 420 ? `${compactGoogleMsg.slice(0, 417)}...` : compactGoogleMsg;
    lines.push(`\u2022 Chi ti\u1EBFt g\u1ED1c t\u1EEB Google: ${truncated}`);
  }
  if (extraHint) {
    lines.push(`\u2022 G\u1EE3i \xFD: ${extraHint}`);
  } else if (details.isZeroLimit) {
    lines.push(
      "\u2022 G\u1EE3i \xFD: G\xF3i API hi\u1EC7n t\u1EA1i c\xF3 gi\u1EDBi h\u1EA1n = 0 cho model/ch\u1EC9 s\u1ED1 n\xE0y. H\xE3y \u0111\u1ED5i sang model kh\xE1c kh\u1EA3 d\u1EE5ng trong C\xE0i \u0111\u1EB7t agent ho\u1EB7c n\xE2ng c\u1EA5p g\xF3i Billing."
    );
  } else if (details.isDailyLimit) {
    lines.push(
      "\u2022 G\u1EE3i \xFD: \u0110\xE3 ch\u1EA1m tr\u1EA7n l\u01B0\u1EE3t trong ng\xE0y (RPD \u2014 reset theo gi\u1EDD Th\xE1i B\xECnh D\u01B0\u01A1ng PT). H\xE3y \u0111\u1ED5i sang model kh\xE1c trong C\xE0i \u0111\u1EB7t agent ho\u1EB7c b\u1EADt Ch\u1EBF \u0111\u1ED9 ti\u1EBFt ki\u1EC7m."
    );
  } else {
    lines.push(
      "\u2022 G\u1EE3i \xFD: \u0110\u1EE3i h\u1EBFt th\u1EDDi gian ch\u1EDD r\u1ED3i b\u1EA5m Th\u1EED l\u1EA1i, ho\u1EB7c b\u1EADt Ch\u1EBF \u0111\u1ED9 ti\u1EBFt ki\u1EC7m / \u0111\u1ED5i c\u1EA5u h\xECnh model trong C\xE0i \u0111\u1EB7t agent."
    );
  }
  return {
    message: lines.join("\n"),
    details
  };
}

export {
  isQuota429Error,
  parseGeminiQuotaErrorDetails,
  formatGeminiQuotaErrorMessage
};
