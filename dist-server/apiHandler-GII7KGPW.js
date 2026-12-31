import {
  getAgentResponseSchema,
  getPresetPlatformProfiles
} from "./chunk-POZLWAXD.js";
import {
  formatGeminiQuotaErrorMessage,
  parseGeminiQuotaErrorDetails
} from "./chunk-5TKRDPT4.js";
import {
  createLazyExpressMiddleware,
  loadGenAiSdk
} from "./chunk-VXDIUP6B.js";
import {
  APP_VERSION,
  DEFAULT_AGENTS_CONFIG,
  DEFAULT_AUTOCOMPLETE_PAGE_LIMIT,
  DEFAULT_IMAGE_MODEL,
  DEFAULT_MUSIC_MODEL,
  DEFAULT_PRICING_CONFIG,
  DEFAULT_TTS_MODEL,
  MAX_AUTO_SURGICAL_REPAIR_PASSES,
  OPTIMIZATION_CONSTANTS,
  PLATFORM_PROFILE_DRAFT_INSTRUCTION,
  SCHEMA_VERSION,
  attachQualityAuditMetaToResult,
  autoPatchProductionJson,
  buildCalendarItemSearchOptions,
  buildChannelSearchOptions,
  buildPlatformSearchOptions,
  buildSearchQueriesCapHint,
  buildTargetedSurgicalRepairPrompt,
  clearRuntimeModelTierOverrides,
  computeSevenDayAgentStats,
  computeSevenDayDailyRunStats,
  createDefaultChannelProfile,
  enrichPostPublisherResult,
  extractGroundingSourcesFromMetadata,
  extractStyleLockSummaryForRepair,
  getConfiguredFlashModel,
  getConfiguredImageModel,
  getConfiguredLiteModel,
  getConfiguredMusicModel,
  getConfiguredProModel,
  getConfiguredTtsModel,
  getEffectiveAgentConfig,
  getEnvConfiguredModels,
  getModelThinkingSpec,
  getOptimizationFlags,
  getTodayDateIdVN,
  hasActiveRuntimeModelOverrides,
  isLikelyTruncatedJson,
  lintProductionJson,
  lowerThinkingTierByOneStep,
  markModelThinkingUnsupported,
  parseAndValidateAgentJson,
  reconcileAgentGroundingSources,
  repairMalformedAgentJson,
  resolveGroundingRedirectUrls,
  resolveModelName,
  resolveThinkingParameterForModel,
  sanitizeIncomingDurationPolicy,
  sanitizeResearchCompetitorUrls,
  searchAndPaginateOptions,
  selectSaferRepairResult,
  setBaselineMeasurementMode,
  setRuntimeModelTierOverrides,
  stripQualityAuditMetaFromResult,
  updateOptimizationFlags
} from "./chunk-4HFZE2J7.js";

// src/server/apiHandler.ts
import express from "express";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

