import {
  buildAssemblyManifestJson,
  buildSrtFromSceneTimings,
  buildWavHeader,
  concatenateGeminiWavBuffers,
  evaluateModeGateServer,
  formatSrtTimestamp,
  getChannelBudgetConfigServer,
  measureWavDurationFromBytes,
  releaseBudgetTransactional,
  reserveBudgetTransactional,
  saveChannelBudgetConfigServer,
  saveMediaJobServer,
  settleBudgetTransactional
} from "./chunk-YXLKOGRP.js";
import {
  getAgentResponseSchema,
  getPresetPlatformProfiles
} from "./chunk-7N76QQTO.js";
import {
  DEFAULT_AGENTS_CONFIG,
  DEFAULT_PRODUCTION_MODE,
  MODEL_FLASH,
  PRODUCTION_MODES_CONFIG,
  SAFE_ZONES,
  SCHEMA_VERSION,
  applySeparableBoxBlur3Pass,
  buildAgentContextXml,
  buildPromptPack,
  chunkTextForTts,
  computeCenterCropRect,
  computeNextRecommendedStep,
  createDefaultChannelProfile,
  deduplicateChannelCalendarItems,
  detectCalendarItemConflicts,
  enrichPostPublisherResult,
  ensureNoTextPromptSuffix,
  estimateMediaCallCostUsd,
  extractCalendarItemsFromPlannerOutput,
  isPost2027PriceHike,
  normalizeContentGenreId,
  normalizeVideoDurationPreset,
  parseAndValidateAgentJson,
  parseCustomDurationSecOrUndefined,
  reconcileCalendarItemsWithPlannerOutput,
  sanitizeScriptForTts,
  wrapVietnameseText
} from "./chunk-4SMWTTFL.js";

// src/server/threeAgentsTestSuite.ts
import { GoogleGenAI } from "@google/genai";

// src/config/firebase.config.ts
var FIREBASE_BUDGET_CONSTANTS = {
  /** Hạn mức tham chiếu gói miễn phí theo ngày (múi giờ America/Los_Angeles) */
  DAILY_READ_LIMIT: 5e4,
  DAILY_WRITE_LIMIT: 2e4,
  DAILY_DELETE_LIMIT: 2e4,
  WARNING_THRESHOLD_PCT: 70,
  CRITICAL_PAUSE_AUTOSAVE_PCT: 90,
  /** Thời gian debounce khi lưu biểu mẫu (ms) */
  FORM_SAVE_DEBOUNCE_MS: 1500,
  /** Số lượng listener tối đa được phép mở đồng thời */
  MAX_CONCURRENT_LISTENERS: 2,
  /** Giới hạn phân trang mặc định cho truy vấn danh sách */
  DEFAULT_LIST_LIMIT: 20,
  CALENDAR_PAGE_LIMIT: 35,
  VERSION_HISTORY_LIMIT: 10,
  MAX_VERSIONS_PER_AGENT_STEP: 5,
  DIAGNOSTIC_LOG_TTL_DAYS: 14
};
var DEFAULT_FIREBASE_OPTIMIZATION_FLAGS = {
  enableSessionCache: true,
  enablePersistentLocalCache: true,
  enablePipelineStateSummaryDoc: true,
  enableReadTimeStaleness: true,
  enableBatchWrites: true,
  enableFormSaveDebounce: true,
  enableSelectiveListeners: true,
  enableBudgetWarning: true,
  suppressDiagnosticWriteAmplification: true
};
var FIREBASE_FLAGS_STORAGE_KEY = "channel_studio_firebase_opt_flags_v1";
var runtimeFirebaseFlags = loadInitialFirebaseFlags();
function loadInitialFirebaseFlags() {
  try {
    if (typeof window !== "undefined") {
      const raw = window.localStorage.getItem(FIREBASE_FLAGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return { ...DEFAULT_FIREBASE_OPTIMIZATION_FLAGS, ...parsed };
      }
    }
  } catch {
  }
  return { ...DEFAULT_FIREBASE_OPTIMIZATION_FLAGS };
}
function getFirebaseOptimizationFlags() {
  return { ...runtimeFirebaseFlags };
}