// src/utils/modelDiscovery.ts
var DEPRECATED_OR_LEGACY_PATTERNS = [
  /^gemini-1\.0/i,
  /^gemini-1\.5/i,
  /^gemini-2\.0/i,
  /^gemini-pro$/i,
  /^gemini-pro-vision$/i,
  /^text-bison/i,
  /^chat-bison/i,
  /^aqa$/i,
  /^embedding-001$/i
];
var MEDIA_OR_SPECIALIZED_PATTERNS = [
  /image/i,
  /imagen/i,
  /nano-banana/i,
  /veo/i,
  /omni/i,
  /lyria/i,
  /tts/i,
  /live/i,
  /transcribe/i,
  /audio/i,
  /embed/i,
  /genie/i,
  /decision/i,
  /robotics/i,
  /computer-use/i,
  /deep-research/i
];
var PAID_MODEL_PATTERNS = [
  /^gemini-4-(?:neon|carbon|argon)(?:$|-)/i,
  /^gemini-3(?:\.\d+)?-pro/i,
  /nano-banana/i,
  /pro-image/i,
  /flash-lite-image/i,
  /omni-1\.2-flash/i,
  /^genie-4/i,
  /^lyria-3/i
];
function normalizeModelId(rawName) {
  return String(rawName || "").trim().replace(/^models\//i, "");
}
function isDeprecatedModelId(modelId) {
  return DEPRECATED_OR_LEGACY_PATTERNS.some((rx) => rx.test(modelId));
}
function isMediaOrSpecializedModelId(modelId) {
  return MEDIA_OR_SPECIALIZED_PATTERNS.some((rx) => rx.test(modelId));
}
function requiresPaidApiKey(modelId) {
  const spec = getModelThinkingSpec(modelId);
  if (typeof spec.requiresPaidKey === "boolean" && spec.requiresPaidKey) return true;
  return PAID_MODEL_PATTERNS.some((rx) => rx.test(modelId));
}
function classifyDiscoveredModels(rawModels) {
  const seen = /* @__PURE__ */ new Set();
  const results = [];
  for (const raw of rawModels) {
    const resourceName = String(raw.name || "").trim();
    const id = normalizeModelId(resourceName);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const actions = Array.isArray(raw.supportedActions) ? raw.supportedActions : Array.isArray(raw.supportedGenerationMethods) ? raw.supportedGenerationMethods : [];
    const supportsGenerateContent = actions.some((a) => /generateContent/i.test(String(a)));
    const deprecated = isDeprecatedModelId(id);
    const isMedia = isMediaOrSpecializedModelId(id);
    const isImageGenerationModel = supportsGenerateContent && !deprecated && /(?:nano-banana|^gemini-.*-image)/i.test(id);
    const isTtsModel = supportsGenerateContent && !deprecated && /(?:-tts(?:$|-)|^gemini-.*-tts)/i.test(id);
    const isMusicModel = !deprecated && /^lyria-/i.test(id) && (supportsGenerateContent || actions.length === 0 || actions.some((a) => /generate|predict|stream|audio/i.test(String(a))));
    const isGeminiTextFamily = /^gemini-/i.test(id) && !isMedia && !deprecated;
    let category = "other";
    if (isMedia) {
      category = "media_or_specialized";
    } else if (supportsGenerateContent && isGeminiTextFamily) {
      category = "text_agent";
    } else if (supportsGenerateContent && /^gemma-/i.test(id)) {
      category = "other";
    }
    const spec = getModelThinkingSpec(id);
    const supportedThinkingLevels = spec.thinkingMode === "level" ? [...spec.supportedLevels || ["low", "medium", "high"]] : spec.thinkingMode === "budget" ? ["minimal", "low", "medium", "high"] : [];
    results.push({
      id,
      resourceName: resourceName || `models/${id}`,
      displayName: String(raw.displayName || id).trim(),
      description: String(raw.description || "").trim(),
      category,
      isImageGenerationModel,
      isTtsModel,
      isMusicModel,
      supportsGenerateContent,
      supportedActions: actions.map(String),
      inputTokenLimit: typeof raw.inputTokenLimit === "number" && Number.isFinite(raw.inputTokenLimit) ? raw.inputTokenLimit : null,
      outputTokenLimit: typeof raw.outputTokenLimit === "number" && Number.isFinite(raw.outputTokenLimit) ? raw.outputTokenLimit : null,
      thinkingMode: spec.thinkingMode,
      supportedThinkingLevels,
      omitTemperature: Boolean(spec.omitTemperature),
      requiresPaidKey: requiresPaidApiKey(id),
      deprecated,
      recommendedTierFit: null
    });
  }
  return results.sort((a, b) => {
    const catRank = (c) => c === "text_agent" ? 0 : c === "media_or_specialized" ? 1 : 2;
    const diffCat = catRank(a.category) - catRank(b.category);
    if (diffCat !== 0) return diffCat;
    if (a.category === "media_or_specialized") {
      const subRank = (m) => m.isImageGenerationModel ? 0 : m.isTtsModel ? 1 : m.isMusicModel ? 2 : 3;
      const diffSub = subRank(a) - subRank(b);
      if (diffSub !== 0) return diffSub;
      if (a.isImageGenerationModel && b.isImageGenerationModel) {
        return scoreModelPriorityForTier(b.id, "MODEL_IMAGE") - scoreModelPriorityForTier(a.id, "MODEL_IMAGE");
      }
      if (a.isTtsModel && b.isTtsModel) {
        return scoreModelPriorityForTier(b.id, "MODEL_TTS") - scoreModelPriorityForTier(a.id, "MODEL_TTS");
      }
      if (a.isMusicModel && b.isMusicModel) {
        return scoreModelPriorityForTier(b.id, "MODEL_MUSIC") - scoreModelPriorityForTier(a.id, "MODEL_MUSIC");
      }
    }
    return scoreModelPriorityForTier(b.id, "MODEL_PRO") - scoreModelPriorityForTier(a.id, "MODEL_PRO");
  });
}
function matchPriorityIndex(modelId, patterns) {
  for (let i = 0; i < patterns.length; i += 1) {
    if (patterns[i].test(modelId)) return patterns.length - i;
  }
  return 0;
}
var PRO_PRIORITY_PATTERNS = [
  /^gemini-4-neon$/i,
  /^gemini-4-neon-/i,
  /^gemini-4-carbon$/i,
  /^gemini-4-carbon-/i,
  /^gemini-3\.1-pro-preview$/i,
  /^gemini-3\.1-pro/i,
  /^gemini-3-pro-preview$/i,
  /^gemini-3-pro/i,
  /^gemini-4-hydrogen$/i,
  /^gemini-4-hydrogen-/i,
  /^gemini-4-argon$/i,
  /^gemini-2\.5-pro$/i,
  /^gemini-2\.5-pro-/i,
  /^gemini-3\.8-flash$/i,
  /^gemini-3-flash-preview$/i,
  /^gemini-3-flash/i,
  /^gemini-2\.5-flash$/i,
  /^gemini-flash-latest$/i,
  /^gemini-3\.1-flash-lite$/i
];
var FLASH_PRIORITY_PATTERNS = [
  /^gemini-4-hydrogen$/i,
  /^gemini-4-hydrogen-/i,
  /^gemini-3\.8-flash$/i,
  /^gemini-3-flash-preview$/i,
  /^gemini-3-flash/i,
  /^gemini-2\.5-flash$/i,
  /^gemini-2\.5-flash-(?!lite)/i,
  /^gemini-flash-latest$/i,
  /^gemini-4-neon$/i,
  /^gemini-3\.1-flash-lite$/i,
  /^gemini-2\.5-flash-lite$/i
];
var LITE_PRIORITY_PATTERNS = [
  /^gemini-3\.1-flash-lite$/i,
  /^gemini-3\.1-flash-lite-/i,
  /^gemini-2\.5-flash-lite$/i,
  /^gemini-2\.5-flash-lite-/i,
  /^gemini-flash-lite-latest$/i,
  /^gemini-4-hydrogen$/i,
  /^gemini-3-flash-preview$/i,
  /^gemini-2\.5-flash$/i
];
var IMAGE_PRIORITY_PATTERNS = [
  /^gemini-nano-banana-2\.1$/i,
  /^gemini-nano-banana-2\.1-/i,
  /^gemini-3-pro-image$/i,
  /^gemini-3-pro-image-/i,
  /^gemini-3\.1-flash-image$/i,
  /^gemini-3\.1-flash-image-/i,
  /^gemini-3\.1-flash-lite-image$/i,
  /^gemini-2\.5-flash-image$/i,
  /^gemini-2\.5-flash-image-/i,
  /(?:nano-banana|^gemini-.*-image)/i
];
var TTS_PRIORITY_PATTERNS = [
  /^gemini-3\.8-flash-tts$/i,
  /^gemini-3\.8-flash-tts-/i,
  /^gemini-3\.8-flash-lite-tts$/i,
  /^gemini-3\.8-flash-lite-tts-/i,
  /^gemini-2\.5-pro-preview-tts$/i,
  /^gemini-2\.5-pro.*-tts/i,
  /^gemini-2\.5-flash-preview-tts$/i,
  /^gemini-2\.5-flash.*-tts/i,
  /(?:-tts(?:$|-)|^gemini-.*-tts)/i
];
var MUSIC_PRIORITY_PATTERNS = [
  /^lyria-3-pro-preview$/i,
  /^lyria-3-pro/i,
  /^lyria-3-clip-preview$/i,
  /^lyria-3-clip/i,
  /^lyria-/i
];
function scoreModelPriorityForTier(modelId, tier) {
  if (isDeprecatedModelId(modelId)) return 0;
  if (tier === "MODEL_IMAGE") {
    return matchPriorityIndex(modelId, IMAGE_PRIORITY_PATTERNS);
  }
  if (tier === "MODEL_TTS") {
    return matchPriorityIndex(modelId, TTS_PRIORITY_PATTERNS);
  }
  if (tier === "MODEL_MUSIC") {
    return matchPriorityIndex(modelId, MUSIC_PRIORITY_PATTERNS);
  }
  if (isMediaOrSpecializedModelId(modelId)) return 0;
  if (tier === "MODEL_PRO") return matchPriorityIndex(modelId, PRO_PRIORITY_PATTERNS);
  if (tier === "MODEL_FLASH") return matchPriorityIndex(modelId, FLASH_PRIORITY_PATTERNS);
  return matchPriorityIndex(modelId, LITE_PRIORITY_PATTERNS);
}
function buildTierReasonVi(tier, picked, fallbackUsed) {
  if (tier === "MODEL_IMAGE") {
    if (!picked) {
      return "API key hi\u1EC7n ch\u01B0a li\u1EC7t k\xEA model t\u1EA1o \u1EA3nh Gemini (Nano Banana / Gemini Image). B\u1EA1n v\u1EABn c\xF3 th\u1EC3 d\xF9ng AI Horde mi\u1EC5n ph\xED ($0) ho\u1EB7c sao ch\xE9p Prompt.";
    }
    if (/^gemini-nano-banana-2\.1/i.test(picked.id)) {
      return "Th\u1EBF h\u1EC7 t\u1EA1o \u1EA3nh m\u1EDBi nh\u1EA5t (Nano Banana 2.1): \u1EA3nh s\u1EAFc n\xE9t, b\xE1m s\xE1t b\u1ED1 c\u1EE5c s\u1EA1ch kh\xF4ng ch\u1EEF, h\u1ED7 tr\u1EE3 1K/2K/4K cho CleanFrame Studio.";
    }
    if (/^gemini-3-pro-image/i.test(picked.id)) {
      return "Model t\u1EA1o \u1EA3nh d\xF2ng Pro (Nano Banana Pro): t\u1ED1i \u01B0u chi ti\u1EBFt \xE1nh s\xE1ng, ch\xE2n dung v\xE0 b\u1ED1 c\u1EE5c studio ch\u1EA5t l\u01B0\u1EE3ng cao.";
    }
    if (/^gemini-3\.1-flash-image/i.test(picked.id)) {
      return "Model t\u1EA1o \u1EA3nh nhanh (Nano Banana 2): c\xE2n b\u1EB1ng t\u1ED1t gi\u1EEFa t\u1ED1c \u0111\u1ED9 xu\u1EA5t \u1EA3nh v\xE0 ch\u1EA5t l\u01B0\u1EE3ng cho \u1EA3nh b\xECa/c\u1EA3nh n\u1EC1n.";
    }
    return `Model t\u1EA1o \u1EA3nh kh\u1EA3 d\u1EE5ng t\u1ED1t nh\u1EA5t tr\xEAn API key (${picked.id}) \u0111\u1EC3 xu\u1EA5t \u1EA3nh n\u1EC1n s\u1EA1ch cho CleanFrame Studio.`;
  }
  if (tier === "MODEL_TTS") {
    if (!picked) {
      return "API key hi\u1EC7n ch\u01B0a li\u1EC7t k\xEA model Gemini TTS trong danh s\xE1ch models. B\u1EA1n v\u1EABn c\xF3 th\u1EC3 d\xF9ng mi\u1EC5n ph\xED Edge Neural VI ($0) trong Phonic Studio ho\u1EB7c th\u1EED g\u1ECDi tr\u1EF1c ti\u1EBFp theo c\u1EA5u h\xECnh .env.";
    }
    if (/^gemini-3\.8-flash-tts/i.test(picked.id)) {
      return "Model gi\u1ECDng \u0111\u1ECDc cao c\u1EA5p nh\u1EA5t (Gemini 3.8 Flash TTS): h\u1ED7 tr\u1EE3 \u0111\u1EA1o di\u1EC5n phong c\xE1ch, \u0111\u1ED1i tho\u1EA1i 2 ng\u01B0\u1EDDi, ti\u1EBFng th\u1EDF/c\u01B0\u1EDDi t\u1EF1 nhi\xEAn cho Phonic Studio.";
    }
    if (/^gemini-3\.8-flash-lite-tts/i.test(picked.id)) {
      return "Model gi\u1ECDng \u0111\u1ECDc t\u1ED1c \u0111\u1ED9 cao, ti\u1EBFt ki\u1EC7m chi ph\xED (Gemini 3.8 Flash-Lite TTS) cho thuy\u1EBFt minh ti\u1EBFng Vi\u1EC7t chu\u1EA9n WAV 24kHz.";
    }
    return `Model t\u1EA1o gi\u1ECDng \u0111\u1ECDc kh\u1EA3 d\u1EE5ng t\u1ED1t nh\u1EA5t tr\xEAn API key (${picked.id}) cho Phonic Studio.`;
  }
  if (tier === "MODEL_MUSIC") {
    if (!picked) {
      return "API key hi\u1EC7n ch\u01B0a li\u1EC7t k\xEA model t\u1EA1o nh\u1EA1c n\u1EC1n Lyria trong danh s\xE1ch models. B\u1EA1n v\u1EABn c\xF3 th\u1EC3 d\xF9ng B\u1ED9 t\u1ED5ng h\u1EE3p tr\xECnh duy\u1EC7t ($0 WAV) trong Phonic Studio ho\u1EB7c t\u1EA1o tr\xEAn Gemini Web.";
    }
    if (/^lyria-3-pro/i.test(picked.id)) {
      return "Lyria 3 Pro: t\u1EA1o b\u1EA3n nh\u1EA1c n\u1EC1n kh\xF4ng l\u1EDDi \u0111\u1EA7y \u0111\u1EE7 th\u1EDDi l\u01B0\u1EE3ng, h\xF2a \xE2m m\u01B0\u1EE3t v\xE0 xu\u1EA5t tr\u1EF1c ti\u1EBFp \xE2m thanh MP3 cho Phonic Studio.";
    }
    if (/^lyria-3-clip/i.test(picked.id)) {
      return "Lyria 3 Clip: t\u1EA1o nhanh \u0111o\u1EA1n nh\u1EA1c n\u1EC1n kh\xF4ng l\u1EDDi 30 gi\xE2y t\u1ED1i \u01B0u cho video ng\u1EAFn Reels / TikTok / Shorts.";
    }
    return `Model t\u1EA1o nh\u1EA1c n\u1EC1n kh\u1EA3 d\u1EE5ng t\u1ED1t nh\u1EA5t tr\xEAn API key (${picked.id}) cho Phonic Studio.`;
  }
  if (!picked) {
    return "API key hi\u1EC7n ch\u01B0a tr\u1EA3 v\u1EC1 model v\u0103n b\u1EA3n (generateContent) ph\xF9 h\u1EE3p. H\xE3y ki\u1EC3m tra l\u1EA1i quy\u1EC1n truy c\u1EADp kh\xF3a API.";
  }
  if (tier === "MODEL_PRO") {
    if (/^gemini-4-neon/i.test(picked.id)) {
      return "\u01AFu ti\xEAn ch\u1EA5t l\u01B0\u1EE3ng cao nh\u1EA5t: m\u1EA1nh nh\u1EA5t cho t\u01B0 duy chi\u1EBFn l\u01B0\u1EE3c, nghi\xEAn c\u1EE9u ng\xE1ch, vi\u1EBFt k\u1ECBch b\u1EA3n t\u1EF1 nhi\xEAn, ki\u1EC3m duy\u1EC7t QA v\xE0 ph\xE2n t\xEDch s\u1ED1 li\u1EC7u.";
    }
    if (/^gemini-4-carbon/i.test(picked.id)) {
      return "Suy lu\u1EADn c\u1EF1c s\xE2u c\xF3 s\u1EB5n tr\xEAn API key, ph\xF9 h\u1EE3p cho Research, Strategy, QA v\xE0 Analytics.";
    }
    if (/^gemini-4-hydrogen/i.test(picked.id)) {
      return "Model Gemini 4 kh\u1EA3 d\u1EE5ng m\u1EA1nh nh\u1EA5t tr\xEAn API key hi\u1EC7n t\u1EA1i; h\u1ED7 tr\u1EE3 Thinking c\u1EA5p \u0111\u1ED9 HIGH/XHIGH m\xE0 kh\xF4ng c\u1EA7n m\u1EDF kh\xF3a d\xF2ng tr\u1EA3 ph\xED.";
    }
    if (/pro/i.test(picked.id)) {
      return "Model d\xF2ng Pro m\u1EA1nh nh\u1EA5t hi\u1EC7n c\xF3 tr\xEAn API key cho c\xE1c b\u01B0\u1EDBc c\u1EA7n l\u1EADp lu\u1EADn s\xE2u v\xE0 s\xE1ng t\u1EA1o cao.";
    }
    return `Model v\u0103n b\u1EA3n t\u1ED1t nh\u1EA5t kh\u1EA3 d\u1EE5ng tr\xEAn API key (${picked.id}) \u0111\u1EC3 g\xE1nh c\xE1c b\u01B0\u1EDBc chi\u1EBFn l\u01B0\u1EE3c v\xE0 vi\u1EBFt k\u1ECBch b\u1EA3n.`;
  }
  if (tier === "MODEL_FLASH") {
    if (/^gemini-4-hydrogen/i.test(picked.id)) {
      return "C\xE2n b\u1EB1ng xu\u1EA5t s\u1EAFc gi\u1EEFa ch\u1EA5t l\u01B0\u1EE3ng v\xE0 t\u1ED1c \u0111\u1ED9 cho l\u1EADp l\u1ECBch 30 ng\xE0y, \u0111\xF3ng g\xF3i b\xE0i \u0111\u0103ng v\xE0 b\u1ED9 3 Agent Media (6a \u1EA2nh, 6b Video/Audio, 6c H\u1EADu k\u1EF3).";
    }
    return `T\u1ED1c \u0111\u1ED9 nhanh v\xE0 tu\xE2n th\u1EE7 c\u1EA5u tr\xFAc JSON t\u1ED1t tr\xEAn API key cho Planner, Packaging v\xE0 c\xE1c b\u01B0\u1EDBc 6a/6b/6c.`;
  }
  if (fallbackUsed) {
    return `API key ch\u01B0a li\u1EC7t k\xEA ri\xEAng d\xF2ng Flash Lite, n\xEAn g\u1EE3i \xFD d\xF9ng chung ${picked.id} cho c\xE1c b\u01B0\u1EDBc nh\u1EB9 (Production & Post Publisher).`;
  }
  return "Ph\u1EA3n h\u1ED3i si\xEAu nhanh, ti\u1EBFt ki\u1EC7m chi ph\xED nh\u1EA5t cho c\xE1c b\u01B0\u1EDBc bi\xEAn t\u1EADp & ki\u1EC3m k\xEA c\u1ED1 \u0111\u1ECBnh (6. Production Checklist v\xE0 7b. Post Publisher).";
}
function buildRecommendedEnvSnippet(rec) {
  const lines = [
    `MODEL_PRO="${rec.modelPro || ""}"`,
    `MODEL_FLASH="${rec.modelFlash || ""}"`,
    `MODEL_LITE="${rec.modelLite || ""}"`
  ];
  if (rec.modelImage !== void 0) {
    lines.push(`MODEL_IMAGE="${rec.modelImage || ""}"`);
  }
  if (rec.modelTts !== void 0) {
    lines.push(`MODEL_TTS="${rec.modelTts || ""}"`);
  }
  if (rec.modelMusic !== void 0) {
    lines.push(`MODEL_MUSIC="${rec.modelMusic || ""}"`);
  }
  return lines.join("\n");
}
function recommendModelTiersFromAvailable(params) {
  const allIdSet = new Set(params.models.map((m) => m.id));
  const textCandidates = params.models.filter(
    (m) => m.category === "text_agent" && m.supportsGenerateContent && !m.deprecated
  );
  const imageCandidates = params.models.filter(
    (m) => Boolean(m.isImageGenerationModel) && m.supportsGenerateContent && !m.deprecated
  );
  const ttsCandidates = params.models.filter(
    (m) => Boolean(m.isTtsModel) && m.supportsGenerateContent && !m.deprecated
  );
  const musicCandidates = params.models.filter(
    (m) => Boolean(m.isMusicModel) && !m.deprecated
  );
  const pickBestText = (tier) => {
    if (textCandidates.length === 0) return null;
    const ranked = [...textCandidates].sort((a, b) => {
      const scoreDiff = scoreModelPriorityForTier(b.id, tier) - scoreModelPriorityForTier(a.id, tier);
      if (scoreDiff !== 0) return scoreDiff;
      return (b.outputTokenLimit || 0) - (a.outputTokenLimit || 0);
    });
    return ranked[0] || null;
  };
  const pickBestByTier = (candidates, tier) => {
    if (candidates.length === 0) return null;
    const ranked = [...candidates].sort((a, b) => {
      const scoreDiff = scoreModelPriorityForTier(b.id, tier) - scoreModelPriorityForTier(a.id, tier);
      if (scoreDiff !== 0) return scoreDiff;
      return a.id.localeCompare(b.id);
    });
    return ranked[0] || null;
  };
  const pickedPro = pickBestText("MODEL_PRO");
  const pickedFlash = pickBestText("MODEL_FLASH");
  const pickedLite = pickBestText("MODEL_LITE");
  const pickedImage = pickBestByTier(imageCandidates, "MODEL_IMAGE");
  const pickedTts = pickBestByTier(ttsCandidates, "MODEL_TTS");
  const pickedMusic = pickBestByTier(musicCandidates, "MODEL_MUSIC");
  const liteIsFallbackToFlash = Boolean(
    pickedLite && !/lite/i.test(pickedLite.id) && pickedFlash && pickedLite.id === pickedFlash.id
  );
  const makeRec = (tier, picked, currentModel, agentCount, agentSummaryVi, fallbackUsed = false) => {
    const cleanCurrent = normalizeModelId(currentModel);
    const currentAvailableOnKey = allIdSet.has(cleanCurrent);
    return {
      tier,
      recommendedModel: picked?.id || null,
      currentModel: cleanCurrent,
      currentAvailableOnKey,
      matchesRecommendation: Boolean(picked && cleanCurrent === picked.id),
      reasonVi: buildTierReasonVi(tier, picked, fallbackUsed),
      agentCount,
      agentSummaryVi,
      inputTokenLimit: picked?.inputTokenLimit ?? null,
      outputTokenLimit: picked?.outputTokenLimit ?? null,
      requiresPaidKey: picked?.requiresPaidKey ?? false,
      omitTemperature: picked?.omitTemperature ?? false,
      supportedThinkingLevels: picked?.supportedThinkingLevels ?? []
    };
  };
  const recommendations = {
    MODEL_PRO: makeRec(
      "MODEL_PRO",
      pickedPro,
      params.currentConfig.modelPro,
      6,
      "1. Research \xB7 2. Strategy \xB7 4. Script \xB7 7. QA \xB7 8. Analytics \xB7 9. Adapter"
    ),
    MODEL_FLASH: makeRec(
      "MODEL_FLASH",
      pickedFlash,
      params.currentConfig.modelFlash,
      5,
      "3. Planner \xB7 5. Packaging \xB7 6a. Image \xB7 6b. Video/Audio \xB7 6c. Video Edit"
    ),
    MODEL_LITE: makeRec(
      "MODEL_LITE",
      pickedLite,
      params.currentConfig.modelLite,
      2,
      "6. Production Checklist \xB7 7b. Post Publisher",
      liteIsFallbackToFlash
    ),
    MODEL_IMAGE: makeRec(
      "MODEL_IMAGE",
      pickedImage,
      params.currentConfig.modelImage || DEFAULT_IMAGE_MODEL,
      1,
      "CleanFrame Studio & API T\u1EA1o \u1EA3nh n\u1EC1n"
    ),
    MODEL_TTS: makeRec(
      "MODEL_TTS",
      pickedTts,
      params.currentConfig.modelTts || DEFAULT_TTS_MODEL,
      1,
      "Phonic Studio & API Gi\u1ECDng \u0111\u1ECDc TTS"
    ),
    MODEL_MUSIC: makeRec(
      "MODEL_MUSIC",
      pickedMusic,
      params.currentConfig.modelMusic || DEFAULT_MUSIC_MODEL,
      1,
      "Phonic Studio & API Nh\u1EA1c n\u1EC1n Lyria"
    )
  };
  const annotatedModels = params.models.map((m) => {
    let fit = null;
    if (pickedPro && m.id === pickedPro.id) fit = "MODEL_PRO";
    else if (pickedFlash && m.id === pickedFlash.id) fit = "MODEL_FLASH";
    else if (pickedLite && m.id === pickedLite.id) fit = "MODEL_LITE";
    else if (pickedImage && m.id === pickedImage.id) fit = "MODEL_IMAGE";
    else if (pickedTts && m.id === pickedTts.id) fit = "MODEL_TTS";
    else if (pickedMusic && m.id === pickedMusic.id) fit = "MODEL_MUSIC";
    return {
      ...m,
      recommendedTierFit: fit
    };
  });
  const suggestedEnvSnippet = buildRecommendedEnvSnippet({
    modelPro: recommendations.MODEL_PRO.recommendedModel,
    modelFlash: recommendations.MODEL_FLASH.recommendedModel,
    modelLite: recommendations.MODEL_LITE.recommendedModel,
    modelImage: recommendations.MODEL_IMAGE.recommendedModel,
    modelTts: recommendations.MODEL_TTS.recommendedModel || recommendations.MODEL_TTS.currentModel,
    modelMusic: recommendations.MODEL_MUSIC.recommendedModel || recommendations.MODEL_MUSIC.currentModel
  });
  return {
    recommendations,
    annotatedModels,
    suggestedEnvSnippet
  };
}

// src/server/apiHandler.ts
function getFirebaseProjectId() {
  try {
    const cfgPath = path.resolve(process.cwd(), "firebase-applet-config.json");
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf-8"));
      if (parsed.projectId) return String(parsed.projectId);
    }
  } catch {
  }
  return process.env.FIREBASE_PROJECT_ID || "gen-lang-client-0836084172";
}
function getFirebaseDatabaseId() {
  try {
    const cfgPath = path.resolve(process.cwd(), "firebase-applet-config.json");
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf-8"));
      if (parsed.firestoreDatabaseId) return String(parsed.firestoreDatabaseId);
    }
  } catch {
  }
  return process.env.FIRESTORE_DATABASE_ID || "(default)";
}
var joseAndJwksPromise = null;
function loadGoogleJwksVerifier() {
  if (!joseAndJwksPromise) {
    joseAndJwksPromise = import("jose").then((jose) => ({
      jwtVerify: jose.jwtVerify,
      jwks: jose.createRemoteJWKSet(
        new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com")
      )
    })).catch((err) => {
      joseAndJwksPromise = null;
      throw err;
    });
  }
  return joseAndJwksPromise;
}
function createDefaultTokenVerifier(projectId = getFirebaseProjectId()) {
  return async (token) => {
    const { jwtVerify, jwks } = await loadGoogleJwksVerifier();
    const { payload } = await jwtVerify(token, jwks, {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId
    });
    const uid = String(payload.sub || payload.user_id || "");
    const email = String(payload.email || "").toLowerCase().trim();
    const emailVerified = Boolean(payload.email_verified);
    if (!uid || !email) {
      throw new Error("Token kh\xF4ng ch\u1EE9a uid ho\u1EB7c email h\u1EE3p l\u1EC7.");
    }
    return { uid, email, emailVerified };
  };
}
function createDefaultGeminiGenerator() {
  return async (params) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
      const err = new Error("Ch\u01B0a c\u1EA5u h\xECnh kh\xF3a GEMINI_API_KEY trong Secrets tr\xEAn server.");
      err.code = "MISSING_API_KEY";
      err.status = 401;
      throw err;
    }
    if (params.signal?.aborted) {
      const abortErr = new Error("Y\xEAu c\u1EA7u \u0111\xE3 b\u1ECB ng\u01B0\u1EDDi d\xF9ng h\u1EE7y.");
      abortErr.code = "ABORTED";
      throw abortErr;
    }
    const { GoogleGenAI, ThinkingLevel: ThinkingLevelEnum } = await loadGenAiSdk();
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        timeout: 55e3,
        headers: {
          "User-Agent": "aistudio-build"
        }
      }
    });
    const flags = getOptimizationFlags();
    const schema = !params.search ? getAgentResponseSchema(params.agentId, params.mode) : void 0;
    const config = {
      systemInstruction: params.systemInstruction,
      maxOutputTokens: params.maxOutputTokens
    };
    const resolvedThinking = params.forceDisableThinking ? { thinkingMode: "none", thinkingConfig: void 0, thinkingParamLabel: "none" } : resolveThinkingParameterForModel(
      params.model,
      params.thinkingTier || "low",
      flags.enableThinkingMapping
    );
    const modelSpec = getModelThinkingSpec(params.model);
    if (resolvedThinking.thinkingConfig) {
      if (resolvedThinking.thinkingConfig.thinkingLevel) {
        const lvlKey = resolvedThinking.thinkingConfig.thinkingLevel;
        const enumValue = ThinkingLevelEnum[lvlKey] ?? resolvedThinking.thinkingConfig.thinkingLevel;
        config.thinkingConfig = { thinkingLevel: enumValue };
      } else {
        config.thinkingConfig = resolvedThinking.thinkingConfig;
      }
    } else if (!modelSpec.omitTemperature) {
      config.temperature = Math.max(0, Math.min(1, params.temperature));
    }
    if (params.search) {
      config.tools = [{ googleSearch: {} }];
    } else if (schema) {
      config.responseMimeType = "application/json";
      config.responseSchema = schema;
    } else {
      config.responseMimeType = "application/json";
    }
    const response = await ai.models.generateContent({
      model: params.model,
      contents: params.contents,
      config
    });
    const candidate = response.candidates?.[0];
    const finishReason = String(candidate?.finishReason || "STOP");
    if (finishReason === "SAFETY" || finishReason === "BLOCKLIST") {
      const safetyErr = new Error("N\u1ED9i dung b\u1ECB b\u1ED9 l\u1ECDc an to\xE0n c\u1EE7a Gemini ch\u1EB7n.");
      safetyErr.code = "SAFETY_BLOCKED";
      throw safetyErr;
    }
    const rawGroundingSources = extractGroundingSourcesFromMetadata(candidate?.groundingMetadata);
    const groundingSources = rawGroundingSources.length > 0 ? await resolveGroundingRedirectUrls(rawGroundingSources, {
      timeoutMs: 2500,
      maxToResolve: 12
    }) : [];
    const webQueries = candidate?.groundingMetadata?.webSearchQueries;
    const searchQueryCount = Array.isArray(webQueries) ? webQueries.length : 0;
    const usageMeta = response.usageMetadata;
    const text = response.text || "";
    const promptTokens = typeof usageMeta?.promptTokenCount === "number" ? usageMeta.promptTokenCount : Math.max(1, Math.ceil((params.contents.length + params.systemInstruction.length) / 4));
    const outputTokens = typeof usageMeta?.candidatesTokenCount === "number" ? usageMeta.candidatesTokenCount : Math.max(0, Math.ceil(text.length / 4));
    const thoughtsTokens = typeof usageMeta?.thoughtsTokenCount === "number" ? usageMeta.thoughtsTokenCount : 0;
    const cachedTokens = typeof usageMeta?.cachedContentTokenCount === "number" ? usageMeta.cachedContentTokenCount : 0;
    return {
      text,
      groundingSources,
      promptTokens,
      outputTokens,
      thoughtsTokens,
      cachedTokens,
      searchQueryCount,
      finishReason,
      thinkingParamUsed: resolvedThinking.thinkingParamLabel
    };
  };
}
function createDefaultGeminiModelLister() {
  return async () => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
      const err = new Error("Ch\u01B0a c\u1EA5u h\xECnh kh\xF3a GEMINI_API_KEY trong Secrets tr\xEAn server.");
      err.code = "MISSING_API_KEY";
      err.status = 401;
      throw err;
    }
    const { GoogleGenAI } = await loadGenAiSdk();
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        timeout: 25e3,
        headers: {
          "User-Agent": "aistudio-build"
        }
      }
    });
    const pager = await ai.models.list({ config: { pageSize: 100 } });
    const rawList = [];
    for await (const m of pager) {
      rawList.push({
        name: m.name,
        displayName: m.displayName,
        description: m.description,
        inputTokenLimit: m.inputTokenLimit,
        outputTokenLimit: m.outputTokenLimit,
        supportedActions: m.supportedActions
      });
    }
    return rawList;
  };
}
function createApiRouter(options) {
  const router = express.Router();
  const tokenVerifier = options?.tokenVerifier || createDefaultTokenVerifier();
  const geminiGenerator = options?.geminiGenerator || createDefaultGeminiGenerator();
  const modelLister = options?.modelLister || createDefaultGeminiModelLister();
  const persistUsageToDisk = options?.persistUsageToDisk ?? false;
  let cachedRawModels = null;
  let inFlightModelListPromise = null;
  const MODEL_DISCOVERY_CACHE_TTL_MS = 15 * 60 * 1e3;
  const rawAllowed = process.env.ALLOWED_EMAILS || "ngoclinhthai8@gmail.com";
  const defaultAllowedEmails = rawAllowed.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  const initialFlags = getOptimizationFlags();
  const runtimeConfig = {
    dailyRunLimit: Number(process.env.DAILY_RUN_LIMIT) || OPTIMIZATION_CONSTANTS.DEFAULT_DAILY_RUN_LIMIT,
    globalDailyRunLimit: Number(process.env.GLOBAL_DAILY_RUN_LIMIT) || OPTIMIZATION_CONSTANTS.DEFAULT_GLOBAL_DAILY_RUN_LIMIT,
    dailyTokenLimit: Number(process.env.DAILY_TOKEN_LIMIT) || OPTIMIZATION_CONSTANTS.DEFAULT_DAILY_TOKEN_LIMIT,
    dailyTokenLimitEnabled: initialFlags.enableDailyTokenLimit,
    rateLimitPerMinute: Number(process.env.RATE_LIMIT_PER_MINUTE) || 6,
    agentTimeoutMs: Number(process.env.AGENT_TIMEOUT_MS) || 9e4,
    maxInputChars: Number(process.env.MAX_INPUT_CHARS) || OPTIMIZATION_CONSTANTS.MAX_INPUT_CHARS,
    maxConcurrentCalls: OPTIMIZATION_CONSTANTS.MAX_CONCURRENT_CALLS,
    maxRetryDelayMs: OPTIMIZATION_CONSTANTS.MAX_RETRY_DELAY_MS,
    allowedEmails: defaultAllowedEmails.length > 0 ? defaultAllowedEmails : ["ngoclinhthai8@gmail.com"],
    adminEmail: (process.env.ADMIN_EMAIL || "ngoclinhthai8@gmail.com").trim().toLowerCase(),
    simulateInvalidJson: "off",
    simulateTruncatedOutput: "off",
    pricingConfig: { ...DEFAULT_PRICING_CONFIG },
    ...options?.initialConfig
  };
  const userDailyCounts = /* @__PURE__ */ new Map();
  const globalDailyCounts = /* @__PURE__ */ new Map();
  const userDailyTokensMap = /* @__PURE__ */ new Map();
  const userMinuteTimestamps = /* @__PURE__ */ new Map();
  const FINISHED_RUN_TTL_MS = 10 * 60 * 1e3;
  const MAX_FINISHED_RUNS_PER_USER = 30;
  const MAX_FINISHED_RUNS_GLOBAL = 300;
  const activeStepLocks = /* @__PURE__ */ new Set();
  const activeAbortControllers = /* @__PURE__ */ new Map();
  const activeRunIdByLockKey = /* @__PURE__ */ new Map();
  const agentRunRegistry = /* @__PURE__ */ new Map();
  const toPublicRunSnapshot = (rec) => ({
    runId: rec.runId,
    channelId: rec.channelId,
    agentId: rec.agentId,
    itemId: rec.itemId,
    mode: rec.mode,
    status: rec.status,
    startedAt: rec.startedAt,
    updatedAt: rec.updatedAt,
    completedAt: rec.completedAt,
    modelUsed: rec.modelUsed,
    ...rec.status === "completed" ? { result: rec.result ?? null } : {},
    ...rec.status === "failed" ? {
      error: rec.error ?? null,
      errorType: rec.errorType ?? null,
      retryable: Boolean(rec.retryable ?? true)
    } : {},
    ...typeof rec.durationMs === "number" ? { durationMs: rec.durationMs } : {}
  });
  const pruneAgentRunRegistry = (nowMs = Date.now()) => {
    const finishedByUser = /* @__PURE__ */ new Map();
    const allFinished = [];
    for (const [id, rec] of agentRunRegistry.entries()) {
      if (rec.status === "running") continue;
      const doneAt = rec.completedAt ?? rec.updatedAt;
      if (rec.status === "cancelled" || nowMs - doneAt > FINISHED_RUN_TTL_MS) {
        agentRunRegistry.delete(id);
        continue;
      }
      const userList = finishedByUser.get(rec.uid) || [];
      userList.push(rec);
      finishedByUser.set(rec.uid, userList);
      allFinished.push(rec);
    }
    for (const list of finishedByUser.values()) {
      if (list.length > MAX_FINISHED_RUNS_PER_USER) {
        list.sort((a, b) => (a.completedAt ?? a.updatedAt) - (b.completedAt ?? b.updatedAt));
        const excess = list.length - MAX_FINISHED_RUNS_PER_USER;
        for (let i = 0; i < excess; i += 1) {
          agentRunRegistry.delete(list[i].runId);
        }
      }
    }
    if (allFinished.length > MAX_FINISHED_RUNS_GLOBAL) {
      allFinished.sort((a, b) => (a.completedAt ?? a.updatedAt) - (b.completedAt ?? b.updatedAt));
      const excess = allFinished.length - MAX_FINISHED_RUNS_GLOBAL;
      for (let i = 0; i < excess; i += 1) {
        agentRunRegistry.delete(allFinished[i].runId);
      }
    }
  };
  const usageByDate = /* @__PURE__ */ new Map();
  const serverConsoleLogs = [];
  if (persistUsageToDisk) {
    try {
      const usageDir = path.resolve(process.cwd(), "data", "usage");
      if (fs.existsSync(usageDir)) {
        const files = fs.readdirSync(usageDir).filter((f) => f.endsWith(".json"));
        for (const file of files) {
          try {
            const raw = fs.readFileSync(path.join(usageDir, file), "utf-8");
            const parsed = JSON.parse(raw);
            const dateId = parsed?.dateId || file.replace(/\.json$/, "");
            const records = Array.isArray(parsed?.records) ? parsed.records : [];
            if (dateId && records.length > 0) {
              usageByDate.set(dateId, records);
              let globalNonReused = 0;
              for (const rec of records) {
                if (rec.resultStatus === "reused") continue;
                globalNonReused += 1;
                const uidKey = `${dateId}:${rec.uid || "local"}`;
                userDailyCounts.set(uidKey, (userDailyCounts.get(uidKey) || 0) + 1);
                const tokens = (rec.promptTokens || 0) + (rec.outputTokens || 0) + (rec.thoughtsTokens || 0);
                userDailyTokensMap.set(uidKey, (userDailyTokensMap.get(uidKey) || 0) + tokens);
              }
              if (globalNonReused > 0) {
                globalDailyCounts.set(
                  dateId,
                  Math.max(globalDailyCounts.get(dateId) || 0, globalNonReused)
                );
              }
            }
          } catch {
          }
        }
      }
    } catch {
    }
  }
  let activeConcurrentCalls = 0;
  const concurrencyWaitQueue = [];
  let consecutiveFailureTimestamps = [];
  let circuitBreakerOpenUntilMs = 0;
  const recentErrors = [];
  const degradedSearchUntil = /* @__PURE__ */ new Map();
  function isSearchDegraded(modelName) {
    const until = degradedSearchUntil.get(modelName);
    return Boolean(until && Date.now() < until);
  }
  function markSearchDegraded(modelName) {
    degradedSearchUntil.set(modelName, Date.now() + 30 * 60 * 1e3);
  }
  function acquireConcurrencySlot(signal) {
    const flags = getOptimizationFlags();
    const maxSlots = flags.enableConcurrencyQueue ? runtimeConfig.maxConcurrentCalls : 50;
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        const err = new Error("Y\xEAu c\u1EA7u \u0111\xE3 b\u1ECB h\u1EE7y trong h\xE0ng \u0111\u1EE3i.");
        err.code = "ABORTED";
        reject(err);
        return;
      }
      const tryEnter = () => {
        if (signal?.aborted) {
          const err = new Error("Y\xEAu c\u1EA7u \u0111\xE3 b\u1ECB h\u1EE7y trong h\xE0ng \u0111\u1EE3i.");
          err.code = "ABORTED";
          reject(err);
          return;
        }
        activeConcurrentCalls += 1;
        let released = false;
        resolve(() => {
          if (released) return;
          released = true;
          activeConcurrentCalls = Math.max(0, activeConcurrentCalls - 1);
          const next = concurrencyWaitQueue.shift();
          if (next) next();
        });
      };
      if (activeConcurrentCalls < maxSlots) {
        tryEnter();
      } else {
        const onAbort = () => {
          const idx = concurrencyWaitQueue.indexOf(queuedFn);
          if (idx !== -1) concurrencyWaitQueue.splice(idx, 1);
          const err = new Error("Y\xEAu c\u1EA7u \u0111\xE3 b\u1ECB h\u1EE7y trong h\xE0ng \u0111\u1EE3i.");
          err.code = "ABORTED";
          reject(err);
        };
        const queuedFn = () => {
          signal?.removeEventListener("abort", onAbort);
          tryEnter();
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        concurrencyWaitQueue.push(queuedFn);
      }
    });
  }
  function recordCircuitBreakerOutcome(isTransientFailure) {
    const flags = getOptimizationFlags();
    if (!flags.enableCircuitBreaker) {
      consecutiveFailureTimestamps = [];
      circuitBreakerOpenUntilMs = 0;
      return;
    }
    const now = Date.now();
    if (!isTransientFailure) {
      consecutiveFailureTimestamps = [];
      return;
    }
    consecutiveFailureTimestamps = consecutiveFailureTimestamps.filter(
      (t) => now - t <= OPTIMIZATION_CONSTANTS.CIRCUIT_BREAKER_WINDOW_MS
    );
    consecutiveFailureTimestamps.push(now);
    if (consecutiveFailureTimestamps.length >= OPTIMIZATION_CONSTANTS.CIRCUIT_BREAKER_FAILURE_THRESHOLD) {
      circuitBreakerOpenUntilMs = now + OPTIMIZATION_CONSTANTS.CIRCUIT_BREAKER_COOLDOWN_MS;
    }
  }
  function recordUsageCall(params) {
    const now = /* @__PURE__ */ new Date();
    const dateId = getTodayDateIdVN(now);
    const record = {
      id: `uc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      dateId,
      timestamp: now.toISOString(),
      uid: params.uid,
      agentId: params.agentId,
      model: params.model,
      thinkingParamUsed: params.thinkingParamUsed || "none",
      promptTokens: Math.max(0, Math.round(params.promptTokens || 0)),
      outputTokens: Math.max(0, Math.round(params.outputTokens || 0)),
      thoughtsTokens: Math.max(0, Math.round(params.thoughtsTokens || 0)),
      cachedTokens: Math.max(0, Math.round(params.cachedTokens || 0)),
      searchQueryCount: Math.max(0, Math.round(params.searchQueryCount || 0)),
      latencyMs: Math.max(0, Math.round(params.latencyMs || 0)),
      attempts: Math.max(0, Math.round(params.attempts || 0)),
      finishReason: params.finishReason || "STOP",
      resultStatus: params.resultStatus
    };
    const existing = usageByDate.get(dateId) || [];
    existing.push(record);
    usageByDate.set(dateId, existing);
    if (record.resultStatus !== "reused") {
      const userTokenKey = `${dateId}:${params.uid}`;
      const prevTokens = userDailyTokensMap.get(userTokenKey) || 0;
      const callTotalTokens = record.promptTokens + record.outputTokens + record.thoughtsTokens;
      userDailyTokensMap.set(userTokenKey, prevTokens + callTotalTokens);
    }
    if (persistUsageToDisk) {
      try {
        const usageDir = path.resolve(process.cwd(), "data", "usage");
        fs.mkdirSync(usageDir, { recursive: true });
        fs.writeFileSync(
          path.join(usageDir, `${dateId}.json`),
          JSON.stringify({ dateId, records: existing }, null, 2),
          "utf-8"
        );
      } catch {
      }
    }
    return record;
  }
  function getAllUsageRecords() {
    const all = [];
    for (const list of usageByDate.values()) {
      all.push(...list);
    }
    return all;
  }
  function emitStructuredServerLog(payload) {
    const serialized = JSON.stringify(payload);
    serverConsoleLogs.push(serialized);
    if (serverConsoleLogs.length > 200) {
      serverConsoleLogs.shift();
    }
    if (payload.status !== "error") {
      console.info(serialized);
    }
  }
  function recordErrorLog(agentId, errorType, message) {
    const entry = {
      id: `err_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      agentId,
      errorType,
      message
    };
    recentErrors.unshift(entry);
    if (recentErrors.length > 10) {
      recentErrors.length = 10;
    }
    emitStructuredServerLog({
      timestamp: entry.timestamp,
      agentId,
      status: "error",
      errorType
    });
  }
  function recordSuccessLog(agentId, durationMs) {
    emitStructuredServerLog({
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      agentId,
      status: "success",
      durationMs
    });
  }
  async function requireAuth(req, res, next) {
    const xTokenHeader = req.headers["x-firebase-token"];
    const authHeader = req.headers.authorization;
    let token = "";
    if (typeof xTokenHeader === "string" && xTokenHeader.trim()) {
      token = xTokenHeader.trim();
    } else if (authHeader && authHeader.startsWith("Bearer ")) {
      token = authHeader.slice("Bearer ".length).trim();
    }
    if (!token) {
      res.status(401).json({
        error: "Ch\u01B0a \u0111\u0103ng nh\u1EADp: Vui l\xF2ng \u0111\u0103ng nh\u1EADp b\u1EB1ng t\xE0i kho\u1EA3n Google \u0111\u1EC3 th\u1EF1c hi\u1EC7n y\xEAu c\u1EA7u n\xE0y.",
        code: "UNAUTHENTICATED"
      });
      return;
    }
    let decoded;
    try {
      decoded = await tokenVerifier(token);
    } catch {
      res.status(401).json({
        error: "Phi\xEAn \u0111\u0103ng nh\u1EADp kh\xF4ng h\u1EE3p l\u1EC7 ho\u1EB7c \u0111\xE3 h\u1EBFt h\u1EA1n. Vui l\xF2ng \u0111\u0103ng nh\u1EADp l\u1EA1i.",
        code: "INVALID_TOKEN"
      });
      return;
    }
    const normalizedEmail = decoded.email.toLowerCase().trim();
    const allowAllVerifiedUsers = runtimeConfig.allowedEmails.includes("*");
    if (!decoded.emailVerified || !allowAllVerifiedUsers && !runtimeConfig.allowedEmails.includes(normalizedEmail)) {
      res.status(403).json({
        error: "T\xE0i kho\u1EA3n ch\u01B0a \u0111\u01B0\u1EE3c c\u1EA5p quy\u1EC1n",
        message: `T\xE0i kho\u1EA3n (${normalizedEmail}) kh\xF4ng n\u1EB1m trong danh s\xE1ch ALLOWED_EMAILS \u0111\u01B0\u1EE3c ph\xE9p truy c\u1EADp h\u1EC7 th\u1ED1ng.`,
        code: "FORBIDDEN_EMAIL",
        email: normalizedEmail
      });
      return;
    }
    req.user = {
      uid: decoded.uid,
      email: normalizedEmail,
      emailVerified: decoded.emailVerified,
      isAdmin: normalizedEmail === runtimeConfig.adminEmail
    };
    next();
  }
  const searchWorkspaces = /* @__PURE__ */ new Map();
  function getOrCreateSearchWorkspace(scopeUid) {
    const existing = searchWorkspaces.get(scopeUid);
    if (existing) return existing;
    const initialIndex = {
      channels: [
        {
          id: "ch_initial_1",
          ownerId: scopeUid,
          name: "K\xEAnh m\u1EB7c \u0111\u1ECBnh 1",
          platformId: "facebook",
          channelType: "Fanpage",
          status: "active",
          profile: createDefaultChannelProfile(),
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z"
        }
      ],
      items: [],
      platformProfiles: getPresetPlatformProfiles(scopeUid),
      outputs: []
    };
    searchWorkspaces.set(scopeUid, initialIndex);
    return initialIndex;
  }
  async function resolveSearchScopeUid(req) {
    const xTokenHeader = req.headers["x-firebase-token"];
    const authHeader = req.headers.authorization;
    let token = "";
    if (typeof xTokenHeader === "string" && xTokenHeader.trim()) {
      token = xTokenHeader.trim();
    } else if (authHeader && authHeader.startsWith("Bearer ")) {
      token = authHeader.slice("Bearer ".length).trim();
    }
    if (!token) return "local";
    try {
      const decoded = await tokenVerifier(token);
      return decoded.uid || "local";
    } catch {
      return "local";
    }
  }
  router.post("/search/sync", async (req, res) => {
    const scopeUid = await resolveSearchScopeUid(req);
    const workspace = getOrCreateSearchWorkspace(scopeUid);
    const localWorkspace = getOrCreateSearchWorkspace("local");
    const { channels, items, platformProfiles, outputs } = req.body || {};
    if (Array.isArray(channels)) {
      workspace.channels = channels;
      localWorkspace.channels = channels;
    }
    if (Array.isArray(items)) {
      workspace.items = items;
      localWorkspace.items = items;
    }
    if (Array.isArray(platformProfiles) && platformProfiles.length > 0) {
      workspace.platformProfiles = platformProfiles;
      localWorkspace.platformProfiles = platformProfiles;
    }
    if (Array.isArray(outputs)) {
      workspace.outputs = outputs;
      localWorkspace.outputs = outputs;
    }
    res.json({
      ok: true,
      scopeUid,
      counts: {
        channels: workspace.channels.length,
        items: workspace.items.length,
        platformProfiles: workspace.platformProfiles.length,
        outputs: workspace.outputs.length
      }
    });
  });
  router.get("/search/options", async (req, res) => {
    const scopeUid = await resolveSearchScopeUid(req);
    const workspace = getOrCreateSearchWorkspace(scopeUid);
    const entity = String(req.query.entity || "calendar_items");
    const q = String(req.query.q || "");
    const channelId = req.query.channelId ? String(req.query.channelId) : void 0;
    const contextChannelPlatformId = req.query.contextChannelPlatformId ? String(req.query.contextChannelPlatformId) : void 0;
    const selectedValue = req.query.selectedValue !== void 0 ? String(req.query.selectedValue) : "";
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || DEFAULT_AUTOCOMPLETE_PAGE_LIMIT;
    const emptyOptionLabel = req.query.emptyOptionLabel ? String(req.query.emptyOptionLabel) : "";
    let allOptions = [];
    if (entity === "calendar_items") {
      allOptions = buildCalendarItemSearchOptions(workspace.items, channelId);
    } else if (entity === "channels") {
      allOptions = buildChannelSearchOptions(workspace.channels, workspace.platformProfiles);
    } else if (entity === "platforms") {
      allOptions = buildPlatformSearchOptions(workspace.platformProfiles, contextChannelPlatformId);
    } else {
      res.status(400).json({ error: `Lo\u1EA1i d\u1EEF li\u1EC7u t\xECm ki\u1EBFm kh\xF4ng h\u1EE3p l\u1EC7: ${entity}` });
      return;
    }
    const emptyOption = emptyOptionLabel ? {
      value: "",
      label: emptyOptionLabel,
      sublabel: "Kh\xF4ng ch\u1ECDn m\u1EE5c c\u1EE5 th\u1EC3",
      badge: "M\u1EB7c \u0111\u1ECBnh"
    } : void 0;
    const paginated = searchAndPaginateOptions({
      allOptions,
      query: q,
      page,
      limit,
      selectedValue,
      emptyOption
    });
    res.json(paginated);
  });
  router.get("/auth/verify", requireAuth, (req, res) => {
    const user = req.user;
    res.json({
      authenticated: true,
      uid: user.uid,
      email: user.email,
      isAdmin: user.isAdmin
    });
  });
  router.get("/status", requireAuth, (req, res) => {
    const user = req.user;
    const todayId = getTodayDateIdVN();
    const workspace = getOrCreateSearchWorkspace(user.uid);
    const localWorkspace = getOrCreateSearchWorkspace("local");
    const syncedOutputs = workspace.outputs && workspace.outputs.length > 0 ? workspace.outputs : localWorkspace.outputs || [];
    const userRuns = userDailyCounts.get(`${todayId}:${user.uid}`) || 0;
    const globalRuns = globalDailyCounts.get(todayId) || 0;
    const userTokens = userDailyTokensMap.get(`${todayId}:${user.uid}`) || 0;
    const flags = getOptimizationFlags();
    const allRecords = getAllUsageRecords();
    const sevenDayStats = computeSevenDayAgentStats(
      allRecords,
      runtimeConfig.pricingConfig,
      /* @__PURE__ */ new Date(),
      syncedOutputs
    );
    const dailyCountsByDate = {};
    for (const [dateKey, countVal] of globalDailyCounts.entries()) {
      dailyCountsByDate[dateKey] = countVal;
    }
    for (const [userKey, countVal] of userDailyCounts.entries()) {
      const [dateKey, uidPart] = userKey.split(":");
      if (uidPart === user.uid && dateKey) {
        dailyCountsByDate[dateKey] = Math.max(dailyCountsByDate[dateKey] || 0, countVal);
      }
    }
    const sevenDayDailyRuns = computeSevenDayDailyRunStats({
      records: allRecords,
      uid: user.uid,
      dailyCountsByDate,
      todayUserRunsOverride: userRuns,
      dailyRunLimit: runtimeConfig.dailyRunLimit,
      fallbackOutputs: syncedOutputs
    });
    const todaySyncedRuns = sevenDayDailyRuns.find((d) => d.isToday)?.runs ?? userRuns;
    const effectiveUserDailyRuns = Math.max(userRuns, todaySyncedRuns);
    const todayRecords = usageByDate.get(todayId) || [];
    const todayPromptTokens = todayRecords.reduce((s, r) => s + r.promptTokens, 0);
    const todayOutputTokens = todayRecords.reduce((s, r) => s + r.outputTokens, 0);
    const todayThoughtsTokens = todayRecords.reduce((s, r) => s + r.thoughtsTokens, 0);
    const todayCachedTokens = todayRecords.reduce((s, r) => s + r.cachedTokens, 0);
    const todaySearchQueries = todayRecords.reduce((s, r) => s + r.searchQueryCount, 0);
    const tokenLimitEnabled = runtimeConfig.dailyTokenLimitEnabled || flags.enableDailyTokenLimit;
    const tokenWarning80Pct = tokenLimitEnabled && runtimeConfig.dailyTokenLimit > 0 && userTokens >= runtimeConfig.dailyTokenLimit * 0.8;
    const statusPayload = {
      modelPro: getConfiguredProModel(),
      modelFlash: getConfiguredFlashModel(),
      modelLite: getConfiguredLiteModel(),
      modelImage: getConfiguredImageModel(),
      modelTts: getConfiguredTtsModel(),
      modelMusic: getConfiguredMusicModel(),
      envModels: getEnvConfiguredModels(),
      runtimeModelOverridesActive: hasActiveRuntimeModelOverrides(),
      userDailyRuns: effectiveUserDailyRuns,
      dailyRunLimit: runtimeConfig.dailyRunLimit,
      globalDailyRuns: user.isAdmin ? Math.max(globalRuns, effectiveUserDailyRuns) : void 0,
      globalDailyRunLimit: runtimeConfig.globalDailyRunLimit,
      userDailyTokens: userTokens,
      dailyTokenLimit: runtimeConfig.dailyTokenLimit,
      dailyTokenLimitEnabled: tokenLimitEnabled,
      dailyTokenWarning80Pct: tokenWarning80Pct,
      rateLimitPerMinute: runtimeConfig.rateLimitPerMinute,
      agentTimeoutMs: runtimeConfig.agentTimeoutMs,
      maxInputChars: runtimeConfig.maxInputChars,
      recentErrors,
      usageStorageMode: persistUsageToDisk ? "firestore" : "memory",
      appVersion: APP_VERSION,
      schemaVersion: SCHEMA_VERSION,
      isAdmin: user.isAdmin,
      simulateInvalidJson: runtimeConfig.simulateInvalidJson !== "off",
      sevenDayAgentStats: sevenDayStats,
      sevenDayDailyRuns,
      todayUsageSummary: {
        dateId: todayId,
        totalRuns: Math.max(
          todayRecords.filter((r) => r.resultStatus !== "reused").length,
          effectiveUserDailyRuns
        ),
        totalPromptTokens: todayPromptTokens,
        totalOutputTokens: todayOutputTokens,
        totalThoughtsTokens: todayThoughtsTokens,
        totalCachedTokens: todayCachedTokens,
        totalSearchQueries: todaySearchQueries
      },
      optimizationFlags: { ...flags },
      economyMode: flags.enableEconomyMode,
      circuitBreakerOpenUntil: circuitBreakerOpenUntilMs > Date.now() ? new Date(circuitBreakerOpenUntilMs).toISOString() : null,
      activeConcurrentCalls,
      queuedCalls: concurrencyWaitQueue.length,
      maxConcurrentCalls: runtimeConfig.maxConcurrentCalls
    };
    res.json(statusPayload);
  });
  router.get("/usage/7days", requireAuth, (req, res) => {
    const user = req.user;
    const workspace = getOrCreateSearchWorkspace(user?.uid || "local");
    const localWorkspace = getOrCreateSearchWorkspace("local");
    const syncedOutputs = workspace.outputs && workspace.outputs.length > 0 ? workspace.outputs : localWorkspace.outputs || [];
    const allRecords = getAllUsageRecords();
    const sevenDayStats = computeSevenDayAgentStats(
      allRecords,
      runtimeConfig.pricingConfig,
      /* @__PURE__ */ new Date(),
      syncedOutputs
    );
    const sevenDayDailyRuns = computeSevenDayDailyRunStats({
      records: allRecords,
      uid: user?.uid,
      dailyRunLimit: runtimeConfig.dailyRunLimit,
      fallbackOutputs: syncedOutputs
    });
    res.json({
      ok: true,
      sevenDayAgentStats: sevenDayStats,
      sevenDayDailyRuns,
      totalRecords: allRecords.length
    });
  });
  router.post("/admin/test-config", requireAuth, (req, res) => {
    const user = req.user;
    if (!user.isAdmin) {
      res.status(403).json({ error: "Ch\u1EC9 qu\u1EA3n tr\u1ECB vi\xEAn m\u1EDBi c\xF3 quy\u1EC1n thay \u0111\u1ED5i c\u1EA5u h\xECnh ki\u1EC3m th\u1EED." });
      return;
    }
    const {
      dailyRunLimit,
      dailyTokenLimit,
      dailyTokenLimitEnabled,
      simulateInvalidJson,
      simulateTruncatedOutput,
      optimizationFlags,
      baselineMode,
      economyMode,
      resetUsage,
      resetCircuitBreaker,
      pricingConfig
    } = req.body || {};
    if (typeof dailyRunLimit === "number" && dailyRunLimit >= 1 && dailyRunLimit <= 1e4) {
      runtimeConfig.dailyRunLimit = Math.floor(dailyRunLimit);
    }
    if (typeof dailyTokenLimit === "number" && dailyTokenLimit >= 100) {
      runtimeConfig.dailyTokenLimit = Math.floor(dailyTokenLimit);
    }
    if (typeof dailyTokenLimitEnabled === "boolean") {
      runtimeConfig.dailyTokenLimitEnabled = dailyTokenLimitEnabled;
      updateOptimizationFlags({ enableDailyTokenLimit: dailyTokenLimitEnabled });
    }
    if (simulateInvalidJson === "off" || simulateInvalidJson === "once" || simulateInvalidJson === "always") {
      runtimeConfig.simulateInvalidJson = simulateInvalidJson;
    }
    if (simulateTruncatedOutput === "off" || simulateTruncatedOutput === "once" || simulateTruncatedOutput === "always") {
      runtimeConfig.simulateTruncatedOutput = simulateTruncatedOutput;
    }
    if (typeof baselineMode === "boolean") {
      setBaselineMeasurementMode(baselineMode);
    }
    if (optimizationFlags && typeof optimizationFlags === "object") {
      updateOptimizationFlags(optimizationFlags);
      if ("enableDailyTokenLimit" in optimizationFlags) {
        runtimeConfig.dailyTokenLimitEnabled = Boolean(
          optimizationFlags.enableDailyTokenLimit
        );
      }
    }
    if (typeof economyMode === "boolean") {
      updateOptimizationFlags({ enableEconomyMode: economyMode });
    }
    if (pricingConfig && typeof pricingConfig === "object") {
      runtimeConfig.pricingConfig = {
        ...runtimeConfig.pricingConfig,
        ...pricingConfig
      };
    }
    if (resetCircuitBreaker === true) {
      consecutiveFailureTimestamps = [];
      circuitBreakerOpenUntilMs = 0;
    }
    if (resetUsage === true) {
      const todayId2 = getTodayDateIdVN();
      userDailyCounts.set(`${todayId2}:${user.uid}`, 0);
      globalDailyCounts.set(todayId2, 0);
      userDailyTokensMap.set(`${todayId2}:${user.uid}`, 0);
      userMinuteTimestamps.delete(user.uid);
      usageByDate.clear();
      for (const ws of searchWorkspaces.values()) {
        ws.outputs = [];
      }
    }
    const todayId = getTodayDateIdVN();
    const currentFlags = getOptimizationFlags();
    res.json({
      ok: true,
      dailyRunLimit: runtimeConfig.dailyRunLimit,
      dailyTokenLimit: runtimeConfig.dailyTokenLimit,
      dailyTokenLimitEnabled: runtimeConfig.dailyTokenLimitEnabled,
      simulateInvalidJson: runtimeConfig.simulateInvalidJson,
      simulateTruncatedOutput: runtimeConfig.simulateTruncatedOutput,
      optimizationFlags: currentFlags,
      economyMode: currentFlags.enableEconomyMode,
      userDailyRuns: userDailyCounts.get(`${todayId}:${user.uid}`) || 0,
      userDailyTokens: userDailyTokensMap.get(`${todayId}:${user.uid}`) || 0
    });
  });
  router.post("/agent/reuse", requireAuth, (req, res) => {
    const user = req.user;
    const { agentId, modelUsed = getConfiguredFlashModel() } = req.body || {};
    if (!agentId || !(agentId in DEFAULT_AGENTS_CONFIG)) {
      res.status(400).json({ error: "Agent kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    const record = recordUsageCall({
      uid: user.uid,
      agentId,
      model: String(modelUsed),
      thinkingParamUsed: "reused",
      promptTokens: 0,
      outputTokens: 0,
      thoughtsTokens: 0,
      cachedTokens: 0,
      searchQueryCount: 0,
      latencyMs: 0,
      attempts: 0,
      finishReason: "REUSED",
      resultStatus: "reused"
    });
    const todayId = getTodayDateIdVN();
    res.json({
      ok: true,
      resultStatus: "reused",
      recordId: record.id,
      userDailyRuns: userDailyCounts.get(`${todayId}:${user.uid}`) || 0
    });
  });
  router.get("/agent/runs", requireAuth, (req, res) => {
    const user = req.user;
    pruneAgentRunRegistry();
    const rawChannelId = typeof req.query.channelId === "string" ? req.query.channelId.trim() : "";
    if (rawChannelId.length > 128) {
      res.status(400).json({ error: "channelId kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    const runs = Array.from(agentRunRegistry.values()).filter((rec) => {
      if (rec.uid !== user.uid) return false;
      if (rec.status === "cancelled") return false;
      if (rawChannelId && rec.channelId !== rawChannelId) return false;
      return true;
    }).sort((a, b) => a.startedAt - b.startedAt).map(toPublicRunSnapshot);
    res.json({
      ok: true,
      serverTimeMs: Date.now(),
      runs
    });
  });
  router.post("/agent/runs/ack", requireAuth, (req, res) => {
    const user = req.user;
    const { runId, channelId, agentId, itemId = null } = req.body || {};
    let acknowledged = false;
    if (typeof runId === "string" && runId.trim() && runId.trim().length <= 128) {
      const rec = agentRunRegistry.get(runId.trim());
      if (rec && rec.uid === user.uid && rec.status !== "running") {
        agentRunRegistry.delete(rec.runId);
        acknowledged = true;
      }
    } else if (typeof channelId === "string" && typeof agentId === "string") {
      const safeChannelId = channelId.trim() || "default";
      const safeItemId = typeof itemId === "string" && itemId.trim() ? itemId.trim() : null;
      const targetLockKey = `${user.uid}:${safeChannelId}:${agentId}:${safeItemId || "channel"}`;
      for (const [id, rec] of agentRunRegistry.entries()) {
        if (rec.uid === user.uid && rec.lockKey === targetLockKey && rec.status !== "running") {
          agentRunRegistry.delete(id);
          acknowledged = true;
        }
      }
    }
    res.json({ ok: true, acknowledged });
  });
  router.post("/agent/cancel", requireAuth, (req, res) => {
    const user = req.user;
    const rawChannelId = typeof req.body?.channelId === "string" ? req.body.channelId.trim() : "default";
    const rawAgentId = typeof req.body?.agentId === "string" ? req.body.agentId.trim() : "";
    const rawItemId = typeof req.body?.itemId === "string" && req.body.itemId.trim() ? req.body.itemId.trim() : null;
    if (!rawAgentId || !(rawAgentId in DEFAULT_AGENTS_CONFIG)) {
      res.status(400).json({ error: "agentId kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    const lockKey = `${user.uid}:${rawChannelId || "default"}:${rawAgentId}:${rawItemId || "channel"}`;
    const controller = activeAbortControllers.get(lockKey);
    if (controller) {
      controller.abort();
      activeAbortControllers.delete(lockKey);
    }
    const activeRunId = activeRunIdByLockKey.get(lockKey);
    if (activeRunId) {
      const rec = agentRunRegistry.get(activeRunId);
      if (rec && rec.uid === user.uid) {
        rec.status = "cancelled";
        rec.completedAt = Date.now();
        agentRunRegistry.delete(activeRunId);
      }
      activeRunIdByLockKey.delete(lockKey);
    }
    activeStepLocks.delete(lockKey);
    res.json({ ok: true, cancelled: Boolean(controller || activeRunId) });
  });
  router.post("/channel/delete", requireAuth, async (req, res) => {
    const user = req.user;
    const { channelId } = req.body || {};
    if (!channelId || typeof channelId !== "string") {
      res.status(400).json({ error: "Thi\u1EBFu channelId c\u1EA7n x\xF3a." });
      return;
    }
    const databaseId = getFirebaseDatabaseId();
    const ws = searchWorkspaces.get(user.uid);
    if (ws) {
      ws.channels = ws.channels.filter((c) => c.id !== channelId);
      ws.items = ws.items.filter((i) => i.channelId !== channelId);
    }
    const localWs = searchWorkspaces.get("local");
    if (localWs) {
      localWs.channels = localWs.channels.filter((c) => c.id !== channelId);
      localWs.items = localWs.items.filter((i) => i.channelId !== channelId);
    }
    res.json({
      ok: true,
      uid: user.uid,
      channelId,
      databaseId,
      subcollectionsCleaned: ["state", "outputs", "items", "winning", "metrics"]
    });
  });
  router.get("/gemini/models", requireAuth, async (req, res) => {
    const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
    const now = Date.now();
    let fromCache = false;
    let rawModels = [];
    try {
      if (!forceRefresh && cachedRawModels && now - cachedRawModels.fetchedAtMs < MODEL_DISCOVERY_CACHE_TTL_MS) {
        rawModels = cachedRawModels.models;
        fromCache = true;
      } else if (!forceRefresh && inFlightModelListPromise) {
        rawModels = await inFlightModelListPromise;
        fromCache = true;
      } else {
        const listPromise = modelLister().then((models) => {
          cachedRawModels = { fetchedAtMs: Date.now(), models };
          return models;
        });
        if (!forceRefresh) {
          inFlightModelListPromise = listPromise.finally(() => {
            if (inFlightModelListPromise === listPromise) {
              inFlightModelListPromise = null;
            }
          });
        }
        rawModels = await listPromise;
      }
      const currentPro = getConfiguredProModel();
      const currentFlash = getConfiguredFlashModel();
      const currentLite = getConfiguredLiteModel();
      const currentImage = getConfiguredImageModel();
      const currentTts = getConfiguredTtsModel();
      const currentMusic = getConfiguredMusicModel();
      const classified = classifyDiscoveredModels(rawModels);
      const { recommendations, annotatedModels, suggestedEnvSnippet } = recommendModelTiersFromAvailable({
        models: classified,
        currentConfig: {
          modelPro: currentPro,
          modelFlash: currentFlash,
          modelLite: currentLite,
          modelImage: currentImage,
          modelTts: currentTts,
          modelMusic: currentMusic
        }
      });
      const payload = {
        ok: true,
        fetchedAt: new Date(cachedRawModels?.fetchedAtMs || now).toISOString(),
        fromCache,
        totalModels: annotatedModels.length,
        textAgentCount: annotatedModels.filter((m) => m.category === "text_agent").length,
        imageGenCount: annotatedModels.filter((m) => Boolean(m.isImageGenerationModel)).length,
        ttsCount: annotatedModels.filter((m) => Boolean(m.isTtsModel)).length,
        musicCount: annotatedModels.filter((m) => Boolean(m.isMusicModel)).length,
        mediaCount: annotatedModels.filter((m) => m.category === "media_or_specialized").length,
        currentConfig: {
          modelPro: currentPro,
          modelFlash: currentFlash,
          modelLite: currentLite,
          modelImage: currentImage,
          modelTts: currentTts,
          modelMusic: currentMusic,
          envModels: getEnvConfiguredModels(),
          runtimeOverrideActive: hasActiveRuntimeModelOverrides()
        },
        recommendations,
        suggestedEnvSnippet,
        models: annotatedModels
      };
      res.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const errStatus = Number(err?.status || 0);
      const isUnauth = errStatus === 401 || /\b401\b|UNAUTHENTICATED|API_KEY/i.test(msg);
      const isPerm = errStatus === 403 || /\b403\b|PERMISSION_DENIED/i.test(msg);
      const httpStatus = isUnauth ? 401 : isPerm ? 403 : 502;
      const friendlyError = isUnauth ? `Kh\xF4ng th\u1EC3 \u0111\u1ECDc danh s\xE1ch model do GEMINI_API_KEY ch\u01B0a h\u1EE3p l\u1EC7 ho\u1EB7c ch\u01B0a c\u1EA5u h\xECnh trong Secrets. Chi ti\u1EBFt: ${msg}` : isPerm ? `GEMINI_API_KEY kh\xF4ng c\xF3 quy\u1EC1n li\u1EC7t k\xEA model (403 PERMISSION_DENIED). Chi ti\u1EBFt: ${msg}` : `Kh\xF4ng th\u1EC3 l\u1EA5y danh s\xE1ch model t\u1EEB Gemini API: ${msg}`;
      recordErrorLog("models_list", "MODELS_LIST_FAILED", friendlyError);
      res.status(httpStatus).json({
        ok: false,
        error: friendlyError
      });
    }
  });
  router.post("/gemini/models/apply-tiers", requireAuth, (req, res) => {
    const user = req.user;
    if (!user.isAdmin) {
      res.status(403).json({ error: "Ch\u1EC9 qu\u1EA3n tr\u1ECB vi\xEAn m\u1EDBi c\xF3 quy\u1EC1n \u0111\u1ED5i ph\xE2n t\u1EA7ng model phi\xEAn hi\u1EC7n t\u1EA1i." });
      return;
    }
    const { reset, modelPro, modelFlash, modelLite, modelImage, modelTts, modelMusic } = req.body || {};
    if (reset === true) {
      clearRuntimeModelTierOverrides();
      res.json({
        ok: true,
        modelPro: getConfiguredProModel(),
        modelFlash: getConfiguredFlashModel(),
        modelLite: getConfiguredLiteModel(),
        modelImage: getConfiguredImageModel(),
        modelTts: getConfiguredTtsModel(),
        modelMusic: getConfiguredMusicModel(),
        envModels: getEnvConfiguredModels(),
        runtimeModelOverridesActive: hasActiveRuntimeModelOverrides()
      });
      return;
    }
    const validModelId = (val) => {
      if (typeof val !== "string") return void 0;
      const clean = val.trim().replace(/^models\//i, "");
      if (!clean) return void 0;
      if (clean.length > 128 || !/^[a-zA-Z0-9._-]+$/.test(clean)) {
        throw new Error(`T\xEAn model kh\xF4ng h\u1EE3p l\u1EC7: "${clean}"`);
      }
      return clean;
    };
    try {
      const nextPro = validModelId(modelPro);
      const nextFlash = validModelId(modelFlash);
      const nextLite = validModelId(modelLite);
      const nextImage = validModelId(modelImage);
      const nextTts = validModelId(modelTts);
      const nextMusic = validModelId(modelMusic);
      if (!nextPro && !nextFlash && !nextLite && !nextImage && !nextTts && !nextMusic) {
        res.status(400).json({
          error: "C\u1EA7n truy\u1EC1n \xEDt nh\u1EA5t m\u1ED9t t\u1EA7ng model (modelPro, modelFlash, modelLite, modelImage, modelTts ho\u1EB7c modelMusic)."
        });
        return;
      }
      setRuntimeModelTierOverrides({
        modelPro: nextPro,
        modelFlash: nextFlash,
        modelLite: nextLite,
        modelImage: nextImage,
        modelTts: nextTts,
        modelMusic: nextMusic
      });
      res.json({
        ok: true,
        modelPro: getConfiguredProModel(),
        modelFlash: getConfiguredFlashModel(),
        modelLite: getConfiguredLiteModel(),
        modelImage: getConfiguredImageModel(),
        modelTts: getConfiguredTtsModel(),
        modelMusic: getConfiguredMusicModel(),
        envModels: getEnvConfiguredModels(),
        runtimeModelOverridesActive: hasActiveRuntimeModelOverrides()
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "T\xEAn model kh\xF4ng h\u1EE3p l\u1EC7." });
    }
  });
  router.post("/gemini/ping", requireAuth, async (req, res) => {
    const pingSingleTier = async (tier2, modelName) => {
      const started = Date.now();
      try {
        const result = await geminiGenerator({
          model: modelName,
          contents: 'Tr\u1EA3 v\u1EC1 \u0111\xFAng chu\u1ED7i JSON: {"ok": true}',
          systemInstruction: 'Ch\u1EC9 tr\u1EA3 v\u1EC1 JSON {"ok": true}',
          temperature: 0.1,
          search: false,
          maxOutputTokens: 64,
          agentId: "research",
          mode: "ping",
          attempt: 1,
          thinkingTier: "minimal"
        });
        const latencyMs = Date.now() - started;
        recordSuccessLog("ping", latencyMs);
        return {
          ok: true,
          httpStatus: 200,
          tier: tier2,
          model: modelName,
          latencyMs,
          sample: result.text.slice(0, 120)
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const errStatus = Number(err?.status || 0);
        const isNotFound = errStatus === 404 || /\b404\b|NOT_FOUND|is not found/i.test(msg);
        const isPerm = errStatus === 403 || /\b403\b|PERMISSION_DENIED/i.test(msg);
        const isUnauth = errStatus === 401 || /\b401\b|UNAUTHENTICATED|API_KEY/i.test(msg);
        const isBadReq = errStatus === 400 || /\b400\b|INVALID_ARGUMENT/i.test(msg);
        const isQuota = errStatus === 429 || /\b429\b|RESOURCE_EXHAUSTED|quota/i.test(msg);
        const httpStatus = isNotFound ? 404 : isPerm ? 403 : isUnauth ? 401 : isBadReq ? 400 : isQuota ? 429 : 502;
        const formattedQuota = isQuota ? formatGeminiQuotaErrorMessage(modelName, err) : null;
        const errorText = isNotFound ? `Model "${modelName}" c\u1EA5u h\xECnh trong env kh\xF4ng t\u1ED3n t\u1EA1i ho\u1EB7c kh\xF4ng kh\u1EA3 d\u1EE5ng (404 NOT_FOUND): ${msg}` : formattedQuota ? formattedQuota.message : `Kh\xF4ng th\u1EC3 k\u1EBFt n\u1ED1i model "${modelName}" c\u1EA5u h\xECnh trong env: ${msg}`;
        const pingErrType = isNotFound ? "MODEL_NOT_FOUND" : isQuota ? "QUOTA_EXCEEDED" : "PING_FAILED";
        recordErrorLog("ping", pingErrType, errorText);
        return {
          ok: false,
          httpStatus,
          tier: tier2,
          model: modelName,
          errorType: pingErrType,
          error: errorText,
          ...formattedQuota ? { quotaDetails: formattedQuota.details } : {}
        };
      }
    };
    const rawType = String(req.body?.modelType || req.body?.tier || "flash").toLowerCase();
    if (rawType === "all") {
      const tierModels = [
        { tier: "MODEL_PRO", model: getConfiguredProModel() },
        { tier: "MODEL_FLASH", model: getConfiguredFlashModel() },
        { tier: "MODEL_LITE", model: getConfiguredLiteModel() }
      ];
      const byModelCache = /* @__PURE__ */ new Map();
      const results = {};
      for (const item of tierModels) {
        const cached = byModelCache.get(item.model);
        if (cached) {
          results[item.tier] = { ...cached, tier: item.tier };
        } else {
          const outcome2 = await pingSingleTier(item.tier, item.model);
          byModelCache.set(item.model, outcome2);
          results[item.tier] = outcome2;
        }
      }
      const allOk = results.MODEL_PRO.ok && results.MODEL_FLASH.ok && results.MODEL_LITE.ok;
      res.status(allOk ? 200 : 207).json({
        ok: allOk,
        results
      });
      return;
    }
    const tier = rawType === "pro" || rawType === "model_pro" ? "MODEL_PRO" : rawType === "lite" || rawType === "model_lite" ? "MODEL_LITE" : "MODEL_FLASH";
    const requestedModel = tier === "MODEL_PRO" ? getConfiguredProModel() : tier === "MODEL_LITE" ? getConfiguredLiteModel() : getConfiguredFlashModel();
    const outcome = await pingSingleTier(tier, requestedModel);
    if (outcome.ok) {
      res.json({
        ok: true,
        tier: outcome.tier,
        model: outcome.model,
        latencyMs: outcome.latencyMs,
        sample: outcome.sample
      });
    } else {
      res.status(outcome.httpStatus).json({
        ok: false,
        tier: outcome.tier,
        model: outcome.model,
        errorType: outcome.errorType,
        error: outcome.error
      });
    }
  });
  router.post("/script/enrich-raw", requireAuth, async (req, res) => {
    const user = req.user;
    const flags = getOptimizationFlags();
    if (flags.enableCircuitBreaker && circuitBreakerOpenUntilMs > Date.now()) {
      const remainSec = Math.max(1, Math.ceil((circuitBreakerOpenUntilMs - Date.now()) / 1e3));
      res.status(503).json({
        error: `H\u1EC7 th\u1ED1ng t\u1EA1m ng\u01B0ng g\u1ECDi Gemini trong ${remainSec} gi\xE2y do l\u1ED7i qu\xE1 t\u1EA3i tr\u01B0\u1EDBc \u0111\xF3. Vui l\xF2ng th\u1EED l\u1EA1i sau.`,
        errorType: "CIRCUIT_BREAKER_OPEN",
        retryable: true
      });
      return;
    }
    const now = Date.now();
    const recentTimestamps = (userMinuteTimestamps.get(user.uid) || []).filter((t) => now - t < 6e4);
    if (recentTimestamps.length >= runtimeConfig.rateLimitPerMinute) {
      res.status(429).json({
        error: "B\u1EA1n \u0111\xE3 g\u1EEDi qu\xE1 nhi\u1EC1u y\xEAu c\u1EA7u trong 1 ph\xFAt. Vui l\xF2ng ch\u1EDD gi\xE2y l\xE1t r\u1ED3i th\u1EED l\u1EA1i.",
        errorType: "RATE_LIMIT_MINUTE",
        retryable: true
      });
      return;
    }
    recentTimestamps.push(now);
    userMinuteTimestamps.set(user.uid, recentTimestamps);
    const body = req.body || {};
    const enrichTarget = String(body.enrichTarget || "raw_script").trim().toLowerCase();
    if (enrichTarget !== "raw_script" && enrichTarget !== "image_gen" && enrichTarget !== "video_gen") {
      res.status(400).json({
        error: `enrichTarget kh\xF4ng \u0111\u01B0\u1EE3c h\u1ED7 tr\u1EE3: "${enrichTarget}".`,
        errorType: "INVALID_ENRICH_TARGET",
        retryable: false
      });
      return;
    }
    const rawTier = String(body.tier || "flash").toLowerCase();
    const modelName = rawTier === "pro" || rawTier === "model_pro" ? getConfiguredProModel() : rawTier === "lite" || rawTier === "model_lite" ? getConfiguredLiteModel() : getConfiguredFlashModel();
    const parseJsonLoose = (rawText) => {
      const jsonText = rawText.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/i, "").trim();
      try {
        return JSON.parse(jsonText);
      } catch {
        const startIdx = jsonText.indexOf("{");
        const endIdx = jsonText.lastIndexOf("}");
        if (startIdx >= 0 && endIdx > startIdx) {
          return JSON.parse(jsonText.slice(startIdx, endIdx + 1));
        }
        throw new Error("Ph\u1EA3n h\u1ED3i AI kh\xF4ng ph\u1EA3i JSON h\u1EE3p l\u1EC7.");
      }
    };
    const hasViDiacritics = (s) => /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđĐ]/u.test(s);
    if (enrichTarget === "image_gen" || enrichTarget === "video_gen") {
      const rawShots = Array.isArray(body.shots) ? body.shots.slice(0, 10) : [];
      if (rawShots.length === 0) {
        res.status(400).json({
          error: "Ch\u01B0a c\xF3 danh s\xE1ch shot (t\u1ED1i \u0111a 10 shot/l\xF4) \u0111\u1EC3 AI ho\xE0n thi\u1EC7n.",
          errorType: "EMPTY_SHOT_CHUNK",
          retryable: false
        });
        return;
      }
      const compactShots = rawShots.filter((s) => Boolean(s && typeof s === "object")).map((s) => ({
        shot_code: String(s.shot_code || "").trim().slice(0, 24),
        scene: Number(s.scene) || 1,
        ...enrichTarget === "video_gen" ? { speech_mode: String(s.speech_mode || "").trim().slice(0, 32) } : {},
        stage_direction_vi: String(s.stage_direction_vi || "").trim().slice(0, 220),
        line_vi: String(s.line_vi || "").trim().slice(0, 260),
        current_prompt_en: String(s.current_prompt_en || "").trim().slice(0, 360)
      })).filter((s) => s.shot_code.length > 0);
      if (compactShots.length === 0) {
        res.status(400).json({
          error: "C\xE1c shot g\u1EEDi l\xEAn thi\u1EBFu m\xE3 shot_code h\u1EE3p l\u1EC7.",
          errorType: "INVALID_SHOT_CHUNK",
          retryable: false
        });
        return;
      }
      const allowedCodes = new Set(compactShots.map((s) => s.shot_code));
      const systemInstruction2 = enrichTarget === "image_gen" ? [
        "You are a cinematic storyboard prompt director in ENRICH-ONLY mode.",
        "Polish each shot base_prompt_en into photorealistic, vivid ENGLISH image-generation prompts preserving all CHAR_XX and LOC_XX tokens from current_prompt_en.",
        "ABSOLUTELY NO Vietnamese words or diacritics in any output prompt. Do NOT change shot codes, add/remove shots, or include dialogue text.",
        "Return ONLY valid JSON:",
        '{ "promptsByShotCode": { "1A": "...", "1B": "..." } }'
      ].join("\n") : [
        "You are a cinematic AI video motion director in ENRICH-ONLY mode.",
        "For each shot, write a clean ENGLISH motion prompt and short ENGLISH delivery tone preserving CHAR_XX tokens and natural silent vs lip-sync intent.",
        "ABSOLUTELY NO Vietnamese words or diacritics in any output field. Do NOT change shot codes or dialogue.",
        "Return ONLY valid JSON:",
        '{ "motionByShotCode": { "1A": "..." }, "deliveryToneByShotCode": { "1A": "..." }, "lyriaPromptEn": "..." }'
      ].join("\n");
      const started2 = Date.now();
      try {
        const generated = await geminiGenerator({
          model: modelName,
          contents: JSON.stringify({ shots: compactShots }),
          systemInstruction: systemInstruction2,
          temperature: 0.25,
          search: false,
          maxOutputTokens: 2048,
          agentId: enrichTarget,
          mode: `enrich_${enrichTarget}`,
          attempt: 1,
          thinkingTier: "minimal"
        });
        const parsedJson = parseJsonLoose(String(generated.text || "").trim());
        const sanitizeShotEnMap = (rawMap, maxLen) => {
          const out = {};
          if (!rawMap || typeof rawMap !== "object" || Array.isArray(rawMap)) return out;
          for (const [k, v] of Object.entries(rawMap)) {
            const code = k.trim();
            if (!allowedCodes.has(code) || typeof v !== "string") continue;
            const clean = v.trim().slice(0, maxLen);
            if (clean && !hasViDiacritics(clean)) {
              out[code] = clean;
            }
          }
          return out;
        };
        const enrichment = enrichTarget === "image_gen" ? {
          promptsByShotCode: sanitizeShotEnMap(parsedJson.promptsByShotCode, 1200),
          modelUsed: modelName
        } : {
          motionByShotCode: sanitizeShotEnMap(parsedJson.motionByShotCode, 1e3),
          deliveryToneByShotCode: sanitizeShotEnMap(parsedJson.deliveryToneByShotCode, 120),
          lyriaPromptEn: typeof parsedJson.lyriaPromptEn === "string" && parsedJson.lyriaPromptEn.trim() && !hasViDiacritics(parsedJson.lyriaPromptEn) ? parsedJson.lyriaPromptEn.trim().slice(0, 500) : "",
          modelUsed: modelName
        };
        recordSuccessLog(enrichTarget, Date.now() - started2);
        res.json({
          ok: true,
          enrichTarget,
          modelUsed: modelName,
          enrichment
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const errStatus = Number(err?.status || 0);
        const isQuota = errStatus === 429 || /\b429\b|RESOURCE_EXHAUSTED|quota/i.test(msg);
        const isTimeout = errStatus === 504 || /DEADLINE_EXCEEDED|timeout/i.test(msg);
        const httpStatus = isQuota ? 429 : isTimeout ? 504 : 502;
        recordErrorLog(enrichTarget, "ENRICH_SHOT_CHUNK_FAILED", msg);
        res.status(httpStatus).json({
          ok: false,
          enrichTarget,
          model: modelName,
          errorType: isQuota ? "QUOTA_EXCEEDED" : isTimeout ? "MODEL_TIMEOUT" : "ENRICH_SHOT_CHUNK_FAILED",
          error: isQuota ? formatGeminiQuotaErrorMessage(modelName, err).message : `Model "${modelName}" kh\xF4ng th\u1EC3 ho\xE0n thi\u1EC7n l\xF4 ${enrichTarget} (kh\xF4ng t\u1EF1 \u0111\u1ED9ng fallback): ${msg}`
        });
      }
      return;
    }
    const title = String(body.title || "").trim().slice(0, 300);
    const rawCharacters = Array.isArray(body.characters) ? body.characters.slice(0, 20) : [];
    const rawLocations = Array.isArray(body.locations) ? body.locations.slice(0, 20) : [];
    const rawLines = Array.isArray(body.dialogueLines) ? body.dialogueLines.slice(0, 120) : [];
    if (rawCharacters.length === 0 && rawLocations.length === 0 && rawLines.length === 0) {
      res.status(400).json({
        error: "Ch\u01B0a c\xF3 d\u1EEF li\u1EC7u nh\xE2n v\u1EADt, b\u1ED1i c\u1EA3nh ho\u1EB7c l\u1EDDi tho\u1EA1i \u0111\u1EC3 AI ho\xE0n thi\u1EC7n.",
        errorType: "EMPTY_ENRICH_INPUT",
        retryable: false
      });
      return;
    }
    const compactInput = {
      title,
      characters: rawCharacters.map((c) => {
        const rec = c;
        return {
          code: String(rec.code || "").trim().slice(0, 32),
          name: String(rec.name || "").trim().slice(0, 100),
          descriptionVi: String(rec.visualDnaVi || rec.rawDescriptionVi || "").trim().slice(0, 800),
          voiceAccentVi: String(rec.voiceAccentVi || "").trim().slice(0, 100)
        };
      }),
      locations: rawLocations.map((l) => {
        const rec = l;
        return {
          code: String(rec.code || "").trim().slice(0, 32),
          nameVi: String(rec.nameVi || "").trim().slice(0, 120),
          settingDnaVi: String(rec.settingDnaVi || "").trim().slice(0, 800)
        };
      }),
      lines: rawLines.map((ln, idx) => {
        const rec = ln;
        return {
          i: typeof rec.index === "number" ? rec.index : idx,
          s: Number(rec.scene_no) || 1,
          sp: String(rec.speaker_code || "").trim().slice(0, 32),
          dir: String(rec.stage_direction || "").trim().slice(0, 220),
          vi: String(rec.line_vi || "").trim().slice(0, 260)
        };
      })
    };
    const systemInstruction = [
      "B\u1EA1n l\xE0 bi\xEAn k\u1ECBch & \u0111\u1EA1o di\u1EC5n h\xECnh \u1EA3nh AI ch\u1EA1y ch\u1EBF \u0111\u1ED9 ENRICH-ONLY.",
      "TUY\u1EC6T \u0110\u1ED0I KH\xD4NG vi\u1EBFt l\u1EA1i hay tr\u1EA3 v\u1EC1 line_vi, KH\xD4NG \u0111\u1ED5i m\xE3 code nh\xE2n v\u1EADt/b\u1ED1i c\u1EA3nh, KH\xD4NG th\xEAm b\u1EDBt d\xF2ng tho\u1EA1i.",
      "Ch\u1EC9 tr\u1EA3 v\u1EC1 JSON h\u1EE3p l\u1EC7 duy nh\u1EA5t \u0111\xFAng c\u1EA5u tr\xFAc:",
      "{",
      '  "characterEnrichments": [{ "code": "CHAR_01", "visualDnaEn": "...", "defaultOutfitEn": "...", "signaturePropsEn": "..." }],',
      '  "locationEnrichments": [{ "code": "LOC_01", "settingDnaEn": "...", "lightingTimeEn": "...", "keyPropsEn": "...", "colorPaletteEn": "..." }],',
      '  "hooks": ["c\xE2u hook ti\u1EBFng Vi\u1EC7t ng\u1EAFn g\u1ECDn"],',
      '  "storyBeats": ["nh\u1ECBp chuy\u1EC7n ti\u1EBFng Vi\u1EC7t theo t\u1EEBng c\u1EA3nh"],',
      '  "onScreenCaptions": ["ph\u1EE5 \u0111\u1EC1 nh\u1EA5n m\u1EA1nh ng\u1EAFn g\u1ECDn tr\xEAn m\xE0n h\xECnh"],',
      '  "emotionToneByIndex": { "0": "c\u1EA3m x\xFAc/gi\u1ECDng \u0111i\u1EC7u ng\u1EAFn g\u1ECDn ti\u1EBFng Vi\u1EC7t", "1": "..." }',
      "}",
      "C\xE1c tr\u01B0\u1EDDng *En ph\u1EA3i vi\u1EBFt b\u1EB1ng ti\u1EBFng Anh gi\xE0u chi ti\u1EBFt th\u1ECB gi\xE1c photorealistic \u0111\u1EC3 d\xF9ng tr\u1EF1c ti\u1EBFp cho image/video generation.",
      'V\u1EDBi d\xF2ng SILENT (kh\xF4ng tho\u1EA1i), emotionToneByIndex c\xF3 th\u1EC3 b\u1ECF qua ho\u1EB7c ghi ng\u1EAFn nh\u1ECBp h\xECnh \u1EA3nh (vd: "C\u0103ng th\u1EB3ng, n\xEDn th\u1EDF").'
    ].join("\n");
    const started = Date.now();
    try {
      const generated = await geminiGenerator({
        model: modelName,
        contents: JSON.stringify(compactInput),
        systemInstruction,
        temperature: 0.25,
        search: false,
        maxOutputTokens: 4096,
        agentId: "script",
        mode: "enrich_raw",
        attempt: 1,
        thinkingTier: "minimal"
      });
      const parsedJson = parseJsonLoose(String(generated.text || "").trim());
      const sanitizeToneMap = (rawMap) => {
        const out = {};
        if (!rawMap || typeof rawMap !== "object" || Array.isArray(rawMap)) return out;
        for (const [k, v] of Object.entries(rawMap)) {
          if (/^\d+$/.test(k) && typeof v === "string" && v.trim()) {
            out[k] = v.trim().slice(0, 160);
          }
        }
        return out;
      };
      const enrichment = {
        characterEnrichments: Array.isArray(parsedJson.characterEnrichments) ? parsedJson.characterEnrichments.filter((x) => x && typeof x === "object" && typeof x.code === "string").map((x) => {
          const rec = x;
          return {
            code: String(rec.code).trim().toUpperCase().slice(0, 32),
            visualDnaEn: typeof rec.visualDnaEn === "string" ? rec.visualDnaEn.trim().slice(0, 2500) : "",
            defaultOutfitEn: typeof rec.defaultOutfitEn === "string" ? rec.defaultOutfitEn.trim().slice(0, 1200) : "",
            signaturePropsEn: typeof rec.signaturePropsEn === "string" ? rec.signaturePropsEn.trim().slice(0, 800) : ""
          };
        }) : [],
        locationEnrichments: Array.isArray(parsedJson.locationEnrichments) ? parsedJson.locationEnrichments.filter((x) => x && typeof x === "object" && typeof x.code === "string").map((x) => {
          const rec = x;
          return {
            code: String(rec.code).trim().toUpperCase().slice(0, 32),
            settingDnaEn: typeof rec.settingDnaEn === "string" ? rec.settingDnaEn.trim().slice(0, 2500) : "",
            lightingTimeEn: typeof rec.lightingTimeEn === "string" ? rec.lightingTimeEn.trim().slice(0, 800) : "",
            keyPropsEn: typeof rec.keyPropsEn === "string" ? rec.keyPropsEn.trim().slice(0, 1200) : "",
            colorPaletteEn: typeof rec.colorPaletteEn === "string" ? rec.colorPaletteEn.trim().slice(0, 600) : ""
          };
        }) : [],
        hooks: Array.isArray(parsedJson.hooks) ? parsedJson.hooks.map((h) => String(h ?? "").trim()).filter(Boolean).slice(0, 5) : [],
        storyBeats: Array.isArray(parsedJson.storyBeats) ? parsedJson.storyBeats.map((b) => String(b ?? "").trim()).filter(Boolean).slice(0, 20) : [],
        onScreenCaptions: Array.isArray(parsedJson.onScreenCaptions) ? parsedJson.onScreenCaptions.map((c) => String(c ?? "").trim()).filter(Boolean).slice(0, 16) : [],
        emotionToneByIndex: sanitizeToneMap(parsedJson.emotionToneByIndex),
        modelUsed: modelName
      };
      recordSuccessLog("script", Date.now() - started);
      res.json({
        ok: true,
        enrichTarget: "raw_script",
        modelUsed: modelName,
        enrichment
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const errStatus = Number(err?.status || 0);
      const isQuota = errStatus === 429 || /\b429\b|RESOURCE_EXHAUSTED|quota/i.test(msg);
      const isTimeout = errStatus === 504 || /DEADLINE_EXCEEDED|timeout/i.test(msg);
      const httpStatus = isQuota ? 429 : isTimeout ? 504 : 502;
      recordErrorLog("script", "ENRICH_RAW_FAILED", msg);
      res.status(httpStatus).json({
        ok: false,
        enrichTarget: "raw_script",
        model: modelName,
        errorType: isQuota ? "QUOTA_EXCEEDED" : isTimeout ? "MODEL_TIMEOUT" : "ENRICH_RAW_FAILED",
        error: isQuota ? formatGeminiQuotaErrorMessage(modelName, err).message : `Model "${modelName}" kh\xF4ng th\u1EC3 ho\xE0n thi\u1EC7n k\u1ECBch b\u1EA3n (kh\xF4ng t\u1EF1 \u0111\u1ED9ng fallback): ${msg}`
      });
    }
  });
  router.post("/agent/run", requireAuth, async (req, res) => {
    const user = req.user;
    const {
      agentId,
      mode = "standard",
      channelId = "default",
      itemId = null,
      contextXml,
      overrideConfig,
      upstreamImageGenResult = null,
      surgicalRepairInput = null,
      targetDurationPolicy = null
    } = req.body || {};
    if (!agentId || !(agentId in DEFAULT_AGENTS_CONFIG)) {
      res.status(400).json({
        error: `Agent kh\xF4ng h\u1EE3p l\u1EC7: ${String(agentId)}.`,
        errorType: "INVALID_AGENT",
        retryable: false
      });
      return;
    }
    const isProductionStep = agentId === "image_gen" || agentId === "video_gen";
    const isManualSurgicalRepair = Boolean(
      isProductionStep && surgicalRepairInput && typeof surgicalRepairInput === "object" && surgicalRepairInput.currentResult && typeof surgicalRepairInput.currentResult === "object"
    );
    if (!isManualSurgicalRepair && (typeof contextXml !== "string" || !contextXml.trim())) {
      res.status(400).json({
        error: "Thi\u1EBFu d\u1EEF li\u1EC7u ng\u1EEF c\u1EA3nh (contextXml) \u0111\u1EC3 g\u1EEDi cho Agent.",
        errorType: "EMPTY_CONTEXT",
        retryable: false
      });
      return;
    }
    const effectiveContextXml = typeof contextXml === "string" ? contextXml : "";
    if (effectiveContextXml.length > runtimeConfig.maxInputChars) {
      recordErrorLog(agentId, "INPUT_TOO_LARGE", "V\u01B0\u1EE3t qu\xE1 gi\u1EDBi h\u1EA1n k\xFD t\u1EF1 \u0111\u1EA7u v\xE0o");
      res.status(400).json({
        error: `Ng\u1EEF c\u1EA3nh \u0111\u1EA7u v\xE0o (${effectiveContextXml.length.toLocaleString("vi-VN")} k\xFD t\u1EF1) v\u01B0\u1EE3t qu\xE1 gi\u1EDBi h\u1EA1n cho ph\xE9p MAX_INPUT_CHARS (${runtimeConfig.maxInputChars.toLocaleString("vi-VN")} k\xFD t\u1EF1). H\u1EC7 th\u1ED1ng kh\xF4ng c\u1EAFt ng\u1EA7m; vui l\xF2ng r\xFAt g\u1ECDn ph\u1EA7n ghi ch\xFA ho\u1EB7c d\u1EEF li\u1EC7u \u0111\u1EA7u v\xE0o.`,
        errorType: "INPUT_TOO_LARGE",
        retryable: false
      });
      return;
    }
    const flags = getOptimizationFlags();
    if (flags.enableCircuitBreaker && circuitBreakerOpenUntilMs > Date.now()) {
      const remainSec = Math.max(1, Math.ceil((circuitBreakerOpenUntilMs - Date.now()) / 1e3));
      recordErrorLog(agentId, "CIRCUIT_BREAKER_OPEN", "C\u1EA7u ch\xEC \u0111ang ng\u1EAFt t\u1EA1m th\u1EDDi");
      res.status(503).json({
        error: `H\u1EC7 th\u1ED1ng t\u1EA1m ng\u01B0ng g\u1ECDi Gemini trong ${remainSec} gi\xE2y do 5 l\u1EC7nh li\xEAn ti\u1EBFp tr\u01B0\u1EDBc \u0111\xF3 g\u1EB7p l\u1ED7i m\xE1y ch\u1EE7/qu\xE1 t\u1EA3i. Vui l\xF2ng th\u1EED l\u1EA1i sau \xEDt gi\xE2y.`,
        errorType: "CIRCUIT_BREAKER_OPEN",
        retryable: true
      });
      return;
    }
    const safeChannelId = typeof channelId === "string" && channelId.trim() ? channelId.trim().slice(0, 128) : "default";
    const safeItemId = typeof itemId === "string" && itemId.trim() ? itemId.trim().slice(0, 128) : null;
    const lockKey = `${user.uid}:${safeChannelId}:${agentId}:${safeItemId || "channel"}`;
    if (flags.enableDuplicateCallLock && activeStepLocks.has(lockKey)) {
      const existingRunId = activeRunIdByLockKey.get(lockKey);
      const existingRec = existingRunId ? agentRunRegistry.get(existingRunId) : void 0;
      res.status(409).json({
        error: "B\u01B0\u1EDBc n\xE0y \u0111ang \u0111\u01B0\u1EE3c ch\u1EA1y, vui l\xF2ng \u0111\u1EE3i ho\xE0n t\u1EA5t tr\u01B0\u1EDBc khi b\u1EA5m ch\u1EA1y l\u1EA1i.",
        errorType: "CONCURRENT_RUN",
        retryable: false,
        serverTimeMs: Date.now(),
        activeRun: existingRec && existingRec.uid === user.uid ? toPublicRunSnapshot(existingRec) : null
      });
      return;
    }
    const now = Date.now();
    const recentTimestamps = (userMinuteTimestamps.get(user.uid) || []).filter((t) => now - t < 6e4);
    if (recentTimestamps.length >= runtimeConfig.rateLimitPerMinute) {
      recordErrorLog(agentId, "RATE_LIMIT_MINUTE", "V\u01B0\u1EE3t gi\u1EDBi h\u1EA1n s\u1ED1 l\u01B0\u1EE3t m\u1ED7i ph\xFAt");
      res.status(429).json({
        error: `B\u1EA1n \u0111\xE3 v\u01B0\u1EE3t gi\u1EDBi h\u1EA1n ${runtimeConfig.rateLimitPerMinute} l\u01B0\u1EE3t ch\u1EA1y m\u1ED7i ph\xFAt. Vui l\xF2ng \u0111\u1EE3i \xEDt gi\xE2y r\u1ED3i th\u1EED l\u1EA1i.`,
        errorType: "RATE_LIMIT_MINUTE",
        retryable: true
      });
      return;
    }
    const todayId = getTodayDateIdVN();
    const userDayKey = `${todayId}:${user.uid}`;
    const currentUserRuns = userDailyCounts.get(userDayKey) || 0;
    const currentGlobalRuns = globalDailyCounts.get(todayId) || 0;
    const currentUserTokens = userDailyTokensMap.get(userDayKey) || 0;
    if (currentUserRuns >= runtimeConfig.dailyRunLimit) {
      recordErrorLog(agentId, "DAILY_LIMIT_EXCEEDED", "V\u01B0\u1EE3t gi\u1EDBi h\u1EA1n l\u01B0\u1EE3t ch\u1EA1y trong ng\xE0y");
      res.status(429).json({
        error: `\u0110\xE3 \u0111\u1EA1t gi\u1EDBi h\u1EA1n l\u01B0\u1EE3t ch\u1EA1y trong ng\xE0y (${currentUserRuns}/${runtimeConfig.dailyRunLimit} l\u01B0\u1EE3t). Vui l\xF2ng quay l\u1EA1i v\xE0o ng\xE0y mai ho\u1EB7c \u0111i\u1EC1u ch\u1EC9nh DAILY_RUN_LIMIT.`,
        errorType: "DAILY_LIMIT_EXCEEDED",
        retryable: false
      });
      return;
    }
    if (currentGlobalRuns >= runtimeConfig.globalDailyRunLimit) {
      recordErrorLog(agentId, "GLOBAL_DAILY_LIMIT_EXCEEDED", "V\u01B0\u1EE3t gi\u1EDBi h\u1EA1n to\xE0n h\u1EC7 th\u1ED1ng trong ng\xE0y");
      res.status(429).json({
        error: `H\u1EC7 th\u1ED1ng \u0111\xE3 \u0111\u1EA1t gi\u1EDBi h\u1EA1n t\u1ED5ng s\u1ED1 l\u01B0\u1EE3t ch\u1EA1y trong ng\xE0y (${runtimeConfig.globalDailyRunLimit} l\u01B0\u1EE3t).`,
        errorType: "GLOBAL_DAILY_LIMIT_EXCEEDED",
        retryable: false
      });
      return;
    }
    const tokenLimitEnabled = runtimeConfig.dailyTokenLimitEnabled || flags.enableDailyTokenLimit;
    if (tokenLimitEnabled && runtimeConfig.dailyTokenLimit > 0 && currentUserTokens >= runtimeConfig.dailyTokenLimit) {
      recordErrorLog(agentId, "DAILY_TOKEN_LIMIT_EXCEEDED", "V\u01B0\u1EE3t gi\u1EDBi h\u1EA1n token trong ng\xE0y");
      res.status(429).json({
        error: `\u0110\xE3 \u0111\u1EA1t 100% gi\u1EDBi h\u1EA1n token trong ng\xE0y (${currentUserTokens.toLocaleString("vi-VN")}/${runtimeConfig.dailyTokenLimit.toLocaleString("vi-VN")} token). Vui l\xF2ng \u0111\u1EE3i sang ng\xE0y m\u1EDBi ho\u1EB7c \u0111i\u1EC1u ch\u1EC9nh DAILY_TOKEN_LIMIT.`,
        errorType: "DAILY_TOKEN_LIMIT_EXCEEDED",
        retryable: false
      });
      return;
    }
    userDailyCounts.set(userDayKey, currentUserRuns + 1);
    globalDailyCounts.set(todayId, currentGlobalRuns + 1);
    recentTimestamps.push(now);
    userMinuteTimestamps.set(user.uid, recentTimestamps);
    activeStepLocks.add(lockKey);
    const abortController = new AbortController();
    activeAbortControllers.set(lockKey, abortController);
    const runId = `run_${Date.now().toString(36)}_${crypto.randomBytes(6).toString("hex")}`;
    activeRunIdByLockKey.set(lockKey, runId);
    let clientDisconnected = false;
    const onResClose = () => {
      if (!res.writableEnded) {
        clientDisconnected = true;
      }
    };
    res.on("close", onResClose);
    const startTime = Date.now();
    let totalPromptTokens = 0;
    let totalOutputTokens = 0;
    let totalThoughtsTokens = 0;
    let totalCachedTokens = 0;
    let totalSearchQueries = 0;
    let totalApiAttempts = 0;
    let lastFinishReason = "STOP";
    let lastThinkingParamUsed = "none";
    const effectiveCfg = getEffectiveAgentConfig(agentId, overrideConfig, {
      economyMode: flags.enableEconomyMode
    });
    const configuredModel = resolveModelName(effectiveCfg.modelKey);
    const targetModel = configuredModel;
    const targetTemperature = Math.max(0, Math.min(1, effectiveCfg.temperature));
    const targetSearch = mode === "platform_profile_draft" ? true : effectiveCfg.search;
    const runRecord = {
      runId,
      uid: user.uid,
      lockKey,
      channelId: safeChannelId,
      agentId,
      itemId: safeItemId,
      mode: String(mode || "standard"),
      status: "running",
      startedAt: startTime,
      updatedAt: startTime,
      completedAt: null,
      modelUsed: targetModel
    };
    agentRunRegistry.set(runId, runRecord);
    pruneAgentRunRegistry(startTime);
    const finalizeRunRecord = (outcome) => {
      if (outcome.status === "cancelled" || abortController.signal.aborted) {
        agentRunRegistry.delete(runId);
        return;
      }
      const canRespondDirectly = !clientDisconnected && !res.headersSent && !res.destroyed;
      if (canRespondDirectly) {
        agentRunRegistry.delete(runId);
        return;
      }
      const nowDone = Date.now();
      runRecord.status = outcome.status;
      runRecord.updatedAt = nowDone;
      runRecord.completedAt = nowDone;
      runRecord.durationMs = outcome.durationMs;
      if (outcome.status === "completed") {
        runRecord.result = outcome.result ?? null;
        runRecord.error = null;
        runRecord.errorType = null;
      } else {
        runRecord.result = null;
        runRecord.error = outcome.error ?? "L\u1ED7i kh\xF4ng x\xE1c \u0111\u1ECBnh khi ch\u1EA1y Agent.";
        runRecord.errorType = outcome.errorType ?? "API_ERROR";
        runRecord.retryable = Boolean(outcome.retryable ?? true);
      }
      agentRunRegistry.set(runId, runRecord);
      pruneAgentRunRegistry(nowDone);
    };
    let systemInstruction = mode === "platform_profile_draft" ? PLATFORM_PROFILE_DRAFT_INSTRUCTION : effectiveCfg.systemInstruction;
    if (targetSearch && flags.enableSearchQueryCapHint && !systemInstruction.includes("D\xF9ng t\u1ED1i \u0111a")) {
      systemInstruction = `${systemInstruction}

${buildSearchQueriesCapHint(
        OPTIMIZATION_CONSTANTS.MAX_SEARCH_QUERIES_PER_CALL
      )}`;
    }
    const collectedGroundingSources = [];
    let searchActiveOnAnyAttempt = false;
    const absorbGroundingSources = (sources) => {
      if (!Array.isArray(sources) || sources.length === 0) return;
      for (const gs of sources) {
        if (gs && gs.url) {
          collectedGroundingSources.push(gs);
        }
      }
    };
    let releaseSlot = null;
    try {
      releaseSlot = await acquireConcurrencySlot(abortController.signal);
      const invokeModelWithSelectiveRetry = async (opts) => {
        let forceDisableThinking = false;
        let forceDisableSearch = false;
        let transientRetryCount = 0;
        const maxTransientRetries = flags.enableSelectiveRetryWithJitter ? OPTIMIZATION_CONSTANTS.MAX_TRANSIENT_RETRIES : 2;
        const maxInnerIterations = maxTransientRetries + 4;
        let innerIteration = 0;
        while (innerIteration < maxInnerIterations) {
          innerIteration += 1;
          if (abortController.signal.aborted) {
            const abortErr = new Error("Y\xEAu c\u1EA7u \u0111\xE3 b\u1ECB ng\u01B0\u1EDDi d\xF9ng h\u1EE7y.");
            abortErr.code = "ABORTED";
            throw abortErr;
          }
          totalApiAttempts += 1;
          const currentAttemptNum = totalApiAttempts;
          const resolvedThinking = forceDisableThinking ? { thinkingMode: "none", thinkingConfig: void 0, thinkingParamLabel: "none" } : resolveThinkingParameterForModel(
            targetModel,
            opts.thinkingTier,
            flags.enableThinkingMapping
          );
          lastThinkingParamUsed = resolvedThinking.thinkingParamLabel;
          const useSearchThisAttempt = targetSearch && !forceDisableSearch && !isSearchDegraded(targetModel);
          if (useSearchThisAttempt) {
            searchActiveOnAnyAttempt = true;
          }
          let timeoutHandle = null;
          try {
            let resGen;
            try {
              resGen = await Promise.race([
                geminiGenerator({
                  model: targetModel,
                  contents: opts.promptContents,
                  systemInstruction,
                  temperature: targetTemperature,
                  search: useSearchThisAttempt,
                  maxOutputTokens: opts.maxOutputTokens,
                  agentId,
                  mode,
                  attempt: currentAttemptNum,
                  thinkingTier: opts.thinkingTier,
                  forceDisableThinking,
                  signal: abortController.signal
                }),
                new Promise((_, reject) => {
                  timeoutHandle = setTimeout(() => {
                    const err = new Error(`Y\xEAu c\u1EA7u v\u01B0\u1EE3t qu\xE1 th\u1EDDi gian ch\u1EDD (${runtimeConfig.agentTimeoutMs}ms).`);
                    err.code = "TIMEOUT";
                    err.status = 504;
                    reject(err);
                  }, runtimeConfig.agentTimeoutMs);
                })
              ]);
            } finally {
              if (timeoutHandle) {
                clearTimeout(timeoutHandle);
                timeoutHandle = null;
              }
            }
            totalPromptTokens += resGen.promptTokens ?? Math.max(1, Math.ceil((opts.promptContents.length + systemInstruction.length) / 4));
            totalOutputTokens += resGen.outputTokens ?? Math.max(0, Math.ceil((resGen.text || "").length / 4));
            totalThoughtsTokens += resGen.thoughtsTokens ?? 0;
            totalCachedTokens += resGen.cachedTokens ?? 0;
            totalSearchQueries += resGen.searchQueryCount ?? 0;
            absorbGroundingSources(resGen.groundingSources);
            lastFinishReason = resGen.finishReason || "STOP";
            if (resGen.thinkingParamUsed) {
              lastThinkingParamUsed = resGen.thinkingParamUsed;
            }
            recordCircuitBreakerOutcome(false);
            return resGen;
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            const code = err?.code || "";
            const status = Number(err?.status || 0);
            const retryAfterMs = Number(err?.retryAfterMs || 0);
            if (code === "ABORTED" || abortController.signal.aborted) {
              throw err;
            }
            const isThinking400 = !forceDisableThinking && (status === 400 || /400|INVALID_ARGUMENT/i.test(message)) && /thinking|thinkingLevel|thinkingBudget|thinking_config/i.test(message);
            if (isThinking400) {
              markModelThinkingUnsupported(targetModel);
              forceDisableThinking = true;
              continue;
            }
            const isSearchTool400 = targetSearch && !forceDisableSearch && (status === 400 || /400|INVALID_ARGUMENT/i.test(message)) && /google_search|googleSearch|grounding|search tool|tools are not supported/i.test(message);
            if (isSearchTool400) {
              markSearchDegraded(targetModel);
              forceDisableSearch = true;
              continue;
            }
            const isNonRetryable = code === "SAFETY_BLOCKED" || code === "MISSING_API_KEY" || status === 400 || status === 401 || status === 403 || status === 404 || /\b(400|401|403|404)\b|INVALID_ARGUMENT|PERMISSION_DENIED|UNAUTHENTICATED|NOT_FOUND|is not found for API version|safety|blocked/i.test(
              message
            );
            if (isNonRetryable) {
              throw err;
            }
            const isOverloadOrServerErr = code === "TIMEOUT" || status === 500 || status === 502 || status === 503 || status === 504 || /500|502|503|504|UNAVAILABLE|timeout|thời gian chờ|network|high demand|overloaded/i.test(
              message
            );
            const isQuotaErr = status === 429 || /429|RESOURCE_EXHAUSTED|quota/i.test(message);
            const parsedQuota = isQuotaErr ? parseGeminiQuotaErrorDetails(err) : null;
            if (parsedQuota && (parsedQuota.isZeroLimit || parsedQuota.isDailyLimit)) {
              throw err;
            }
            const isTransient = isOverloadOrServerErr || isQuotaErr;
            if (!isTransient) {
              throw err;
            }
            recordCircuitBreakerOutcome(true);
            if (transientRetryCount >= maxTransientRetries) {
              throw err;
            }
            transientRetryCount += 1;
            const effectiveRetryAfterMs = retryAfterMs > 0 ? retryAfterMs : parsedQuota?.retryAfterMs || 0;
            const baseWait = effectiveRetryAfterMs > 0 ? effectiveRetryAfterMs : isOverloadOrServerErr ? 250 * transientRetryCount : 400 * Math.pow(2, transientRetryCount - 1);
            const jitter = Math.floor(Math.random() * 150);
            const waitMs = Math.min(runtimeConfig.maxRetryDelayMs, baseWait + jitter);
            await new Promise((resolve, reject) => {
              if (abortController.signal.aborted) {
                const abortErr = new Error("Y\xEAu c\u1EA7u \u0111\xE3 b\u1ECB ng\u01B0\u1EDDi d\xF9ng h\u1EE7y.");
                abortErr.code = "ABORTED";
                reject(abortErr);
                return;
              }
              const onAbort = () => {
                clearTimeout(sleepTimer);
                const abortErr = new Error("Y\xEAu c\u1EA7u \u0111\xE3 b\u1ECB ng\u01B0\u1EDDi d\xF9ng h\u1EE7y.");
                abortErr.code = "ABORTED";
                reject(abortErr);
              };
              const sleepTimer = setTimeout(() => {
                abortController.signal.removeEventListener("abort", onAbort);
                resolve();
              }, waitMs);
              abortController.signal.addEventListener("abort", onAbort, { once: true });
            });
          }
        }
        throw new Error("\u0110\xE3 v\u01B0\u1EE3t qu\xE1 gi\u1EDBi h\u1EA1n s\u1ED1 l\u1EA7n th\u1EED l\u1EA1i an to\xE0n cho l\u01B0\u1EE3t g\u1ECDi Gemini API.");
      };
      let validation;
      let locallyRepaired = false;
      let jsonRetried = false;
      let maxTokensRetried = false;
      let rawResponse = {
        text: "",
        groundingSources: [],
        finishReason: "STOP"
      };
      if (isManualSurgicalRepair) {
        const currentRaw = surgicalRepairInput.currentResult;
        const cleanCurrent = stripQualityAuditMetaFromResult(currentRaw) || currentRaw;
        validation = { valid: true, data: cleanCurrent };
      } else {
        if (runtimeConfig.simulateTruncatedOutput === "once" || runtimeConfig.simulateTruncatedOutput === "always") {
          totalApiAttempts += 1;
          totalPromptTokens += Math.ceil(effectiveContextXml.length / 4);
          totalOutputTokens += 512;
          lastFinishReason = "MAX_TOKENS";
          lastThinkingParamUsed = effectiveCfg.thinkingLevel;
          rawResponse = {
            text: '{"core": {"niche_summary": "\u0110\u1EA7u ra b\u1ECB c\u1EAFt gi\u1EEFa ch\u1EEBng do MAX_TOKENS',
            groundingSources: [],
            finishReason: "MAX_TOKENS"
          };
          if (runtimeConfig.simulateTruncatedOutput === "once") {
            runtimeConfig.simulateTruncatedOutput = "off";
          }
        } else if (runtimeConfig.simulateInvalidJson === "once" || runtimeConfig.simulateInvalidJson === "always") {
          totalApiAttempts += 1;
          totalPromptTokens += Math.ceil(effectiveContextXml.length / 4);
          totalOutputTokens += 64;
          lastFinishReason = "STOP";
          lastThinkingParamUsed = effectiveCfg.thinkingLevel;
          rawResponse = {
            text: '{"core": "invalid_json_for_test_T13"}',
            groundingSources: [],
            finishReason: "STOP"
          };
          if (runtimeConfig.simulateInvalidJson === "once") {
            runtimeConfig.simulateInvalidJson = "off";
          }
        } else {
          rawResponse = await invokeModelWithSelectiveRetry({
            promptContents: effectiveContextXml,
            maxOutputTokens: effectiveCfg.maxOutputTokens,
            thinkingTier: effectiveCfg.thinkingLevel
          });
        }
        let truncated = isLikelyTruncatedJson(rawResponse.text, rawResponse.finishReason);
        if (truncated && flags.enableTruncatedOutputRecovery) {
          maxTokensRetried = true;
          const ceiling = OPTIMIZATION_CONSTANTS.MAX_OUTPUT_TOKENS_CEILING[effectiveCfg.modelKey];
          const boostedMaxTokens = Math.min(
            ceiling,
            Math.round(effectiveCfg.maxOutputTokens * OPTIMIZATION_CONSTANTS.TRUNCATED_TOKEN_MULTIPLIER)
          );
          const loweredThinking = lowerThinkingTierByOneStep(effectiveCfg.thinkingLevel);
          if (runtimeConfig.simulateTruncatedOutput === "always") {
            totalApiAttempts += 1;
            totalPromptTokens += Math.ceil(effectiveContextXml.length / 4);
            totalOutputTokens += 768;
            lastFinishReason = "MAX_TOKENS";
            rawResponse = {
              text: '{"core": {"niche_summary": "V\u1EABn b\u1ECB c\u1EAFt sau khi t\u0103ng 1.5x',
              groundingSources: [],
              finishReason: "MAX_TOKENS"
            };
          } else {
            rawResponse = await invokeModelWithSelectiveRetry({
              promptContents: effectiveContextXml,
              maxOutputTokens: boostedMaxTokens,
              thinkingTier: loweredThinking
            });
          }
          truncated = isLikelyTruncatedJson(rawResponse.text, rawResponse.finishReason);
        }
        if (truncated) {
          const durationMs2 = Date.now() - startTime;
          recordUsageCall({
            uid: user.uid,
            agentId,
            model: targetModel,
            thinkingParamUsed: lastThinkingParamUsed,
            promptTokens: totalPromptTokens,
            outputTokens: totalOutputTokens,
            thoughtsTokens: totalThoughtsTokens,
            cachedTokens: totalCachedTokens,
            searchQueryCount: totalSearchQueries,
            latencyMs: durationMs2,
            attempts: totalApiAttempts,
            finishReason: "MAX_TOKENS",
            resultStatus: "truncated"
          });
          const truncatedMsg = "\u0110\u1EA7u ra b\u1ECB c\u1EAFt gi\u1EEFa ch\u1EEBng do \u0111\u1EA1t gi\u1EDBi h\u1EA1n \u0111\u1ED9 d\xE0i (MAX_TOKENS), kh\xF4ng ph\u1EA3i l\u1ED7i c\xFA ph\xE1p JSON th\xF4ng th\u01B0\u1EDDng. H\xE3y b\u1EA5m Th\u1EED l\u1EA1i ho\u1EB7c thu g\u1ECDn y\xEAu c\u1EA7u.";
          recordErrorLog(agentId, "OUTPUT_TRUNCATED", "\u0110\u1EA7u ra b\u1ECB c\u1EAFt do v\u01B0\u1EE3t MAX_TOKENS");
          finalizeRunRecord({
            status: "failed",
            error: truncatedMsg,
            errorType: "OUTPUT_TRUNCATED",
            retryable: true,
            durationMs: durationMs2
          });
          if (!res.headersSent && !res.destroyed) {
            res.status(422).json({
              error: truncatedMsg,
              errorType: "OUTPUT_TRUNCATED",
              resultStatus: "truncated",
              maxTokensRetried,
              retryable: true
            });
          }
          return;
        }
        validation = parseAndValidateAgentJson(rawResponse.text, agentId, mode);
        if (!validation.valid && flags.enableLocalJsonRepair) {
          const repairedText = repairMalformedAgentJson(rawResponse.text);
          if (repairedText !== rawResponse.text) {
            const repairedValidation = parseAndValidateAgentJson(repairedText, agentId, mode);
            if (repairedValidation.valid) {
              validation = repairedValidation;
              locallyRepaired = true;
            }
          }
        }
        if (!validation.valid) {
          jsonRetried = true;
          const retryPrompt = [
            effectiveContextXml,
            `<schema_validation_error>`,
            `Ph\u1EA3n h\u1ED3i JSON \u1EDF l\u1EA7n th\u1EED tr\u01B0\u1EDBc kh\xF4ng h\u1EE3p l\u1EC7 v\u1EDBi l\u1ED7i: "${validation.error}".`,
            `H\xE3y s\u1EEDa l\u1EA1i v\xE0 CH\u1EC8 tr\u1EA3 v\u1EC1 m\u1ED9t \u0111\u1ED1i t\u01B0\u1EE3ng JSON h\u1EE3p l\u1EC7 c\xF3 \u0111\u1EA7y \u0111\u1EE7 c\xE1c tr\u01B0\u1EDDng b\u1EAFt bu\u1ED9c c\u1EE7a ${agentId}.`,
            `</schema_validation_error>`
          ].join("\n");
          if (runtimeConfig.simulateInvalidJson === "always") {
            totalApiAttempts += 1;
            totalPromptTokens += Math.ceil(retryPrompt.length / 4);
            totalOutputTokens += 64;
            rawResponse = {
              text: '{"core": "still_invalid_json_for_test_T13"}',
              groundingSources: [],
              finishReason: "STOP"
            };
          } else {
            rawResponse = await invokeModelWithSelectiveRetry({
              promptContents: retryPrompt,
              maxOutputTokens: effectiveCfg.maxOutputTokens,
              thinkingTier: effectiveCfg.thinkingLevel
            });
          }
          validation = parseAndValidateAgentJson(rawResponse.text, agentId, mode);
          if (!validation.valid && flags.enableLocalJsonRepair) {
            const repairedRetry = repairMalformedAgentJson(rawResponse.text);
            const repairedCheck = parseAndValidateAgentJson(repairedRetry, agentId, mode);
            if (repairedCheck.valid) {
              validation = repairedCheck;
              locallyRepaired = true;
            }
          }
        }
        if (!validation.valid) {
          const durationMs2 = Date.now() - startTime;
          recordUsageCall({
            uid: user.uid,
            agentId,
            model: targetModel,
            thinkingParamUsed: lastThinkingParamUsed,
            promptTokens: totalPromptTokens,
            outputTokens: totalOutputTokens,
            thoughtsTokens: totalThoughtsTokens,
            cachedTokens: totalCachedTokens,
            searchQueryCount: totalSearchQueries,
            latencyMs: durationMs2,
            attempts: totalApiAttempts,
            finishReason: lastFinishReason,
            resultStatus: "json_error"
          });
          const invalidJsonMsg = `\u0110\u1EA7u ra JSON t\u1EEB m\xF4 h\xECnh kh\xF4ng h\u1EE3p l\u1EC7 sau khi \u0111\xE3 t\u1EF1 \u0111\u1ED9ng th\u1EED l\u1EA1i 1 l\u1EA7n: ${validation.error}`;
          recordErrorLog(agentId, "INVALID_JSON", validation.error);
          finalizeRunRecord({
            status: "failed",
            error: invalidJsonMsg,
            errorType: "INVALID_JSON",
            retryable: true,
            durationMs: durationMs2
          });
          if (!res.headersSent && !res.destroyed) {
            res.status(422).json({
              error: invalidJsonMsg,
              errorType: "INVALID_JSON",
              resultStatus: "json_error",
              jsonRetried: true,
              retryable: true
            });
          }
          return;
        }
      }
      absorbGroundingSources(rawResponse.groundingSources);
      const effectiveSearchUsed = targetSearch && (searchActiveOnAnyAttempt || collectedGroundingSources.length > 0 || totalSearchQueries > 0);
      validation.data.sources = reconcileAgentGroundingSources({
        searchEnabled: effectiveSearchUsed,
        groundingSources: collectedGroundingSources,
        modelSources: validation.data.sources
      });
      if (agentId === "research") {
        validation.data = sanitizeResearchCompetitorUrls(
          validation.data,
          collectedGroundingSources
        );
      }
      if (agentId === "post_publisher") {
        const ws = getOrCreateSearchWorkspace(user.uid);
        const ch = ws.channels.find((c) => c.id === channelId);
        validation.data = enrichPostPublisherResult({
          result: validation.data,
          platformIdOrName: ch?.platformId || "default"
        });
      }
      let qualityReport;
      if (isProductionStep) {
        const prodStep = agentId;
        const cleanUpstream6a = prodStep === "video_gen" && upstreamImageGenResult && typeof upstreamImageGenResult === "object" ? stripQualityAuditMetaFromResult(upstreamImageGenResult) : null;
        const sanitizedDurationPolicy = prodStep === "video_gen" ? sanitizeIncomingDurationPolicy(targetDurationPolicy) : null;
        const basePatch = autoPatchProductionJson(prodStep, validation.data);
        const originalPatched = basePatch.patchedResult;
        const originalLint = lintProductionJson({
          agentId: prodStep,
          result: originalPatched,
          upstreamImageResult: cleanUpstream6a,
          targetDurationPolicy: sanitizedDurationPolicy
        });
        let finalResult = originalPatched;
        let finalLint = originalLint;
        const mergedAutoPatchNotes = [...basePatch.autoPatchedNotes];
        let autoRepairedByAi = false;
        let repairPassesUsed = 0;
        let repairFallbackUsed = false;
        const includeWarningsInRepair = Boolean(
          isManualSurgicalRepair && surgicalRepairInput?.includeWarnings
        );
        const issuesTriggeringRepair = includeWarningsInRepair ? originalLint.issues : originalLint.errors;
        if (issuesTriggeringRepair.length > 0 && MAX_AUTO_SURGICAL_REPAIR_PASSES >= 1 && !abortController.signal.aborted) {
          repairPassesUsed = 1;
          const wsForRepair = getOrCreateSearchWorkspace(user.uid);
          const chForRepair = wsForRepair.channels.find((c) => c.id === channelId);
          const styleLockSummary = extractStyleLockSummaryForRepair({
            contextXml: effectiveContextXml,
            styleLock: chForRepair?.profile?.styleLock || null
          });
          const repairPrompt = buildTargetedSurgicalRepairPrompt({
            agentId: prodStep,
            currentResult: originalPatched,
            issues: issuesTriggeringRepair,
            upstreamImageResult: cleanUpstream6a,
            includeWarnings: includeWarningsInRepair,
            ...styleLockSummary ? { styleLockSummary } : {}
          });
          try {
            const repairRaw = await invokeModelWithSelectiveRetry({
              promptContents: repairPrompt,
              maxOutputTokens: effectiveCfg.maxOutputTokens,
              thinkingTier: lowerThinkingTierByOneStep(effectiveCfg.thinkingLevel)
            });
            const repairTruncated = isLikelyTruncatedJson(repairRaw.text, repairRaw.finishReason);
            let candidateRepaired = null;
            let candidateLint = null;
            let candidatePatchNotes = [];
            if (!repairTruncated) {
              let repairValidation = parseAndValidateAgentJson(repairRaw.text, prodStep, mode);
              if (!repairValidation.valid && flags.enableLocalJsonRepair) {
                const fixedRepairText = repairMalformedAgentJson(repairRaw.text);
                if (fixedRepairText !== repairRaw.text) {
                  const recheck = parseAndValidateAgentJson(fixedRepairText, prodStep, mode);
                  if (recheck.valid) {
                    repairValidation = recheck;
                  }
                }
              }
              if (repairValidation.valid) {
                const repairedPatch = autoPatchProductionJson(prodStep, repairValidation.data);
                candidateRepaired = repairedPatch.patchedResult;
                candidatePatchNotes = repairedPatch.autoPatchedNotes;
                candidateLint = lintProductionJson({
                  agentId: prodStep,
                  result: candidateRepaired,
                  upstreamImageResult: cleanUpstream6a,
                  targetDurationPolicy: sanitizedDurationPolicy
                });
              }
            }
            const selection = selectSaferRepairResult({
              agentId: prodStep,
              originalResult: originalPatched,
              originalLint,
              repairedResult: candidateRepaired,
              repairedLint: candidateLint,
              upstreamImageResult: cleanUpstream6a
            });
            finalResult = selection.selectedResult;
            finalLint = selection.selectedLint;
            autoRepairedByAi = selection.usedRepaired;
            repairFallbackUsed = selection.fallbackUsed;
            if (selection.usedRepaired && candidatePatchNotes.length > 0) {
              for (const note of candidatePatchNotes) {
                if (!mergedAutoPatchNotes.includes(note)) {
                  mergedAutoPatchNotes.push(note);
                }
              }
            }
          } catch (repairErr) {
            const repairErrCode = repairErr?.code || "";
            if (repairErrCode === "ABORTED" || abortController.signal.aborted) {
              throw repairErr;
            }
            finalResult = originalPatched;
            finalLint = originalLint;
            autoRepairedByAi = false;
            repairFallbackUsed = true;
          }
        }
        const auditMeta = {
          autoPatchedNotes: mergedAutoPatchNotes,
          autoRepairedByAi,
          repairPassesUsed,
          repairFallbackUsed,
          remainingErrorCount: finalLint.errorCount,
          remainingWarningCount: finalLint.warningCount,
          auditedAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        validation.data = attachQualityAuditMetaToResult(finalResult, auditMeta);
        qualityReport = {
          ...auditMeta,
          issues: finalLint.issues
        };
      }
      const durationMs = Date.now() - startTime;
      const usageRec = recordUsageCall({
        uid: user.uid,
        agentId,
        model: targetModel,
        thinkingParamUsed: lastThinkingParamUsed,
        promptTokens: totalPromptTokens,
        outputTokens: totalOutputTokens,
        thoughtsTokens: totalThoughtsTokens,
        cachedTokens: totalCachedTokens,
        searchQueryCount: totalSearchQueries,
        latencyMs: durationMs,
        attempts: totalApiAttempts,
        finishReason: lastFinishReason,
        resultStatus: "ok"
      });
      recordSuccessLog(agentId, durationMs);
      const updatedUserTokens = userDailyTokensMap.get(userDayKey) || 0;
      const tokenWarning80Pct = tokenLimitEnabled && runtimeConfig.dailyTokenLimit > 0 && updatedUserTokens >= runtimeConfig.dailyTokenLimit * 0.8;
      finalizeRunRecord({
        status: "completed",
        result: validation.data,
        durationMs
      });
      if (!res.headersSent && !res.destroyed) {
        res.json({
          ok: true,
          runId,
          agentId,
          mode,
          modelUsed: targetModel,
          thinkingParamUsed: lastThinkingParamUsed,
          jsonRetried,
          locallyRepaired,
          maxTokensRetried,
          durationMs,
          usage: {
            promptTokens: usageRec.promptTokens,
            outputTokens: usageRec.outputTokens,
            thoughtsTokens: usageRec.thoughtsTokens,
            cachedTokens: usageRec.cachedTokens,
            searchQueryCount: usageRec.searchQueryCount,
            attempts: usageRec.attempts,
            finishReason: usageRec.finishReason,
            resultStatus: usageRec.resultStatus
          },
          userDailyRuns: userDailyCounts.get(userDayKey) || 0,
          dailyRunLimit: runtimeConfig.dailyRunLimit,
          userDailyTokens: updatedUserTokens,
          dailyTokenLimit: runtimeConfig.dailyTokenLimit,
          dailyTokenWarning80Pct: tokenWarning80Pct,
          ...qualityReport ? { qualityReport } : {},
          result: validation.data
        });
      }
    } catch (err) {
      const durationMs = Date.now() - startTime;
      const rawMsg = err instanceof Error ? err.message : String(err);
      const code = err?.code || "";
      const status = Number(err?.status || 0);
      if (code === "ABORTED" || abortController.signal.aborted) {
        recordUsageCall({
          uid: user.uid,
          agentId,
          model: targetModel,
          thinkingParamUsed: lastThinkingParamUsed,
          promptTokens: totalPromptTokens,
          outputTokens: totalOutputTokens,
          thoughtsTokens: totalThoughtsTokens,
          cachedTokens: totalCachedTokens,
          searchQueryCount: totalSearchQueries,
          latencyMs: durationMs,
          attempts: Math.max(1, totalApiAttempts),
          finishReason: "ABORTED",
          resultStatus: "api_error"
        });
        finalizeRunRecord({ status: "cancelled", durationMs });
        if (!res.headersSent && !res.destroyed) {
          res.status(499).json({
            error: "\u0110\xE3 h\u1EE7y l\u1EC7nh ch\u1EA1y theo y\xEAu c\u1EA7u c\u1EE7a ng\u01B0\u1EDDi d\xF9ng (l\u01B0\u1EE3t ch\u1EA1y v\u1EABn \u0111\u01B0\u1EE3c t\xEDnh v\xE0o gi\u1EDBi h\u1EA1n ng\xE0y).",
            errorType: "CANCELLED",
            retryable: true
          });
        }
        return;
      }
      let vietnameseError = `L\u1ED7i khi g\u1ECDi model "${targetModel}": ${rawMsg}`;
      let errorType = "API_ERROR";
      let resultStatus = "api_error";
      let httpStatus = 502;
      let retryable = true;
      let quotaDetails;
      if (code === "SAFETY_BLOCKED" || /safety|blocked/i.test(rawMsg)) {
        vietnameseError = "N\u1ED9i dung ph\u1EA3n h\u1ED3i b\u1ECB b\u1ED9 l\u1ECDc an to\xE0n c\u1EE7a Gemini ch\u1EB7n. H\xE3y \u0111i\u1EC1u ch\u1EC9nh ghi ch\xFA ho\u1EB7c h\u1ED3 s\u01A1 k\xEAnh r\u1ED3i th\u1EED l\u1EA1i.";
        errorType = "SAFETY_BLOCKED";
        resultStatus = "blocked";
        httpStatus = 422;
        retryable = false;
      } else if (code === "TIMEOUT" || /timeout|thời gian chờ/i.test(rawMsg)) {
        vietnameseError = `K\u1EBFt n\u1ED1i t\u1EDBi model "${targetModel}" b\u1ECB qu\xE1 th\u1EDDi gian ch\u1EDD (Timeout) sau khi \u0111\xE3 t\u1EF1 th\u1EED l\u1EA1i. Vui l\xF2ng b\u1EA5m Th\u1EED l\u1EA1i.`;
        errorType = "TIMEOUT";
      } else if (/503|UNAVAILABLE|high demand/i.test(rawMsg)) {
        vietnameseError = `Model "${targetModel}" c\u1EA5u h\xECnh trong env hi\u1EC7n \u0111ang qu\xE1 t\u1EA3i t\u1EA1m th\u1EDDi (503 High Demand). H\u1EC7 th\u1ED1ng kh\xF4ng t\u1EF1 chuy\u1EC3n sang model kh\xE1c \u2014 vui l\xF2ng \u0111\u1EE3i \xEDt gi\xE2y r\u1ED3i b\u1EA5m Th\u1EED l\u1EA1i ho\u1EB7c \u0111\u1ED5i c\u1EA5u h\xECnh MODEL_PRO/MODEL_FLASH trong env.`;
        errorType = "MODEL_OVERLOADED";
        httpStatus = 503;
      } else if (status === 429 || /429|RESOURCE_EXHAUSTED|quota/i.test(rawMsg)) {
        const formattedQuota = formatGeminiQuotaErrorMessage(targetModel, err);
        vietnameseError = formattedQuota.message;
        quotaDetails = formattedQuota.details;
        errorType = "QUOTA_EXCEEDED";
        httpStatus = 429;
      } else if (code === "MISSING_API_KEY" || /API_KEY/i.test(rawMsg)) {
        vietnameseError = "Ch\u01B0a c\u1EA5u h\xECnh kh\xF3a GEMINI_API_KEY h\u1EE3p l\u1EC7 trong m\u1EE5c Secrets tr\xEAn server.";
        errorType = "MISSING_API_KEY";
        httpStatus = 401;
        retryable = false;
      } else if (status === 404 || /\b404\b|NOT_FOUND|is not found for API version/i.test(rawMsg)) {
        vietnameseError = `Model "${targetModel}" c\u1EA5u h\xECnh trong env kh\xF4ng t\u1ED3n t\u1EA1i ho\u1EB7c kh\xF4ng kh\u1EA3 d\u1EE5ng tr\xEAn Gemini API (404 NOT_FOUND). H\u1EC7 th\u1ED1ng kh\xF4ng t\u1EF1 \u0111\u1ED9ng chuy\u1EC3n sang model d\u1EF1 ph\xF2ng \u2014 vui l\xF2ng ki\u1EC3m tra l\u1EA1i MODEL_PRO / MODEL_FLASH trong .env. Chi ti\u1EBFt: ${rawMsg}`;
        errorType = "MODEL_NOT_FOUND";
        httpStatus = 404;
        retryable = false;
      } else if (status === 403 || /\b403\b|PERMISSION_DENIED/i.test(rawMsg)) {
        vietnameseError = `Kh\xF3a API hi\u1EC7n t\u1EA1i kh\xF4ng c\xF3 quy\u1EC1n s\u1EED d\u1EE5ng model "${targetModel}" (403 PERMISSION_DENIED). H\u1EC7 th\u1ED1ng kh\xF4ng t\u1EF1 \u0111\u1ED9ng chuy\u1EC3n sang model d\u1EF1 ph\xF2ng \u2014 vui l\xF2ng ki\u1EC3m tra l\u1EA1i kh\xF3a API ho\u1EB7c c\u1EA5u h\xECnh model trong .env. Chi ti\u1EBFt: ${rawMsg}`;
        errorType = "MODEL_PERMISSION_DENIED";
        httpStatus = 403;
        retryable = false;
      } else if (status === 400 || status === 401 || /\b(400|401)\b|INVALID_ARGUMENT|UNAUTHENTICATED/i.test(rawMsg)) {
        httpStatus = status === 401 || /\b401\b|UNAUTHENTICATED/i.test(rawMsg) ? 401 : 400;
        errorType = httpStatus === 401 ? "UNAUTHENTICATED" : "INVALID_ARGUMENT";
        vietnameseError = `Model "${targetModel}" t\u1EEB ch\u1ED1i y\xEAu c\u1EA7u (HTTP ${httpStatus}): ${rawMsg}`;
        retryable = false;
      }
      recordUsageCall({
        uid: user.uid,
        agentId,
        model: targetModel,
        thinkingParamUsed: lastThinkingParamUsed,
        promptTokens: totalPromptTokens,
        outputTokens: totalOutputTokens,
        thoughtsTokens: totalThoughtsTokens,
        cachedTokens: totalCachedTokens,
        searchQueryCount: totalSearchQueries,
        latencyMs: durationMs,
        attempts: Math.max(1, totalApiAttempts),
        finishReason: resultStatus === "blocked" ? "SAFETY" : "ERROR",
        resultStatus
      });
      recordErrorLog(agentId, errorType, vietnameseError);
      finalizeRunRecord({
        status: "failed",
        error: vietnameseError,
        errorType,
        retryable,
        durationMs
      });
      if (!res.headersSent && !res.destroyed) {
        res.status(httpStatus).json({
          error: vietnameseError,
          errorType,
          modelUsed: targetModel,
          resultStatus,
          attempts: Math.max(1, totalApiAttempts),
          retryable,
          ...quotaDetails ? { quotaDetails } : {}
        });
      }
    } finally {
      res.off("close", onResClose);
      if (releaseSlot) {
        releaseSlot();
      }
      if (activeRunIdByLockKey.get(lockKey) === runId) {
        activeRunIdByLockKey.delete(lockKey);
        activeAbortControllers.delete(lockKey);
        activeStepLocks.delete(lockKey);
      }
    }
  });
  const lazyMediaAndTestingRouter = createLazyExpressMiddleware(async () => {
    const { attachMediaAndBudgetRoutes } = await import("./mediaHandler-X4A6WGTL.js");
    const subRouter = express.Router();
    attachMediaAndBudgetRoutes({
      router: subRouter,
      requireAuth
    });
    return subRouter;
  });
  router.use((req, res, next) => {
    if (req.path !== "/media" && !req.path.startsWith("/media/") && req.path !== "/testing" && !req.path.startsWith("/testing/")) {
      next();
      return;
    }
    lazyMediaAndTestingRouter(req, res, next);
  });
  return {
    router,
    runtimeConfig,
    getUsageRecords: getAllUsageRecords,
    getServerConsoleLogs: () => [...serverConsoleLogs]
  };
}
export {
  createApiRouter,
  createDefaultGeminiGenerator,
  createDefaultGeminiModelLister,
  createDefaultTokenVerifier,
  getFirebaseDatabaseId,
  getFirebaseProjectId
};