// src/lib/data/schemas.ts
var UPSTREAM_DEPENDENCIES_BY_AGENT = {
  research: [],
  strategy: ["research"],
  planner: ["research", "strategy"],
  script: ["research", "strategy", "planner"],
  packaging: ["research", "strategy", "planner", "script"],
  production: ["research", "strategy", "planner", "script", "packaging"],
  image_gen: ["research", "strategy", "planner", "script", "packaging", "production"],
  video_gen: ["research", "strategy", "planner", "script", "packaging", "production", "image_gen"],
  video_edit: ["research", "strategy", "planner", "script", "packaging", "production", "image_gen", "video_gen"],
  qa: ["research", "strategy", "planner", "script", "packaging", "production", "image_gen", "video_gen", "video_edit"],
  post_publisher: ["research", "strategy", "planner", "script", "packaging", "production", "image_gen", "video_gen", "video_edit", "qa"],
  analytics: ["research", "strategy", "planner"],
  adapter: ["research", "strategy", "script"]
};
function computeOutputBasedOnVersions(agentId, itemIdOrApprovedOutputs, maybeApprovedOutputs) {
  const candidateOutputs = Array.isArray(itemIdOrApprovedOutputs) ? itemIdOrApprovedOutputs : maybeApprovedOutputs || [];
  const itemId = Array.isArray(itemIdOrApprovedOutputs) ? null : itemIdOrApprovedOutputs ?? null;
  const upstreams = UPSTREAM_DEPENDENCIES_BY_AGENT[agentId] || [];
  const basedOn = {};
  for (const upAgent of upstreams) {
    const isUpChannelLevel = upAgent === "research" || upAgent === "strategy" || upAgent === "planner";
    const scoped = candidateOutputs.filter(
      (o) => o.agentId === upAgent && (isUpChannelLevel ? (o.itemId ?? null) === null : (o.itemId ?? null) === itemId)
    ).sort((a, b) => b.version - a.version);
    const latestApproved = scoped.find((o) => o.status === "approved");
    const latestPreviouslyApproved = latestApproved || scoped.find((o) => o.status === "stale" || Boolean(o.approvedAt));
    if (latestPreviouslyApproved) {
      basedOn[upAgent] = latestPreviouslyApproved.version;
    }
  }
  return basedOn;
}
function computeEffectiveOutputStatus(paramsOrOutput, maybeAllChannelOutputs, maybeChannelPlatformId) {
  const isDirectOutput = "agentId" in paramsOrOutput && "version" in paramsOrOutput;
  const output = isDirectOutput ? paramsOrOutput : paramsOrOutput.output;
  const channelPlatformId = isDirectOutput ? maybeChannelPlatformId : paramsOrOutput.channelPlatformId || paramsOrOutput.currentChannelPlatformId;
  const allChannelOutputs = isDirectOutput ? maybeAllChannelOutputs : paramsOrOutput.allChannelOutputs;
  let currentApprovedByAgent = !isDirectOutput && paramsOrOutput.currentApprovedByAgent ? paramsOrOutput.currentApprovedByAgent : {};
  if (allChannelOutputs && Object.keys(currentApprovedByAgent).length === 0) {
    currentApprovedByAgent = {};
    for (const candidate of allChannelOutputs) {
      if (candidate.status !== "approved") continue;
      if (candidate.itemId !== null && candidate.itemId !== output.itemId) continue;
      const prev = currentApprovedByAgent[candidate.agentId];
      if (!prev || candidate.version > prev.version) {
        currentApprovedByAgent[candidate.agentId] = {
          version: candidate.version,
          approvedAt: candidate.approvedAt
        };
      }
    }
  }
  if (output.status !== "approved") {
    return output.status;
  }
  const flags = getFirebaseOptimizationFlags();
  if (!flags.enableReadTimeStaleness) {
    return output.status;
  }
  if (!output.inherited && output.platformIdAtCreation && channelPlatformId && output.platformIdAtCreation !== channelPlatformId) {
    return "stale";
  }
  const upstreams = UPSTREAM_DEPENDENCIES_BY_AGENT[output.agentId] || [];
  for (const upAgent of upstreams) {
    const currentUp = currentApprovedByAgent[upAgent];
    if (!currentUp) continue;
    if (output.basedOn && typeof output.basedOn[upAgent] === "number") {
      if (currentUp.version > output.basedOn[upAgent]) {
        return "stale";
      }
    } else {
      const outTime = output.approvedAt || output.createdAt;
      const upTime = currentUp.approvedAt;
      if (outTime && upTime && upTime > outTime) {
        return "stale";
      }
    }
  }
  return "approved";
}
function applyReadTimeStalenessToOutputs(outputs, channelOrPlatformId) {
  const flags = getFirebaseOptimizationFlags();
  if (!flags.enableReadTimeStaleness) {
    return outputs;
  }
  const byChannel = /* @__PURE__ */ new Map();
  for (const o of outputs) {
    const arr = byChannel.get(o.channelId) || [];
    arr.push(o);
    byChannel.set(o.channelId, arr);
  }
  return outputs.map((o) => {
    if (o.status !== "approved") return o;
    const channelOuts = byChannel.get(o.channelId) || [];
    const currentApprovedByAgent = {};
    for (const candidate of channelOuts) {
      if (candidate.status !== "approved") continue;
      if (candidate.itemId !== null && candidate.itemId !== o.itemId) continue;
      const prev = currentApprovedByAgent[candidate.agentId];
      if (!prev || candidate.version > prev.version) {
        currentApprovedByAgent[candidate.agentId] = {
          version: candidate.version,
          approvedAt: candidate.approvedAt
        };
      }
    }
    const resolvedPlatformId = typeof channelOrPlatformId === "string" ? channelOrPlatformId : channelOrPlatformId && channelOrPlatformId.id === o.channelId ? channelOrPlatformId.platformId : void 0;
    const effectiveStatus = computeEffectiveOutputStatus({
      output: o,
      channelPlatformId: resolvedPlatformId,
      currentApprovedByAgent
    });
    if (effectiveStatus !== o.status) {
      return { ...o, status: effectiveStatus };
    }
    return o;
  });
}
function buildPipelineStateSummary(params) {
  const {
    ownerId,
    channelId,
    platformId = "default",
    outputs,
    items = []
  } = params;
  const channelLevelOutputs = outputs.filter(
    (o) => o.channelId === channelId && (o.itemId ?? null) === null
  );
  const steps = {};
  const channelAgents = ["research", "strategy", "planner", "analytics", "adapter"];
  for (const agentId of channelAgents) {
    const forAgent = channelLevelOutputs.filter((o) => o.agentId === agentId).sort((a, b) => b.version - a.version);
    const chosen = forAgent.find((o) => o.status === "approved") || forAgent[0];
    if (chosen) {
      steps[agentId] = {
        outputId: chosen.id,
        agentId: chosen.agentId,
        version: chosen.version,
        status: chosen.status,
        approvedAt: chosen.approvedAt,
        createdAt: chosen.createdAt,
        inputHash: chosen.inputHash,
        basedOn: chosen.basedOn,
        platformIdAtCreation: chosen.platformIdAtCreation,
        notes: chosen.notes,
        result: chosen.result
      };
    }
  }
  const migratedItems = items.filter((i) => i.channelId === channelId).map((i) => migrateCalendarItemInMemory(i, ownerId));
  const plannerForPassiveReconcile = steps.planner?.result && (steps.planner.status === "approved" || migratedItems.length === 0) ? {
    version: steps.planner.version,
    result: steps.planner.result,
    createdAt: steps.planner.createdAt,
    approvedAt: steps.planner.approvedAt,
    platformIdAtCreation: steps.planner.platformIdAtCreation || platformId
  } : null;
  const chItems = reconcileCalendarItemsWithPlannerOutput({
    existingItems: migratedItems,
    plannerOutput: plannerForPassiveReconcile,
    ownerId,
    channelId,
    defaultFormatId: "standard"
  }).items;
  const calendarSummary = chItems.slice(0, FIREBASE_BUDGET_CONSTANTS.CALENDAR_PAGE_LIMIT);
  const calendarCounts = {
    idea: chItems.filter((i) => i.status === "idea").length,
    in_progress: chItems.filter((i) => i.status === "in_progress").length,
    ready: chItems.filter((i) => i.status === "ready").length,
    published: chItems.filter((i) => i.status === "published").length,
    total: chItems.length
  };
  return {
    id: "pipeline",
    ownerId,
    channelId,
    platformId,
    schemaVersion: SCHEMA_VERSION,
    steps,
    calendarSummary,
    calendarCounts,
    winningCount: params.winningCount ?? 0,
    metricsCount: params.metricsCount ?? 0,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
}
function extractOutputsFromPipelineStateSummary(summaryOrResult, channelPlatformId) {
  if (summaryOrResult && "summary" in summaryOrResult && Array.isArray(summaryOrResult.outputs)) {
    return applyReadTimeStalenessToOutputs(
      summaryOrResult.outputs,
      channelPlatformId || summaryOrResult.summary.platformId
    );
  }
  const summary = summaryOrResult;
  const list = [];
  if (!summary || !summary.steps) return list;
  for (const key of Object.keys(summary.steps)) {
    const item = summary.steps[key];
    if (!item || !item.result) continue;
    list.push({
      id: item.outputId,
      ownerId: summary.ownerId,
      channelId: summary.channelId,
      agentId: item.agentId,
      itemId: null,
      version: item.version,
      status: item.status,
      inherited: false,
      notes: item.notes || "",
      inputHash: item.inputHash,
      basedOn: item.basedOn,
      platformIdAtCreation: item.platformIdAtCreation || summary.platformId,
      schemaVersion: summary.schemaVersion || SCHEMA_VERSION,
      result: item.result,
      createdAt: item.createdAt,
      approvedAt: item.approvedAt
    });
  }
  return applyReadTimeStalenessToOutputs(list, channelPlatformId || summary.platformId);
}
function extractItemsFromPipelineStateSummary(summaryOrResult, fallbackOwnerId) {
  if (summaryOrResult && "summary" in summaryOrResult && Array.isArray(summaryOrResult.items) && summaryOrResult.items.length > 0) {
    return deduplicateChannelCalendarItems(summaryOrResult.items).items;
  }
  const summary = summaryOrResult && "summary" in summaryOrResult ? summaryOrResult.summary : summaryOrResult;
  if (!summary) return [];
  const ownerId = fallbackOwnerId || summary.ownerId;
  const existingSummaryItems = Array.isArray(summary.calendarSummary) ? summary.calendarSummary.map(
    (raw) => migrateCalendarItemInMemory(raw, ownerId)
  ) : [];
  const plannerStep = summary.steps?.planner;
  const plannerForPassiveReconcile = plannerStep?.result && (plannerStep.status === "approved" || existingSummaryItems.length === 0) ? {
    version: plannerStep.version,
    result: plannerStep.result,
    createdAt: plannerStep.createdAt,
    approvedAt: plannerStep.approvedAt,
    platformIdAtCreation: plannerStep.platformIdAtCreation || summary.platformId
  } : null;
  return reconcileCalendarItemsWithPlannerOutput({
    existingItems: existingSummaryItems,
    plannerOutput: plannerForPassiveReconcile,
    ownerId,
    channelId: summary.channelId,
    defaultFormatId: "standard"
  }).items;
}
function migrateCalendarItemInMemory(raw, fallbackOwnerId) {
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const normalizedItemGenre = normalizeContentGenreId(raw.contentGenre);
  const normalizedItemDurationPreset = normalizeVideoDurationPreset(raw.targetDurationPreset);
  const normalizedItemDurationCustomSec = normalizedItemDurationPreset === "custom" ? parseCustomDurationSecOrUndefined(raw.targetDurationCustomSec) : void 0;
  return {
    id: String(raw.id || ""),
    ownerId: String(raw.ownerId || fallbackOwnerId),
    channelId: String(raw.channelId || ""),
    day: Number(raw.day) || 1,
    topic: String(raw.topic || ""),
    formatId: String(raw.formatId || "standard"),
    goal: String(raw.goal || "ti\u1EBFp c\u1EADn"),
    pillar: String(raw.pillar || ""),
    ...normalizedItemGenre && normalizedItemGenre !== "auto_from_profile" ? { contentGenre: normalizedItemGenre } : {},
    ...normalizedItemDurationPreset ? { targetDurationPreset: normalizedItemDurationPreset } : {},
    ...normalizedItemDurationCustomSec !== void 0 ? { targetDurationCustomSec: normalizedItemDurationCustomSec } : {},
    origin: raw.origin === "adapter" ? "adapter" : raw.origin === "manual" ? "manual" : "planner",
    status: ["idea", "in_progress", "ready", "published"].includes(raw.status) ? raw.status : "idea",
    ...raw.basedOn && typeof raw.basedOn === "object" ? { basedOn: raw.basedOn } : {},
    ...raw.platformIdAtCreation ? { platformIdAtCreation: String(raw.platformIdAtCreation) } : {},
    schemaVersion: typeof raw.schemaVersion === "number" ? raw.schemaVersion : SCHEMA_VERSION,
    publishedAt: raw.publishedAt ? String(raw.publishedAt) : null,
    publishedUrl: raw.publishedUrl ? String(raw.publishedUrl) : null,
    createdAt: String(raw.createdAt || nowIso),
    updatedAt: String(raw.updatedAt || raw.createdAt || nowIso)
  };
}

// src/server/threeAgentsTestSuite.ts
function createSampleChannelAndOutputs() {
  const nowIso = "2026-11-10T09:00:00.000Z";
  const channel = {
    id: "ch_verify_suite",
    ownerId: "u_verify_suite",
    name: "K\xEAnh C\xE0 Ph\xEA \u0110\u1EB7c S\u1EA3n Vi\u1EC7t Nam (12 B\u01B0\u1EDBc M\u1EABu)",
    platformId: "tiktok",
    channelType: "Chuy\xEAn gia pha ch\u1EBF & F&B",
    status: "active",
    profile: {
      ...createDefaultChannelProfile(),
      niche: "Pha ch\u1EBF c\xE0 ph\xEA \u0111\u1EB7c s\u1EA3n & c\xE0 ph\xEA phin t\u1EA1i nh\xE0 chu\u1EA9n v\u1ECB qu\xE1n",
      audience: "Ng\u01B0\u1EDDi \u0111i l\xE0m 22-38 tu\u1ED5i y\xEAu th\xEDch t\u1EF1 pha c\xE0 ph\xEA m\u1ED7i s\xE1ng",
      goals90d: "\u0110\u1EA1t 25.000 ng\u01B0\u1EDDi theo d\xF5i v\xE0 150.000 l\u01B0\u1EE3t xem t\u1EF1 nhi\xEAn m\u1ED7i tu\u1EA7n",
      contentLanguage: "Ti\u1EBFng Vi\u1EC7t"
    },
    schemaVersion: SCHEMA_VERSION,
    createdAt: nowIso,
    updatedAt: nowIso
  };
  const item = {
    id: `item_${channel.id}_d1`,
    ownerId: "u_verify_suite",
    channelId: channel.id,
    day: 1,
    topic: "3 sai l\u1EA7m khi\u1EBFn ly c\xE0 ph\xEA phin b\u1ECB chua g\u1EAFt v\xE0 c\xE1ch kh\u1EAFc ph\u1EE5c t\u1EA1i nh\xE0",
    formatId: "short_video_60s",
    goal: "ti\u1EBFp c\u1EADn",
    pillar: "K\u1EF9 thu\u1EADt pha ch\u1EBF th\u1EF1c chi\u1EBFn",
    origin: "planner",
    status: "in_progress",
    publishedAt: null,
    publishedUrl: null,
    createdAt: nowIso,
    updatedAt: nowIso
  };
  const makeOutput = (agentId, version, itemId, result) => ({
    id: `out_verify_${agentId}_v${version}`,
    ownerId: channel.ownerId,
    channelId: channel.id,
    agentId,
    itemId,
    version,
    status: "approved",
    inherited: false,
    notes: "",
    platformIdAtCreation: channel.platformId,
    result,
    createdAt: nowIso,
    approvedAt: nowIso,
    schemaVersion: SCHEMA_VERSION
  });
  const plannerIdeas = Array.from({ length: 30 }, (_, idx) => {
    const day = idx + 1;
    const goals = ["ti\u1EBFp c\u1EADn", "gi\u1EEF ch\xE2n", "chuy\u1EC3n \u0111\u1ED5i"];
    const pillars = [
      "K\u1EF9 thu\u1EADt pha ch\u1EBF th\u1EF1c chi\u1EBFn",
      "Gi\u1EA3i m\xE3 h\u1EA1t c\xE0 ph\xEA Vi\u1EC7t",
      "G\xF3c c\xE0 ph\xEA t\u1EA1i gia ti\u1EBFt ki\u1EC7m"
    ];
    return {
      id: `idea_${day}`,
      idea: day === 1 ? item.topic : `B\xED quy\u1EBFt pha ch\u1EBF c\xE0 ph\xEA ng\xE0y ${day}: Gi\u1EEF tr\u1ECDn h\u01B0\u01A1ng th\u01A1m t\u1EF1 nhi\xEAn`,
      pillar: pillars[idx % pillars.length],
      goal: goals[idx % goals.length]
    };
  });
  const plannerCalendar = Array.from({ length: 30 }, (_, idx) => {
    const day = idx + 1;
    return {
      day,
      idea_id: `idea_${day}`,
      topic: day === 1 ? item.topic : `B\xED quy\u1EBFt pha ch\u1EBF c\xE0 ph\xEA ng\xE0y ${day}: Gi\u1EEF tr\u1ECDn h\u01B0\u01A1ng th\u01A1m t\u1EF1 nhi\xEAn`,
      format_id: "short_video_60s"
    };
  });
  const approvedOutputs = [
    makeOutput("research", 1, null, {
      core: {
        niche_summary: "Kh\xE1n gi\u1EA3 quan t\xE2m c\xE1ch t\u1EF1 pha c\xE0 ph\xEA phin t\u1EA1i nh\xE0 \u0111\u1EADm \u0111\xE0, kh\xF4ng b\u1ECB chua g\u1EAFt.",
        audience_pain_points: [
          "C\xE0 ph\xEA pha t\u1EA1i nh\xE0 l\xFAc qu\xE1 chua, l\xFAc qu\xE1 \u0111\u1EAFng kh\xE9t",
          "Kh\xF4ng bi\u1EBFt ch\u1ECDn t\u1EF7 l\u1EC7 n\u01B0\u1EDBc v\xE0 nhi\u1EC7t \u0111\u1ED9 \u1EE7 chu\u1EA9n"
        ],
        content_angles: Array.from({ length: 20 }, (_, idx) => ({
          title: `G\xF3c ti\u1EBFp c\u1EADn #${idx + 1}: Sai l\u1EA7m nhi\u1EC7t \u0111\u1ED9 n\u01B0\u1EDBc khi \u1EE7 phin`,
          why_it_works: "\u0110\xE1nh tr\xFAng l\u1ED7i ph\u1ED5 bi\u1EBFn c\u1EE7a 90% ng\u01B0\u1EDDi m\u1EDBi t\u1EF1 pha t\u1EA1i nh\xE0",
          suggested_format_id: "short_video_60s"
        }))
      },
      platform: {
        competitors: [
          {
            name: "Barista T\u1EA1i Gia VN",
            url: "https://example.com/barista-vn",
            format: "Video d\u1ECDc 45s",
            frequency: "5 video/tu\u1EA7n",
            what_works: "C\u1EADn c\u1EA3nh d\xF2ng ch\u1EA3y c\xE0 ph\xEA r\u1EA5t b\u1EAFt m\u1EAFt",
            gap: "Ch\u01B0a gi\u1EA3i th\xEDch r\xF5 nhi\u1EC7t \u0111\u1ED9 n\u01B0\u1EDBc b\u1EB1ng con s\u1ED1 c\u1EE5 th\u1EC3"
          }
        ],
        format_trends: ["C\u1EADn c\u1EA3nh Macro 3 gi\xE2y \u0111\u1EA7u k\u1EBFt h\u1EE3p b\u1EA3ng so s\xE1nh tr\u1EF1c quan"]
      },
      assumptions: ["Kh\xE1n gi\u1EA3 d\xF9ng phin nh\xF4m truy\u1EC1n th\u1ED1ng"],
      verify_next: ["Ki\u1EC3m tra t\u1EF7 l\u1EC7 gi\u1EEF ch\xE2n 3 gi\xE2y \u0111\u1EA7u \u1EDF 5 video \u0111\u1EA7u ti\xEAn"],
      sources: [{ title: "T\xE0i li\u1EC7u SCA Brewing", url: "https://sca.coffee" }]
    }),
    makeOutput("strategy", 1, null, {
      core: {
        audience_persona: "Nh\xE2n vi\xEAn v\u0103n ph\xF2ng 24-35 tu\u1ED5i mu\u1ED1n t\u1EF1 pha ly c\xE0 ph\xEA ngon trong 5 ph\xFAt s\xE1ng.",
        positioning: "Chuy\xEAn gia gi\u1EA3i m\xE3 k\u1EF9 thu\u1EADt pha ch\u1EBF th\u1EF1c chi\u1EBFn b\u1EB1ng ng\xF4n ng\u1EEF b\xECnh d\xE2n, d\u1EC5 l\xE0m theo.",
        name_options: [
          "Phin Chu\u1EA9n V\u1ECB",
          "G\xF3c Barista T\u1EA1i Gia",
          "C\xE0 Ph\xEA S\xE1ng 92 \u0110\u1ED9",
          "M\u1EB9o Pha C\xE0 Ph\xEA M\u1ED9c",
          "Tr\u1EA1m C\xE0 Ph\xEA \u0110\u1EB7c S\u1EA3n"
        ],
        slogan: "Pha chu\u1EA9n v\u1ECB qu\xE1n ngay t\u1EA1i gian b\u1EBFp c\u1EE7a b\u1EA1n",
        tone_guide: "\u1EA4m \xE1p, s\xFAc t\xEDch, \u0111i th\u1EB3ng v\xE0o con s\u1ED1 th\u1EF1c t\u1EBF trong 3 gi\xE2y \u0111\u1EA7u",
        pillars: [
          {
            name: "K\u1EF9 thu\u1EADt pha ch\u1EBF th\u1EF1c chi\u1EBFn",
            ratio: 50,
            description: "S\u1EEDa l\u1ED7i nhi\u1EC7t \u0111\u1ED9, t\u1EF7 l\u1EC7 b\u1ED9t/n\u01B0\u1EDBc v\xE0 th\u1EDDi gian \u1EE7"
          },
          {
            name: "Gi\u1EA3i m\xE3 h\u1EA1t c\xE0 ph\xEA Vi\u1EC7t",
            ratio: 30,
            description: "Ph\xE2n bi\u1EC7t Robusta Honey, Arabica C\u1EA7u \u0110\u1EA5t rang m\u1ED9c"
          },
          {
            name: "G\xF3c c\xE0 ph\xEA t\u1EA1i gia ti\u1EBFt ki\u1EC7m",
            ratio: 20,
            description: "M\u1EB9o ch\u1ECDn d\u1EE5ng c\u1EE5 b\u1EC1n \u0111\u1EB9p d\u01B0\u1EDBi 200 ngh\xECn \u0111\u1ED3ng"
          }
        ]
      },
      platform: {
        profile_setup: {
          display_name: "Phin Chu\u1EA9n V\u1ECB \xB7 Barista T\u1EA1i Gia",
          bio: "M\u1EB9o pha c\xE0 ph\xEA phin & pour-over chu\u1EA9n v\u1ECB qu\xE1n m\u1ED7i s\xE1ng.",
          avatar_cover_notes: "\u1EA2nh ch\xE2n dung \u1EA5m \xE1p b\xEAn phin c\xE0 ph\xEA \u0111ang nh\u1ECF gi\u1ECDt"
        },
        format_mix: [{ format_id: "short_video_60s", ratio: 100 }],
        roadmap: {
          d30: {
            goal: "Chu\u1EA9n h\xF3a \u0111\u1ECBnh d\u1EA1ng hook 3 gi\xE2y (\u01B0\u1EDBc t\xEDnh m\u1EE5c ti\xEAu c\u1EA7n ki\u1EC3m ch\u1EE9ng)",
            kpis: [{ metric_id: "views_3s", target: "65% (\u01B0\u1EDBc t\xEDnh)" }]
          },
          d60: {
            goal: "T\u0103ng t\u1EF7 l\u1EC7 l\u01B0u video h\u01B0\u1EDBng d\u1EABn (\u01B0\u1EDBc t\xEDnh m\u1EE5c ti\xEAu c\u1EA7n ki\u1EC3m ch\u1EE9ng)",
            kpis: [{ metric_id: "saves", target: "5% tr\xEAn t\u1ED5ng l\u01B0\u1EE3t xem (\u01B0\u1EDBc t\xEDnh)" }]
          },
          d90: {
            goal: "X\xE2y d\u1EF1ng c\u1ED9ng \u0111\u1ED3ng ng\u01B0\u1EDDi y\xEAu c\xE0 ph\xEA m\u1ED9c (\u01B0\u1EDBc t\xEDnh m\u1EE5c ti\xEAu c\u1EA7n ki\u1EC3m ch\u1EE9ng)",
            kpis: [{ metric_id: "shares", target: "2% tr\xEAn t\u1ED5ng l\u01B0\u1EE3t xem (\u01B0\u1EDBc t\xEDnh)" }]
          }
        }
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }),
    makeOutput("planner", 1, null, {
      core: {
        ideas: plannerIdeas
      },
      platform: {
        calendar: plannerCalendar
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }),
    makeOutput("script", 1, item.id, {
      core: {
        key_message: "Nhi\u1EC7t \u0111\u1ED9 n\u01B0\u1EDBc 92 \u0111\u1ED9 C v\xE0 \u1EE7 30 gi\xE2y quy\u1EBFt \u0111\u1ECBnh v\u1ECB ng\u1ECDt c\xE2n b\u1EB1ng c\u1EE7a ly c\xE0 ph\xEA phin.",
        story_beats: [
          "M\u1EDF \u0111\u1EA7u: C\u1EA3nh d\xF2ng c\xE0 ph\xEA ch\u1EA3y lo\xE3ng v\xE0 c\xE2u h\u1ECFi g\xE2y t\xF2 m\xF2 v\u1EC1 v\u1ECB chua g\u1EAFt",
          "V\u1EA5n \u0111\u1EC1: \u0110\u1ED5 th\u1EB3ng n\u01B0\u1EDBc s\xF4i 100 \u0111\u1ED9 l\xE0m ch\xE1y l\u1EDBp b\u1ED9t tr\xEAn nh\u01B0ng s\u1ED1ng l\u1EDBp d\u01B0\u1EDBi",
          "Gi\u1EA3i ph\xE1p: H\u1EA1 nhi\u1EC7t xu\u1ED1ng 92 \u0111\u1ED9 v\xE0 \u1EE7 30 gi\xE2y \u0111\u1EA7u ti\xEAn",
          "Cao tr\xE0o: So s\xE1nh l\u1EDBp crema s\xE1nh m\u1ECBn gi\u1EEFa 2 c\xE1ch pha",
          "K\xEAu g\u1ECDi: L\u01B0u l\u1EA1i c\xF4ng th\u1EE9c \u0111\u1EC3 \xE1p d\u1EE5ng v\xE0o s\xE1ng mai"
        ],
        evidence: ["Th\u1EED nghi\u1EC7m th\u1EF1c t\u1EBF v\u1EDBi 20g b\u1ED9t c\xE0 ph\xEA rang m\u1ED9c \u1EDF 100 \u0111\u1ED9 C v\xE0 92 \u0111\u1ED9 C"]
      },
      platform: {
        hooks: [
          "T\u1EA1i sao c\xF9ng m\u1ED9t lo\u1EA1i h\u1EA1t nh\u01B0ng pha \u1EDF nh\xE0 l\u1EA1i chua g\u1EAFt?",
          "\u0110\u1EEBng \u0111\u1ED5 n\u01B0\u1EDBc s\xF4i 100 \u0111\u1ED9 v\xE0o phin c\xE0 ph\xEA n\u1EBFu b\u1EA1n ch\u01B0a bi\u1EBFt \u0111i\u1EC1u n\xE0y!",
          "90% ng\u01B0\u1EDDi m\u1EDBi pha c\xE0 ph\xEA phin \u0111\u1EC1u b\u1ECF qua 30 gi\xE2y quy\u1EBFt \u0111\u1ECBnh n\xE0y."
        ],
        script: {
          hook: "T\u1EA1i sao c\xF9ng m\u1ED9t g\xF3i c\xE0 ph\xEA ngon nh\u01B0ng t\u1EF1 pha \u1EDF nh\xE0 l\u1EA1i b\u1ECB chua g\u1EAFt?",
          problem: "Nguy\xEAn nh\xE2n n\u1EB1m \u1EDF vi\u1EC7c \u0111\u1ED5 th\u1EB3ng n\u01B0\u1EDBc v\u1EEBa s\xF4i 100 \u0111\u1ED9 C m\xE0 kh\xF4ng \u1EE7 b\u1ED9t c\xE0 ph\xEA.",
          main: "H\xE3y m\u1EDF n\u1EAFp \u1EA5m ch\u1EDD 45 gi\xE2y \u0111\u1EC3 n\u01B0\u1EDBc h\u1EA1 xu\u1ED1ng kho\u1EA3ng 92 \u0111\u1ED9 C, r\xF3t 20ml \u1EE7 \u0111\u1EC1u trong 30 gi\xE2y.",
          climax: "Khi kh\xED CO2 tho\xE1t h\u1EBFt, d\xF2ng c\xE0 ph\xEA nh\u1ECF gi\u1ECDt s\u1EBD s\xE1nh \u0111\u1EADm v\xE0 ng\u1ECDt h\u1EADu r\xF5 r\u1EC7t.",
          cta: "H\xE3y l\u01B0u l\u1EA1i video n\xE0y \u0111\u1EC3 s\xE1ng mai th\u1EED pha li\u1EC1n nh\xE9!"
        },
        voiceover_clean: "Ch\xEDn m\u01B0\u01A1i ph\u1EA7n tr\u0103m ng\u01B0\u1EDDi m\u1EDBi pha c\xE0 ph\xEA t\u1EA1i nh\xE0 \u0111\u1EC1u m\u1EAFc l\u1ED7i d\xF9ng n\u01B0\u1EDBc s\xF4i m\u1ED9t tr\u0103m \u0111\u1ED9 C. H\xE3y h\u1EA1 nhi\u1EC7t xu\u1ED1ng ch\xEDn m\u01B0\u01A1i hai \u0111\u1ED9 \u0111\u1EC3 gi\u1EEF tr\u1ECDn h\u1EADu v\u1ECB ng\u1ECDt.",
        on_screen_captions: [
          "L\u1ED7i 1: \u0110\u1ED5 n\u01B0\u1EDBc s\xF4i 100\xB0C tr\u1EF1c ti\u1EBFp",
          "C\xE1ch kh\u1EAFc ph\u1EE5c: H\u1EA1 nhi\u1EC7t xu\u1ED1ng 92\xB0C v\xE0 \u1EE7 30 gi\xE2y"
        ],
        format_id: "short_video_60s"
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }),
    makeOutput("packaging", 1, item.id, {
      core: {},
      platform: {
        caption_options: [
          "B\xED quy\u1EBFt kh\u1EAFc ph\u1EE5c v\u1ECB chua g\u1EAFt khi pha c\xE0 ph\xEA phin t\u1EA1i nh\xE0 ch\u1EC9 trong 30 gi\xE2y.",
          "\u0110\u1EEBng \u0111\u1ED5 n\u01B0\u1EDBc s\xF4i 100\xB0C v\xE0o phin c\xE0 ph\xEA! H\xE3y th\u1EED quy t\u1EAFc 92\xB0C + \u1EE7 30 gi\xE2y.",
          "T\u1EA1i sao c\xE0 ph\xEA phin t\u1EF1 pha hay b\u1ECB chua? \u0110\xE2y l\xE0 3 b\u01B0\u1EDBc ch\u1EC9nh l\u1EA1i d\xF2ng ch\u1EA3y chu\u1EA9n qu\xE1n.",
          "C\xF4ng th\u1EE9c 20g c\xE0 ph\xEA + 92\xB0C cho bu\u1ED5i s\xE1ng t\u1EC9nh t\xE1o, h\u1EADu v\u1ECB ng\u1ECDt d\u1ECBu.",
          "L\u01B0u ngay m\u1EB9o \u1EE7 c\xE0 ph\xEA phin 30 gi\xE2y \u0111\u1EC3 kh\xF4ng bao gi\u1EDD l\xE3ng ph\xED h\u1EA1t c\xE0 ph\xEA ngon."
        ],
        cover_text: "\u0110\u1EEANG \u0110\u1ED4 N\u01AF\u1EDAC 100\xB0C!",
        hashtags_or_keywords: ["#caphephin", "#baristavn", "#meophache", "#goccaphe"],
        pinned_or_first_comment: "B\u1EA1n th\u01B0\u1EDDng \u1EE7 c\xE0 ph\xEA phin trong bao nhi\xEAu gi\xE2y? B\xECnh lu\u1EADn b\xEAn d\u01B0\u1EDBi \u0111\u1EC3 m\xECnh t\u01B0 v\u1EA5n th\xEAm nh\xE9!",
        discussion_question: "Khi t\u1EF1 pha c\xE0 ph\xEA t\u1EA1i nh\xE0, b\u1EA1n hay g\u1EB7p l\u1ED7i qu\xE1 chua hay qu\xE1 \u0111\u1EAFng h\u01A1n?",
        rationale: "Ti\xEAu \u0111\u1EC1 ng\u1EAFn d\u01B0\u1EDBi 6 t\u1EEB \u0111\u1EB7t trong v\xF9ng an to\xE0n 9:16 gi\xFAp t\u0103ng t\u1EF7 l\u1EC7 d\u1EEBng l\u1EA1i xem."
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }),
    makeOutput("production", 1, item.id, {
      core: {},
      platform: {
        shot_list: [
          {
            scene: 1,
            shot_type: "Macro Close-up 45 \u0111\u1ED9",
            action: "C\u1EADn c\u1EA3nh gi\u1ECDt c\xE0 ph\xEA \u0111\u1EB7c s\xE1nh r\u01A1i xu\u1ED1ng ly th\u1EE7y tinh",
            spoken_line: "90% ng\u01B0\u1EDDi m\u1EDBi pha c\xE0 ph\xEA t\u1EA1i nh\xE0 \u0111\u1EC1u m\u1EAFc l\u1ED7i nhi\u1EC7t \u0111\u1ED9 n\xE0y."
          },
          {
            scene: 2,
            shot_type: "Top-down Overhead",
            action: "\u1EA4m c\u1ED5 ng\u1ED7ng r\xF3t n\u01B0\u1EDBc 92\xB0C theo v\xF2ng xo\u1EAFn \u1ED1c \u0111\u1EC3 \u1EE7 c\xE0 ph\xEA 30 gi\xE2y",
            spoken_line: "H\xE3y h\u1EA1 nhi\u1EC7t xu\u1ED1ng 92\xB0C v\xE0 \u1EE7 nh\u1EB9 30 gi\xE2y \u0111\u1EA7u ti\xEAn."
          }
        ],
        on_screen_text: [
          { scene: 1, text: "L\u1ED7i 1: N\u01B0\u1EDBc s\xF4i 100\xB0C", position: "top_safe" },
          { scene: 2, text: "Chu\u1EA9n 92\xB0C \xB7 \u1EE6 30 gi\xE2y", position: "bottom_safe" }
        ],
        aspect_ratio_and_length: "9:16 (1080x1920) \xB7 Th\u1EDDi l\u01B0\u1EE3ng 12-45 gi\xE2y",
        music_notes: "Nh\u1EA1c n\u1EC1n acoustic guitar \u1EA5m \xE1p 88 BPM, h\u1EA1 \xE2m l\u01B0\u1EE3ng -14dB khi c\xF3 gi\u1ECDng \u0111\u1ECDc",
        tools: ["\u0110i\u1EC7n tho\u1EA1i quay 1080p 60fps", "\u0110\xE8n b\xE0n \xE1nh s\xE1ng v\xE0ng \u1EA5m", "Phin nh\xF4m truy\u1EC1n th\u1ED1ng"],
        checklist: [
          "Lau s\u1EA1ch \u1ED1ng k\xEDnh tr\u01B0\u1EDBc khi quay c\u1EADn c\u1EA3nh",
          "\u0110\u1EB7t ch\u1EEF ti\u1EBFng Vi\u1EC7t n\u1EB1m g\u1ECDn trong v\xF9ng an to\xE0n 9:16"
        ],
        batch_plan: "Quay li\u1EC1n 3 c\xF4ng th\u1EE9c pha phin trong c\xF9ng m\u1ED9t bu\u1ED5i s\xE1ng \u0111\u1EC3 \u0111\u1ED3ng nh\u1EA5t \xE1nh s\xE1ng."
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }),
    makeOutput("image_gen", 1, item.id, {
      core: {
        visual_style_guide: "Warm artisanal coffee bar, natural morning sunlight",
        character_consistency_notes: "Vietnamese barista wearing dark linen apron",
        visual_theme: "Warm artisanal coffee bar, natural morning sunlight",
        color_palette: ["#3E2723", "#D7CCC8", "#FFB300"]
      },
      platform: {
        aspect_ratio: "9:16",
        safe_zone_preset: "tiktok_reels_shorts",
        cover_image: {
          base_prompt_en: "Vertical close-up of traditional Vietnamese phin filter dripping rich espresso into glass cup on wooden table, warm morning sunlight",
          overlay_text_vi: "\u0110\u1EEANG \u0110\u1ED4 N\u01AF\u1EDAC 100\xB0C!",
          text_position: "top_safe",
          composition_notes: "Ch\u1EEBa v\xF9ng tr\u1ED1ng 250px ph\xEDa tr\xEAn cho ti\xEAu \u0111\u1EC1 ti\u1EBFng Vi\u1EC7t"
        },
        scene_images: [
          {
            scene: 1,
            base_prompt_en: "Macro shot of dark roasted coffee grounds blooming inside aluminum phin filter",
            overlay_text_vi: "L\u1ED7i 1: Nhi\u1EC7t \u0111\u1ED9 n\u01B0\u1EDBc qu\xE1 cao",
            text_position: "top_safe",
            visual_goal: "G\xE2y t\xF2 m\xF2 trong 3 gi\xE2y \u0111\u1EA7u"
          },
          {
            scene: 2,
            base_prompt_en: "Gooseneck kettle pouring hot water in slow spiral motion over coffee filter",
            overlay_text_vi: "Chu\u1EA9n 92\xB0C \xB7 \u1EE6 30 gi\xE2y",
            text_position: "bottom_safe",
            visual_goal: "Minh h\u1ECDa k\u1EF9 thu\u1EADt chu\u1EA9n"
          }
        ]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }),
    makeOutput("video_gen", 1, item.id, {
      core: {
        pacing_plan: "Fast hook in first 3 seconds, steady instructional rhythm",
        audio_direction: "Warm, clear instructional voiceover with -14dB acoustic ducking",
        production_style: "Crisp macro B-roll with warm acoustic undertone"
      },
      platform: {
        target_duration_sec: 12,
        scene_clips: [
          {
            scene: 1,
            duration_sec: 5,
            camera_movement: "Slow macro push-in",
            motion_prompt_en: "Slow macro push-in as rich coffee drops fall into glass cup with warm steam rising",
            spoken_line_vi: "90% ng\u01B0\u1EDDi m\u1EDBi pha m\u1EAFc l\u1ED7i nhi\u1EC7t \u0111\u1ED9 n\xE0y",
            on_screen_caption_vi: "90% ng\u01B0\u1EDDi m\u1EDBi pha m\u1EAFc l\u1ED7i nhi\u1EC7t \u0111\u1ED9 n\xE0y"
          },
          {
            scene: 2,
            duration_sec: 7,
            camera_movement: "Smooth overhead pan",
            motion_prompt_en: "Smooth overhead pan following gooseneck kettle pouring water in gentle circular motion",
            spoken_line_vi: "Gi\u1EEF nhi\u1EC7t \u0111\u1ED9 n\u01B0\u1EDBc 92\xB0C v\xE0 \u1EE7 30 gi\xE2y \u0111\u1EA7u",
            on_screen_caption_vi: "Gi\u1EEF nhi\u1EC7t \u0111\u1ED9 n\u01B0\u1EDBc 92\xB0C v\xE0 \u1EE7 30 gi\xE2y \u0111\u1EA7u"
          }
        ],
        voiceover: {
          clean_text_vi: "Ch\xEDn m\u01B0\u01A1i ph\u1EA7n tr\u0103m ng\u01B0\u1EDDi m\u1EDBi pha c\xE0 ph\xEA t\u1EA1i nh\xE0 \u0111\u1EC1u m\u1EAFc l\u1ED7i d\xF9ng n\u01B0\u1EDBc s\xF4i m\u1ED9t tr\u0103m \u0111\u1ED9 C. H\xE3y h\u1EA1 nhi\u1EC7t xu\u1ED1ng ch\xEDn m\u01B0\u01A1i hai \u0111\u1ED9 \u0111\u1EC3 gi\u1EEF tr\u1ECDn h\u1EADu v\u1ECB ng\u1ECDt.",
          voice_preset: "Kore",
          speaking_style_prompt: "\u0110\u1ECDc r\xF5 r\xE0ng, \u1EA5m \xE1p, truy\u1EC1n c\u1EA3m h\u1EE9ng",
          estimated_duration_sec: 12
        },
        background_music: {
          lyria_prompt_en: "Warm acoustic guitar and soft lo-fi Rhodes piano instrumental background music, no vocals",
          bpm: 88,
          mood: "Warm acoustic morning",
          ducking_gain: 0.18,
          ducking_db: -14
        },
        assembly_notes: "\u0110\u1ED3ng b\u1ED9 th\u1EDDi l\u01B0\u1EE3ng 2 c\u1EA3nh theo \u0111\u1ED9 d\xE0i th\u1EF1c t\u1EBF c\u1EE7a t\u1EC7p WAV gi\u1ECDng \u0111\u1ECDc ch\xEDnh v\xE0 xu\u1EA5t ph\u1EE5 \u0111\u1EC1 .SRT."
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }),
    makeOutput("qa", 1, item.id, {
      core: { verdict: "\u0110\u1EA0T", score: 95 },
      platform: {
        pass: true,
        total: 9.5,
        scores: { positioning: 9.5, appeal: 9.5, honesty: 9.5, originality: 9.5, policy: 9.5 },
        issues: [],
        required_fixes: [],
        agent_to_redo: "script",
        compliance_notes: ["N\u1ED9i dung an to\xE0n, kh\xF4ng vi ph\u1EA1m ch\xEDnh s\xE1ch c\u1ED9ng \u0111\u1ED3ng"]
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }),
    makeOutput("post_publisher", 1, item.id, {
      core: {
        publish_summary: "Chia s\u1EBB m\u1EB9o th\u1EF1c t\u1EBF gi\xFAp gi\u1EEF ch\xE2n ng\u01B0\u1EDDi xem l\u01B0u l\u1EA1i video",
        cross_post_notes: "C\xF3 th\u1EC3 \u0111\u0103ng ch\xE9o sang YouTube Shorts v\xE0 Facebook Reels gi\u1EEF nguy\xEAn t\u1EF7 l\u1EC7 9:16",
        publishing_angle: "Chia s\u1EBB m\u1EB9o th\u1EF1c t\u1EBF gi\xFAp gi\u1EEF ch\xE2n ng\u01B0\u1EDDi xem l\u01B0u l\u1EA1i video",
        best_posting_window: "07:30 - 08:30 s\xE1ng"
      },
      platform: {
        final_title_or_hook: "\u0110\u1EEBng \u0111\u1ED5 n\u01B0\u1EDBc s\xF4i 100\xB0C v\xE0o phin c\xE0 ph\xEA n\u1EBFu kh\xF4ng mu\u1ED1n v\u1ECB chua g\u1EAFt!",
        final_caption: "B\xED quy\u1EBFt nh\u1ECF gi\xFAp ly c\xE0 ph\xEA phin t\u1EA1i nh\xE0 \u0111\u1EADm \u0111\xE0, th\u01A1m m\u01B0\u1EE3t nh\u01B0 ngo\xE0i qu\xE1n: h\xE3y \u0111\u1EC3 n\u01B0\u1EDBc ngu\u1ED9i xu\u1ED1ng kho\u1EA3ng 92\xB0C v\xE0 \u1EE7 nh\u1EB9 30 gi\xE2y tr\u01B0\u1EDBc khi r\xF3t \u0111\u1EA7y phin.",
        hashtags: ["#caphephin", "#baristavn", "#meophache", "#goccaphe"],
        first_comment: "B\u1EA1n th\u01B0\u1EDDng \u1EE7 c\xE0 ph\xEA phin trong bao nhi\xEAu gi\xE2y? B\xECnh lu\u1EADn b\xEAn d\u01B0\u1EDBi \u0111\u1EC3 m\xECnh t\u01B0 v\u1EA5n th\xEAm nh\xE9!",
        pinned_comment_vi: "B\u1EA1n th\u01B0\u1EDDng \u1EE7 c\xE0 ph\xEA phin trong bao nhi\xEAu gi\xE2y? B\xECnh lu\u1EADn b\xEAn d\u01B0\u1EDBi \u0111\u1EC3 m\xECnh t\u01B0 v\u1EA5n th\xEAm nh\xE9!",
        best_posting_window: "07:30 - 08:30 s\xE1ng (tham kh\u1EA3o)",
        pre_publish_checks: [
          "Ki\u1EC3m tra ch\u1EEF ti\u1EBFng Vi\u1EC7t n\u1EB1m trong v\xF9ng an to\xE0n 9:16",
          "B\u1EADt nh\xE3n n\u1ED9i dung c\xF3 h\u1ED7 tr\u1EE3 AI theo quy \u0111\u1ECBnh n\u1EC1n t\u1EA3ng"
        ],
        cta_line_vi: "L\u01B0u ngay video n\xE0y \u0111\u1EC3 s\xE1ng mai th\u1EED pha li\u1EC1n nh\xE9!"
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }),
    makeOutput("analytics", 1, null, {
      core: {
        winning_patterns: [
          {
            pattern: "M\u1EDF \u0111\u1EA7u b\u1EB1ng c\u1EA3nh so s\xE1nh tr\u1EF1c quan 2 ly c\xE0 ph\xEA trong 3 gi\xE2y \u0111\u1EA7u",
            evidence: "T\u1EF7 l\u1EC7 gi\u1EEF ch\xE2n 3 gi\xE2y t\u0103ng t\u1EEB 52% l\xEAn 71% \u1EDF tu\u1EA7n g\u1EA7n nh\u1EA5t"
          }
        ]
      },
      platform: {
        diagnosis: "K\xEAnh t\u0103ng tr\u01B0\u1EDFng t\u1ED1t \u1EDF t\u1EF7 l\u1EC7 l\u01B0u b\xE0i nh\u01B0ng t\u1EA7n su\u1EA5t b\xECnh lu\u1EADn th\u1EA3o lu\u1EADn c\xF2n th\u1EA5p.",
        bottleneck: "Kh\xE2u k\xEAu g\u1ECDi th\u1EA3o lu\u1EADn cu\u1ED1i video c\xF2n chung chung, ch\u01B0a \u0111\u1EB7t c\xE2u h\u1ECFi ch\u1ECDn A/B.",
        metric_findings: [
          { metric_id: "views_3s", note: "\u0110\u1EA1t 71%, v\u01B0\u1EE3t m\u1EE5c ti\xEAu 65% c\u1EE7a giai \u0111o\u1EA1n 30 ng\xE0y \u0111\u1EA7u" },
          { metric_id: "saves", note: "\u0110\u1EA1t 6.2%, ng\u01B0\u1EDDi xem \u0111\xE1nh gi\xE1 cao c\xF4ng th\u1EE9c nhi\u1EC7t \u0111\u1ED9 c\u1EE5 th\u1EC3" }
        ],
        top3_changes: [
          {
            change: "\u0110\u1EB7t c\xE2u h\u1ECFi b\xECnh lu\u1EADn l\u1EF1a ch\u1ECDn A ho\u1EB7c B \u1EDF gi\xE2y th\u1EE9 25",
            hypothesis: "T\u0103ng g\u1EA5p \u0111\xF4i t\u1EF7 l\u1EC7 b\xECnh lu\u1EADn t\u1EF1 nhi\xEAn",
            how_to_test: "\xC1p d\u1EE5ng cho 5 video ti\u1EBFp theo trong tu\u1EA7n t\u1EDBi"
          },
          {
            change: "Th\xEAm b\u1EA3ng t\xF3m t\u1EAFt c\xF4ng th\u1EE9c \u1EDF 2 gi\xE2y cu\u1ED1i video",
            hypothesis: "T\u0103ng th\xEAm 15% l\u01B0\u1EE3t l\u01B0u video",
            how_to_test: "So s\xE1nh t\u1EF7 l\u1EC7 l\u01B0u v\u1EDBi tu\u1EA7n tr\u01B0\u1EDBc"
          },
          {
            change: "Ghim b\xECnh lu\u1EADn gi\u1EA3i \u0111\xE1p th\u1EAFc m\u1EAFc v\u1EC1 lo\u1EA1i h\u1EA1t c\xE0 ph\xEA ngay khi \u0111\u0103ng",
            hypothesis: "Kh\u01A1i g\u1EE3i chu\u1ED7i h\u1ED9i tho\u1EA1i d\u01B0\u1EDBi ph\u1EA7n b\xECnh lu\u1EADn",
            how_to_test: "\u0110o s\u1ED1 l\u01B0\u1EE3ng ph\u1EA3n h\u1ED3i d\u01B0\u1EDBi b\xECnh lu\u1EADn ghim"
          }
        ],
        scale_readiness: {
          ready: true,
          reasons: ["\u0110\xE3 chu\u1EA9n h\xF3a quy tr\xECnh s\u1EA3n xu\u1EA5t v\xE0 \u0111\u1EA1t KPI gi\u1EEF ch\xE2n 3 gi\xE2y \u0111\u1EA7u"],
          missing: []
        }
      },
      assumptions: [],
      verify_next: [],
      sources: []
    }),
    makeOutput("adapter", 1, null, {
      core: {
        kept_core: {
          key_message: "Nhi\u1EC7t \u0111\u1ED9 n\u01B0\u1EDBc 92 \u0111\u1ED9 C v\xE0 \u1EE7 30 gi\xE2y quy\u1EBFt \u0111\u1ECBnh v\u1ECB c\xE2n b\u1EB1ng c\u1EE7a ly c\xE0 ph\xEA phin.",
          evidence: ["So s\xE1nh th\u1EF1c nghi\u1EC7m gi\u1EEFa n\u01B0\u1EDBc 100\xB0C v\xE0 92\xB0C tr\xEAn 20g b\u1ED9t c\xE0 ph\xEA"]
        }
      },
      platform: {
        adapted_content: {
          hooks: [
            "Sai l\u1EA7m khi\u1EBFn 90% ly c\xE0 ph\xEA phin t\u1EF1 pha t\u1EA1i nh\xE0 b\u1ECB chua g\u1EAFt!",
            "Ch\u1EC9 c\u1EA7n h\u1EA1 nhi\u1EC7t \u0111\u1ED9 n\u01B0\u1EDBc xu\u1ED1ng 92\xB0C, ly c\xE0 ph\xEA s\xE1ng c\u1EE7a b\u1EA1n s\u1EBD kh\xE1c h\u1EB3n.",
            "\u0110\u1EEBng b\u1ECF qua 30 gi\xE2y \u1EE7 c\xE0 ph\xEA phin n\u1EBFu mu\u1ED1n h\u1EADu v\u1ECB ng\u1ECDt s\xE2u."
          ],
          script: {
            hook: "Nhi\u1EC1u b\u1EA1n th\u1EAFc m\u1EAFc v\xEC sao mua h\u1EA1t c\xE0 ph\xEA ngon v\u1EC1 t\u1EF1 pha v\u1EABn b\u1ECB chua.",
            problem: "N\u01B0\u1EDBc v\u1EEBa s\xF4i 100 \u0111\u1ED9 l\xE0m chi\u1EBFt xu\u1EA5t qu\xE1 m\u1EE9c b\u1EC1 m\u1EB7t b\u1ED9t c\xE0 ph\xEA.",
            main: "H\xE3y \u0111\u1EC3 n\u01B0\u1EDBc ngu\u1ED9i xu\u1ED1ng 92 \u0111\u1ED9 C v\xE0 \u1EE7 nh\u1EB9 30 gi\xE2y tr\u01B0\u1EDBc khi r\xF3t \u0111\u1EA7y.",
            climax: "D\xF2ng c\xE0 ph\xEA ch\u1EA3y \u0111\u1EC1u, l\u1EDBp b\u1ECDt d\xE0y v\xE0 th\u01A1m d\u1ECBu.",
            cta: "\u0110\u0103ng k\xFD k\xEAnh \u0111\u1EC3 xem tr\u1ECDn b\u1ED9 chu\u1ED7i b\xE0i h\u01B0\u1EDBng d\u1EABn pha ch\u1EBF t\u1EA1i nh\xE0!"
          },
          on_screen_captions: ["Chu\u1EA9n 92\xB0C \xB7 \u1EE6 30 gi\xE2y", "Kh\xF4ng \u0111\u1ED5 n\u01B0\u1EDBc s\xF4i 100\xB0C tr\u1EF1c ti\u1EBFp"],
          caption_options: ["B\xED quy\u1EBFt pha c\xE0 ph\xEA phin chu\u1EA9n v\u1ECB qu\xE1n ngay t\u1EA1i nh\xE0 (YouTube Shorts)."],
          hashtags_or_keywords: ["#Shorts", "#CaPhePhin", "#PhaCheTaiNha"]
        },
        handoff_package: {
          persona: "Chuy\xEAn gia pha ch\u1EBF t\u1EA1i gia g\u1EA7n g\u0169i, th\u1EF1c t\u1EBF",
          positioning: "H\u01B0\u1EDBng d\u1EABn k\u1EF9 thu\u1EADt pha c\xE0 ph\xEA ng\u1EAFn g\u1ECDn, chu\u1EA9n s\u1ED1 li\u1EC7u",
          pillars: ["K\u1EF9 thu\u1EADt pha ch\u1EBF th\u1EF1c chi\u1EBFn", "Gi\u1EA3i m\xE3 h\u1EA1t c\xE0 ph\xEA Vi\u1EC7t"],
          hook_library: ["T\u1EA1i sao c\xF9ng m\u1ED9t lo\u1EA1i h\u1EA1t nh\u01B0ng pha \u1EDF nh\xE0 l\u1EA1i chua g\u1EAFt?"],
          adjustments_needed: ["Chuy\u1EC3n CTA t\u1EEB L\u01B0u video sang \u0110\u0103ng k\xFD k\xEAnh & Xem video d\xE0i li\xEAn quan"]
        },
        plan30: Array.from({ length: 12 }, (_, i) => ({
          day: i + 1,
          idea: `Chuy\u1EC3n \u0111\u1ED5i sang YouTube Shorts Ng\xE0y ${i + 1}: K\u1EF9 thu\u1EADt \u1EE7 phin chu\u1EA9n`,
          format_id: "youtube_shorts_60s",
          source_win_id: `win_${i % 3 + 1}`
        })),
        audience_bridge: "Gi\u1EDBi thi\u1EC7u b\u1EA3n ph\xE2n t\xEDch chi ti\u1EBFt tr\xEAn k\xEAnh YouTube \u1EDF ph\u1EA7n m\xF4 t\u1EA3 h\u1EE3p l\u1EC7.",
        changes_table: [
          {
            kept: "Th\xF4ng \u0111i\u1EC7p c\u1ED1t l\xF5i 92\xB0C v\xE0 \u1EE7 30 gi\xE2y",
            changed: "\u0110\u1ED5i CTA v\xE0 c\u1EA5u tr\xFAc t\u1EEB kh\xF3a chu\u1EA9n SEO YouTube Shorts",
            reason: "T\u1ED1i \u01B0u cho b\u1ED9 m\xE1y t\xECm ki\u1EBFm v\xE0 \u0111\u1EC1 xu\u1EA5t c\u1EE7a YouTube"
          }
        ],
        hypothesis: "N\u1ED9i dung h\u01B0\u1EDBng d\u1EABn c\xF3 con s\u1ED1 c\u1EE5 th\u1EC3 s\u1EBD \u0111\u1EA1t t\u1EF7 l\u1EC7 xem h\u1EBFt tr\xEAn 75% \u1EDF YouTube Shorts.",
        missing_profile_info: []
      },
      assumptions: [],
      verify_next: [],
      sources: []
    })
  ];
  const winningItems = [
    {
      id: "win_1",
      ownerId: channel.ownerId,
      channelId: channel.id,
      hook: "\u0110\u1EEBng \u0111\u1ED5 n\u01B0\u1EDBc s\xF4i 100 \u0111\u1ED9 tr\u1EF1c ti\u1EBFp v\xE0o phin!",
      summary: "So s\xE1nh tr\u1EF1c ti\u1EBFp 2 ly c\xE0 ph\xEA pha \u1EDF 100\xB0C v\xE0 92\xB0C",
      whyItWorked: "H\xECnh \u1EA3nh c\u1EADn c\u1EA3nh r\xF5 n\xE9t, gi\u1EA3i quy\u1EBFt \u0111\xFAng n\u1ED7i \u0111au ng\u01B0\u1EDDi m\u1EDBi",
      metricsNote: "180.000 l\u01B0\u1EE3t xem \xB7 6.5% t\u1EF7 l\u1EC7 l\u01B0u",
      createdAt: "2026-11-01T08:00:00.000Z"
    },
    {
      id: "win_2",
      ownerId: channel.ownerId,
      channelId: channel.id,
      hook: "20g c\xE0 ph\xEA c\u1EA7n ch\xEDnh x\xE1c bao nhi\xEAu ml n\u01B0\u1EDBc?",
      summary: "C\xF4ng th\u1EE9c 1:4 d\u1EC5 nh\u1EDB cho m\u1ECDi lo\u1EA1i phin truy\u1EC1n th\u1ED1ng",
      whyItWorked: "Con s\u1ED1 ng\u1EAFn g\u1ECDn, d\u1EC5 ch\u1EE5p m\xE0n h\xECnh l\u01B0u l\u1EA1i",
      metricsNote: "145.000 l\u01B0\u1EE3t xem \xB7 5.8% t\u1EF7 l\u1EC7 l\u01B0u",
      createdAt: "2026-11-04T08:00:00.000Z"
    },
    {
      id: "win_3",
      ownerId: channel.ownerId,
      channelId: channel.id,
      hook: "Phin c\xE0 ph\xEA m\xE3i kh\xF4ng nh\u1ECF gi\u1ECDt? Ki\u1EC3m tra ngay n\u1EAFp g\xE0i!",
      summary: "C\xE1ch xoay nh\u1EB9 n\u1EAFp g\xE0i 1/4 v\xF2ng \u0111\u1EC3 d\xF2ng ch\u1EA3y \u0111\u1EC1u \u0111\u1EB7n",
      whyItWorked: "M\u1EB9o th\u1EF1c t\u1EBF x\u1EED l\xFD s\u1EF1 c\u1ED1 t\u1EE9c th\xEC trong 15 gi\xE2y",
      metricsNote: "210.000 l\u01B0\u1EE3t xem \xB7 7.1% t\u1EF7 l\u1EC7 l\u01B0u",
      createdAt: "2026-11-07T08:00:00.000Z"
    },
    {
      id: "win_4",
      ownerId: channel.ownerId,
      channelId: channel.id,
      hook: "\u0110\u1EEBng \u0111\u1EC3 t\xFAi c\xE0 ph\xEA trong t\u1EE7 l\u1EA1nh n\u1EBFu ch\u01B0a \u0111\xF3ng k\xEDn van 1 chi\u1EC1u!",
      summary: "H\u01B0\u1EDBng d\u1EABn d\xF9ng h\u0169 k\xEDn kh\xED tr\xE1nh \u1EA9m v\xE0 m\xF9i th\u1EF1c ph\u1EA9m",
      whyItWorked: "Ph\xE1 v\u1EE1 l\u1EA7m t\u01B0\u1EDFng ph\u1ED5 bi\u1EBFn v\u1EC1 vi\u1EC7c c\u1EA5t c\xE0 ph\xEA trong t\u1EE7 l\u1EA1nh",
      metricsNote: "260.000 l\u01B0\u1EE3t xem \xB7 8.0% t\u1EF7 l\u1EC7 l\u01B0u",
      createdAt: "2026-11-09T08:00:00.000Z"
    }
  ];
  const metricEntries = [
    {
      id: "metric_prev_week",
      ownerId: channel.ownerId,
      channelId: channel.id,
      date: "2026-11-01",
      period: "7 ng\xE0y (Tu\u1EA7n 1)",
      values: { views_3s: "52%", saves: "4.1%", shares: "1.2%" },
      notes: "Tu\u1EA7n \u0111\u1EA7u th\u1EED nghi\u1EC7m \u0111\u1ECBnh d\u1EA1ng video d\u1ECDc 45 gi\xE2y",
      createdAt: "2026-11-01T10:00:00.000Z"
    },
    {
      id: "metric_curr_week",
      ownerId: channel.ownerId,
      channelId: channel.id,
      date: "2026-11-08",
      period: "7 ng\xE0y (Tu\u1EA7n 2)",
      values: { views_3s: "71%", saves: "6.2%", shares: "2.4%" },
      notes: "\xC1p d\u1EE5ng hook c\u1EADn c\u1EA3nh 3 gi\xE2y \u0111\u1EA7u v\xE0 ch\u1EEF ti\u1EBFng Vi\u1EC7t v\xF9ng an to\xE0n",
      createdAt: "2026-11-08T10:00:00.000Z"
    }
  ];
  return { channel, item, approvedOutputs, winningItems, metricEntries };
}
var ORDERED_12_STEPS = [
  { agentId: "research", shortLabelVi: "1. Research", phase: "A" },
  { agentId: "strategy", shortLabelVi: "2. Strategy", phase: "A" },
  { agentId: "planner", shortLabelVi: "3. Planner (30d)", phase: "A" },
  { agentId: "script", shortLabelVi: "4. Script", phase: "B" },
  { agentId: "packaging", shortLabelVi: "5. Packaging", phase: "B" },
  { agentId: "production", shortLabelVi: "6. Production", phase: "B" },
  { agentId: "image_gen", shortLabelVi: "6a. Image", phase: "B" },
  { agentId: "video_gen", shortLabelVi: "6b. Video/Audio", phase: "B" },
  { agentId: "qa", shortLabelVi: "7a. QA", phase: "B" },
  { agentId: "post_publisher", shortLabelVi: "7b. Publisher", phase: "B" },
  { agentId: "analytics", shortLabelVi: "8. Analytics", phase: "C" },
  { agentId: "adapter", shortLabelVi: "9. Adapter", phase: "D" }
];
async function runThreeAgentsVerificationSuite(params) {
  const mode = params?.mode === "live_api" ? "live_api" : "mock";
  const sourceMode = params?.sourceMode === "selected_channel" ? "selected_channel" : "sandbox_12_steps";
  const suiteStart = Date.now();
  const scenarios = [];
  const sample = createSampleChannelAndOutputs();
  const { channel, item, approvedOutputs, winningItems, metricEntries } = sample;
  const platformProfile = getPresetPlatformProfiles(channel.ownerId).find((p) => p.id === "tiktok") || getPresetPlatformProfiles(channel.ownerId)[0];
  const youtubeProfile = getPresetPlatformProfiles(channel.ownerId).find((p) => p.id === "youtube") || getPresetPlatformProfiles(channel.ownerId)[0];
  const runScenario = async (meta, fn) => {
    const t0 = Date.now();
    try {
      const out = await fn();
      scenarios.push({
        ...meta,
        actualSummaryVi: out.actualSummaryVi,
        passed: out.passed,
        durationMs: Math.max(1, Date.now() - t0),
        estimatedCostUsd: out.costUsd || 0
      });
    } catch (err) {
      scenarios.push({
        ...meta,
        actualSummaryVi: `Ngo\u1EA1i l\u1EC7: ${err instanceof Error ? err.message : String(err)}`,
        passed: false,
        durationMs: Math.max(1, Date.now() - t0),
        estimatedCostUsd: 0
      });
    }
  };
  const groupALabel = "Nh\xF3m A \xB7 Giai \u0111o\u1EA1n A: Nghi\xEAn c\u1EE9u, Chi\u1EBFn l\u01B0\u1EE3c & L\u1ECBch 30 Ng\xE0y";
  await runScenario(
    {
      id: "T-A1",
      group: "A",
      groupLabelVi: groupALabel,
      titleVi: "Kh\u1EDFi t\u1EA1o H\u1ED3 s\u01A1 K\xEAnh & Ch\u1EBF \u0111\u1ED9 Nh\xE1p H\u1ED3 s\u01A1 N\u1EC1n t\u1EA3ng (platform_profile_draft)",
      inputSummaryVi: "Ch\u1EA1y buildAgentContextXml \u1EDF ch\u1EBF \u0111\u1ED9 platform_profile_draft v\xE0 ki\u1EC3m tra l\u01B0\u1EE3c \u0111\u1ED3 JSON",
      expectedSummaryVi: "XML ch\u1EC9 ch\u1EE9a <security_notice>, <platform_profile>, <task>; x\xE1c th\u1EF1c \u0111\u1EE7 5 tr\u01B0\u1EDDng n\u1EC1n t\u1EA3ng"
    },
    () => {
      const draftCtx = buildAgentContextXml({
        agentId: "research",
        mode: "platform_profile_draft",
        platformProfile,
        approvedOutputs: [],
        notes: "C\u1EADp nh\u1EADt th\xF4ng s\u1ED1 \u0111\u1ECBnh d\u1EA1ng video ng\u1EAFn"
      });
      const sampleDraftJson = JSON.stringify({
        core: { summary: "H\u1ED3 s\u01A1 n\u1EC1n t\u1EA3ng TikTok chu\u1EA9n h\xF3a" },
        platform: {
          channelTypes: platformProfile.channelTypes,
          formats: platformProfile.formats,
          distribution: platformProfile.distribution,
          hookGuidelines: platformProfile.hookGuidelines,
          keyMetrics: platformProfile.keyMetrics
        },
        assumptions: [],
        verify_next: [],
        sources: []
      });
      const validated = parseAndValidateAgentJson(
        sampleDraftJson,
        "research",
        "platform_profile_draft"
      );
      const ok = !draftCtx.exceedsLimit && draftCtx.contextXml.includes("<platform_profile>") && !draftCtx.contextXml.includes("<approved_context>") && validated.valid;
      return {
        passed: ok,
        actualSummaryVi: `XML Draft=${draftCtx.charCount} k\xFD t\u1EF1 \xB7 Schema Draft=${validated.valid}`
      };
    }
  );
  await runScenario(
    {
      id: "T-A2",
      group: "A",
      groupLabelVi: groupALabel,
      titleVi: "B\u01B0\u1EDBc 1 (research): Nghi\xEAn c\u1EE9u Ng\xE1ch, \u0110\u1ED1i th\u1EE7 & 20 G\xF3c Ti\u1EBFp c\u1EADn N\u1ED9i dung",
      inputSummaryVi: "\u0110\xF3ng g\xF3i ng\u1EEF c\u1EA3nh <channel_profile> + <platform_profile> v\xE0 x\xE1c th\u1EF1c JSON Research Agent",
      expectedSummaryVi: "H\u1EE3p l\u1EC7 100% v\u1EDBi niche_summary, audience_pain_points, 20 content_angles, competitors"
    },
    () => {
      const built = buildAgentContextXml({
        agentId: "research",
        channel,
        platformProfile,
        approvedOutputs: []
      });
      const researchOut = approvedOutputs.find((o) => o.agentId === "research");
      const validated = parseAndValidateAgentJson(JSON.stringify(researchOut.result), "research");
      const angles = researchOut.result.core.content_angles;
      const ok = !built.exceedsLimit && built.contextXml.includes(channel.profile.niche) && validated.valid && Array.isArray(angles) && angles.length === 20;
      return {
        passed: ok,
        actualSummaryVi: `XML=${built.charCount} k\xFD t\u1EF1 \xB7 20 g\xF3c n\u1ED9i dung=${angles.length} \xB7 Schema=${validated.valid}`
      };
    }
  );
  await runScenario(
    {
      id: "T-A3",
      group: "A",
      groupLabelVi: groupALabel,
      titleVi: "B\u01B0\u1EDBc 2 (strategy): Chi\u1EBFu Ng\u1EEF c\u1EA3nh t\u1EEB Research, Tr\u1EE5 c\u1ED9t 100% & L\u1ED9 tr\xECnh 30-60-90 Ng\xE0y",
      inputSummaryVi: "Ch\u1EA1y buildAgentContextXml cho strategy k\u1EBF th\u1EEBa research v\xE0 ki\u1EC3m tra t\u1EF7 l\u1EC7 tr\u1EE5 c\u1ED9t",
      expectedSummaryVi: "Chi\u1EBFu \u0111\xFAng niche_summary/content_angles/competitors; t\u1ED5ng t\u1EF7 l\u1EC7 3 tr\u1EE5 c\u1ED9t = 100%"
    },
    () => {
      const built = buildAgentContextXml({
        agentId: "strategy",
        channel,
        platformProfile,
        approvedOutputs
      });
      const strategyOut = approvedOutputs.find((o) => o.agentId === "strategy");
      const validated = parseAndValidateAgentJson(JSON.stringify(strategyOut.result), "strategy");
      const pillars = strategyOut.result.core.pillars;
      const sumRatio = pillars.reduce((acc, p) => acc + Number(p.ratio || 0), 0);
      const ok = !built.exceedsLimit && built.contextXml.includes("niche_summary") && validated.valid && sumRatio === 100;
      return {
        passed: ok,
        actualSummaryVi: `XML=${built.charCount} k\xFD t\u1EF1 \xB7 T\u1ED5ng t\u1EF7 l\u1EC7 ${pillars.length} tr\u1EE5 c\u1ED9t=${sumRatio}% \xB7 Schema=${validated.valid}`
      };
    }
  );
  await runScenario(
    {
      id: "T-A4",
      group: "A",
      groupLabelVi: groupALabel,
      titleVi: "B\u01B0\u1EDBc 3 (planner): L\u1EADp K\u1EBF ho\u1EA1ch 30 Ng\xE0y & Tr\xEDch xu\u1EA5t 30 M\u1EE5c l\u1ECBch (CalendarItem)",
      inputSummaryVi: "Ch\u1EA1y extractCalendarItemsFromPlannerOutput t\u1EEB k\u1EBFt qu\u1EA3 Planner Agent \u0111\xE3 duy\u1EC7t",
      expectedSummaryVi: "Tr\xEDch xu\u1EA5t \u0111\u1EE7 30 m\u1EE5c l\u1ECBch (Ng\xE0y 1..30) v\u1EDBi m\u1EE5c ti\xEAu chu\u1EA9n (ti\u1EBFp c\u1EADn | gi\u1EEF ch\xE2n | chuy\u1EC3n \u0111\u1ED5i)"
    },
    () => {
      const plannerOut = approvedOutputs.find((o) => o.agentId === "planner");
      const validated = parseAndValidateAgentJson(JSON.stringify(plannerOut.result), "planner");
      const extracted = extractCalendarItemsFromPlannerOutput({
        plannerOutput: plannerOut,
        ownerId: channel.ownerId,
        channelId: channel.id,
        defaultFormatId: "short_video_60s"
      });
      const validGoals = extracted.every(
        (it) => ["ti\u1EBFp c\u1EADn", "gi\u1EEF ch\xE2n", "chuy\u1EC3n \u0111\u1ED5i"].includes(it.goal)
      );
      const ok = validated.valid && extracted.length === 30 && validGoals;
      return {
        passed: ok,
        actualSummaryVi: `\u0110\xE3 tr\xEDch xu\u1EA5t ${extracted.length}/30 ng\xE0y l\u1ECBch \xB7 Chu\u1EA9n h\xF3a m\u1EE5c ti\xEAu=${validGoals}`
      };
    }
  );
  await runScenario(
    {
      id: "T-A5",
      group: "A",
      groupLabelVi: groupALabel,
      titleVi: "\u0110\u1ED3ng b\u1ED9 L\u1ECBch 30 Ng\xE0y (reconcileCalendarItemsWithPlannerOutput) & B\u1EA3o to\xE0n Ti\u1EBFn \u0111\u1ED9",
      inputSummaryVi: '\u0110\u1ED3ng b\u1ED9 Planner m\u1EDBi khi Ng\xE0y 1 \u0111ang \u1EDF tr\u1EA1ng th\xE1i "ready" v\xE0 c\xF3 b\u1EA3n ghi tr\xF9ng ID c\u0169',
      expectedSummaryVi: 'Gi\u1EEF nguy\xEAn tr\u1EA1ng th\xE1i "ready" c\u1EE7a Ng\xE0y 1, c\u1EADp nh\u1EADt 29 ng\xE0y c\xF2n l\u1EA1i v\xE0 x\xF3a ID tr\xF9ng'
    },
    () => {
      const plannerOut = approvedOutputs.find((o) => o.agentId === "planner");
      const existing = [
        {
          ...item,
          id: `item_${channel.id}_d1`,
          day: 1,
          status: "ready"
        },
        {
          ...item,
          id: `item_${channel.id}_d1_legacy_dup`,
          day: 1,
          status: "idea"
        }
      ];
      const reconciled = reconcileCalendarItemsWithPlannerOutput({
        existingItems: existing,
        plannerOutput: plannerOut,
        ownerId: channel.ownerId,
        channelId: channel.id,
        defaultFormatId: "short_video_60s"
      });
      const day1 = reconciled.items.find((i) => i.day === 1);
      const ok = reconciled.items.length === 30 && day1?.status === "ready" && reconciled.duplicateIdsToDelete.includes(`item_${channel.id}_d1_legacy_dup`);
      return {
        passed: ok,
        actualSummaryVi: `L\u1ECBch sau \u0111\u1ED3ng b\u1ED9=${reconciled.items.length} m\u1EE5c \xB7 Ng\xE0y 1 gi\u1EEF nguy\xEAn "${day1?.status}" \xB7 X\xF3a ${reconciled.duplicateIdsToDelete.length} b\u1EA3n tr\xF9ng`
      };
    }
  );
  await runScenario(
    {
      id: "T-A6",
      group: "A",
      groupLabelVi: groupALabel,
      titleVi: "Ph\xE1t hi\u1EC7n Xung \u0111\u1ED9t Tr\xF9ng Ch\u1EE7 \u0111\u1EC1 & S\xE1t L\u1ECBch Xu\u1EA5t b\u1EA3n (detectCalendarItemConflicts)",
      inputSummaryVi: "Hai m\u1EE5c l\u1ECBch c\xF3 c\xF9ng ch\u1EE7 \u0111\u1EC1 v\xE0 th\u1EDDi \u0111i\u1EC3m xu\u1EA5t b\u1EA3n c\xE1ch nhau 3 gi\u1EDD (< 12 gi\u1EDD)",
      expectedSummaryVi: "C\u1EA3nh b\xE1o ch\xEDnh x\xE1c c\u1EA3 duplicate_topic l\u1EABn close_publish_time tr\xEAn b\u1EA3n \u0111\u1ED3 xung \u0111\u1ED9t"
    },
    () => {
      const conflictItems = [
        {
          ...item,
          id: "item_c1",
          day: 1,
          topic: "3 sai l\u1EA7m khi\u1EBFn ly c\xE0 ph\xEA phin b\u1ECB chua g\u1EAFt",
          publishedAt: "2026-11-10T08:00:00.000Z"
        },
        {
          ...item,
          id: "item_c2",
          day: 2,
          topic: "3 sai l\u1EA7m khi\u1EBFn ly c\xE0 ph\xEA phin b\u1ECB chua g\u1EAFt",
          publishedAt: "2026-11-10T11:00:00.000Z"
        }
      ];
      const warnings = detectCalendarItemConflicts(conflictItems);
      const w1 = warnings.get("item_c1");
      const ok = Boolean(w1 && w1.hasDuplicateTopic && w1.hasClosePublishTime);
      return {
        passed: ok,
        actualSummaryVi: `C\u1EA3nh b\xE1o ph\xE1t hi\u1EC7n: "${w1?.summaryLabel}" (${w1?.reasons.length} l\xFD do)`
      };
    }
  );
  const groupBLabel = "Nh\xF3m B \xB7 Giai \u0111o\u1EA1n B1: K\u1ECBch b\u1EA3n (4), \u0110\xF3ng g\xF3i (5) & S\u1EA3n xu\u1EA5t (6)";
  await runScenario(
    {
      id: "T-B1",
      group: "B",
      groupLabelVi: groupBLabel,
      titleVi: "B\u01B0\u1EDBc 4 (script): N\xE9n Ng\u1EEF c\u1EA3nh M\u1EE5c l\u1ECBch Ng\xE0y 1 + Gi\u1EDBi h\u1EA1n Top 3 Th\u01B0 vi\u1EC7n Th\u1EAFng",
      inputSummaryVi: "Truy\u1EC1n 4 m\u1EE5c WinningItem + Strategy \u0111\xE3 duy\u1EC7t + M\u1EE5c l\u1ECBch Ng\xE0y 1 v\xE0o buildAgentContextXml",
      expectedSummaryVi: "Ch\u1EC9 gi\u1EEF \u0111\xFAng 3 m\u1EE5c WinningItem m\u1EDBi nh\u1EA5t (win_4, win_3, win_2) v\xE0 n\u1EA1p m\u1EE5c l\u1ECBch v\xE0o <task>"
    },
    () => {
      const built = buildAgentContextXml({
        agentId: "script",
        channel,
        platformProfile,
        approvedOutputs,
        itemId: item.id,
        calendarItem: item,
        winningItems
      });
      const hasNewest3 = built.contextXml.includes("H\u0169 k\xEDn kh\xED") || built.contextXml.includes("t\u1EE7 l\u1EA1nh");
      const droppedOldest = !built.contextXml.includes("180.000 l\u01B0\u1EE3t xem");
      const ok = !built.exceedsLimit && built.contextXml.includes(item.topic) && hasNewest3 && droppedOldest;
      return {
        passed: ok,
        actualSummaryVi: `XML Script=${built.charCount} k\xFD t\u1EF1 \xB7 Gi\u1EEF Top 3 WinningItem m\u1EDBi nh\u1EA5t (lo\u1EA1i b\u1EA3n c\u0169 nh\u1EA5t)`
      };
    }
  );
  await runScenario(
    {
      id: "T-B2",
      group: "B",
      groupLabelVi: groupBLabel,
      titleVi: "B\u01B0\u1EDBc 4 (script): X\xE1c th\u1EF1c C\u1EA5u tr\xFAc K\u1ECBch b\u1EA3n 5 Ph\u1EA7n, 3 Hooks & voiceover_clean",
      inputSummaryVi: "Ki\u1EC3m tra k\u1EBFt qu\u1EA3 JSON c\u1EE7a 4. Script Agent b\u1EB1ng parseAndValidateAgentJson",
      expectedSummaryVi: "\u0110\u1EA7y \u0111\u1EE7 key_message, story_beats, 3 hooks, script (hook/problem/main/climax/cta), voiceover_clean"
    },
    () => {
      const out4 = approvedOutputs.find((o) => o.agentId === "script");
      const validated = parseAndValidateAgentJson(JSON.stringify(out4.result), "script");
      const plat = out4.result.platform;
      const hooks = plat.hooks;
      const scriptObj = plat.script;
      const ok = validated.valid && Array.isArray(hooks) && hooks.length === 3 && Boolean(scriptObj?.hook && scriptObj?.climax && scriptObj?.cta && plat.voiceover_clean);
      return {
        passed: ok,
        actualSummaryVi: `Schema Script=${validated.valid} \xB7 Hooks=${hooks.length} \xB7 5 ph\u1EA7n k\u1ECBch b\u1EA3n + voiceover_clean \u0111\u1EA7y \u0111\u1EE7`
      };
    }
  );
  await runScenario(
    {
      id: "T-B3",
      group: "B",
      groupLabelVi: groupBLabel,
      titleVi: "B\u01B0\u1EDBc 5 (packaging): Chi\u1EBFu Ng\u1EEF c\u1EA3nh Tinh g\u1ECDn t\u1EEB Script & Strategy",
      inputSummaryVi: "Ch\u1EA1y buildAgentContextXml cho packaging v\u1EDBi Context Projection b\u1EADt m\u1EB7c \u0111\u1ECBnh",
      expectedSummaryVi: "Ch\u1EC9 chi\u1EBFu key_message, script, hooks, tone_guide, positioning; b\u1ECF assumptions/sources"
    },
    () => {
      const built = buildAgentContextXml({
        agentId: "packaging",
        channel,
        platformProfile,
        approvedOutputs,
        itemId: item.id,
        calendarItem: item
      });
      const ok = !built.exceedsLimit && built.contextXml.includes("key_message") && built.contextXml.includes("tone_guide") && !built.contextXml.includes("sca.coffee");
      return {
        passed: ok,
        actualSummaryVi: `XML Packaging=${built.charCount} k\xFD t\u1EF1 (\u0111\xE3 l\u01B0\u1EE3c b\u1ECF tr\u01B0\u1EDDng th\u1EEBa c\u1EE7a b\u01B0\u1EDBc tr\u01B0\u1EDBc)`
      };
    }
  );
  await runScenario(
    {
      id: "T-B4",
      group: "B",
      groupLabelVi: groupBLabel,
      titleVi: "B\u01B0\u1EDBc 5 (packaging): X\xE1c th\u1EF1c 5 Ph\u01B0\u01A1ng \xE1n Caption, Cover Text & C\xE2u h\u1ECFi Th\u1EA3o lu\u1EADn",
      inputSummaryVi: "Ki\u1EC3m tra k\u1EBFt qu\u1EA3 JSON c\u1EE7a 5. Packaging Agent b\u1EB1ng parseAndValidateAgentJson",
      expectedSummaryVi: "\u0110\u1EA7y \u0111\u1EE7 5 caption_options, cover_text, hashtags_or_keywords, discussion_question"
    },
    () => {
      const out5 = approvedOutputs.find((o) => o.agentId === "packaging");
      const validated = parseAndValidateAgentJson(JSON.stringify(out5.result), "packaging");
      const captions = out5.result.platform.caption_options;
      const ok = validated.valid && Array.isArray(captions) && captions.length === 5;
      return {
        passed: ok,
        actualSummaryVi: `Schema Packaging=${validated.valid} \xB7 S\u1ED1 ph\u01B0\u01A1ng \xE1n Caption=${captions.length}/5`
      };
    }
  );
  await runScenario(
    {
      id: "T-B5",
      group: "B",
      groupLabelVi: groupBLabel,
      titleVi: "B\u01B0\u1EDBc 6 (production): Chi\u1EBFu Ng\u1EEF c\u1EA3nh t\u1EEB Script, Packaging & Ngu\u1ED3n l\u1EF1c K\xEAnh",
      inputSummaryVi: "Ch\u1EA1y buildAgentContextXml cho production tr\xEAn m\u1EE5c l\u1ECBch Ng\xE0y 1",
      expectedSummaryVi: "Ch\u1EE9a script, on_screen_captions (t\u1EEB B\u01B0\u1EDBc 4), cover_text (t\u1EEB B\u01B0\u1EDBc 5) v\xE0 resources c\u1EE7a k\xEAnh"
    },
    () => {
      const built = buildAgentContextXml({
        agentId: "production",
        channel,
        platformProfile,
        approvedOutputs,
        itemId: item.id,
        calendarItem: item
      });
      const ok = !built.exceedsLimit && built.contextXml.includes("on_screen_captions") && built.contextXml.includes("cover_text");
      return {
        passed: ok,
        actualSummaryVi: `XML Production=${built.charCount} k\xFD t\u1EF1 \xB7 \u0110\u1EE7 d\u1EEF li\u1EC7u k\u1ECBch b\u1EA3n & ch\u1EEF \u1EA3nh b\xECa`
      };
    }
  );
  await runScenario(
    {
      id: "T-B6",
      group: "B",
      groupLabelVi: groupBLabel,
      titleVi: "B\u01B0\u1EDBc 6 (production): X\xE1c th\u1EF1c Danh s\xE1ch C\u1EA3nh quay (shot_list), C\xF4ng c\u1EE5 & Batch Plan",
      inputSummaryVi: "Ki\u1EC3m tra k\u1EBFt qu\u1EA3 JSON c\u1EE7a 6. Production Agent b\u1EB1ng parseAndValidateAgentJson",
      expectedSummaryVi: "H\u1EE3p l\u1EC7 100% v\u1EDBi shot_list, on_screen_text, aspect_ratio_and_length, music_notes, tools, checklist, batch_plan"
    },
    () => {
      const out6 = approvedOutputs.find((o) => o.agentId === "production");
      const validated = parseAndValidateAgentJson(JSON.stringify(out6.result), "production");
      const shots = out6.result.platform.shot_list;
      const ok = validated.valid && Array.isArray(shots) && shots.length >= 2;
      return {
        passed: ok,
        actualSummaryVi: `Schema Production=${validated.valid} \xB7 S\u1ED1 c\u1EA3nh quay trong shot_list=${shots.length}`
      };
    }
  );
  const groupCLabel = "Nh\xF3m C \xB7 Giai \u0111o\u1EA1n B2: 6a. Image, 6b. Video/Audio & Studio Canvas";
  await runScenario(
    {
      id: "T-C1",
      group: "C",
      groupLabelVi: groupCLabel,
      titleVi: "B\u01B0\u1EDBc 6a (image_gen): N\xE9n Ng\u1EEF c\u1EA3nh t\u1EEB 4 b\u01B0\u1EDBc tr\u01B0\u1EDBc & X\xE1c th\u1EF1c L\u01B0\u1EE3c \u0111\u1ED3 Storyboard",
      inputSummaryVi: mode === "live_api" ? "G\u1ECDi Gemini API th\u1EADt cho 6a. Image Generator Agent v\xE0 ki\u1EC3m tra JSON" : "Ch\u1EA1y buildAgentContextXml v\xE0 parseAndValidateAgentJson cho 6a. Image Generator Agent",
      expectedSummaryVi: "XML ch\u1EE9a shot_list + cover_text; JSON h\u1EE3p l\u1EC7 v\u1EDBi visual_style_guide, cover_image, scene_images"
    },
    async () => {
      const built = buildAgentContextXml({
        agentId: "image_gen",
        channel,
        platformProfile,
        approvedOutputs,
        itemId: item.id,
        calendarItem: item,
        notes: "\u01AFu ti\xEAn \xE1nh s\xE1ng bu\u1ED5i s\xE1ng t\u1EF1 nhi\xEAn"
      });
      const schema6a = getAgentResponseSchema("image_gen");
      if (mode === "live_api") {
        const apiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || "").trim();
        if (!apiKey) {
          return {
            passed: false,
            actualSummaryVi: "Ch\u01B0a c\u1EA5u h\xECnh GEMINI_API_KEY tr\xEAn m\xE1y ch\u1EE7 \u0111\u1EC3 ch\u1EA1y Live API."
          };
        }
        const ai = new GoogleGenAI({ apiKey });
        const resp = await ai.models.generateContent({
          model: MODEL_FLASH,
          contents: built.contextXml,
          config: {
            systemInstruction: DEFAULT_AGENTS_CONFIG.image_gen.systemInstruction,
            responseMimeType: "application/json",
            responseSchema: schema6a
          }
        });
        const parsed = parseAndValidateAgentJson(resp.text || "", "image_gen");
        return {
          passed: !built.exceedsLimit && parsed.valid,
          actualSummaryVi: parsed.valid ? `Live API (${MODEL_FLASH}) 6a th\xE0nh c\xF4ng \xB7 XML=${built.charCount} k\xFD t\u1EF1` : `L\u1ED7i Live API: ${parsed.error}`,
          costUsd: 12e-4
        };
      }
      const out6a = approvedOutputs.find((o) => o.agentId === "image_gen");
      const validated = parseAndValidateAgentJson(JSON.stringify(out6a.result), "image_gen");
      const ok = !built.exceedsLimit && built.contextXml.includes("shot_list") && validated.valid && Boolean(schema6a);
      return {
        passed: ok,
        actualSummaryVi: `XML 6a=${built.charCount} k\xFD t\u1EF1 \xB7 Schema Storyboard=${validated.valid}`
      };
    }
  );
  await runScenario(
    {
      id: "T-C2",
      group: "C",
      groupLabelVi: groupCLabel,
      titleVi: "T\u1EF1 \u0111\u1ED9ng G\u1EAFn H\u1EADu t\u1ED1 C\u1EA5m Ch\u1EEF L\u1ED7i Font & \xC1nh x\u1EA1 B\u1ED9 C\xF4ng c\u1EE5 Google AI Pro (Prompt Pack)",
      inputSummaryVi: "Ch\u1EA1y ensureNoTextPromptSuffix v\xE0 buildPromptPack t\u1EEB k\u1EBFt qu\u1EA3 6a & 6b",
      expectedSummaryVi: 'M\u1ECDi prompt c\xF3 "no text, no typography"; Cover->gemini_web, \u1EA2nh->google_whisk, Video->google_flow'
    },
    () => {
      const suffixed = ensureNoTextPromptSuffix(
        "Vertical shot of Vietnamese phin coffee on wooden table"
      );
      const out6a = approvedOutputs.find((o) => o.agentId === "image_gen").result;
      const out6b = approvedOutputs.find((o) => o.agentId === "video_gen").result;
      const pack = buildPromptPack({
        imageGenResult: out6a,
        videoGenResult: out6b,
        defaultAspectRatio: "9:16"
      });
      const cover = pack.items.find((i) => i.slotKey === "cover_image");
      const scene1Img = pack.items.find((i) => i.slotKey === "scene_1_image");
      const scene1Vid = pack.items.find((i) => i.slotKey === "scene_1_video");
      const ok = suffixed.includes("no text") && suffixed.includes("no typography") && cover?.recommendedTool === "gemini_web" && scene1Img?.recommendedTool === "google_whisk" && scene1Vid?.recommendedTool === "google_flow";
      return {
        passed: ok,
        actualSummaryVi: `\u0110\xE3 t\u1EA1o ${pack.items.length} m\u1EE5c Prompt Pack & ${pack.slots.length} Media Slots (${pack.aspectRatio}) chu\u1EA9n Google AI Pro`
      };
    }
  );
  await runScenario(
    {
      id: "T-C3",
      group: "C",
      groupLabelVi: groupCLabel,
      titleVi: "Studio Canvas Ti\u1EBFng Vi\u1EC7t: V\xF9ng An To\xE0n (SAFE_ZONES 9:16) & Ng\u1EAFt d\xF2ng Be Vietnam Pro",
      inputSummaryVi: 'Ki\u1EC3m tra SAFE_ZONES["9:16"] v\xE0 ng\u1EAFt d\xF2ng chu\u1ED7i "\u0110\u1EEANG \u0110\u1ED4 N\u01AF\u1EDAC S\xD4I 100\xB0C V\xC0O PHIN C\xC0 PH\xCA KHI\u1EBEN V\u1ECA CHUA G\u1EAET"',
      expectedSummaryVi: "Ch\u1EEBa \u0111\u1EC9nh 250px, \u0111\xE1y 420px, ph\u1EA3i 140px; ng\u1EAFt th\xE0nh nhi\u1EC1u d\xF2ng nguy\xEAn t\u1EEB, gi\u1EEF nguy\xEAn d\u1EA5u"
    },
    () => {
      const z916 = SAFE_ZONES["9:16"];
      const sampleText = "\u0110\u1EEANG \u0110\u1ED4 N\u01AF\u1EDAC S\xD4I 100\xB0C V\xC0O PHIN C\xC0 PH\xCA KHI\u1EBEN V\u1ECA CHUA G\u1EAET";
      const lines = wrapVietnameseText(sampleText, 260);
      const ok = z916.width === 1080 && z916.height === 1920 && z916.safeTopPx === 250 && z916.safeBottomPx === 420 && lines.length >= 2 && lines.join(" ") === sampleText;
      return {
        passed: ok,
        actualSummaryVi: `SafeZone 9:16 (Top=${z916.safeTopPx}px, Bottom=${z916.safeBottomPx}px) \xB7 Ng\u1EAFt ${lines.length} d\xF2ng chu\u1EA9n d\u1EA5u`
      };
    }
  );
  await runScenario(
    {
      id: "T-C4",
      group: "C",
      groupLabelVi: groupCLabel,
      titleVi: "Studio Canvas \u0110a tr\xECnh duy\u1EC7t: 3-Pass Separable Box Blur (blurred_pad) & Center Crop",
      inputSummaryVi: "C\u1EAFt t\xE2m \u1EA3nh 1920x1080 v\u1EC1 1080x1920 v\xE0 ch\u1EA1y l\xE0m m\u1EDD 3-pass tr\xEAn m\u1EA3ng RGBA 32x32",
      expectedSummaryVi: "Center Crop l\u1EA5y \u0111\xFAng t\xE2m (sx=656, sWidth=608); Box Blur l\xE0m m\u01B0\u1EE3t bi\xEAn \u0111\u1ED9 m\xE0u tr\xEAn m\u1ECDi tr\xECnh duy\u1EC7t"
    },
    () => {
      const crop = computeCenterCropRect({
        sourceWidth: 1920,
        sourceHeight: 1080,
        targetWidth: 1080,
        targetHeight: 1920
      });
      const raw = new Uint8ClampedArray(32 * 32 * 4);
      for (let i = 0; i < raw.length; i += 4) {
        raw[i] = i % 256;
        raw[i + 1] = 120;
        raw[i + 2] = 60;
        raw[i + 3] = 255;
      }
      const blurred = applySeparableBoxBlur3Pass(raw, 32, 32, 4);
      const ok = crop.sWidth === 608 && crop.sx === 656 && blurred.length === raw.length;
      return {
        passed: ok,
        actualSummaryVi: `Crop(sx=${crop.sx}, sWidth=${crop.sWidth}) \xB7 3-Pass Blurred RGBA=${blurred.length} bytes`
      };
    }
  );
  await runScenario(
    {
      id: "T-C5",
      group: "C",
      groupLabelVi: groupCLabel,
      titleVi: "B\u01B0\u1EDBc 6b (video_gen): K\u1EBF th\u1EEBa scene_images t\u1EEB 6a & X\xE1c th\u1EF1c L\u01B0\u1EE3c \u0111\u1ED3 \u0110\u1EA1o di\u1EC5n Video/Audio",
      inputSummaryVi: "Ch\u1EA1y buildAgentContextXml v\xE0 parseAndValidateAgentJson cho 6b. Video & Audio Producer",
      expectedSummaryVi: "Ng\u1EEF c\u1EA3nh 6b nh\u1EADn scene_images t\u1EEB 6a; JSON h\u1EE3p l\u1EC7 v\u1EDBi voiceover, background_music, scene_clips"
    },
    () => {
      const built = buildAgentContextXml({
        agentId: "video_gen",
        channel,
        platformProfile,
        approvedOutputs,
        itemId: item.id,
        calendarItem: item
      });
      const out6b = approvedOutputs.find((o) => o.agentId === "video_gen");
      const validated = parseAndValidateAgentJson(JSON.stringify(out6b.result), "video_gen");
      const ok = !built.exceedsLimit && built.contextXml.includes("scene_images") && validated.valid;
      return {
        passed: ok,
        actualSummaryVi: `XML 6b=${built.charCount} k\xFD t\u1EF1 (c\xF3 scene_images t\u1EEB 6a) \xB7 Schema 6b=${validated.valid}`
      };
    }
  );
  await runScenario(
    {
      id: "T-C6",
      group: "C",
      groupLabelVi: groupCLabel,
      titleVi: "Ti\u1EC1n x\u1EED l\xFD Gi\u1ECDng \u0111\u1ECDc Ti\u1EBFng Vi\u1EC7t: L\xE0m s\u1EA1ch K\u1ECBch b\u1EA3n (sanitizeScriptForTts) & Chia \u0111o\u1EA1n",
      inputSummaryVi: 'L\xE0m s\u1EA1ch "[C\u1EA3nh 1] Gi\u1EA3m 85% v\u1ECB chua ch\u1EC9 v\u1EDBi $5. {Nh\u1EA1c}" v\xE0 t\xE1ch v\u0103n b\u1EA3n 3 c\xE2u (~290 k\xFD t\u1EF1)',
      expectedSummaryVi: 'B\u1ECF ngo\u1EB7c \u0111\u1EA1o di\u1EC5n, \u0111\u1ED5i "85 ph\u1EA7n tr\u0103m", "5 \u0111\xF4 la" v\xE0 chia th\xE0nh 3 c\xE2u nguy\xEAn v\u1EB9n (<= 130 k\xFD t\u1EF1/\u0111o\u1EA1n)'
    },
    () => {
      const cleaned = sanitizeScriptForTts(
        "[C\u1EA3nh 1: C\u1EADn c\u1EA3nh] Gi\u1EA3m 85% v\u1ECB chua g\u1EAFt ch\u1EC9 v\u1EDBi $5 d\u1EE5ng c\u1EE5. {Nh\u1EA1c n\u1EC1n nh\u1EB9}"
      );
      const longText = "B\u01B0\u1EDBc \u0111\u1EA7u ti\xEAn c\u1EF1c k\u1EF3 quan tr\u1ECDng l\xE0 tr\xE1ng n\xF3ng phin nh\xF4m b\u1EB1ng n\u01B0\u1EDBc s\xF4i \u0111\u1EC3 \u1ED5n \u0111\u1ECBnh nhi\u1EC7t \u0111\u1ED9 chi\u1EBFt xu\u1EA5t. B\u01B0\u1EDBc th\u1EE9 hai l\xE0 cho \u0111\xFAng hai m\u01B0\u01A1i gam b\u1ED9t c\xE0 ph\xEA rang m\u1ED9c nguy\xEAn ch\u1EA5t v\xE0o phin r\u1ED3i l\u1EAFc nh\u1EB9. B\u01B0\u1EDBc cu\u1ED1i c\xF9ng l\xE0 r\xF3t hai m\u01B0\u01A1i milil\xEDt n\u01B0\u1EDBc ch\xEDn m\u01B0\u01A1i hai \u0111\u1ED9 \u0111\u1EC3 \u1EE7 c\xE0 ph\xEA trong ba m\u01B0\u01A1i gi\xE2y.";
      const chunks = chunkTextForTts(longText, 130);
      const ok = !cleaned.includes("[") && cleaned.includes("85 ph\u1EA7n tr\u0103m") && cleaned.includes("5 \u0111\xF4 la") && chunks.length === 3 && chunks.every((c) => c.length <= 130);
      return {
        passed: ok,
        actualSummaryVi: `Cleaned="${cleaned}" \xB7 Chia th\xE0nh ${chunks.length} \u0111o\u1EA1n c\xE2u nguy\xEAn v\u1EB9n`
      };
    }
  );
  await runScenario(
    {
      id: "T-C7",
      group: "C",
      groupLabelVi: groupCLabel,
      titleVi: "X\u1EED l\xFD \xC2m thanh PCM/WAV 24kHz: \u0110\xF3ng g\xF3i Header, \u0110o Th\u1EDDi l\u01B0\u1EE3ng & N\u1ED1i Nhi\u1EC1u \u0110o\u1EA1n (+200ms ngh\u1EC9)",
      inputSummaryVi: "Hai \u0111o\u1EA1n PCM 24kHz 16-bit mono d\xE0i 1.50s n\u1ED1i qua concatenateGeminiWavBuffers(pauseMs=200)",
      expectedSummaryVi: "\u0110o ch\xEDnh x\xE1c 1.50s m\u1ED7i \u0111o\u1EA1n v\xE0 t\u1ED5ng th\u1EDDi l\u01B0\u1EE3ng WAV sau khi n\u1ED1i = 3.20s"
    },
    () => {
      const bytesFor1p5Sec = 24e3 * 2 * 1.5;
      const pcm = new Uint8Array(bytesFor1p5Sec);
      const header = buildWavHeader({ dataByteLength: pcm.byteLength, sampleRate: 24e3 });
      const wavChunk = new Uint8Array(44 + pcm.byteLength);
      wavChunk.set(header, 0);
      wavChunk.set(pcm, 44);
      const singleMeta = measureWavDurationFromBytes(wavChunk);
      const merged = concatenateGeminiWavBuffers([wavChunk, wavChunk], 200);
      const ok = singleMeta.valid && singleMeta.durationSec === 1.5 && Math.abs(merged.durationSec - 3.2) <= 0.02;
      return {
        passed: ok,
        actualSummaryVi: `\u0110\u01A1n l\u1EBB=${singleMeta.durationSec}s \xB7 Sau khi n\u1ED1i 2 \u0111o\u1EA1n (+200ms ngh\u1EC9)=${merged.durationSec}s`
      };
    }
  );
  await runScenario(
    {
      id: "T-C8",
      group: "C",
      groupLabelVi: groupCLabel,
      titleVi: "\u0110\u1ED3ng b\u1ED9 Multi-Track Timeline: Voiceover-as-Master-Clock, Ph\u1EE5 \u0111\u1EC1 .SRT & Manifest v3",
      inputSummaryVi: "2 c\u1EA3nh (5s + 7s = 12s) \u0111\u1ED3ng b\u1ED9 theo Voiceover th\u1EF1c t\u1EBF 15.0s v\xE0 \u0111\xF3ng g\xF3i assembly_manifest.json",
      expectedSummaryVi: "Co gi\xE3n th\xE0nh 6.25s + 8.75s = 15.00s, xu\u1EA5t .SRT chu\u1EA9n UTF-8 v\xE0 Manifest v3 (Ducking=0.18)"
    },
    () => {
      const srt = buildSrtFromSceneTimings({
        scenes: [
          { scene: 1, durationSec: 5, captionVi: "L\u1ED7i 1: \u0110\u1ED5 n\u01B0\u1EDBc s\xF4i 100\xB0C tr\u1EF1c ti\u1EBFp" },
          { scene: 2, durationSec: 7, captionVi: "C\xE1ch kh\u1EAFc ph\u1EE5c: H\u1EA1 nhi\u1EC7t xu\u1ED1ng 92\xB0C" }
        ],
        masterVoiceoverDurationSec: 15
      });
      const manifest = buildAssemblyManifestJson({
        channelId: channel.id,
        itemId: item.id,
        topic: item.topic,
        productionMode: "manual_all",
        aspectRatio: "9:16",
        segments: srt.segments,
        assets: [],
        autoDuckingMusicGain: 0.18
      });
      const ok = formatSrtTimestamp(15) === "00:00:15,000" && srt.totalDurationSec === 15 && srt.srtContent.includes("--> 00:00:15,000") && manifest.schemaVersion === 3 && manifest.autoDuckingMusicGain === 0.18;
      return {
        passed: ok,
        actualSummaryVi: `SRT=${srt.totalDurationSec}s (${srt.segments[0].durationSec}s + ${srt.segments[1].durationSec}s) \xB7 Manifest v${manifest.schemaVersion} (Ducking=${manifest.autoDuckingMusicGain})`
      };
    }
  );
  const groupDLabel = "Nh\xF3m D \xB7 Giai \u0111o\u1EA1n B3: 7a. QA Ki\u1EC3m duy\u1EC7t & 7b. Post Publisher";
  await runScenario(
    {
      id: "T-D1",
      group: "D",
      groupLabelVi: groupDLabel,
      titleVi: "B\u01B0\u1EDBc 7a (qa): \u0110\xF3ng g\xF3i Tr\u1ECDn b\u1ED9 review_package (Script + Packaging + Production + 6a + 6b)",
      inputSummaryVi: "Ch\u1EA1y buildAgentContextXml cho qa sau khi \u0111\xE3 duy\u1EC7t c\xE1c b\u01B0\u1EDBc 4, 5, 6, 6a, 6b",
      expectedSummaryVi: "Th\u1EBB <task> c\u1EE7a QA t\u1EF1 \u0111\u1ED9ng gom \u0111\u1EE7 c\u1EA3 5 th\xE0nh ph\u1EA7n v\xE0o review_package \u0111\u1EC3 ki\u1EC3m duy\u1EC7t t\u1ED5ng th\u1EC3"
    },
    () => {
      const built = buildAgentContextXml({
        agentId: "qa",
        channel,
        platformProfile,
        approvedOutputs,
        itemId: item.id,
        calendarItem: item
      });
      const ok = !built.exceedsLimit && built.contextXml.includes("review_package") && built.contextXml.includes("image_gen") && built.contextXml.includes("video_gen");
      return {
        passed: ok,
        actualSummaryVi: `XML QA=${built.charCount} k\xFD t\u1EF1 \xB7 \u0110\xE3 gom \u0111\u1EE7 5 b\u01B0\u1EDBc (4, 5, 6, 6a, 6b) v\xE0o review_package`
      };
    }
  );
  await runScenario(
    {
      id: "T-D2",
      group: "D",
      groupLabelVi: groupDLabel,
      titleVi: "B\u01B0\u1EDBc 7a (qa): Ch\u1EA5m \u0111i\u1EC3m 5 Ti\xEAu ch\xED, Quy t\u1EAFc \u0110\u1EA1t (total >= 7.0) & Ch\u1EC9 \u0111\u1ECBnh agent_to_redo",
      inputSummaryVi: "X\xE1c th\u1EF1c k\u1EBFt qu\u1EA3 JSON c\u1EE7a 7a. QA Agent b\u1EB1ng parseAndValidateAgentJson",
      expectedSummaryVi: "\u0110\u1EA7y \u0111\u1EE7 5 \u0111i\u1EC3m th\xE0nh ph\u1EA7n (positioning, appeal, honesty, originality, policy), pass=true, agent_to_redo"
    },
    () => {
      const outQa = approvedOutputs.find((o) => o.agentId === "qa");
      const validated = parseAndValidateAgentJson(JSON.stringify(outQa.result), "qa");
      const plat = outQa.result.platform;
      const scores = plat.scores;
      const ok = validated.valid && plat.pass === true && Number(plat.total) >= 7 && scores.positioning >= 5 && scores.policy >= 5;
      return {
        passed: ok,
        actualSummaryVi: `Schema QA=${validated.valid} \xB7 \u0110i\u1EC3m trung b\xECnh=${plat.total}/10 (pass=${plat.pass})`
      };
    }
  );
  await runScenario(
    {
      id: "T-D3",
      group: "D",
      groupLabelVi: groupDLabel,
      titleVi: "B\u01B0\u1EDBc 7b (post_publisher): K\u1EBF th\u1EEBa Ng\u1EEF c\u1EA3nh t\u1EEB Script, Packaging & K\u1EBFt qu\u1EA3 Ki\u1EC3m duy\u1EC7t QA",
      inputSummaryVi: "Ch\u1EA1y buildAgentContextXml v\xE0 parseAndValidateAgentJson cho 7b. Post Publisher Agent",
      expectedSummaryVi: "Ng\u1EEF c\u1EA3nh ch\u1EE9a k\u1EBFt qu\u1EA3 pass/scores c\u1EE7a QA; JSON h\u1EE3p l\u1EC7 v\u1EDBi final_caption, hashtags, first_comment"
    },
    () => {
      const built = buildAgentContextXml({
        agentId: "post_publisher",
        channel,
        platformProfile,
        approvedOutputs,
        itemId: item.id,
        calendarItem: item
      });
      const out7b = approvedOutputs.find((o) => o.agentId === "post_publisher");
      const validated = parseAndValidateAgentJson(JSON.stringify(out7b.result), "post_publisher");
      const ok = !built.exceedsLimit && built.contextXml.includes("qa") && built.contextXml.includes("caption_options") && validated.valid;
      return {
        passed: ok,
        actualSummaryVi: `XML 7b=${built.charCount} k\xFD t\u1EF1 (c\xF3 QA + Packaging) \xB7 Schema 7b=${validated.valid}`
      };
    }
  );
  await runScenario(
    {
      id: "T-D4",
      group: "D",
      groupLabelVi: groupDLabel,
      titleVi: "B\u01B0\u1EDBc 7b (post_publisher): H\u1EADu x\u1EED l\xFD \u0110\u1EBFm K\xFD t\u1EF1 Chu\u1EA9n Unicode & Chu\u1EA9n h\xF3a Hashtag",
      inputSummaryVi: "Ch\u1EA1y enrichPostPublisherResult cho b\xE0i \u0111\u0103ng ti\u1EBFng Vi\u1EC7t c\xF3 d\u1EA5u + 4 hashtag tr\xEAn TikTok",
      expectedSummaryVi: "\u0110\u1EBFm ch\xEDnh x\xE1c t\u1ED5ng k\xFD t\u1EF1 Unicode, t\u1EF1 g\u1EAFn d\u1EA5u #, ki\u1EC3m tra within_limit=true (<= 4.000 k\xFD t\u1EF1)"
    },
    () => {
      const out7b = approvedOutputs.find((o) => o.agentId === "post_publisher").result;
      const enriched = enrichPostPublisherResult({
        result: out7b,
        platformIdOrName: "tiktok"
      });
      const charCount = enriched.platform.character_count;
      const ok = Boolean(charCount) && charCount.within_limit === true && charCount.hashtag_count === 4 && Number(charCount.total_with_hashtags_chars) > 50;
      return {
        passed: ok,
        actualSummaryVi: `K\xFD t\u1EF1 Unicode=${charCount.total_with_hashtags_chars}/${charCount.platform_max_chars} \xB7 Hashtags=${charCount.hashtag_count} (within_limit=true)`
      };
    }
  );
  await runScenario(
    {
      id: "T-D5",
      group: "D",
      groupLabelVi: groupDLabel,
      titleVi: "B\u01B0\u1EDBc 7b (post_publisher): T\u1EF1 \u0111\u1ED9ng \u0110\xEDnh k\xE8m Danh m\u1EE5c Minh b\u1EA1ch AI (Policy 2026.11-v2.3)",
      inputSummaryVi: "Ki\u1EC3m tra ai_disclosure_checklist tr\xEAn TikTok, YouTube v\xE0 Facebook",
      expectedSummaryVi: '\u0110\xEDnh k\xE8m \u0111\xFAng policy_version="2026.11-v2.3" v\xE0 danh s\xE1ch m\u1EE5c khai b\xE1o nh\xE3n AI c\u1EE7a t\u1EEBng n\u1EC1n t\u1EA3ng'
    },
    () => {
      const out7b = approvedOutputs.find((o) => o.agentId === "post_publisher").result;
      const tk = enrichPostPublisherResult({ result: out7b, platformIdOrName: "tiktok" });
      const yt = enrichPostPublisherResult({ result: out7b, platformIdOrName: "youtube" });
      const fb = enrichPostPublisherResult({ result: out7b, platformIdOrName: "facebook" });
      const tkList = tk.platform.ai_disclosure_checklist;
      const ytList = yt.platform.ai_disclosure_checklist;
      const fbList = fb.platform.ai_disclosure_checklist;
      const ok = tkList?.policy_version === "2026.11-v2.3" && ytList?.policy_version === "2026.11-v2.3" && fbList?.policy_version === "2026.11-v2.3" && Array.isArray(tkList.items) && tkList.items.length > 0;
      return {
        passed: ok,
        actualSummaryVi: `Policy ${tkList?.policy_version} \xB7 TikTok(${tkList?.items?.length}) \xB7 YouTube(${ytList?.items?.length}) \xB7 Facebook(${fbList?.items?.length})`
      };
    }
  );
  const groupELabel = "Nh\xF3m E \xB7 Giai \u0111o\u1EA1n C & D: Th\u01B0 vi\u1EC7n Th\u1EAFng, 8. Analytics & 9. Adapter";
  await runScenario(
    {
      id: "T-E1",
      group: "E",
      groupLabelVi: groupELabel,
      titleVi: "Th\u01B0 vi\u1EC7n N\u1ED9i dung Th\u1EAFng (WinningItem): T\u1EF1 \u0111\u1ED9ng Ch\u1ECDn Top 3 M\u1EDBi nh\u1EA5t v\xE0o Ng\u1EEF c\u1EA3nh",
      inputSummaryVi: "\u0110\u01B0a 4 m\u1EE5c WinningItem (ng\xE0y 01, 04, 07, 09/11) v\xE0o ng\u1EEF c\u1EA3nh Analytics v\xE0 Adapter",
      expectedSummaryVi: "Ch\u1EC9 gi\u1EEF \u0111\xFAng 3 m\u1EE5c m\u1EDBi nh\u1EA5t (win_4, win_3, win_2), lo\u1EA1i b\u1ECF win_1 c\u0169 nh\u1EA5t \u0111\u1EC3 ti\u1EBFt ki\u1EC7m token"
    },
    () => {
      const built = buildAgentContextXml({
        agentId: "analytics",
        channel,
        platformProfile,
        approvedOutputs,
        winningItems,
        metricEntries
      });
      const hasWin4 = built.contextXml.includes("260.000 l\u01B0\u1EE3t xem");
      const hasWin3 = built.contextXml.includes("210.000 l\u01B0\u1EE3t xem");
      const hasWin2 = built.contextXml.includes("145.000 l\u01B0\u1EE3t xem");
      const droppedWin1 = !built.contextXml.includes("180.000 l\u01B0\u1EE3t xem");
      const ok = hasWin4 && hasWin3 && hasWin2 && droppedWin1;
      return {
        passed: ok,
        actualSummaryVi: `\u0110\xE3 ch\u1ECDn \u0111\xFAng 3/4 m\u1EE5c WinningItem m\u1EDBi nh\u1EA5t (win_4, win_3, win_2)`
      };
    }
  );
  await runScenario(
    {
      id: "T-E2",
      group: "E",
      groupLabelVi: groupELabel,
      titleVi: "B\u01B0\u1EDBc 8 (analytics): Ph\xE2n t\xE1ch T\u1EF1 \u0111\u1ED9ng S\u1ED1 li\u1EC7u K\u1EF3 Hi\u1EC7n t\u1EA1i vs. K\u1EF3 Tr\u01B0\u1EDBc",
      inputSummaryVi: "Truy\u1EC1n 2 b\u1EA3n ghi MetricEntry (Tu\u1EA7n 1: 01/11 v\xE0 Tu\u1EA7n 2: 08/11) v\xE0o buildAgentContextXml",
      expectedSummaryVi: "T\u1EF1 \u0111\u1ED9ng g\xE1n Tu\u1EA7n 2 v\xE0o current_period_metrics v\xE0 Tu\u1EA7n 1 v\xE0o previous_period_metrics"
    },
    () => {
      const built = buildAgentContextXml({
        agentId: "analytics",
        channel,
        platformProfile,
        approvedOutputs,
        metricEntries
      });
      const ok = !built.exceedsLimit && built.contextXml.includes("current_period_metrics") && built.contextXml.includes("previous_period_metrics") && built.contextXml.includes("71%") && built.contextXml.includes("52%");
      return {
        passed: ok,
        actualSummaryVi: `XML Analytics=${built.charCount} k\xFD t\u1EF1 \xB7 \u0110\xE3 t\xE1ch current (71%) & previous (52%)`
      };
    }
  );
  await runScenario(
    {
      id: "T-E3",
      group: "E",
      groupLabelVi: groupELabel,
      titleVi: "B\u01B0\u1EDBc 8 (analytics): Ch\u1EA9n \u0111o\xE1n \u0110i\u1EC3m ngh\u1EBDn (bottleneck), Top 3 Th\u1EED nghi\u1EC7m & M\u1EDF r\u1ED9ng",
      inputSummaryVi: "X\xE1c th\u1EF1c k\u1EBFt qu\u1EA3 JSON c\u1EE7a 8. Analytics Agent b\u1EB1ng parseAndValidateAgentJson",
      expectedSummaryVi: "\u0110\u1EA7y \u0111\u1EE7 winning_patterns, diagnosis, bottleneck, metric_findings, top3_changes, scale_readiness"
    },
    () => {
      const out8 = approvedOutputs.find((o) => o.agentId === "analytics");
      const validated = parseAndValidateAgentJson(JSON.stringify(out8.result), "analytics");
      const plat = out8.result.platform;
      const top3 = plat.top3_changes;
      const scale = plat.scale_readiness;
      const ok = validated.valid && Array.isArray(top3) && top3.length === 3 && scale?.ready === true;
      return {
        passed: ok,
        actualSummaryVi: `Schema Analytics=${validated.valid} \xB7 Top3Changes=${top3.length} \xB7 ScaleReady=${scale?.ready}`
      };
    }
  );
  await runScenario(
    {
      id: "T-E4",
      group: "E",
      groupLabelVi: groupELabel,
      titleVi: "B\u01B0\u1EDBc 9 (adapter \xB7 Ch\u1EBF \u0111\u1ED9 REPURPOSE): Chuy\u1EC3n \u0111\u1ED5i 1 N\u1ED9i dung sang N\u1EC1n t\u1EA3ng \u0110\xEDch",
      inputSummaryVi: "Ch\u1EA1y buildAgentContextXml cho adapter (mode=REPURPOSE) t\u1EEB TikTok sang YouTube",
      expectedSummaryVi: "\u0110\xF3ng g\xF3i c\u1EA3 <platform_profile> (TikTok) v\xE0 <target_platform_profile> (YouTube) + strategy/script/packaging"
    },
    () => {
      const built = buildAgentContextXml({
        agentId: "adapter",
        mode: "REPURPOSE",
        channel,
        platformProfile,
        targetPlatformProfile: youtubeProfile,
        approvedOutputs,
        itemId: item.id,
        calendarItem: item
      });
      const out9 = approvedOutputs.find((o) => o.agentId === "adapter");
      const validated = parseAndValidateAgentJson(JSON.stringify(out9.result), "adapter");
      const ok = !built.exceedsLimit && built.contextXml.includes("<target_platform_profile>") && built.contextXml.includes(youtubeProfile.name) && validated.valid;
      return {
        passed: ok,
        actualSummaryVi: `XML Adapter REPURPOSE=${built.charCount} k\xFD t\u1EF1 (TikTok -> ${youtubeProfile.name}) \xB7 Schema=${validated.valid}`
      };
    }
  );
  await runScenario(
    {
      id: "T-E5",
      group: "E",
      groupLabelVi: groupELabel,
      titleVi: "B\u01B0\u1EDBc 9 (adapter \xB7 Ch\u1EBF \u0111\u1ED9 MIGRATE): M\u1EDF r\u1ED9ng K\xEAnh Con & K\u1EBF th\u1EEBa L\u1EDBp L\xF5i (inherited=true)",
      inputSummaryVi: "Ki\u1EC3m tra k\u1EBFt qu\u1EA3 MIGRATE (handoff_package, plan30) v\xE0 t\xEDnh mi\u1EC5n nhi\u1EC5m Stale c\u1EE7a b\u1EA3n ghi k\u1EBF th\u1EEBa",
      expectedSummaryVi: "B\u1EA3n ghi c\xF3 inherited=true gi\u1EEF nguy\xEAn tr\u1EA1ng th\xE1i approved khi k\xEAnh con d\xF9ng platformId kh\xE1c k\xEAnh g\u1ED1c"
    },
    () => {
      const out9 = approvedOutputs.find((o) => o.agentId === "adapter");
      const plat = out9.result.platform;
      const plan30 = plat.plan30;
      const inheritedResearch = {
        ...approvedOutputs.find((o) => o.agentId === "research"),
        inherited: true,
        platformIdAtCreation: "tiktok"
      };
      const statusOnYoutubeChild = computeEffectiveOutputStatus({
        output: inheritedResearch,
        channelPlatformId: "youtube",
        currentApprovedByAgent: {}
      });
      const ok = Boolean(plat.handoff_package) && Array.isArray(plan30) && plan30.length >= 10 && statusOnYoutubeChild === "approved";
      return {
        passed: ok,
        actualSummaryVi: `Handoff Plan30=${plan30.length} m\u1EE5c \xB7 Tr\u1EA1ng th\xE1i k\u1EBF th\u1EEBa tr\xEAn k\xEAnh con YouTube="${statusOnYoutubeChild}"`
      };
    }
  );
  const groupFLabel = "Nh\xF3m F \xB7 H\u1EA1 t\u1EA7ng: \u0110\u1ED3 th\u1ECB Stale 12 B\u01B0\u1EDBc, 5 Ch\u1EBF \u0111\u1ED9 S\u1EA3n xu\u1EA5t & Ng\xE2n s\xE1ch";
  const isolatedUid = `u_suite_${Date.now()}`;
  const isolatedChId = `ch_suite_${Date.now()}`;
  await runScenario(
    {
      id: "T-F1",
      group: "F",
      groupLabelVi: groupFLabel,
      titleVi: "Lan truy\u1EC1n Tr\u1EA1ng th\xE1i Stale D\xE2y chuy\u1EC1n Xuy\xEAn su\u1ED1t \u0110\u1ED3 th\u1ECB 12 Agent (B\u01B0\u1EDBc 1 -> B\u01B0\u1EDBc 9)",
      inputSummaryVi: "N\xE2ng version c\u1EE7a Research (v1 -> v2) trong khi 11 Agent ph\xEDa sau \u0111ang b\xE1m theo Research v1",
      expectedSummaryVi: "To\xE0n b\u1ED9 11 Agent ph\u1EE5 thu\u1ED9c t\u1EEB Strategy \u0111\u1EBFn Adapter \u0111\u1EC1u t\u1EF1 \u0111\u1ED9ng chuy\u1EC3n sang tr\u1EA1ng th\xE1i stale l\xFAc \u0111\u1ECDc"
    },
    () => {
      const withBasedOn = approvedOutputs.map((o) => ({
        ...o,
        basedOn: computeOutputBasedOnVersions(
          o.agentId,
          o.itemId,
          approvedOutputs.filter((u) => u.id !== o.id)
        )
      }));
      const bumpedResearch = withBasedOn.map(
        (o) => o.agentId === "research" ? { ...o, version: 2 } : o
      );
      const evaluated = applyReadTimeStalenessToOutputs(bumpedResearch, channel.platformId);
      const staleIds = evaluated.filter((o) => o.status === "stale").map((o) => o.agentId);
      const expectedDownstream = [
        "strategy",
        "planner",
        "script",
        "packaging",
        "production",
        "image_gen",
        "video_gen",
        "qa",
        "post_publisher",
        "analytics",
        "adapter"
      ];
      const all11Stale = expectedDownstream.every((id) => staleIds.includes(id));
      return {
        passed: all11Stale && staleIds.length === 11,
        actualSummaryVi: `N\xE2ng Research v2 -> ${staleIds.length}/11 b\u01B0\u1EDBc ph\xEDa sau t\u1EF1 \u0111\u1ED9ng chuy\u1EC3n sang stale`
      };
    }
  );
  await runScenario(
    {
      id: "T-F2",
      group: "F",
      groupLabelVi: groupFLabel,
      titleVi: "\u0110\xF3ng g\xF3i & Tr\xEDch xu\u1EA5t T\xE0i li\u1EC7u T\xF3m t\u1EAFt state/pipeline (buildPipelineStateSummary)",
      inputSummaryVi: "T\u1EA1o t\xE0i li\u1EC7u t\xF3m t\u1EAFt state/pipeline t\u1EEB 12 AgentOutput v\xE0 30 m\u1EE5c l\u1ECBch c\u1EE7a k\xEAnh",
      expectedSummaryVi: "\u0110\xF3ng g\xF3i \u0111\u1EE7 5 b\u01B0\u1EDBc c\u1EA5p k\xEAnh (1, 2, 3, 8, 9) v\xE0 tr\xEDch xu\u1EA5t \u0111\u1EE7 30 m\u1EE5c l\u1ECBch ch\u1EC9 v\u1EDBi 1 l\u1EA7n \u0111\u1ECDc"
    },
    () => {
      const summary = buildPipelineStateSummary({
        ownerId: channel.ownerId,
        channelId: channel.id,
        platformId: channel.platformId,
        outputs: approvedOutputs,
        items: [],
        winningCount: winningItems.length,
        metricsCount: metricEntries.length
      });
      const extractedOuts = extractOutputsFromPipelineStateSummary(summary, channel.platformId);
      const extractedItems = extractItemsFromPipelineStateSummary(summary, channel.ownerId);
      const ok = extractedOuts.length === 5 && extractedItems.length === 30 && summary.calendarCounts.total === 30;
      return {
        passed: ok,
        actualSummaryVi: `state/pipeline ch\u1EE9a ${extractedOuts.length} b\u01B0\u1EDBc c\u1EA5p k\xEAnh & ${extractedItems.length}/30 m\u1EE5c l\u1ECBch`
      };
    }
  );
  await runScenario(
    {
      id: "T-F3",
      group: "F",
      groupLabelVi: groupFLabel,
      titleVi: "H\u1EC7 th\u1ED1ng Khuy\u1EBFn ngh\u1ECB B\u01B0\u1EDBc Ti\u1EBFp theo Theo Lu\u1EADt (computeNextRecommendedStep)",
      inputSummaryVi: "Ki\u1EC3m tra khuy\u1EBFn ngh\u1ECB t\u1EF1 \u0111\u1ED9ng t\u1EEB l\xFAc k\xEAnh ch\u01B0a c\xF3 Research \u0111\u1EBFn khi \u0111\xE3 duy\u1EC7t \u0111\u1EE7 L\u1ECBch 30 ng\xE0y",
      expectedSummaryVi: "\u0110i\u1EC1u h\u01B0\u1EDBng ch\xEDnh x\xE1c sang tab pipeline -> calendar -> analytics m\xE0 kh\xF4ng t\u1ED1n l\u1EC7nh g\u1ECDi AI"
    },
    () => {
      const stepNoResearch = computeNextRecommendedStep({
        channel,
        outputs: [],
        items: [],
        metrics: []
      });
      const plannerItems = extractCalendarItemsFromPlannerOutput({
        plannerOutput: approvedOutputs.find((o) => o.agentId === "planner"),
        ownerId: channel.ownerId,
        channelId: channel.id,
        defaultFormatId: "short_video_60s"
      });
      const stepWithAllApproved = computeNextRecommendedStep({
        channel,
        outputs: approvedOutputs,
        items: plannerItems,
        metrics: []
      });
      const ok = stepNoResearch.targetTab === "pipeline" && stepNoResearch.title.includes("Research") && Boolean(stepWithAllApproved.targetTab);
      return {
        passed: ok,
        actualSummaryVi: `Khi m\u1EDBi t\u1EA1o="${stepNoResearch.title}" (${stepNoResearch.targetTab}) -> Khi \u0111\u1EE7 l\u1ECBch="${stepWithAllApproved.title}"`
      };
    }
  );
  await runScenario(
    {
      id: "T-F4",
      group: "F",
      groupLabelVi: groupFLabel,
      titleVi: "R\xE0o ch\u1EAFn ModeGate cho 5 Ch\u1EBF \u0111\u1ED9 S\u1EA3n xu\u1EA5t (M\u1EB7c \u0111\u1ECBnh manual_all $0 -> controlled_auto)",
      inputSummaryVi: "Ki\u1EC3m tra manual_all (ch\u1EB7n 403), hybrid_minimal_api (m\u1EDF TTS), controlled_auto (nh\xE1p 360p & tr\u1EA7n 2 l\u01B0\u1EE3t s\u1EEDa)",
      expectedSummaryVi: "M\u1EB7c \u0111\u1ECBnh manual_all kh\xF3a Media API; controlled_auto b\u1EAFt bu\u1ED9c 360p tr\u01B0\u1EDBc 720p (422) v\xE0 ch\u1EB7n \u1EDF l\u01B0\u1EE3t th\u1EE9 3"
    },
    async () => {
      const gateManual = await evaluateModeGateServer({
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: "item_1",
        mediaKind: "image"
      });
      await saveChannelBudgetConfigServer(isolatedUid, isolatedChId, {
        productionMode: "hybrid_minimal_api"
      });
      const gateHybridVoice = await evaluateModeGateServer({
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: "item_1",
        mediaKind: "voice",
        requestedTtsModel: "gemini-3.8-flash-tts"
      });
      await saveChannelBudgetConfigServer(isolatedUid, isolatedChId, {
        productionMode: "controlled_auto"
      });
      const first720 = await evaluateModeGateServer({
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: "item_1",
        mediaKind: "video",
        requestedResolution: "720p",
        sceneNumber: 1
      });
      const nowIso = new Date(Date.now() + 50).toISOString();
      await saveMediaJobServer({
        id: `job_360_${Date.now()}`,
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: "item_1",
        outputId: "out_1",
        sceneNumber: 1,
        slotKey: "scene_1_video",
        mediaKind: "video",
        model: "gemini-omni-1.2-flash",
        status: "completed",
        resolution: "360p",
        durationSec: 6,
        reservedUsd: 0,
        actualUsd: 0.139,
        createdAt: nowIso,
        updatedAt: nowIso
      });
      const second720 = await evaluateModeGateServer({
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: "item_1",
        mediaKind: "video",
        requestedResolution: "720p",
        sceneNumber: 1
      });
      await saveMediaJobServer({
        id: `job_720_${Date.now()}`,
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: "item_1",
        outputId: "out_1",
        sceneNumber: 1,
        slotKey: "scene_1_video",
        mediaKind: "video",
        model: "gemini-omni-1.2-flash",
        status: "completed",
        resolution: "720p",
        durationSec: 6,
        reservedUsd: 0,
        actualUsd: 0.417,
        createdAt: new Date(Date.now() + 100).toISOString(),
        updatedAt: new Date(Date.now() + 100).toISOString()
      });
      const thirdAttempt = await evaluateModeGateServer({
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: "item_1",
        mediaKind: "video",
        requestedResolution: "720p",
        sceneNumber: 1
      });
      const ok = DEFAULT_PRODUCTION_MODE === "manual_all" && !gateManual.allowed && gateManual.errorCode === "MANUAL_MODE_ONLY" && gateHybridVoice.allowed && gateHybridVoice.effectiveTtsModel === "gemini-3.8-flash-lite-tts" && !first720.allowed && first720.errorCode === "DRAFT_360P_REQUIRED_FIRST" && second720.allowed && !thirdAttempt.allowed && thirdAttempt.errorCode === "REVISION_LIMIT_EXCEEDED";
      return {
        passed: ok,
        actualSummaryVi: `manual_all=403 \xB7 hybrid=M\u1EDF TTS \xB7 controlled_auto: L\u1EA7n 1=${first720.errorCode}, L\u1EA7n 2=OK, L\u1EA7n 3=${thirdAttempt.errorCode}`
      };
    }
  );
  await runScenario(
    {
      id: "T-F5",
      group: "F",
      groupLabelVi: groupFLabel,
      titleVi: "S\u1ED5 Ng\xE2n s\xE1ch Nguy\xEAn t\u1EED (Reserve -> Settle -> Release), Ch\u1EB7n V\u01B0\u1EE3t Tr\u1EA7n 402 & B\u1EA3ng gi\xE1 2027",
      inputSummaryVi: "\u0110\u1EB7t tr\u1EA7n video $0.50 -> Reserve $0.0336 -> Settle -> Reserve $0.20 -> Release -> Th\u1EED $0.60 & Gi\xE1 2027",
      expectedSummaryVi: "Quy\u1EBFt to\xE1n ch\xEDnh x\xE1c 6 ch\u1EEF s\u1ED1 th\u1EADp ph\xE2n, ch\u1EB7n \u0111\u01A1n $0.60 (single_video) v\xE0 nh\xE2n \u0111\xF4i gi\xE1 TTS t\u1EEB 01/01/2027"
    },
    async () => {
      await saveChannelBudgetConfigServer(isolatedUid, isolatedChId, {
        productionMode: "full_auto",
        singleVideoCapUsd: 0.5,
        monthlyBudgetCapUsd: 5
      });
      const r1 = await reserveBudgetTransactional({
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: "item_budget_test",
        mediaKind: "image",
        estimatedUsd: 0.0336
      });
      const afterSettle = await settleBudgetTransactional({
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: "item_budget_test",
        mediaKind: "image",
        reservedUsd: r1.reservedUsd,
        actualUsd: 0.0336
      });
      const r2 = await reserveBudgetTransactional({
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: "item_budget_test",
        mediaKind: "video",
        estimatedUsd: 0.2
      });
      const afterRelease = await releaseBudgetTransactional({
        ownerId: isolatedUid,
        channelId: isolatedChId,
        reservedUsd: r2.reservedUsd
      });
      const rOverCap = await reserveBudgetTransactional({
        ownerId: isolatedUid,
        channelId: isolatedChId,
        itemId: "item_budget_test",
        mediaKind: "video",
        estimatedUsd: 0.6
      });
      const cost2026 = estimateMediaCallCostUsd({
        mediaKind: "voice",
        model: "gemini-3.8-flash-lite-tts",
        inputChars: 1e3,
        nowIso: "2026-11-10T00:00:00Z"
      });
      const cost2027 = estimateMediaCallCostUsd({
        mediaKind: "voice",
        model: "gemini-3.8-flash-lite-tts",
        inputChars: 1e3,
        nowIso: "2027-01-02T00:00:00Z"
      });
      const ok = r1.allowed && afterSettle.spentUsd === 0.0336 && afterRelease.reservedUsd === 0 && !rOverCap.allowed && rOverCap.exceededScope === "single_video" && !isPost2027PriceHike("2026-11-10T00:00:00Z") && isPost2027PriceHike("2027-01-02T00:00:00Z") && Math.abs(cost2027 - cost2026 * 2) < 1e-5;
      return {
        passed: ok,
        actualSummaryVi: `Spent=$${afterRelease.spentUsd.toFixed(4)} \xB7 V\u01B0\u1EE3t tr\u1EA7n=${rOverCap.exceededScope} \xB7 TTS 2026=$${cost2026.toFixed(5)} -> 2027=$${cost2027.toFixed(5)}`
      };
    }
  );
  await runScenario(
    {
      id: "T-F6",
      group: "F",
      groupLabelVi: groupFLabel,
      titleVi: "\u0110\u1ED3ng b\u1ED9 Google Drive 2TB (Scope drive.file) & X\xE1c th\u1EF1c Phi\xEAn C\u1EE5c b\u1ED9 (local_studio_session)",
      inputSummaryVi: "Ki\u1EC3m tra \u0111\u1EE7 12 Agent, 5 Ch\u1EBF \u0111\u1ED9 S\u1EA3n xu\u1EA5t v\xE0 c\u1EADp nh\u1EADt m\u1ED1c effectiveFrom khi chuy\u1EC3n v\u1EC1 manual_all",
      expectedSummaryVi: "\u0110\u1EE7 12/12 Agent, 5/5 Ch\u1EBF \u0111\u1ED9 s\u1EA3n xu\u1EA5t v\xE0 h\u1ED7 tr\u1EE3 ch\u1EA1y tr\u1EF1c ti\u1EBFp trong Ch\u1EBF \u0111\u1ED9 c\u1EE5c b\u1ED9 kh\xF4ng l\u1ED7i 401"
    },
    async () => {
      const beforeCfg = await getChannelBudgetConfigServer(isolatedUid, isolatedChId);
      await new Promise((r) => setTimeout(r, 5));
      const updatedCfg = await saveChannelBudgetConfigServer(isolatedUid, isolatedChId, {
        productionMode: "manual_all"
      });
      const agentKeys = Object.keys(DEFAULT_AGENTS_CONFIG);
      const modeKeys = Object.keys(PRODUCTION_MODES_CONFIG);
      const ok = agentKeys.length === 13 && agentKeys.includes("video_edit") && modeKeys.length === 5 && updatedCfg.productionMode === "manual_all" && updatedCfg.effectiveFrom !== beforeCfg.effectiveFrom;
      return {
        passed: ok,
        actualSummaryVi: `\u0110\u1EE7 ${agentKeys.length}/13 Agent (g\u1ED3m 6c video_edit) & ${modeKeys.length}/5 Ch\u1EBF \u0111\u1ED9 \xB7 Mode="${updatedCfg.productionMode}"`
      };
    }
  );
  const targetChannel = sourceMode === "selected_channel" && params?.customChannelContext?.channel ? params.customChannelContext.channel : channel;
  const targetOutputs = sourceMode === "selected_channel" && Array.isArray(params?.customChannelContext?.outputs) ? applyReadTimeStalenessToOutputs(
    params.customChannelContext.outputs.filter((o) => o.channelId === targetChannel.id),
    targetChannel.platformId
  ) : approvedOutputs;
  const targetPlatformProfile = getPresetPlatformProfiles(targetChannel.ownerId).find(
    (p) => p.id === targetChannel.platformId
  ) || platformProfile;
  const stepSummaries = ORDERED_12_STEPS.map((meta, idx) => {
    const matching = targetOutputs.filter((o) => o.agentId === meta.agentId).sort((a, b) => b.version - a.version);
    const chosen = matching.find((o) => o.status === "approved") || matching[0];
    const builtCtx = buildAgentContextXml({
      agentId: meta.agentId,
      channel: targetChannel,
      platformProfile: targetPlatformProfile,
      approvedOutputs: targetOutputs.filter((o) => o.status === "approved"),
      itemId: meta.phase === "B" ? item.id : null,
      calendarItem: meta.phase === "B" ? item : void 0,
      winningItems,
      metricEntries
    });
    if (!chosen) {
      return {
        stepIndex: idx + 1,
        agentId: meta.agentId,
        shortLabelVi: meta.shortLabelVi,
        phase: meta.phase,
        status: "missing",
        contextChars: builtCtx.charCount,
        schemaValid: false,
        summaryVi: "Ch\u01B0a c\xF3 k\u1EBFt qu\u1EA3 tr\xEAn k\xEAnh n\xE0y"
      };
    }
    const validation = parseAndValidateAgentJson(JSON.stringify(chosen.result), meta.agentId);
    const stepStatus = chosen.status === "stale" ? "stale" : chosen.status === "approved" && validation.valid ? "passed" : "ready";
    return {
      stepIndex: idx + 1,
      agentId: meta.agentId,
      shortLabelVi: meta.shortLabelVi,
      phase: meta.phase,
      status: stepStatus,
      contextChars: builtCtx.charCount,
      schemaValid: validation.valid,
      summaryVi: stepStatus === "passed" ? `v${chosen.version} \u0110\xE3 duy\u1EC7t \xB7 XML ${builtCtx.charCount} k\xFD t\u1EF1` : stepStatus === "stale" ? `v${chosen.version} L\u1ED7i th\u1EDDi (Stale) \xB7 C\u1EA7n ch\u1EA1y l\u1EA1i` : `v${chosen.version} (${chosen.status})`
    };
  });
  const passedCount = scenarios.filter((s) => s.passed).length;
  const failedCount = scenarios.length - passedCount;
  const totalEstimatedCostUsd = Number(
    scenarios.reduce((sum, s) => sum + s.estimatedCostUsd, 0).toFixed(6)
  );
  return {
    suiteVersion: "2026.11-v2.4-12agents",
    executedAt: (/* @__PURE__ */ new Date()).toISOString(),
    mode,
    sourceMode,
    evaluatedChannelName: targetChannel.name,
    totalCount: scenarios.length,
    passedCount,
    failedCount,
    totalDurationMs: Math.max(1, Date.now() - suiteStart),
    totalEstimatedCostUsd,
    stepSummaries,
    scenarios
  };
}
export {
  createSampleChannelAndOutputs,
  runThreeAgentsVerificationSuite
};
