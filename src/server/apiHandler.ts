import express, { Request, Response, NextFunction } from 'express';
import type { ThinkingLevel } from '@google/genai';
import { createLazyExpressMiddleware, loadGenAiSdk } from './lazyGenAi';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  formatGeminiQuotaErrorMessage,
  parseGeminiQuotaErrorDetails
} from '../utils/geminiQuotaError';
import {
  DEFAULT_AGENTS_CONFIG,
  PLATFORM_PROFILE_DRAFT_INSTRUCTION,
  buildSearchQueriesCapHint,
  getEffectiveAgentConfig
} from '../config/agents.config';
import {
  clearRuntimeModelTierOverrides,
  getConfiguredFlashModel,
  getConfiguredImageModel,
  getConfiguredLiteModel,
  getConfiguredMusicModel,
  getConfiguredProModel,
  getConfiguredTtsModel,
  getEnvConfiguredModels,
  getModelThinkingSpec,
  hasActiveRuntimeModelOverrides,
  lowerThinkingTierByOneStep,
  markModelThinkingUnsupported,
  resolveModelName,
  resolveThinkingParameterForModel,
  setRuntimeModelTierOverrides
} from '../config/models.config';
import {
  OPTIMIZATION_CONSTANTS,
  OptimizationFlags,
  getOptimizationFlags,
  setBaselineMeasurementMode,
  updateOptimizationFlags
} from '../config/optimization.config';
import { DEFAULT_PRICING_CONFIG, PricingConfig } from '../config/pricing.config';
import { sanitizeIncomingDurationPolicy } from '../config/durationPresets';
import {
  APP_VERSION,
  AgentId,
  AgentModelTier,
  AgentOutput,
  AgentResultPayload,
  AgentThinkingTier,
  CalendarItem,
  Channel,
  GeminiModelsDiscoveryResponse,
  GroundingSource,
  PlatformProfile,
  SCHEMA_VERSION,
  ServerErrorLog,
  SystemStatusResponse,
  UsageCallRecord,
  UsageCallResultStatus
} from '../types/domain';
import { getPresetPlatformProfiles } from '../config/defaultPlatforms';
import {
  DEFAULT_AUTOCOMPLETE_PAGE_LIMIT,
  SearchOptionItem,
  buildCalendarItemSearchOptions,
  buildChannelSearchOptions,
  buildPlatformSearchOptions,
  computeSevenDayAgentStats,
  computeSevenDayDailyRunStats,
  createDefaultChannelProfile,
  enrichPostPublisherResult,
  getTodayDateIdVN,
  isLikelyTruncatedJson,
  parseAndValidateAgentJson,
  repairMalformedAgentJson,
  searchAndPaginateOptions
} from '../utils/contextBuilder';
import { getAgentResponseSchema } from './schemas';
import {
  extractGroundingSourcesFromMetadata,
  reconcileAgentGroundingSources,
  resolveGroundingRedirectUrls,
  sanitizeResearchCompetitorUrls
} from '../utils/groundingSources';
import {
  RawGeminiApiModel,
  classifyDiscoveredModels,
  recommendModelTiersFromAvailable
} from '../utils/modelDiscovery';
import {
  MAX_AUTO_SURGICAL_REPAIR_PASSES,
  ProductionAgentStep,
  ProductionLintIssue,
  ProductionQualityAuditMeta,
  attachQualityAuditMetaToResult,
  autoPatchProductionJson,
  buildTargetedSurgicalRepairPrompt,
  extractStyleLockSummaryForRepair,
  lintProductionJson,
  selectSaferRepairResult,
  stripQualityAuditMetaFromResult
} from '../utils/productionJsonQualityLinter';

export interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  isAdmin: boolean;
}

export type TokenVerifierFn = (token: string) => Promise<{
  uid: string;
  email: string;
  emailVerified: boolean;
}>;

export interface GeminiGenerateParams {
  model: string;
  contents: string;
  systemInstruction: string;
  temperature: number;
  search: boolean;
  maxOutputTokens: number;
  agentId: AgentId;
  mode: string;
  attempt: number;
  thinkingTier?: AgentThinkingTier;
  forceDisableThinking?: boolean;
  signal?: AbortSignal;
}

export interface GeminiGenerateResult {
  text: string;
  groundingSources: GroundingSource[];
  promptTokens?: number;
  outputTokens?: number;
  thoughtsTokens?: number;
  cachedTokens?: number;
  searchQueryCount?: number;
  finishReason?: string;
  thinkingParamUsed?: string;
}

export type GeminiGenerateFn = (params: GeminiGenerateParams) => Promise<GeminiGenerateResult>;
export type GeminiModelListerFn = () => Promise<RawGeminiApiModel[]>;

export interface ServerRuntimeConfig {
  dailyRunLimit: number;
  globalDailyRunLimit: number;
  dailyTokenLimit: number;
  dailyTokenLimitEnabled: boolean;
  rateLimitPerMinute: number;
  agentTimeoutMs: number;
  maxInputChars: number;
  maxConcurrentCalls: number;
  maxRetryDelayMs: number;
  allowedEmails: string[];
  adminEmail: string;
  simulateInvalidJson: 'off' | 'once' | 'always';
  simulateTruncatedOutput: 'off' | 'once' | 'always';
  pricingConfig: PricingConfig;
}

export function getFirebaseProjectId(): string {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
      if (parsed.projectId) return String(parsed.projectId);
    }
  } catch {
    // ignore
  }
  return process.env.FIREBASE_PROJECT_ID || 'gen-lang-client-0836084172';
}

export function getFirebaseDatabaseId(): string {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
      if (parsed.firestoreDatabaseId) return String(parsed.firestoreDatabaseId);
    }
  } catch {
    // ignore
  }
  return process.env.FIRESTORE_DATABASE_ID || '(default)';
}

type JoseModule = typeof import('jose');
let joseAndJwksPromise: Promise<{
  jwtVerify: JoseModule['jwtVerify'];
  jwks: ReturnType<JoseModule['createRemoteJWKSet']>;
}> | null = null;

function loadGoogleJwksVerifier() {
  if (!joseAndJwksPromise) {
    joseAndJwksPromise = import('jose')
      .then((jose) => ({
        jwtVerify: jose.jwtVerify,
        jwks: jose.createRemoteJWKSet(
          new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
        )
      }))
      .catch((err) => {
        joseAndJwksPromise = null;
        throw err;
      });
  }
  return joseAndJwksPromise;
}

export function createDefaultTokenVerifier(projectId: string = getFirebaseProjectId()): TokenVerifierFn {
  return async (token: string) => {
    const { jwtVerify, jwks } = await loadGoogleJwksVerifier();
    const { payload } = await jwtVerify(token, jwks, {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId
    });
    const uid = String(payload.sub || payload.user_id || '');
    const email = String(payload.email || '').toLowerCase().trim();
    const emailVerified = Boolean(payload.email_verified);
    if (!uid || !email) {
      throw new Error('Token không chứa uid hoặc email hợp lệ.');
    }
    return { uid, email, emailVerified };
  };
}

export function createDefaultGeminiGenerator(): GeminiGenerateFn {
  return async (params) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      const err = new Error('Chưa cấu hình khóa GEMINI_API_KEY trong Secrets trên server.');
      (err as Error & { code?: string; status?: number }).code = 'MISSING_API_KEY';
      (err as Error & { code?: string; status?: number }).status = 401;
      throw err;
    }

    if (params.signal?.aborted) {
      const abortErr = new Error('Yêu cầu đã bị người dùng hủy.');
      (abortErr as Error & { code?: string }).code = 'ABORTED';
      throw abortErr;
    }

    const { GoogleGenAI, ThinkingLevel: ThinkingLevelEnum } = await loadGenAiSdk();
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        timeout: 55000,
        headers: {
          'User-Agent': 'aistudio-build'
        }
      }
    });

    const flags = getOptimizationFlags();
    const schema = !params.search ? getAgentResponseSchema(params.agentId, params.mode) : undefined;

    const config: Record<string, unknown> = {
      systemInstruction: params.systemInstruction,
      maxOutputTokens: params.maxOutputTokens
    };

    const resolvedThinking = params.forceDisableThinking
      ? { thinkingMode: 'none' as const, thinkingConfig: undefined, thinkingParamLabel: 'none' }
      : resolveThinkingParameterForModel(
          params.model,
          params.thinkingTier || 'low',
          flags.enableThinkingMapping
        );

    const modelSpec = getModelThinkingSpec(params.model);
    if (resolvedThinking.thinkingConfig) {
      if (resolvedThinking.thinkingConfig.thinkingLevel) {
        const lvlKey = resolvedThinking.thinkingConfig.thinkingLevel as keyof typeof ThinkingLevelEnum;
        const enumValue =
          ThinkingLevelEnum[lvlKey] ?? (resolvedThinking.thinkingConfig.thinkingLevel as ThinkingLevel);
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
      config.responseMimeType = 'application/json';
      config.responseSchema = schema;
    } else {
      config.responseMimeType = 'application/json';
    }

    // Luôn gọi đúng model được cấu hình trong env, tuyệt đối không tự động đổi tên sang model khác
    const response = await ai.models.generateContent({
      model: params.model,
      contents: params.contents,
      config
    });

    const candidate = response.candidates?.[0];
    const finishReason = String(candidate?.finishReason || 'STOP');

    if (finishReason === 'SAFETY' || finishReason === 'BLOCKLIST') {
      const safetyErr = new Error('Nội dung bị bộ lọc an toàn của Gemini chặn.');
      (safetyErr as Error & { code?: string }).code = 'SAFETY_BLOCKED';
      throw safetyErr;
    }

    const rawGroundingSources = extractGroundingSourcesFromMetadata(candidate?.groundingMetadata);
    const groundingSources =
      rawGroundingSources.length > 0
        ? await resolveGroundingRedirectUrls(rawGroundingSources, {
            timeoutMs: 2500,
            maxToResolve: 12
          })
        : [];

    const webQueries = candidate?.groundingMetadata?.webSearchQueries;
    const searchQueryCount = Array.isArray(webQueries) ? webQueries.length : 0;

    const usageMeta = (response as unknown as {
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        thoughtsTokenCount?: number;
        cachedContentTokenCount?: number;
      };
    }).usageMetadata;

    const text = response.text || '';
    const promptTokens =
      typeof usageMeta?.promptTokenCount === 'number'
        ? usageMeta.promptTokenCount
        : Math.max(1, Math.ceil((params.contents.length + params.systemInstruction.length) / 4));
    const outputTokens =
      typeof usageMeta?.candidatesTokenCount === 'number'
        ? usageMeta.candidatesTokenCount
        : Math.max(0, Math.ceil(text.length / 4));
    const thoughtsTokens =
      typeof usageMeta?.thoughtsTokenCount === 'number' ? usageMeta.thoughtsTokenCount : 0;
    const cachedTokens =
      typeof usageMeta?.cachedContentTokenCount === 'number'
        ? usageMeta.cachedContentTokenCount
        : 0;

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

export function createDefaultGeminiModelLister(): GeminiModelListerFn {
  return async () => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      const err = new Error('Chưa cấu hình khóa GEMINI_API_KEY trong Secrets trên server.');
      (err as Error & { code?: string; status?: number }).code = 'MISSING_API_KEY';
      (err as Error & { code?: string; status?: number }).status = 401;
      throw err;
    }

    const { GoogleGenAI } = await loadGenAiSdk();
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        timeout: 25000,
        headers: {
          'User-Agent': 'aistudio-build'
        }
      }
    });

    const pager = await ai.models.list({ config: { pageSize: 100 } });
    const rawList: RawGeminiApiModel[] = [];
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

export function createApiRouter(options?: {
  tokenVerifier?: TokenVerifierFn;
  geminiGenerator?: GeminiGenerateFn;
  modelLister?: GeminiModelListerFn;
  initialConfig?: Partial<ServerRuntimeConfig>;
  persistUsageToDisk?: boolean;
}) {
  const router = express.Router();
  const tokenVerifier = options?.tokenVerifier || createDefaultTokenVerifier();
  const geminiGenerator = options?.geminiGenerator || createDefaultGeminiGenerator();
  const modelLister = options?.modelLister || createDefaultGeminiModelLister();
  const persistUsageToDisk = options?.persistUsageToDisk ?? false;

  let cachedRawModels: { fetchedAtMs: number; models: RawGeminiApiModel[] } | null = null;
  let inFlightModelListPromise: Promise<RawGeminiApiModel[]> | null = null;
  const MODEL_DISCOVERY_CACHE_TTL_MS = 15 * 60 * 1000;

  const rawAllowed = process.env.ALLOWED_EMAILS || 'ngoclinhthai8@gmail.com';
  const defaultAllowedEmails = rawAllowed
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  const initialFlags = getOptimizationFlags();

  const runtimeConfig: ServerRuntimeConfig = {
    dailyRunLimit: Number(process.env.DAILY_RUN_LIMIT) || OPTIMIZATION_CONSTANTS.DEFAULT_DAILY_RUN_LIMIT,
    globalDailyRunLimit:
      Number(process.env.GLOBAL_DAILY_RUN_LIMIT) || OPTIMIZATION_CONSTANTS.DEFAULT_GLOBAL_DAILY_RUN_LIMIT,
    dailyTokenLimit: Number(process.env.DAILY_TOKEN_LIMIT) || OPTIMIZATION_CONSTANTS.DEFAULT_DAILY_TOKEN_LIMIT,
    dailyTokenLimitEnabled: initialFlags.enableDailyTokenLimit,
    rateLimitPerMinute: Number(process.env.RATE_LIMIT_PER_MINUTE) || 6,
    agentTimeoutMs: Number(process.env.AGENT_TIMEOUT_MS) || 90000,
    maxInputChars: Number(process.env.MAX_INPUT_CHARS) || OPTIMIZATION_CONSTANTS.MAX_INPUT_CHARS,
    maxConcurrentCalls: OPTIMIZATION_CONSTANTS.MAX_CONCURRENT_CALLS,
    maxRetryDelayMs: OPTIMIZATION_CONSTANTS.MAX_RETRY_DELAY_MS,
    allowedEmails: defaultAllowedEmails.length > 0 ? defaultAllowedEmails : ['ngoclinhthai8@gmail.com'],
    adminEmail: (process.env.ADMIN_EMAIL || 'ngoclinhthai8@gmail.com').trim().toLowerCase(),
    simulateInvalidJson: 'off',
    simulateTruncatedOutput: 'off',
    pricingConfig: { ...DEFAULT_PRICING_CONFIG },
    ...options?.initialConfig
  };

  // Bộ đếm lượt chạy & token theo ngày và theo phút trong bộ nhớ server
  const userDailyCounts = new Map<string, number>(); // key: `${dateId}:${uid}`
  const globalDailyCounts = new Map<string, number>(); // key: `${dateId}`
  const userDailyTokensMap = new Map<string, number>(); // key: `${dateId}:${uid}`
  const userMinuteTimestamps = new Map<string, number[]>(); // key: uid -> timestamps ms

  // Mục 5: Khóa theo (uid, channelId, agentId, itemId) khi đang chạy & sổ theo dõi phiên chạy trên server
  interface ServerAgentRunRecord {
    runId: string;
    uid: string;
    lockKey: string;
    channelId: string;
    agentId: AgentId;
    itemId: string | null;
    mode: string;
    status: 'running' | 'completed' | 'failed' | 'cancelled';
    startedAt: number;
    updatedAt: number;
    completedAt: number | null;
    modelUsed: string;
    result?: AgentResultPayload | null;
    error?: string | null;
    errorType?: string | null;
    retryable?: boolean;
    durationMs?: number;
  }

  const FINISHED_RUN_TTL_MS = 10 * 60 * 1000;
  const MAX_FINISHED_RUNS_PER_USER = 30;
  const MAX_FINISHED_RUNS_GLOBAL = 300;

  const activeStepLocks = new Set<string>(); // key: `${uid}:${channelId}:${agentId}:${itemId || 'channel'}`
  const activeAbortControllers = new Map<string, AbortController>(); // key: lockKey -> AbortController
  const activeRunIdByLockKey = new Map<string, string>(); // key: lockKey -> runId
  const agentRunRegistry = new Map<string, ServerAgentRunRecord>(); // key: runId -> record

  const toPublicRunSnapshot = (rec: ServerAgentRunRecord) => ({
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
    ...(rec.status === 'completed' ? { result: rec.result ?? null } : {}),
    ...(rec.status === 'failed'
      ? {
          error: rec.error ?? null,
          errorType: rec.errorType ?? null,
          retryable: Boolean(rec.retryable ?? true)
        }
      : {}),
    ...(typeof rec.durationMs === 'number' ? { durationMs: rec.durationMs } : {})
  });

  const pruneAgentRunRegistry = (nowMs: number = Date.now()) => {
    const finishedByUser = new Map<string, ServerAgentRunRecord[]>();
    const allFinished: ServerAgentRunRecord[] = [];

    for (const [id, rec] of agentRunRegistry.entries()) {
      if (rec.status === 'running') continue;
      const doneAt = rec.completedAt ?? rec.updatedAt;
      if (rec.status === 'cancelled' || nowMs - doneAt > FINISHED_RUN_TTL_MS) {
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

  // Mục 1: Lưu trữ đo lường usage/{yyyy-mm-dd} (chỉ server ghi, KHÔNG lưu nội dung prompt/output/API key)
  const usageByDate = new Map<string, UsageCallRecord[]>(); // key: dateId -> records
  const serverConsoleLogs: string[] = []; // Lưu bản sao log cấu trúc để kiểm tra O10

  if (persistUsageToDisk) {
    try {
      const usageDir = path.resolve(process.cwd(), 'data', 'usage');
      if (fs.existsSync(usageDir)) {
        const files = fs.readdirSync(usageDir).filter((f) => f.endsWith('.json'));
        for (const file of files) {
          try {
            const raw = fs.readFileSync(path.join(usageDir, file), 'utf-8');
            const parsed = JSON.parse(raw) as { dateId?: string; records?: UsageCallRecord[] };
            const dateId = parsed?.dateId || file.replace(/\.json$/, '');
            const records = Array.isArray(parsed?.records) ? parsed.records : [];
            if (dateId && records.length > 0) {
              usageByDate.set(dateId, records);
              let globalNonReused = 0;
              for (const rec of records) {
                if (rec.resultStatus === 'reused') continue;
                globalNonReused += 1;
                const uidKey = `${dateId}:${rec.uid || 'local'}`;
                userDailyCounts.set(uidKey, (userDailyCounts.get(uidKey) || 0) + 1);
                const tokens =
                  (rec.promptTokens || 0) + (rec.outputTokens || 0) + (rec.thoughtsTokens || 0);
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
            // ignore malformed usage file
          }
        }
      }
    } catch {
      // ignore disk read errors
    }
  }

  // Mục 6: Hàng đợi giới hạn đồng thời tối đa 3 lệnh gọi Gemini toàn server
  let activeConcurrentCalls = 0;
  const concurrencyWaitQueue: Array<() => void> = [];

  // Mục 6: Cầu chì (Circuit Breaker): 5 lệnh liên tiếp lỗi trong 2 phút -> tạm dừng 60 giây
  let consecutiveFailureTimestamps: number[] = [];
  let circuitBreakerOpenUntilMs: number = 0;

  const recentErrors: ServerErrorLog[] = [];
  const degradedSearchUntil = new Map<string, number>(); // model -> timestamp ms

  function isSearchDegraded(modelName: string): boolean {
    const until = degradedSearchUntil.get(modelName);
    return Boolean(until && Date.now() < until);
  }

  function markSearchDegraded(modelName: string) {
    degradedSearchUntil.set(modelName, Date.now() + 30 * 60 * 1000);
  }

  function acquireConcurrencySlot(signal?: AbortSignal): Promise<() => void> {
    const flags = getOptimizationFlags();
    const maxSlots = flags.enableConcurrencyQueue ? runtimeConfig.maxConcurrentCalls : 50;

    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        const err = new Error('Yêu cầu đã bị hủy trong hàng đợi.');
        (err as Error & { code?: string }).code = 'ABORTED';
        reject(err);
        return;
      }

      const tryEnter = () => {
        if (signal?.aborted) {
          const err = new Error('Yêu cầu đã bị hủy trong hàng đợi.');
          (err as Error & { code?: string }).code = 'ABORTED';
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
          const err = new Error('Yêu cầu đã bị hủy trong hàng đợi.');
          (err as Error & { code?: string }).code = 'ABORTED';
          reject(err);
        };
        const queuedFn = () => {
          signal?.removeEventListener('abort', onAbort);
          tryEnter();
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        concurrencyWaitQueue.push(queuedFn);
      }
    });
  }

  function recordCircuitBreakerOutcome(isTransientFailure: boolean) {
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
    if (
      consecutiveFailureTimestamps.length >=
      OPTIMIZATION_CONSTANTS.CIRCUIT_BREAKER_FAILURE_THRESHOLD
    ) {
      circuitBreakerOpenUntilMs = now + OPTIMIZATION_CONSTANTS.CIRCUIT_BREAKER_COOLDOWN_MS;
    }
  }

  function recordUsageCall(params: {
    uid: string;
    agentId: AgentId;
    model: string;
    thinkingParamUsed: string;
    promptTokens: number;
    outputTokens: number;
    thoughtsTokens: number;
    cachedTokens: number;
    searchQueryCount: number;
    latencyMs: number;
    attempts: number;
    finishReason: string;
    resultStatus: UsageCallResultStatus;
  }): UsageCallRecord {
    const now = new Date();
    const dateId = getTodayDateIdVN(now);
    const record: UsageCallRecord = {
      id: `uc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      dateId,
      timestamp: now.toISOString(),
      uid: params.uid,
      agentId: params.agentId,
      model: params.model,
      thinkingParamUsed: params.thinkingParamUsed || 'none',
      promptTokens: Math.max(0, Math.round(params.promptTokens || 0)),
      outputTokens: Math.max(0, Math.round(params.outputTokens || 0)),
      thoughtsTokens: Math.max(0, Math.round(params.thoughtsTokens || 0)),
      cachedTokens: Math.max(0, Math.round(params.cachedTokens || 0)),
      searchQueryCount: Math.max(0, Math.round(params.searchQueryCount || 0)),
      latencyMs: Math.max(0, Math.round(params.latencyMs || 0)),
      attempts: Math.max(0, Math.round(params.attempts || 0)),
      finishReason: params.finishReason || 'STOP',
      resultStatus: params.resultStatus
    };

    const existing = usageByDate.get(dateId) || [];
    existing.push(record);
    usageByDate.set(dateId, existing);

    if (record.resultStatus !== 'reused') {
      const userTokenKey = `${dateId}:${params.uid}`;
      const prevTokens = userDailyTokensMap.get(userTokenKey) || 0;
      const callTotalTokens =
        record.promptTokens + record.outputTokens + record.thoughtsTokens;
      userDailyTokensMap.set(userTokenKey, prevTokens + callTotalTokens);
    }

    if (persistUsageToDisk) {
      try {
        const usageDir = path.resolve(process.cwd(), 'data', 'usage');
        fs.mkdirSync(usageDir, { recursive: true });
        fs.writeFileSync(
          path.join(usageDir, `${dateId}.json`),
          JSON.stringify({ dateId, records: existing }, null, 2),
          'utf-8'
        );
      } catch {
        // ignore disk write errors in read-only environments
      }
    }

    return record;
  }

  function getAllUsageRecords(): UsageCallRecord[] {
    const all: UsageCallRecord[] = [];
    for (const list of usageByDate.values()) {
      all.push(...list);
    }
    return all;
  }

  function emitStructuredServerLog(payload: Record<string, unknown>) {
    const serialized = JSON.stringify(payload);
    serverConsoleLogs.push(serialized);
    if (serverConsoleLogs.length > 200) {
      serverConsoleLogs.shift();
    }
    if (payload.status !== 'error') {
      console.info(serialized);
    }
  }

  function recordErrorLog(agentId: string, errorType: string, message: string) {
    const entry: ServerErrorLog = {
      id: `err_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      agentId,
      errorType,
      message
    };
    recentErrors.unshift(entry);
    if (recentErrors.length > 10) {
      recentErrors.length = 10;
    }
    // Log chỉ gồm agentId, trạng thái, thời gian, loại lỗi (tuyệt đối không ghi nội dung prompt/output hay khóa/token - Mục 1 & O10)
    emitStructuredServerLog({
      timestamp: entry.timestamp,
      agentId,
      status: 'error',
      errorType
    });
  }

  function recordSuccessLog(agentId: string, durationMs: number) {
    emitStructuredServerLog({
      timestamp: new Date().toISOString(),
      agentId,
      status: 'success',
      durationMs
    });
  }

  // Middleware xác thực Firebase ID Token và kiểm tra ALLOWED_EMAILS (Mục 12)
  async function requireAuth(req: Request, res: Response, next: NextFunction) {
    const xTokenHeader = req.headers['x-firebase-token'];
    const authHeader = req.headers.authorization;
    let token = '';
    if (typeof xTokenHeader === 'string' && xTokenHeader.trim()) {
      token = xTokenHeader.trim();
    } else if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice('Bearer '.length).trim();
    }

    if (!token) {
      res.status(401).json({
        error: 'Chưa đăng nhập: Vui lòng đăng nhập bằng tài khoản Google để thực hiện yêu cầu này.',
        code: 'UNAUTHENTICATED'
      });
      return;
    }

    let decoded: { uid: string; email: string; emailVerified: boolean };
    try {
      decoded = await tokenVerifier(token);
    } catch {
      res.status(401).json({
        error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.',
        code: 'INVALID_TOKEN'
      });
      return;
    }

    const normalizedEmail = decoded.email.toLowerCase().trim();
    const allowAllVerifiedUsers = runtimeConfig.allowedEmails.includes('*');
    if (
      !decoded.emailVerified ||
      (!allowAllVerifiedUsers && !runtimeConfig.allowedEmails.includes(normalizedEmail))
    ) {
      res.status(403).json({
        error: 'Tài khoản chưa được cấp quyền',
        message: `Tài khoản (${normalizedEmail}) không nằm trong danh sách ALLOWED_EMAILS được phép truy cập hệ thống.`,
        code: 'FORBIDDEN_EMAIL',
        email: normalizedEmail
      });
      return;
    }

    (req as Request & { user?: VerifiedUser }).user = {
      uid: decoded.uid,
      email: normalizedEmail,
      emailVerified: decoded.emailVerified,
      isAdmin: normalizedEmail === runtimeConfig.adminEmail
    };
    next();
  }

  // Kho lưu trữ dữ liệu tìm kiếm phía server cho các Autocomplete & đồng bộ thống kê (theo uid hoặc 'local')
  interface SearchWorkspaceIndex {
    channels: Channel[];
    items: CalendarItem[];
    platformProfiles: PlatformProfile[];
    outputs: AgentOutput[];
  }

  const searchWorkspaces = new Map<string, SearchWorkspaceIndex>();

  function getOrCreateSearchWorkspace(scopeUid: string): SearchWorkspaceIndex {
    const existing = searchWorkspaces.get(scopeUid);
    if (existing) return existing;

    const initialIndex: SearchWorkspaceIndex = {
      channels: [
        {
          id: 'ch_initial_1',
          ownerId: scopeUid,
          name: 'Kênh mặc định 1',
          platformId: 'facebook',
          channelType: 'Fanpage',
          status: 'active',
          profile: createDefaultChannelProfile(),
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z'
        }
      ],
      items: [],
      platformProfiles: getPresetPlatformProfiles(scopeUid),
      outputs: []
    };
    searchWorkspaces.set(scopeUid, initialIndex);
    return initialIndex;
  }

  async function resolveSearchScopeUid(req: Request): Promise<string> {
    const xTokenHeader = req.headers['x-firebase-token'];
    const authHeader = req.headers.authorization;
    let token = '';
    if (typeof xTokenHeader === 'string' && xTokenHeader.trim()) {
      token = xTokenHeader.trim();
    } else if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice('Bearer '.length).trim();
    }
    if (!token) return 'local';
    try {
      const decoded = await tokenVerifier(token);
      return decoded.uid || 'local';
    } catch {
      return 'local';
    }
  }

  router.post('/search/sync', async (req: Request, res: Response) => {
    const scopeUid = await resolveSearchScopeUid(req);
    const workspace = getOrCreateSearchWorkspace(scopeUid);
    const localWorkspace = getOrCreateSearchWorkspace('local');
    const { channels, items, platformProfiles, outputs } = req.body || {};

    if (Array.isArray(channels)) {
      workspace.channels = channels as Channel[];
      localWorkspace.channels = channels as Channel[];
    }
    if (Array.isArray(items)) {
      workspace.items = items as CalendarItem[];
      localWorkspace.items = items as CalendarItem[];
    }
    if (Array.isArray(platformProfiles) && platformProfiles.length > 0) {
      workspace.platformProfiles = platformProfiles as PlatformProfile[];
      localWorkspace.platformProfiles = platformProfiles as PlatformProfile[];
    }
    if (Array.isArray(outputs)) {
      workspace.outputs = outputs as AgentOutput[];
      localWorkspace.outputs = outputs as AgentOutput[];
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

  router.get('/search/options', async (req: Request, res: Response) => {
    const scopeUid = await resolveSearchScopeUid(req);
    const workspace = getOrCreateSearchWorkspace(scopeUid);

    const entity = String(req.query.entity || 'calendar_items');
    const q = String(req.query.q || '');
    const channelId = req.query.channelId ? String(req.query.channelId) : undefined;
    const contextChannelPlatformId = req.query.contextChannelPlatformId
      ? String(req.query.contextChannelPlatformId)
      : undefined;
    const selectedValue = req.query.selectedValue !== undefined ? String(req.query.selectedValue) : '';
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || DEFAULT_AUTOCOMPLETE_PAGE_LIMIT;
    const emptyOptionLabel = req.query.emptyOptionLabel ? String(req.query.emptyOptionLabel) : '';

    let allOptions: SearchOptionItem[] = [];
    if (entity === 'calendar_items') {
      allOptions = buildCalendarItemSearchOptions(workspace.items, channelId);
    } else if (entity === 'channels') {
      allOptions = buildChannelSearchOptions(workspace.channels, workspace.platformProfiles);
    } else if (entity === 'platforms') {
      allOptions = buildPlatformSearchOptions(workspace.platformProfiles, contextChannelPlatformId);
    } else {
      res.status(400).json({ error: `Loại dữ liệu tìm kiếm không hợp lệ: ${entity}` });
      return;
    }

    const emptyOption: SearchOptionItem | undefined = emptyOptionLabel
      ? {
          value: '',
          label: emptyOptionLabel,
          sublabel: 'Không chọn mục cụ thể',
          badge: 'Mặc định'
        }
      : undefined;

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

  router.get('/auth/verify', requireAuth, (req: Request, res: Response) => {
    const user = (req as Request & { user: VerifiedUser }).user;
    res.json({
      authenticated: true,
      uid: user.uid,
      email: user.email,
      isAdmin: user.isAdmin
    });
  });

  router.get('/status', requireAuth, (req: Request, res: Response) => {
    const user = (req as Request & { user: VerifiedUser }).user;
    const todayId = getTodayDateIdVN();
    const workspace = getOrCreateSearchWorkspace(user.uid);
    const localWorkspace = getOrCreateSearchWorkspace('local');
    const syncedOutputs =
      workspace.outputs && workspace.outputs.length > 0
        ? workspace.outputs
        : localWorkspace.outputs || [];

    const userRuns = userDailyCounts.get(`${todayId}:${user.uid}`) || 0;
    const globalRuns = globalDailyCounts.get(todayId) || 0;
    const userTokens = userDailyTokensMap.get(`${todayId}:${user.uid}`) || 0;
    const flags = getOptimizationFlags();
    const allRecords = getAllUsageRecords();
    const sevenDayStats = computeSevenDayAgentStats(
      allRecords,
      runtimeConfig.pricingConfig,
      new Date(),
      syncedOutputs
    );
    const dailyCountsByDate: Record<string, number> = {};
    for (const [dateKey, countVal] of globalDailyCounts.entries()) {
      dailyCountsByDate[dateKey] = countVal;
    }
    for (const [userKey, countVal] of userDailyCounts.entries()) {
      const [dateKey, uidPart] = userKey.split(':');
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
    const todaySyncedRuns =
      sevenDayDailyRuns.find((d) => d.isToday)?.runs ?? userRuns;
    const effectiveUserDailyRuns = Math.max(userRuns, todaySyncedRuns);

    const todayRecords = usageByDate.get(todayId) || [];
    const todayPromptTokens = todayRecords.reduce((s, r) => s + r.promptTokens, 0);
    const todayOutputTokens = todayRecords.reduce((s, r) => s + r.outputTokens, 0);
    const todayThoughtsTokens = todayRecords.reduce((s, r) => s + r.thoughtsTokens, 0);
    const todayCachedTokens = todayRecords.reduce((s, r) => s + r.cachedTokens, 0);
    const todaySearchQueries = todayRecords.reduce((s, r) => s + r.searchQueryCount, 0);

    const tokenLimitEnabled = runtimeConfig.dailyTokenLimitEnabled || flags.enableDailyTokenLimit;
    const tokenWarning80Pct =
      tokenLimitEnabled &&
      runtimeConfig.dailyTokenLimit > 0 &&
      userTokens >= runtimeConfig.dailyTokenLimit * 0.8;

    const statusPayload: SystemStatusResponse = {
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
      globalDailyRuns: user.isAdmin ? Math.max(globalRuns, effectiveUserDailyRuns) : undefined,
      globalDailyRunLimit: runtimeConfig.globalDailyRunLimit,
      userDailyTokens: userTokens,
      dailyTokenLimit: runtimeConfig.dailyTokenLimit,
      dailyTokenLimitEnabled: tokenLimitEnabled,
      dailyTokenWarning80Pct: tokenWarning80Pct,
      rateLimitPerMinute: runtimeConfig.rateLimitPerMinute,
      agentTimeoutMs: runtimeConfig.agentTimeoutMs,
      maxInputChars: runtimeConfig.maxInputChars,
      recentErrors,
      usageStorageMode: persistUsageToDisk ? 'firestore' : 'memory',
      appVersion: APP_VERSION,
      schemaVersion: SCHEMA_VERSION,
      isAdmin: user.isAdmin,
      simulateInvalidJson: runtimeConfig.simulateInvalidJson !== 'off',
      sevenDayAgentStats: sevenDayStats,
      sevenDayDailyRuns,
      todayUsageSummary: {
        dateId: todayId,
        totalRuns: Math.max(
          todayRecords.filter((r) => r.resultStatus !== 'reused').length,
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
      circuitBreakerOpenUntil:
        circuitBreakerOpenUntilMs > Date.now()
          ? new Date(circuitBreakerOpenUntilMs).toISOString()
          : null,
      activeConcurrentCalls,
      queuedCalls: concurrencyWaitQueue.length,
      maxConcurrentCalls: runtimeConfig.maxConcurrentCalls
    };

    res.json(statusPayload);
  });

  router.get('/usage/7days', requireAuth, (req: Request, res: Response) => {
    const user = (req as Request & { user: VerifiedUser }).user;
    const workspace = getOrCreateSearchWorkspace(user?.uid || 'local');
    const localWorkspace = getOrCreateSearchWorkspace('local');
    const syncedOutputs =
      workspace.outputs && workspace.outputs.length > 0
        ? workspace.outputs
        : localWorkspace.outputs || [];
    const allRecords = getAllUsageRecords();
    const sevenDayStats = computeSevenDayAgentStats(
      allRecords,
      runtimeConfig.pricingConfig,
      new Date(),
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

  // Cho phép Admin cấu hình giới hạn, công tắc optimization.config, chế độ tiết kiệm và mô phỏng lỗi
  router.post('/admin/test-config', requireAuth, (req: Request, res: Response) => {
    const user = (req as Request & { user: VerifiedUser }).user;
    if (!user.isAdmin) {
      res.status(403).json({ error: 'Chỉ quản trị viên mới có quyền thay đổi cấu hình kiểm thử.' });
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

    if (typeof dailyRunLimit === 'number' && dailyRunLimit >= 1 && dailyRunLimit <= 10000) {
      runtimeConfig.dailyRunLimit = Math.floor(dailyRunLimit);
    }
    if (typeof dailyTokenLimit === 'number' && dailyTokenLimit >= 100) {
      runtimeConfig.dailyTokenLimit = Math.floor(dailyTokenLimit);
    }
    if (typeof dailyTokenLimitEnabled === 'boolean') {
      runtimeConfig.dailyTokenLimitEnabled = dailyTokenLimitEnabled;
      updateOptimizationFlags({ enableDailyTokenLimit: dailyTokenLimitEnabled });
    }
    if (simulateInvalidJson === 'off' || simulateInvalidJson === 'once' || simulateInvalidJson === 'always') {
      runtimeConfig.simulateInvalidJson = simulateInvalidJson;
    }
    if (
      simulateTruncatedOutput === 'off' ||
      simulateTruncatedOutput === 'once' ||
      simulateTruncatedOutput === 'always'
    ) {
      runtimeConfig.simulateTruncatedOutput = simulateTruncatedOutput;
    }
    if (typeof baselineMode === 'boolean') {
      setBaselineMeasurementMode(baselineMode);
    }
    if (optimizationFlags && typeof optimizationFlags === 'object') {
      updateOptimizationFlags(optimizationFlags as Partial<OptimizationFlags>);
      if ('enableDailyTokenLimit' in optimizationFlags) {
        runtimeConfig.dailyTokenLimitEnabled = Boolean(
          (optimizationFlags as Partial<OptimizationFlags>).enableDailyTokenLimit
        );
      }
    }
    if (typeof economyMode === 'boolean') {
      updateOptimizationFlags({ enableEconomyMode: economyMode });
    }
    if (pricingConfig && typeof pricingConfig === 'object') {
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
      const todayId = getTodayDateIdVN();
      userDailyCounts.set(`${todayId}:${user.uid}`, 0);
      globalDailyCounts.set(todayId, 0);
      userDailyTokensMap.set(`${todayId}:${user.uid}`, 0);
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

  // Ghi nhận tái sử dụng kết quả (Mục 5 & O4: resultStatus = 'reused', không tốn lượt chạy ngày)
  router.post('/agent/reuse', requireAuth, (req: Request, res: Response) => {
    const user = (req as Request & { user: VerifiedUser }).user;
    const { agentId, modelUsed = getConfiguredFlashModel() } = req.body || {};
    if (!agentId || !(agentId in DEFAULT_AGENTS_CONFIG)) {
      res.status(400).json({ error: 'Agent không hợp lệ.' });
      return;
    }
    const record = recordUsageCall({
      uid: user.uid,
      agentId: agentId as AgentId,
      model: String(modelUsed),
      thinkingParamUsed: 'reused',
      promptTokens: 0,
      outputTokens: 0,
      thoughtsTokens: 0,
      cachedTokens: 0,
      searchQueryCount: 0,
      latencyMs: 0,
      attempts: 0,
      finishReason: 'REUSED',
      resultStatus: 'reused'
    });
    const todayId = getTodayDateIdVN();
    res.json({
      ok: true,
      resultStatus: 'reused',
      recordId: record.id,
      userDailyRuns: userDailyCounts.get(`${todayId}:${user.uid}`) || 0
    });
  });

  // Danh sách phiên Agent đang chạy và các kết quả vừa hoàn tất sau khi người dùng tải lại trang
  router.get('/agent/runs', requireAuth, (req: Request, res: Response) => {
    const user = (req as Request & { user: VerifiedUser }).user;
    pruneAgentRunRegistry();

    const rawChannelId = typeof req.query.channelId === 'string' ? req.query.channelId.trim() : '';
    if (rawChannelId.length > 128) {
      res.status(400).json({ error: 'channelId không hợp lệ.' });
      return;
    }

    const runs = Array.from(agentRunRegistry.values())
      .filter((rec) => {
        if (rec.uid !== user.uid) return false;
        if (rec.status === 'cancelled') return false;
        if (rawChannelId && rec.channelId !== rawChannelId) return false;
        return true;
      })
      .sort((a, b) => a.startedAt - b.startedAt)
      .map(toPublicRunSnapshot);

    res.json({
      ok: true,
      serverTimeMs: Date.now(),
      runs
    });
  });

  // Xác nhận client đã nhận kết quả hoặc lỗi của phiên chạy nền sau khi tải lại trang
  router.post('/agent/runs/ack', requireAuth, (req: Request, res: Response) => {
    const user = (req as Request & { user: VerifiedUser }).user;
    const { runId, channelId, agentId, itemId = null } = req.body || {};

    let acknowledged = false;

    if (typeof runId === 'string' && runId.trim() && runId.trim().length <= 128) {
      const rec = agentRunRegistry.get(runId.trim());
      if (rec && rec.uid === user.uid && rec.status !== 'running') {
        agentRunRegistry.delete(rec.runId);
        acknowledged = true;
      }
    } else if (typeof channelId === 'string' && typeof agentId === 'string') {
      const safeChannelId = channelId.trim() || 'default';
      const safeItemId = typeof itemId === 'string' && itemId.trim() ? itemId.trim() : null;
      const targetLockKey = `${user.uid}:${safeChannelId}:${agentId}:${safeItemId || 'channel'}`;
      for (const [id, rec] of agentRunRegistry.entries()) {
        if (rec.uid === user.uid && rec.lockKey === targetLockKey && rec.status !== 'running') {
          agentRunRegistry.delete(id);
          acknowledged = true;
        }
      }
    }

    res.json({ ok: true, acknowledged });
  });

  // Hủy yêu cầu đang chạy (Mục 6: nút "Hủy")
  router.post('/agent/cancel', requireAuth, (req: Request, res: Response) => {
    const user = (req as Request & { user: VerifiedUser }).user;
    const rawChannelId = typeof req.body?.channelId === 'string' ? req.body.channelId.trim() : 'default';
    const rawAgentId = typeof req.body?.agentId === 'string' ? req.body.agentId.trim() : '';
    const rawItemId = typeof req.body?.itemId === 'string' && req.body.itemId.trim() ? req.body.itemId.trim() : null;
    if (!rawAgentId || !(rawAgentId in DEFAULT_AGENTS_CONFIG)) {
      res.status(400).json({ error: 'agentId không hợp lệ.' });
      return;
    }
    const lockKey = `${user.uid}:${rawChannelId || 'default'}:${rawAgentId}:${rawItemId || 'channel'}`;
    const controller = activeAbortControllers.get(lockKey);
    if (controller) {
      controller.abort();
      activeAbortControllers.delete(lockKey);
    }
    const activeRunId = activeRunIdByLockKey.get(lockKey);
    if (activeRunId) {
      const rec = agentRunRegistry.get(activeRunId);
      if (rec && rec.uid === user.uid) {
        rec.status = 'cancelled';
        rec.completedAt = Date.now();
        agentRunRegistry.delete(activeRunId);
      }
      activeRunIdByLockKey.delete(lockKey);
    }
    activeStepLocks.delete(lockKey);
    res.json({ ok: true, cancelled: Boolean(controller || activeRunId) });
  });

  // Mục 3.7: Xóa kênh và dọn sạch dữ liệu con trên server theo đúng firestoreDatabaseId
  router.post('/channel/delete', requireAuth, async (req: Request, res: Response) => {
    const user = (req as Request & { user: VerifiedUser }).user;
    const { channelId } = req.body || {};
    if (!channelId || typeof channelId !== 'string') {
      res.status(400).json({ error: 'Thiếu channelId cần xóa.' });
      return;
    }

    const databaseId = getFirebaseDatabaseId();
    const ws = searchWorkspaces.get(user.uid);
    if (ws) {
      ws.channels = ws.channels.filter((c) => c.id !== channelId);
      ws.items = ws.items.filter((i) => i.channelId !== channelId);
    }
    const localWs = searchWorkspaces.get('local');
    if (localWs) {
      localWs.channels = localWs.channels.filter((c) => c.id !== channelId);
      localWs.items = localWs.items.filter((i) => i.channelId !== channelId);
    }

    res.json({
      ok: true,
      uid: user.uid,
      channelId,
      databaseId,
      subcollectionsCleaned: ['state', 'outputs', 'items', 'winning', 'metrics']
    });
  });

  // Quét danh sách model khả dụng trực tiếp từ GEMINI_API_KEY trong .env & gợi ý phân tầng 3 lớp
  router.get('/gemini/models', requireAuth, async (req: Request, res: Response) => {
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const now = Date.now();
    let fromCache = false;
    let rawModels: RawGeminiApiModel[] = [];

    try {
      if (
        !forceRefresh &&
        cachedRawModels &&
        now - cachedRawModels.fetchedAtMs < MODEL_DISCOVERY_CACHE_TTL_MS
      ) {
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
      const { recommendations, annotatedModels, suggestedEnvSnippet } =
        recommendModelTiersFromAvailable({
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

      const payload: GeminiModelsDiscoveryResponse = {
        ok: true,
        fetchedAt: new Date(cachedRawModels?.fetchedAtMs || now).toISOString(),
        fromCache,
        totalModels: annotatedModels.length,
        textAgentCount: annotatedModels.filter((m) => m.category === 'text_agent').length,
        imageGenCount: annotatedModels.filter((m) => Boolean(m.isImageGenerationModel)).length,
        ttsCount: annotatedModels.filter((m) => Boolean(m.isTtsModel)).length,
        musicCount: annotatedModels.filter((m) => Boolean(m.isMusicModel)).length,
        mediaCount: annotatedModels.filter((m) => m.category === 'media_or_specialized').length,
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
      const errStatus = Number((err as { status?: number })?.status || 0);
      const isUnauth = errStatus === 401 || /\b401\b|UNAUTHENTICATED|API_KEY/i.test(msg);
      const isPerm = errStatus === 403 || /\b403\b|PERMISSION_DENIED/i.test(msg);
      const httpStatus = isUnauth ? 401 : isPerm ? 403 : 502;
      const friendlyError = isUnauth
        ? `Không thể đọc danh sách model do GEMINI_API_KEY chưa hợp lệ hoặc chưa cấu hình trong Secrets. Chi tiết: ${msg}`
        : isPerm
          ? `GEMINI_API_KEY không có quyền liệt kê model (403 PERMISSION_DENIED). Chi tiết: ${msg}`
          : `Không thể lấy danh sách model từ Gemini API: ${msg}`;
      recordErrorLog('models_list', 'MODELS_LIST_FAILED', friendlyError);
      res.status(httpStatus).json({
        ok: false,
        error: friendlyError
      });
    }
  });

  // Áp dụng tạm lựa chọn phân tầng model (PRO / FLASH / LITE / IMAGE / TTS / MUSIC) cho phiên server hiện tại (hoặc khôi phục nguyên bản về .env)
  router.post('/gemini/models/apply-tiers', requireAuth, (req: Request, res: Response) => {
    const user = (req as Request & { user: VerifiedUser }).user;
    if (!user.isAdmin) {
      res.status(403).json({ error: 'Chỉ quản trị viên mới có quyền đổi phân tầng model phiên hiện tại.' });
      return;
    }

    const { reset, modelPro, modelFlash, modelLite, modelImage, modelTts, modelMusic } =
      req.body || {};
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

    const validModelId = (val: unknown): string | undefined => {
      if (typeof val !== 'string') return undefined;
      const clean = val.trim().replace(/^models\//i, '');
      if (!clean) return undefined;
      if (clean.length > 128 || !/^[a-zA-Z0-9._-]+$/.test(clean)) {
        throw new Error(`Tên model không hợp lệ: "${clean}"`);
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
          error:
            'Cần truyền ít nhất một tầng model (modelPro, modelFlash, modelLite, modelImage, modelTts hoặc modelMusic).'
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
      res.status(400).json({ error: err instanceof Error ? err.message : 'Tên model không hợp lệ.' });
    }
  });

  router.post('/gemini/ping', requireAuth, async (req: Request, res: Response) => {
    const pingSingleTier = async (tier: AgentModelTier, modelName: string) => {
      const started = Date.now();
      try {
        const result = await geminiGenerator({
          model: modelName,
          contents: 'Trả về đúng chuỗi JSON: {"ok": true}',
          systemInstruction: 'Chỉ trả về JSON {"ok": true}',
          temperature: 0.1,
          search: false,
          maxOutputTokens: 64,
          agentId: 'research',
          mode: 'ping',
          attempt: 1,
          thinkingTier: 'minimal'
        });
        const latencyMs = Date.now() - started;
        recordSuccessLog('ping', latencyMs);
        return {
          ok: true as const,
          httpStatus: 200,
          tier,
          model: modelName,
          latencyMs,
          sample: result.text.slice(0, 120)
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const errStatus = Number((err as { status?: number })?.status || 0);
        const isNotFound = errStatus === 404 || /\b404\b|NOT_FOUND|is not found/i.test(msg);
        const isPerm = errStatus === 403 || /\b403\b|PERMISSION_DENIED/i.test(msg);
        const isUnauth = errStatus === 401 || /\b401\b|UNAUTHENTICATED|API_KEY/i.test(msg);
        const isBadReq = errStatus === 400 || /\b400\b|INVALID_ARGUMENT/i.test(msg);
        const isQuota = errStatus === 429 || /\b429\b|RESOURCE_EXHAUSTED|quota/i.test(msg);
        const httpStatus = isNotFound
          ? 404
          : isPerm
            ? 403
            : isUnauth
              ? 401
              : isBadReq
                ? 400
                : isQuota
                  ? 429
                  : 502;
        const formattedQuota = isQuota ? formatGeminiQuotaErrorMessage(modelName, err) : null;
        const errorText = isNotFound
          ? `Model "${modelName}" cấu hình trong env không tồn tại hoặc không khả dụng (404 NOT_FOUND): ${msg}`
          : formattedQuota
            ? formattedQuota.message
            : `Không thể kết nối model "${modelName}" cấu hình trong env: ${msg}`;
        const pingErrType = isNotFound
          ? 'MODEL_NOT_FOUND'
          : isQuota
            ? 'QUOTA_EXCEEDED'
            : 'PING_FAILED';
        recordErrorLog('ping', pingErrType, errorText);
        return {
          ok: false as const,
          httpStatus,
          tier,
          model: modelName,
          errorType: pingErrType,
          error: errorText,
          ...(formattedQuota ? { quotaDetails: formattedQuota.details } : {})
        };
      }
    };

    const rawType = String(req.body?.modelType || req.body?.tier || 'flash').toLowerCase();

    if (rawType === 'all') {
      const tierModels: Array<{ tier: AgentModelTier; model: string }> = [
        { tier: 'MODEL_PRO', model: getConfiguredProModel() },
        { tier: 'MODEL_FLASH', model: getConfiguredFlashModel() },
        { tier: 'MODEL_LITE', model: getConfiguredLiteModel() }
      ];
      const byModelCache = new Map<string, Awaited<ReturnType<typeof pingSingleTier>>>();
      const results = {} as Record<AgentModelTier, Awaited<ReturnType<typeof pingSingleTier>>>;

      for (const item of tierModels) {
        const cached = byModelCache.get(item.model);
        if (cached) {
          results[item.tier] = { ...cached, tier: item.tier };
        } else {
          const outcome = await pingSingleTier(item.tier, item.model);
          byModelCache.set(item.model, outcome);
          results[item.tier] = outcome;
        }
      }
      const allOk =
        results.MODEL_PRO.ok && results.MODEL_FLASH.ok && results.MODEL_LITE.ok;
      res.status(allOk ? 200 : 207).json({
        ok: allOk,
        results
      });
      return;
    }

    const tier: AgentModelTier =
      rawType === 'pro' || rawType === 'model_pro'
        ? 'MODEL_PRO'
        : rawType === 'lite' || rawType === 'model_lite'
          ? 'MODEL_LITE'
          : 'MODEL_FLASH';
    const requestedModel =
      tier === 'MODEL_PRO'
        ? getConfiguredProModel()
        : tier === 'MODEL_LITE'
          ? getConfiguredLiteModel()
          : getConfiguredFlashModel();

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

  // Hoàn thiện kịch bản thô ở chế độ Enrich-only (chỉ sinh *En, hooks, storyBeats, onScreenCaptions và emotionToneByIndex)
  router.post('/script/enrich-raw', requireAuth, async (req: Request, res: Response) => {
    const user = (req as Request & { user: VerifiedUser }).user;
    const flags = getOptimizationFlags();
    if (flags.enableCircuitBreaker && circuitBreakerOpenUntilMs > Date.now()) {
      const remainSec = Math.max(1, Math.ceil((circuitBreakerOpenUntilMs - Date.now()) / 1000));
      res.status(503).json({
        error: `Hệ thống tạm ngưng gọi Gemini trong ${remainSec} giây do lỗi quá tải trước đó. Vui lòng thử lại sau.`,
        errorType: 'CIRCUIT_BREAKER_OPEN',
        retryable: true
      });
      return;
    }

    const now = Date.now();
    const recentTimestamps = (userMinuteTimestamps.get(user.uid) || []).filter((t) => now - t < 60_000);
    if (recentTimestamps.length >= runtimeConfig.rateLimitPerMinute) {
      res.status(429).json({
        error: 'Bạn đã gửi quá nhiều yêu cầu trong 1 phút. Vui lòng chờ giây lát rồi thử lại.',
        errorType: 'RATE_LIMIT_MINUTE',
        retryable: true
      });
      return;
    }
    recentTimestamps.push(now);
    userMinuteTimestamps.set(user.uid, recentTimestamps);

    const body = (req.body || {}) as Record<string, unknown>;
    const enrichTarget = String(body.enrichTarget || 'raw_script').trim().toLowerCase();
    if (
      enrichTarget !== 'raw_script' &&
      enrichTarget !== 'packaging' &&
      enrichTarget !== 'image_gen' &&
      enrichTarget !== 'video_gen'
    ) {
      res.status(400).json({
        error: `enrichTarget không được hỗ trợ: "${enrichTarget}".`,
        errorType: 'INVALID_ENRICH_TARGET',
        retryable: false
      });
      return;
    }

    const rawTier = String(body.tier || 'flash').toLowerCase();
    const modelName =
      rawTier === 'pro' || rawTier === 'model_pro'
        ? getConfiguredProModel()
        : rawTier === 'lite' || rawTier === 'model_lite'
          ? getConfiguredLiteModel()
          : getConfiguredFlashModel();

    const parseJsonLoose = (rawText: string): Record<string, unknown> => {
      const jsonText = rawText
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      try {
        return JSON.parse(jsonText) as Record<string, unknown>;
      } catch {
        const startIdx = jsonText.indexOf('{');
        const endIdx = jsonText.lastIndexOf('}');
        if (startIdx >= 0 && endIdx > startIdx) {
          return JSON.parse(jsonText.slice(startIdx, endIdx + 1)) as Record<string, unknown>;
        }
        throw new Error('Phản hồi AI không phải JSON hợp lệ.');
      }
    };

    const hasViDiacritics = (s: string): boolean =>
      /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđĐ]/u.test(s);

    // Nhánh Enrich-only cho Bước 5 (packaging): đánh bóng biến thể hook và 3 caption_options để A/B test
    if (enrichTarget === 'packaging') {
      const topic = String(body.topic || '').trim().slice(0, 300);
      const keyMessage = String(body.keyMessage || '').trim().slice(0, 400);
      const cta = String(body.cta || '').trim().slice(0, 300);
      const coverText = String(body.coverText || '').trim().slice(0, 120);
      const discussionQuestion = String(body.discussionQuestion || '').trim().slice(0, 320);
      const channelName = String(body.channelName || '').trim().slice(0, 160);
      const platformName = String(body.platformName || 'Reels/Shorts').trim().slice(0, 80);
      const contentGenre = String(body.contentGenre || '').trim().slice(0, 64);
      const storySummary = String(body.storySummary || '').trim().slice(0, 600);
      const rawHooks = Array.isArray(body.hooks)
        ? body.hooks.map((h) => String(h || '').trim().slice(0, 220)).filter(Boolean).slice(0, 5)
        : [];
      const rawCaptions = Array.isArray(body.captionOptions)
        ? body.captionOptions.map((c) => String(c || '').trim().slice(0, 600)).filter(Boolean).slice(0, 3)
        : [];

      if (!topic && !keyMessage && rawCaptions.length === 0 && rawHooks.length === 0) {
        res.status(400).json({
          error: 'Chưa có khung dữ liệu Bước 5 (caption/hook/chủ đề) để AI hoàn thiện.',
          errorType: 'EMPTY_PACKAGING_ENRICH_INPUT',
          retryable: false
        });
        return;
      }

      const systemInstruction = [
        'Bạn là biên tập viên đóng gói nội dung tiếng Việt ở chế độ ENRICH-ONLY cho Bước 5 (Packaging).',
        'Dựa trên bản khung offline đầu vào, CHỈ đánh bóng và bổ sung biến thể hook + 3 mẫu caption_options để A/B test:',
        '  1) Góc kịch tính đi thẳng vào cao trào từ hook mở đầu;',
        '  2) Góc kể chuyện ngắn tóm gọn nút thắt + dẫn sang câu hỏi tranh luận;',
        '  3) Góc tối giản tối ưu Reels/Shorts kèm CTA ngắn gọn.',
        'RÀNG BUỘC BẮT BUỘC:',
        '- KHÔNG thay đổi sự kiện cốt lõi, nhân vật, tên riêng hay CTA/discussionQuestion gốc của Bước 4.',
        '- KHÔNG bịa số liệu, giải thưởng hay tình tiết mới ngoài bản khung.',
        '- Giữ tiếng Việt tự nhiên, súc tích, đúng giọng kênh.',
        'CHỈ trả về JSON hợp lệ theo đúng cấu trúc:',
        '{ "hookVariants": ["...","..."], "captionOptions": ["...","...","..."], "rationaleNote": "..." }'
      ].join('\n');

      const started = Date.now();
      try {
        const generated = await geminiGenerator({
          model: modelName,
          contents: JSON.stringify({
            topic,
            keyMessage,
            cta,
            coverText,
            discussionQuestion,
            channelName,
            platformName,
            contentGenre,
            storySummary,
            hooks: rawHooks,
            captionOptions: rawCaptions
          }),
          systemInstruction,
          temperature: 0.4,
          search: false,
          maxOutputTokens: 2048,
          agentId: 'packaging',
          mode: 'enrich_packaging',
          attempt: 1,
          thinkingTier: 'minimal'
        });

        const parsedJson = parseJsonLoose(String(generated.text || '').trim());
        const hookVariants = Array.isArray(parsedJson.hookVariants)
          ? parsedJson.hookVariants
              .map((h) => (typeof h === 'string' ? h.trim().slice(0, 220) : ''))
              .filter(Boolean)
              .slice(0, 4)
          : [];
        const captionOptions = Array.isArray(parsedJson.captionOptions)
          ? parsedJson.captionOptions
              .map((c) => (typeof c === 'string' ? c.trim().slice(0, 700) : ''))
              .filter(Boolean)
              .slice(0, 3)
          : [];
        const rationaleNote =
          typeof parsedJson.rationaleNote === 'string'
            ? parsedJson.rationaleNote.trim().slice(0, 400)
            : '';

        if (hookVariants.length === 0 && captionOptions.length === 0) {
          throw new Error('Phản hồi AI không chứa hookVariants hoặc captionOptions hợp lệ.');
        }

        recordSuccessLog('packaging', Date.now() - started);
        res.json({
          ok: true,
          enrichTarget: 'packaging',
          modelUsed: modelName,
          enrichment: {
            hookVariants,
            captionOptions,
            rationaleNote,
            modelUsed: modelName
          }
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const errStatus = Number((err as { status?: number })?.status || 0);
        const isQuota = errStatus === 429 || /\b429\b|RESOURCE_EXHAUSTED|quota/i.test(msg);
        const isTimeout = errStatus === 504 || /DEADLINE_EXCEEDED|timeout/i.test(msg);
        const httpStatus = isQuota ? 429 : isTimeout ? 504 : 502;
        recordErrorLog('packaging', 'ENRICH_PACKAGING_FAILED', msg);
        res.status(httpStatus).json({
          ok: false,
          enrichTarget: 'packaging',
          model: modelName,
          errorType: isQuota ? 'QUOTA_EXCEEDED' : isTimeout ? 'MODEL_TIMEOUT' : 'ENRICH_PACKAGING_FAILED',
          error: isQuota
            ? formatGeminiQuotaErrorMessage(modelName, err).message
            : `Model "${modelName}" không thể hoàn thiện Bước 5 Packaging (không tự động fallback): ${msg}`
        });
      }
      return;
    }

    // Nhánh Enrich-only chia lô (tối đa 10 shot/lần) cho Bước 6a (image_gen) và Bước 6b (video_gen)
    if (enrichTarget === 'image_gen' || enrichTarget === 'video_gen') {
      const rawShots = Array.isArray(body.shots) ? body.shots.slice(0, 10) : [];
      if (rawShots.length === 0) {
        res.status(400).json({
          error: 'Chưa có danh sách shot (tối đa 10 shot/lô) để AI hoàn thiện.',
          errorType: 'EMPTY_SHOT_CHUNK',
          retryable: false
        });
        return;
      }

      const compactShots = rawShots
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
        .map((s) => ({
          shot_code: String(s.shot_code || '').trim().slice(0, 24),
          scene: Number(s.scene) || 1,
          ...(enrichTarget === 'video_gen'
            ? { speech_mode: String(s.speech_mode || '').trim().slice(0, 32) }
            : {}),
          stage_direction_vi: String(s.stage_direction_vi || '').trim().slice(0, 220),
          line_vi: String(s.line_vi || '').trim().slice(0, 260),
          current_prompt_en: String(s.current_prompt_en || '').trim().slice(0, 360)
        }))
        .filter((s) => s.shot_code.length > 0);

      if (compactShots.length === 0) {
        res.status(400).json({
          error: 'Các shot gửi lên thiếu mã shot_code hợp lệ.',
          errorType: 'INVALID_SHOT_CHUNK',
          retryable: false
        });
        return;
      }

      const allowedCodes = new Set(compactShots.map((s) => s.shot_code));
      const systemInstruction =
        enrichTarget === 'image_gen'
          ? [
              'You are a cinematic storyboard prompt director in ENRICH-ONLY mode.',
              'Polish each shot base_prompt_en into photorealistic, vivid ENGLISH image-generation prompts preserving all CHAR_XX and LOC_XX tokens from current_prompt_en.',
              'ABSOLUTELY NO Vietnamese words or diacritics in any output prompt. Do NOT change shot codes, add/remove shots, or include dialogue text.',
              'Return ONLY valid JSON:',
              '{ "promptsByShotCode": { "1A": "...", "1B": "..." } }'
            ].join('\n')
          : [
              'You are a cinematic AI video motion director in ENRICH-ONLY mode.',
              'For each shot, write a clean ENGLISH motion prompt and short ENGLISH delivery tone preserving CHAR_XX tokens and natural silent vs lip-sync intent.',
              'ABSOLUTELY NO Vietnamese words or diacritics in any output field. Do NOT change shot codes or dialogue.',
              'Return ONLY valid JSON:',
              '{ "motionByShotCode": { "1A": "..." }, "deliveryToneByShotCode": { "1A": "..." }, "lyriaPromptEn": "..." }'
            ].join('\n');

      const started = Date.now();
      try {
        const generated = await geminiGenerator({
          model: modelName,
          contents: JSON.stringify({ shots: compactShots }),
          systemInstruction,
          temperature: 0.25,
          search: false,
          maxOutputTokens: 2048,
          agentId: enrichTarget,
          mode: `enrich_${enrichTarget}`,
          attempt: 1,
          thinkingTier: 'minimal'
        });

        const parsedJson = parseJsonLoose(String(generated.text || '').trim());
        const sanitizeShotEnMap = (rawMap: unknown, maxLen: number): Record<string, string> => {
          const out: Record<string, string> = {};
          if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return out;
          for (const [k, v] of Object.entries(rawMap as Record<string, unknown>)) {
            const code = k.trim();
            if (!allowedCodes.has(code) || typeof v !== 'string') continue;
            const clean = v.trim().slice(0, maxLen);
            if (clean && !hasViDiacritics(clean)) {
              out[code] = clean;
            }
          }
          return out;
        };

        const enrichment =
          enrichTarget === 'image_gen'
            ? {
                promptsByShotCode: sanitizeShotEnMap(parsedJson.promptsByShotCode, 1200),
                modelUsed: modelName
              }
            : {
                motionByShotCode: sanitizeShotEnMap(parsedJson.motionByShotCode, 1000),
                deliveryToneByShotCode: sanitizeShotEnMap(parsedJson.deliveryToneByShotCode, 120),
                lyriaPromptEn:
                  typeof parsedJson.lyriaPromptEn === 'string' &&
                  parsedJson.lyriaPromptEn.trim() &&
                  !hasViDiacritics(parsedJson.lyriaPromptEn)
                    ? parsedJson.lyriaPromptEn.trim().slice(0, 500)
                    : '',
                modelUsed: modelName
              };

        recordSuccessLog(enrichTarget, Date.now() - started);
        res.json({
          ok: true,
          enrichTarget,
          modelUsed: modelName,
          enrichment
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const errStatus = Number((err as { status?: number })?.status || 0);
        const isQuota = errStatus === 429 || /\b429\b|RESOURCE_EXHAUSTED|quota/i.test(msg);
        const isTimeout = errStatus === 504 || /DEADLINE_EXCEEDED|timeout/i.test(msg);
        const httpStatus = isQuota ? 429 : isTimeout ? 504 : 502;
        recordErrorLog(enrichTarget, 'ENRICH_SHOT_CHUNK_FAILED', msg);
        res.status(httpStatus).json({
          ok: false,
          enrichTarget,
          model: modelName,
          errorType: isQuota ? 'QUOTA_EXCEEDED' : isTimeout ? 'MODEL_TIMEOUT' : 'ENRICH_SHOT_CHUNK_FAILED',
          error: isQuota
            ? formatGeminiQuotaErrorMessage(modelName, err).message
            : `Model "${modelName}" không thể hoàn thiện lô ${enrichTarget} (không tự động fallback): ${msg}`
        });
      }
      return;
    }

    const title = String(body.title || '').trim().slice(0, 300);
    const rawCharacters = Array.isArray(body.characters) ? body.characters.slice(0, 20) : [];
    const rawLocations = Array.isArray(body.locations) ? body.locations.slice(0, 20) : [];
    const rawLines = Array.isArray(body.dialogueLines) ? body.dialogueLines.slice(0, 120) : [];

    if (rawCharacters.length === 0 && rawLocations.length === 0 && rawLines.length === 0) {
      res.status(400).json({
        error: 'Chưa có dữ liệu nhân vật, bối cảnh hoặc lời thoại để AI hoàn thiện.',
        errorType: 'EMPTY_ENRICH_INPUT',
        retryable: false
      });
      return;
    }

    const compactInput = {
      title,
      characters: rawCharacters.map((c) => {
        const rec = c as Record<string, unknown>;
        return {
          code: String(rec.code || '').trim().slice(0, 32),
          name: String(rec.name || '').trim().slice(0, 100),
          descriptionVi: String(rec.visualDnaVi || rec.rawDescriptionVi || '').trim().slice(0, 800),
          voiceAccentVi: String(rec.voiceAccentVi || '').trim().slice(0, 100)
        };
      }),
      locations: rawLocations.map((l) => {
        const rec = l as Record<string, unknown>;
        return {
          code: String(rec.code || '').trim().slice(0, 32),
          nameVi: String(rec.nameVi || '').trim().slice(0, 120),
          settingDnaVi: String(rec.settingDnaVi || '').trim().slice(0, 800)
        };
      }),
      lines: rawLines.map((ln, idx) => {
        const rec = ln as Record<string, unknown>;
        return {
          i: typeof rec.index === 'number' ? rec.index : idx,
          s: Number(rec.scene_no) || 1,
          sp: String(rec.speaker_code || '').trim().slice(0, 32),
          dir: String(rec.stage_direction || '').trim().slice(0, 220),
          vi: String(rec.line_vi || '').trim().slice(0, 260)
        };
      })
    };

    const systemInstruction = [
      'Bạn là biên kịch & đạo diễn hình ảnh AI chạy chế độ ENRICH-ONLY.',
      'TUYỆT ĐỐI KHÔNG viết lại hay trả về line_vi, KHÔNG đổi mã code nhân vật/bối cảnh, KHÔNG thêm bớt dòng thoại.',
      'Chỉ trả về JSON hợp lệ duy nhất đúng cấu trúc:',
      '{',
      '  "characterEnrichments": [{ "code": "CHAR_01", "visualDnaEn": "...", "defaultOutfitEn": "...", "signaturePropsEn": "..." }],',
      '  "locationEnrichments": [{ "code": "LOC_01", "settingDnaEn": "...", "lightingTimeEn": "...", "keyPropsEn": "...", "colorPaletteEn": "..." }],',
      '  "hooks": ["câu hook tiếng Việt ngắn gọn"],',
      '  "storyBeats": ["nhịp chuyện tiếng Việt theo từng cảnh"],',
      '  "onScreenCaptions": ["phụ đề nhấn mạnh ngắn gọn trên màn hình"],',
      '  "emotionToneByIndex": { "0": "cảm xúc/giọng điệu ngắn gọn tiếng Việt", "1": "..." }',
      '}',
      'Các trường *En phải viết bằng tiếng Anh giàu chi tiết thị giác photorealistic để dùng trực tiếp cho image/video generation.',
      'Với dòng SILENT (không thoại), emotionToneByIndex có thể bỏ qua hoặc ghi ngắn nhịp hình ảnh (vd: "Căng thẳng, nín thở").'
    ].join('\n');

    const started = Date.now();
    try {
      const generated = await geminiGenerator({
        model: modelName,
        contents: JSON.stringify(compactInput),
        systemInstruction,
        temperature: 0.25,
        search: false,
        maxOutputTokens: 4096,
        agentId: 'script',
        mode: 'enrich_raw',
        attempt: 1,
        thinkingTier: 'minimal'
      });

      const parsedJson = parseJsonLoose(String(generated.text || '').trim());

      const sanitizeToneMap = (rawMap: unknown): Record<string, string> => {
        const out: Record<string, string> = {};
        if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return out;
        for (const [k, v] of Object.entries(rawMap as Record<string, unknown>)) {
          if (/^\d+$/.test(k) && typeof v === 'string' && v.trim()) {
            out[k] = v.trim().slice(0, 160);
          }
        }
        return out;
      };

      const enrichment = {
        characterEnrichments: Array.isArray(parsedJson.characterEnrichments)
          ? parsedJson.characterEnrichments
              .filter((x) => x && typeof x === 'object' && typeof (x as Record<string, unknown>).code === 'string')
              .map((x) => {
                const rec = x as Record<string, unknown>;
                return {
                  code: String(rec.code).trim().toUpperCase().slice(0, 32),
                  visualDnaEn: typeof rec.visualDnaEn === 'string' ? rec.visualDnaEn.trim().slice(0, 2500) : '',
                  defaultOutfitEn: typeof rec.defaultOutfitEn === 'string' ? rec.defaultOutfitEn.trim().slice(0, 1200) : '',
                  signaturePropsEn: typeof rec.signaturePropsEn === 'string' ? rec.signaturePropsEn.trim().slice(0, 800) : ''
                };
              })
          : [],
        locationEnrichments: Array.isArray(parsedJson.locationEnrichments)
          ? parsedJson.locationEnrichments
              .filter((x) => x && typeof x === 'object' && typeof (x as Record<string, unknown>).code === 'string')
              .map((x) => {
                const rec = x as Record<string, unknown>;
                return {
                  code: String(rec.code).trim().toUpperCase().slice(0, 32),
                  settingDnaEn: typeof rec.settingDnaEn === 'string' ? rec.settingDnaEn.trim().slice(0, 2500) : '',
                  lightingTimeEn: typeof rec.lightingTimeEn === 'string' ? rec.lightingTimeEn.trim().slice(0, 800) : '',
                  keyPropsEn: typeof rec.keyPropsEn === 'string' ? rec.keyPropsEn.trim().slice(0, 1200) : '',
                  colorPaletteEn: typeof rec.colorPaletteEn === 'string' ? rec.colorPaletteEn.trim().slice(0, 600) : ''
                };
              })
          : [],
        hooks: Array.isArray(parsedJson.hooks)
          ? parsedJson.hooks.map((h) => String(h ?? '').trim()).filter(Boolean).slice(0, 5)
          : [],
        storyBeats: Array.isArray(parsedJson.storyBeats)
          ? parsedJson.storyBeats.map((b) => String(b ?? '').trim()).filter(Boolean).slice(0, 20)
          : [],
        onScreenCaptions: Array.isArray(parsedJson.onScreenCaptions)
          ? parsedJson.onScreenCaptions.map((c) => String(c ?? '').trim()).filter(Boolean).slice(0, 16)
          : [],
        emotionToneByIndex: sanitizeToneMap(parsedJson.emotionToneByIndex),
        modelUsed: modelName
      };

      recordSuccessLog('script', Date.now() - started);
      res.json({
        ok: true,
        enrichTarget: 'raw_script',
        modelUsed: modelName,
        enrichment
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const errStatus = Number((err as { status?: number })?.status || 0);
      const isQuota = errStatus === 429 || /\b429\b|RESOURCE_EXHAUSTED|quota/i.test(msg);
      const isTimeout = errStatus === 504 || /DEADLINE_EXCEEDED|timeout/i.test(msg);
      const httpStatus = isQuota ? 429 : isTimeout ? 504 : 502;
      recordErrorLog('script', 'ENRICH_RAW_FAILED', msg);
      res.status(httpStatus).json({
        ok: false,
        enrichTarget: 'raw_script',
        model: modelName,
        errorType: isQuota ? 'QUOTA_EXCEEDED' : isTimeout ? 'MODEL_TIMEOUT' : 'ENRICH_RAW_FAILED',
        error: isQuota
          ? formatGeminiQuotaErrorMessage(modelName, err).message
          : `Model "${modelName}" không thể hoàn thiện kịch bản (không tự động fallback): ${msg}`
      });
    }
  });

  router.post('/agent/run', requireAuth, async (req: Request, res: Response) => {
    const user = (req as Request & { user: VerifiedUser }).user;
    const {
      agentId,
      mode = 'standard',
      channelId = 'default',
      itemId = null,
      contextXml,
      overrideConfig,
      upstreamImageGenResult = null,
      surgicalRepairInput = null,
      targetDurationPolicy = null
    } = req.body || {};

    if (!agentId || !(agentId in DEFAULT_AGENTS_CONFIG)) {
      res.status(400).json({
        error: `Agent không hợp lệ: ${String(agentId)}.`,
        errorType: 'INVALID_AGENT',
        retryable: false
      });
      return;
    }

    const isProductionStep = agentId === 'image_gen' || agentId === 'video_gen';
    const isManualSurgicalRepair = Boolean(
      isProductionStep &&
        surgicalRepairInput &&
        typeof surgicalRepairInput === 'object' &&
        surgicalRepairInput.currentResult &&
        typeof surgicalRepairInput.currentResult === 'object'
    );

    if (!isManualSurgicalRepair && (typeof contextXml !== 'string' || !contextXml.trim())) {
      res.status(400).json({
        error: 'Thiếu dữ liệu ngữ cảnh (contextXml) để gửi cho Agent.',
        errorType: 'EMPTY_CONTEXT',
        retryable: false
      });
      return;
    }

    const effectiveContextXml = typeof contextXml === 'string' ? contextXml : '';

    if (effectiveContextXml.length > runtimeConfig.maxInputChars) {
      recordErrorLog(agentId, 'INPUT_TOO_LARGE', 'Vượt quá giới hạn ký tự đầu vào');
      res.status(400).json({
        error: `Ngữ cảnh đầu vào (${effectiveContextXml.length.toLocaleString('vi-VN')} ký tự) vượt quá giới hạn cho phép MAX_INPUT_CHARS (${runtimeConfig.maxInputChars.toLocaleString('vi-VN')} ký tự). Hệ thống không cắt ngầm; vui lòng rút gọn phần ghi chú hoặc dữ liệu đầu vào.`,
        errorType: 'INPUT_TOO_LARGE',
        retryable: false
      });
      return;
    }

    const flags = getOptimizationFlags();

    // Kiểm tra Cầu chì (Circuit Breaker - Mục 6)
    if (flags.enableCircuitBreaker && circuitBreakerOpenUntilMs > Date.now()) {
      const remainSec = Math.max(1, Math.ceil((circuitBreakerOpenUntilMs - Date.now()) / 1000));
      recordErrorLog(agentId, 'CIRCUIT_BREAKER_OPEN', 'Cầu chì đang ngắt tạm thời');
      res.status(503).json({
        error: `Hệ thống tạm ngưng gọi Gemini trong ${remainSec} giây do 5 lệnh liên tiếp trước đó gặp lỗi máy chủ/quá tải. Vui lòng thử lại sau ít giây.`,
        errorType: 'CIRCUIT_BREAKER_OPEN',
        retryable: true
      });
      return;
    }

    const safeChannelId =
      typeof channelId === 'string' && channelId.trim() ? channelId.trim().slice(0, 128) : 'default';
    const safeItemId =
      typeof itemId === 'string' && itemId.trim() ? itemId.trim().slice(0, 128) : null;

    // Khóa không cho chạy trùng cùng một bước theo (channelId, agentId, itemId) (Mục 5 & O3)
    const lockKey = `${user.uid}:${safeChannelId}:${agentId}:${safeItemId || 'channel'}`;
    if (flags.enableDuplicateCallLock && activeStepLocks.has(lockKey)) {
      const existingRunId = activeRunIdByLockKey.get(lockKey);
      const existingRec = existingRunId ? agentRunRegistry.get(existingRunId) : undefined;
      res.status(409).json({
        error: 'Bước này đang được chạy, vui lòng đợi hoàn tất trước khi bấm chạy lại.',
        errorType: 'CONCURRENT_RUN',
        retryable: false,
        serverTimeMs: Date.now(),
        activeRun:
          existingRec && existingRec.uid === user.uid ? toPublicRunSnapshot(existingRec) : null
      });
      return;
    }

    // Kiểm tra giới hạn theo phút (RATE_LIMIT_PER_MINUTE)
    const now = Date.now();
    const recentTimestamps = (userMinuteTimestamps.get(user.uid) || []).filter((t) => now - t < 60_000);
    if (recentTimestamps.length >= runtimeConfig.rateLimitPerMinute) {
      recordErrorLog(agentId, 'RATE_LIMIT_MINUTE', 'Vượt giới hạn số lượt mỗi phút');
      res.status(429).json({
        error: `Bạn đã vượt giới hạn ${runtimeConfig.rateLimitPerMinute} lượt chạy mỗi phút. Vui lòng đợi ít giây rồi thử lại.`,
        errorType: 'RATE_LIMIT_MINUTE',
        retryable: true
      });
      return;
    }

    // Kiểm tra giới hạn ngày của người dùng (DAILY_RUN_LIMIT) và toàn hệ thống (GLOBAL_DAILY_RUN_LIMIT)
    const todayId = getTodayDateIdVN();
    const userDayKey = `${todayId}:${user.uid}`;
    const currentUserRuns = userDailyCounts.get(userDayKey) || 0;
    const currentGlobalRuns = globalDailyCounts.get(todayId) || 0;
    const currentUserTokens = userDailyTokensMap.get(userDayKey) || 0;

    if (currentUserRuns >= runtimeConfig.dailyRunLimit) {
      recordErrorLog(agentId, 'DAILY_LIMIT_EXCEEDED', 'Vượt giới hạn lượt chạy trong ngày');
      res.status(429).json({
        error: `Đã đạt giới hạn lượt chạy trong ngày (${currentUserRuns}/${runtimeConfig.dailyRunLimit} lượt). Vui lòng quay lại vào ngày mai hoặc điều chỉnh DAILY_RUN_LIMIT.`,
        errorType: 'DAILY_LIMIT_EXCEEDED',
        retryable: false
      });
      return;
    }

    if (currentGlobalRuns >= runtimeConfig.globalDailyRunLimit) {
      recordErrorLog(agentId, 'GLOBAL_DAILY_LIMIT_EXCEEDED', 'Vượt giới hạn toàn hệ thống trong ngày');
      res.status(429).json({
        error: `Hệ thống đã đạt giới hạn tổng số lượt chạy trong ngày (${runtimeConfig.globalDailyRunLimit} lượt).`,
        errorType: 'GLOBAL_DAILY_LIMIT_EXCEEDED',
        retryable: false
      });
      return;
    }

    // Kiểm tra DAILY_TOKEN_LIMIT khi công tắc được bật (Mục 1: cảnh báo ở 80%, chặn ở 100%)
    const tokenLimitEnabled = runtimeConfig.dailyTokenLimitEnabled || flags.enableDailyTokenLimit;
    if (
      tokenLimitEnabled &&
      runtimeConfig.dailyTokenLimit > 0 &&
      currentUserTokens >= runtimeConfig.dailyTokenLimit
    ) {
      recordErrorLog(agentId, 'DAILY_TOKEN_LIMIT_EXCEEDED', 'Vượt giới hạn token trong ngày');
      res.status(429).json({
        error: `Đã đạt 100% giới hạn token trong ngày (${currentUserTokens.toLocaleString('vi-VN')}/${runtimeConfig.dailyTokenLimit.toLocaleString('vi-VN')} token). Vui lòng đợi sang ngày mới hoặc điều chỉnh DAILY_TOKEN_LIMIT.`,
        errorType: 'DAILY_TOKEN_LIMIT_EXCEEDED',
        retryable: false
      });
      return;
    }

    // Mỗi lần bấm "Chạy" tính đúng 1 lượt, kể cả thử lại tự động hoặc người dùng bấm Hủy (Mục 6 & Mục 12)
    userDailyCounts.set(userDayKey, currentUserRuns + 1);
    globalDailyCounts.set(todayId, currentGlobalRuns + 1);
    recentTimestamps.push(now);
    userMinuteTimestamps.set(user.uid, recentTimestamps);

    activeStepLocks.add(lockKey);
    const abortController = new AbortController();
    activeAbortControllers.set(lockKey, abortController);
    const runId = `run_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
    activeRunIdByLockKey.set(lockKey, runId);

    // Không tự động hủy Gemini khi trình duyệt reload/đứt kết nối HTTP: giữ phiên chạy tiếp trên server
    // để người dùng sau khi tải lại trang thấy tiến trình đang chạy và nhận lại kết quả tự động.
    // Chỉ lệnh chủ động POST /api/agent/cancel mới gọi abortController.abort().
    let clientDisconnected = false;
    const onResClose = () => {
      if (!res.writableEnded) {
        clientDisconnected = true;
      }
    };
    res.on('close', onResClose);

    const startTime = Date.now();
    let totalPromptTokens = 0;
    let totalOutputTokens = 0;
    let totalThoughtsTokens = 0;
    let totalCachedTokens = 0;
    let totalSearchQueries = 0;
    let totalApiAttempts = 0;
    let lastFinishReason = 'STOP';
    let lastThinkingParamUsed = 'none';

    const effectiveCfg = getEffectiveAgentConfig(agentId as AgentId, overrideConfig, {
      economyMode: flags.enableEconomyMode
    });
    const configuredModel = resolveModelName(effectiveCfg.modelKey);
    // Luôn gọi đúng model đã cấu hình trong env; không tự động chuyển sang model dự phòng
    const targetModel = configuredModel;
    const targetTemperature = Math.max(0, Math.min(1, effectiveCfg.temperature));
    const targetSearch = mode === 'platform_profile_draft' ? true : effectiveCfg.search;

    const runRecord: ServerAgentRunRecord = {
      runId,
      uid: user.uid,
      lockKey,
      channelId: safeChannelId,
      agentId: agentId as AgentId,
      itemId: safeItemId,
      mode: String(mode || 'standard'),
      status: 'running',
      startedAt: startTime,
      updatedAt: startTime,
      completedAt: null,
      modelUsed: targetModel
    };
    agentRunRegistry.set(runId, runRecord);
    pruneAgentRunRegistry(startTime);

    const finalizeRunRecord = (outcome: {
      status: 'completed' | 'failed' | 'cancelled';
      result?: AgentResultPayload | null;
      error?: string | null;
      errorType?: string | null;
      retryable?: boolean;
      durationMs?: number;
    }) => {
      if (outcome.status === 'cancelled' || abortController.signal.aborted) {
        agentRunRegistry.delete(runId);
        return;
      }
      const canRespondDirectly = !clientDisconnected && !res.headersSent && !res.destroyed;
      if (canRespondDirectly) {
        // Kết quả sẽ được trả trực tiếp qua HTTP response hiện tại -> không cần giữ bản sao khôi phục
        agentRunRegistry.delete(runId);
        return;
      }
      const nowDone = Date.now();
      runRecord.status = outcome.status;
      runRecord.updatedAt = nowDone;
      runRecord.completedAt = nowDone;
      runRecord.durationMs = outcome.durationMs;
      if (outcome.status === 'completed') {
        runRecord.result = outcome.result ?? null;
        runRecord.error = null;
        runRecord.errorType = null;
      } else {
        runRecord.result = null;
        runRecord.error = outcome.error ?? 'Lỗi không xác định khi chạy Agent.';
        runRecord.errorType = outcome.errorType ?? 'API_ERROR';
        runRecord.retryable = Boolean(outcome.retryable ?? true);
      }
      agentRunRegistry.set(runId, runRecord);
      pruneAgentRunRegistry(nowDone);
    };

    let systemInstruction =
      mode === 'platform_profile_draft'
        ? PLATFORM_PROFILE_DRAFT_INSTRUCTION
        : effectiveCfg.systemInstruction;

    // Mục 5c: Thêm chỉ dẫn giới hạn truy vấn tìm kiếm khi Search bật (tránh gắn trùng 2 lần)
    if (
      targetSearch &&
      flags.enableSearchQueryCapHint &&
      !systemInstruction.includes('Dùng tối đa')
    ) {
      systemInstruction = `${systemInstruction}\n\n${buildSearchQueriesCapHint(
        OPTIMIZATION_CONSTANTS.MAX_SEARCH_QUERIES_PER_CALL
      )}`;
    }

    const collectedGroundingSources: GroundingSource[] = [];
    let searchActiveOnAnyAttempt = false;
    const absorbGroundingSources = (sources?: GroundingSource[]) => {
      if (!Array.isArray(sources) || sources.length === 0) return;
      for (const gs of sources) {
        if (gs && gs.url) {
          collectedGroundingSources.push(gs);
        }
      }
    };

    let releaseSlot: (() => void) | null = null;

    try {
      releaseSlot = await acquireConcurrencySlot(abortController.signal);

      const invokeModelWithSelectiveRetry = async (opts: {
        promptContents: string;
        maxOutputTokens: number;
        thinkingTier: AgentThinkingTier;
      }): Promise<GeminiGenerateResult> => {
        let forceDisableThinking = false;
        let forceDisableSearch = false;
        let transientRetryCount = 0;
        const maxTransientRetries = flags.enableSelectiveRetryWithJitter
          ? OPTIMIZATION_CONSTANTS.MAX_TRANSIENT_RETRIES
          : 2;
        const maxInnerIterations = maxTransientRetries + 4;
        let innerIteration = 0;

        while (innerIteration < maxInnerIterations) {
          innerIteration += 1;
          if (abortController.signal.aborted) {
            const abortErr = new Error('Yêu cầu đã bị người dùng hủy.');
            (abortErr as Error & { code?: string }).code = 'ABORTED';
            throw abortErr;
          }

          totalApiAttempts += 1;
          const currentAttemptNum = totalApiAttempts;
          const resolvedThinking = forceDisableThinking
            ? { thinkingMode: 'none' as const, thinkingConfig: undefined, thinkingParamLabel: 'none' }
            : resolveThinkingParameterForModel(
                targetModel,
                opts.thinkingTier,
                flags.enableThinkingMapping
              );
          lastThinkingParamUsed = resolvedThinking.thinkingParamLabel;

          const useSearchThisAttempt =
            targetSearch && !forceDisableSearch && !isSearchDegraded(targetModel);
          if (useSearchThisAttempt) {
            searchActiveOnAnyAttempt = true;
          }

          let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
          try {
            let resGen: GeminiGenerateResult;
            try {
              resGen = await Promise.race([
                geminiGenerator({
                  model: targetModel,
                  contents: opts.promptContents,
                  systemInstruction,
                  temperature: targetTemperature,
                  search: useSearchThisAttempt,
                  maxOutputTokens: opts.maxOutputTokens,
                  agentId: agentId as AgentId,
                  mode,
                  attempt: currentAttemptNum,
                  thinkingTier: opts.thinkingTier,
                  forceDisableThinking,
                  signal: abortController.signal
                }),
                new Promise<never>((_, reject) => {
                  timeoutHandle = setTimeout(() => {
                    const err = new Error(`Yêu cầu vượt quá thời gian chờ (${runtimeConfig.agentTimeoutMs}ms).`);
                    (err as Error & { code?: string; status?: number }).code = 'TIMEOUT';
                    (err as Error & { code?: string; status?: number }).status = 504;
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

            totalPromptTokens +=
              resGen.promptTokens ??
              Math.max(1, Math.ceil((opts.promptContents.length + systemInstruction.length) / 4));
            totalOutputTokens +=
              resGen.outputTokens ?? Math.max(0, Math.ceil((resGen.text || '').length / 4));
            totalThoughtsTokens += resGen.thoughtsTokens ?? 0;
            totalCachedTokens += resGen.cachedTokens ?? 0;
            totalSearchQueries += resGen.searchQueryCount ?? 0;
            absorbGroundingSources(resGen.groundingSources);
            lastFinishReason = resGen.finishReason || 'STOP';
            if (resGen.thinkingParamUsed) {
              lastThinkingParamUsed = resGen.thinkingParamUsed;
            }

            recordCircuitBreakerOutcome(false);
            return resGen;
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            const code = (err as { code?: string })?.code || '';
            const status = Number((err as { status?: number })?.status || 0);
            const retryAfterMs = Number((err as { retryAfterMs?: number })?.retryAfterMs || 0);

            if (code === 'ABORTED' || abortController.signal.aborted) {
              throw err;
            }

            // Mục 4 & O8: Nếu API trả lỗi 400 do tham số thinking không tương thích -> bỏ tham số đó, thử lại 1 lần và ghi nhớ cho model đó
            const isThinking400 =
              !forceDisableThinking &&
              (status === 400 || /400|INVALID_ARGUMENT/i.test(message)) &&
              /thinking|thinkingLevel|thinkingBudget|thinking_config/i.test(message);

            if (isThinking400) {
              markModelThinkingUnsupported(targetModel);
              forceDisableThinking = true;
              continue;
            }

            // Nếu API trả lỗi 400 do model hiện tại không hỗ trợ công cụ googleSearch -> chỉ tắt search trên model đó
            const isSearchTool400 =
              targetSearch &&
              !forceDisableSearch &&
              (status === 400 || /400|INVALID_ARGUMENT/i.test(message)) &&
              /google_search|googleSearch|grounding|search tool|tools are not supported/i.test(message);

            if (isSearchTool400) {
              markSearchDegraded(targetModel);
              forceDisableSearch = true;
              continue;
            }

            // Nếu tên model không tồn tại trên endpoint (404 NOT_FOUND) -> báo lỗi ngay, KHÔNG chuyển sang model dự phòng
            // Mục 6 & O6: KHÔNG thử lại với 400, 401, 403, 404, SAFETY_BLOCKED
            const isNonRetryable =
              code === 'SAFETY_BLOCKED' ||
              code === 'MISSING_API_KEY' ||
              status === 400 ||
              status === 401 ||
              status === 403 ||
              status === 404 ||
              /\b(400|401|403|404)\b|INVALID_ARGUMENT|PERMISSION_DENIED|UNAUTHENTICATED|NOT_FOUND|is not found for API version|safety|blocked/i.test(
                message
              );

            if (isNonRetryable) {
              throw err;
            }

            const isOverloadOrServerErr =
              code === 'TIMEOUT' ||
              status === 500 ||
              status === 502 ||
              status === 503 ||
              status === 504 ||
              /500|502|503|504|UNAVAILABLE|timeout|thời gian chờ|network|high demand|overloaded/i.test(
                message
              );

            const isQuotaErr = status === 429 || /429|RESOURCE_EXHAUSTED|quota/i.test(message);
            const parsedQuota = isQuotaErr ? parseGeminiQuotaErrorDetails(err) : null;
            // Nếu Google báo giới hạn cứng bằng 0 hoặc đã hết lượt trong ngày (RPD) -> dừng ngay, không retry vô ích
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
            // Thử lại trên ĐÚNG model đã cấu hình trong env (tuyệt đối không chuyển sang model dự phòng khác) và giữ nguyên Google Search

            // Mục 6: Thời gian chờ có jitter và tôn trọng Retry-After / RetryInfo từ Google (trần maxRetryDelayMs)
            const effectiveRetryAfterMs =
              retryAfterMs > 0 ? retryAfterMs : parsedQuota?.retryAfterMs || 0;
            const baseWait =
              effectiveRetryAfterMs > 0
                ? effectiveRetryAfterMs
                : isOverloadOrServerErr
                  ? 250 * transientRetryCount
                  : 400 * Math.pow(2, transientRetryCount - 1);
            const jitter = Math.floor(Math.random() * 150);
            const waitMs = Math.min(runtimeConfig.maxRetryDelayMs, baseWait + jitter);
            await new Promise<void>((resolve, reject) => {
              if (abortController.signal.aborted) {
                const abortErr = new Error('Yêu cầu đã bị người dùng hủy.');
                (abortErr as Error & { code?: string }).code = 'ABORTED';
                reject(abortErr);
                return;
              }
              const onAbort = () => {
                clearTimeout(sleepTimer);
                const abortErr = new Error('Yêu cầu đã bị người dùng hủy.');
                (abortErr as Error & { code?: string }).code = 'ABORTED';
                reject(abortErr);
              };
              const sleepTimer = setTimeout(() => {
                abortController.signal.removeEventListener('abort', onAbort);
                resolve();
              }, waitMs);
              abortController.signal.addEventListener('abort', onAbort, { once: true });
            });
          }
        }
        throw new Error('Đã vượt quá giới hạn số lần thử lại an toàn cho lượt gọi Gemini API.');
      };

      // Lần gọi 1 (hoặc bỏ qua lượt sinh mới khi chạy chế độ vá thủ công 1 lượt trên JSON hiện có)
      let validation: ReturnType<typeof parseAndValidateAgentJson>;
      let locallyRepaired = false;
      let jsonRetried = false;
      let maxTokensRetried = false;
      let rawResponse: GeminiGenerateResult = {
        text: '',
        groundingSources: [],
        finishReason: 'STOP'
      };

      if (isManualSurgicalRepair) {
        const currentRaw = surgicalRepairInput.currentResult as AgentResultPayload;
        const cleanCurrent = stripQualityAuditMetaFromResult(currentRaw) || currentRaw;
        validation = { valid: true, data: cleanCurrent };
      } else {
        if (runtimeConfig.simulateTruncatedOutput === 'once' || runtimeConfig.simulateTruncatedOutput === 'always') {
          totalApiAttempts += 1;
          totalPromptTokens += Math.ceil(effectiveContextXml.length / 4);
          totalOutputTokens += 512;
          lastFinishReason = 'MAX_TOKENS';
          lastThinkingParamUsed = effectiveCfg.thinkingLevel;
          rawResponse = {
            text: '{"core": {"niche_summary": "Đầu ra bị cắt giữa chừng do MAX_TOKENS',
            groundingSources: [],
            finishReason: 'MAX_TOKENS'
          };
          if (runtimeConfig.simulateTruncatedOutput === 'once') {
            runtimeConfig.simulateTruncatedOutput = 'off';
          }
        } else if (runtimeConfig.simulateInvalidJson === 'once' || runtimeConfig.simulateInvalidJson === 'always') {
          totalApiAttempts += 1;
          totalPromptTokens += Math.ceil(effectiveContextXml.length / 4);
          totalOutputTokens += 64;
          lastFinishReason = 'STOP';
          lastThinkingParamUsed = effectiveCfg.thinkingLevel;
          rawResponse = {
            text: '{"core": "invalid_json_for_test_T13"}',
            groundingSources: [],
            finishReason: 'STOP'
          };
          if (runtimeConfig.simulateInvalidJson === 'once') {
            runtimeConfig.simulateInvalidJson = 'off';
          }
        } else {
          rawResponse = await invokeModelWithSelectiveRetry({
            promptContents: effectiveContextXml,
            maxOutputTokens: effectiveCfg.maxOutputTokens,
            thinkingTier: effectiveCfg.thinkingLevel
          });
        }

        // Kiểm tra trường hợp bị cắt do MAX_TOKENS (Mục 4 & O5: tách riêng khỏi JSON lỗi)
        let truncated = isLikelyTruncatedJson(rawResponse.text, rawResponse.finishReason);

        if (truncated && flags.enableTruncatedOutputRecovery) {
          maxTokensRetried = true;
          const ceiling = OPTIMIZATION_CONSTANTS.MAX_OUTPUT_TOKENS_CEILING[effectiveCfg.modelKey];
          const boostedMaxTokens = Math.min(
            ceiling,
            Math.round(effectiveCfg.maxOutputTokens * OPTIMIZATION_CONSTANTS.TRUNCATED_TOKEN_MULTIPLIER)
          );
          const loweredThinking = lowerThinkingTierByOneStep(effectiveCfg.thinkingLevel);

          if (runtimeConfig.simulateTruncatedOutput === 'always') {
            totalApiAttempts += 1;
            totalPromptTokens += Math.ceil(effectiveContextXml.length / 4);
            totalOutputTokens += 768;
            lastFinishReason = 'MAX_TOKENS';
            rawResponse = {
              text: '{"core": {"niche_summary": "Vẫn bị cắt sau khi tăng 1.5x',
              groundingSources: [],
              finishReason: 'MAX_TOKENS'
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
          const durationMs = Date.now() - startTime;
          recordUsageCall({
            uid: user.uid,
            agentId: agentId as AgentId,
            model: targetModel,
            thinkingParamUsed: lastThinkingParamUsed,
            promptTokens: totalPromptTokens,
            outputTokens: totalOutputTokens,
            thoughtsTokens: totalThoughtsTokens,
            cachedTokens: totalCachedTokens,
            searchQueryCount: totalSearchQueries,
            latencyMs: durationMs,
            attempts: totalApiAttempts,
            finishReason: 'MAX_TOKENS',
            resultStatus: 'truncated'
          });
          const truncatedMsg =
            'Đầu ra bị cắt giữa chừng do đạt giới hạn độ dài (MAX_TOKENS), không phải lỗi cú pháp JSON thông thường. Hãy bấm Thử lại hoặc thu gọn yêu cầu.';
          recordErrorLog(agentId, 'OUTPUT_TRUNCATED', 'Đầu ra bị cắt do vượt MAX_TOKENS');
          finalizeRunRecord({
            status: 'failed',
            error: truncatedMsg,
            errorType: 'OUTPUT_TRUNCATED',
            retryable: true,
            durationMs
          });
          if (!res.headersSent && !res.destroyed) {
            res.status(422).json({
              error: truncatedMsg,
              errorType: 'OUTPUT_TRUNCATED',
              resultStatus: 'truncated',
              maxTokensRetried,
              retryable: true
            });
          }
          return;
        }

        // Kiểm tra JSON & sửa cục bộ trước khi gọi lại API (Mục 5)
        validation = parseAndValidateAgentJson(rawResponse.text, agentId as AgentId, mode);

        if (!validation.valid && flags.enableLocalJsonRepair) {
          const repairedText = repairMalformedAgentJson(rawResponse.text);
          if (repairedText !== rawResponse.text) {
            const repairedValidation = parseAndValidateAgentJson(repairedText, agentId as AgentId, mode);
            if (repairedValidation.valid) {
              validation = repairedValidation;
              locallyRepaired = true;
            }
          }
        }

        // Nếu sửa cục bộ vẫn không hợp lệ: tự thử lại 1 lần qua API kèm lỗi kiểm tra schema (Mục 12 & T13)
        if (!validation.valid) {
          jsonRetried = true;
          const retryPrompt = [
            effectiveContextXml,
            `<schema_validation_error>`,
            `Phản hồi JSON ở lần thử trước không hợp lệ với lỗi: "${validation.error}".`,
            `Hãy sửa lại và CHỈ trả về một đối tượng JSON hợp lệ có đầy đủ các trường bắt buộc của ${agentId}.`,
            `</schema_validation_error>`
          ].join('\n');

          if (runtimeConfig.simulateInvalidJson === 'always') {
            totalApiAttempts += 1;
            totalPromptTokens += Math.ceil(retryPrompt.length / 4);
            totalOutputTokens += 64;
            rawResponse = {
              text: '{"core": "still_invalid_json_for_test_T13"}',
              groundingSources: [],
              finishReason: 'STOP'
            };
          } else {
            rawResponse = await invokeModelWithSelectiveRetry({
              promptContents: retryPrompt,
              maxOutputTokens: effectiveCfg.maxOutputTokens,
              thinkingTier: effectiveCfg.thinkingLevel
            });
          }
          validation = parseAndValidateAgentJson(rawResponse.text, agentId as AgentId, mode);
          if (!validation.valid && flags.enableLocalJsonRepair) {
            const repairedRetry = repairMalformedAgentJson(rawResponse.text);
            const repairedCheck = parseAndValidateAgentJson(repairedRetry, agentId as AgentId, mode);
            if (repairedCheck.valid) {
              validation = repairedCheck;
              locallyRepaired = true;
            }
          }
        }

        if (!validation.valid) {
          const durationMs = Date.now() - startTime;
          recordUsageCall({
            uid: user.uid,
            agentId: agentId as AgentId,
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
            resultStatus: 'json_error'
          });
          const invalidJsonMsg = `Đầu ra JSON từ mô hình không hợp lệ sau khi đã tự động thử lại 1 lần: ${validation.error}`;
          recordErrorLog(agentId, 'INVALID_JSON', validation.error);
          finalizeRunRecord({
            status: 'failed',
            error: invalidJsonMsg,
            errorType: 'INVALID_JSON',
            retryable: true,
            durationMs
          });
          if (!res.headersSent && !res.destroyed) {
            res.status(422).json({
              error: invalidJsonMsg,
              errorType: 'INVALID_JSON',
              resultStatus: 'json_error',
              jsonRetried: true,
              retryable: true
            });
          }
          return;
        }
      }

      // Đối soát nguồn thực tế: ưu tiên tuyệt đối Google Search Grounding, chặn URL giả định/bịa đặt
      absorbGroundingSources(rawResponse.groundingSources);
      const effectiveSearchUsed =
        targetSearch && (searchActiveOnAnyAttempt || collectedGroundingSources.length > 0 || totalSearchQueries > 0);
      validation.data.sources = reconcileAgentGroundingSources({
        searchEnabled: effectiveSearchUsed,
        groundingSources: collectedGroundingSources,
        modelSources: validation.data.sources
      });
      if (agentId === 'research') {
        validation.data = sanitizeResearchCompetitorUrls(
          validation.data,
          collectedGroundingSources
        );
      }

      if (agentId === 'post_publisher') {
        const ws = getOrCreateSearchWorkspace(user.uid);
        const ch = ws.channels.find((c) => c.id === channelId);
        validation.data = enrichPostPublisherResult({
          result: validation.data,
          platformIdOrName: ch?.platformId || 'default'
        });
      }

      // Tầng 2 & Tầng 3 cho Bước 6a (image_gen) và Bước 6b (video_gen):
      // Auto-Patch (0 token) -> Production Quality Linter -> Auto Surgical Self-Repair (cứng tối đa 1 lượt + Safe Fallback)
      let qualityReport: (ProductionQualityAuditMeta & { issues: ProductionLintIssue[] }) | undefined;
      if (isProductionStep) {
        const prodStep = agentId as ProductionAgentStep;
        const cleanUpstream6a =
          prodStep === 'video_gen' && upstreamImageGenResult && typeof upstreamImageGenResult === 'object'
            ? stripQualityAuditMetaFromResult(upstreamImageGenResult as AgentResultPayload)
            : null;
        const sanitizedDurationPolicy =
          prodStep === 'video_gen' ? sanitizeIncomingDurationPolicy(targetDurationPolicy) : null;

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
        const issuesTriggeringRepair = includeWarningsInRepair
          ? originalLint.issues
          : originalLint.errors;

        if (
          issuesTriggeringRepair.length > 0 &&
          MAX_AUTO_SURGICAL_REPAIR_PASSES >= 1 &&
          !abortController.signal.aborted
        ) {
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
            ...(styleLockSummary ? { styleLockSummary } : {})
          });

          try {
            const repairRaw = await invokeModelWithSelectiveRetry({
              promptContents: repairPrompt,
              maxOutputTokens: effectiveCfg.maxOutputTokens,
              thinkingTier: lowerThinkingTierByOneStep(effectiveCfg.thinkingLevel)
            });

            const repairTruncated = isLikelyTruncatedJson(repairRaw.text, repairRaw.finishReason);
            let candidateRepaired: AgentResultPayload | null = null;
            let candidateLint: ReturnType<typeof lintProductionJson> | null = null;
            let candidatePatchNotes: string[] = [];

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
            const repairErrCode = (repairErr as { code?: string })?.code || '';
            if (repairErrCode === 'ABORTED' || abortController.signal.aborted) {
              throw repairErr;
            }
            // Safe Fallback: bất kỳ lỗi API/timeout/mạng nào ở lượt tự vá đều giữ nguyên bản gốc đã Auto-Patch 0 token
            finalResult = originalPatched;
            finalLint = originalLint;
            autoRepairedByAi = false;
            repairFallbackUsed = true;
          }
        }

        const auditMeta: ProductionQualityAuditMeta = {
          autoPatchedNotes: mergedAutoPatchNotes,
          autoRepairedByAi,
          repairPassesUsed,
          repairFallbackUsed,
          remainingErrorCount: finalLint.errorCount,
          remainingWarningCount: finalLint.warningCount,
          auditedAt: new Date().toISOString()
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
        agentId: agentId as AgentId,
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
        resultStatus: 'ok'
      });
      recordSuccessLog(agentId, durationMs);

      const updatedUserTokens = userDailyTokensMap.get(userDayKey) || 0;
      const tokenWarning80Pct =
        tokenLimitEnabled &&
        runtimeConfig.dailyTokenLimit > 0 &&
        updatedUserTokens >= runtimeConfig.dailyTokenLimit * 0.8;

      finalizeRunRecord({
        status: 'completed',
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
          ...(qualityReport ? { qualityReport } : {}),
          result: validation.data
        });
      }
    } catch (err) {
      const durationMs = Date.now() - startTime;
      const rawMsg = err instanceof Error ? err.message : String(err);
      const code = (err as { code?: string })?.code || '';
      const status = Number((err as { status?: number })?.status || 0);

      if (code === 'ABORTED' || abortController.signal.aborted) {
        recordUsageCall({
          uid: user.uid,
          agentId: agentId as AgentId,
          model: targetModel,
          thinkingParamUsed: lastThinkingParamUsed,
          promptTokens: totalPromptTokens,
          outputTokens: totalOutputTokens,
          thoughtsTokens: totalThoughtsTokens,
          cachedTokens: totalCachedTokens,
          searchQueryCount: totalSearchQueries,
          latencyMs: durationMs,
          attempts: Math.max(1, totalApiAttempts),
          finishReason: 'ABORTED',
          resultStatus: 'api_error'
        });
        finalizeRunRecord({ status: 'cancelled', durationMs });
        if (!res.headersSent && !res.destroyed) {
          res.status(499).json({
            error: 'Đã hủy lệnh chạy theo yêu cầu của người dùng (lượt chạy vẫn được tính vào giới hạn ngày).',
            errorType: 'CANCELLED',
            retryable: true
          });
        }
        return;
      }

      let vietnameseError = `Lỗi khi gọi model "${targetModel}": ${rawMsg}`;
      let errorType = 'API_ERROR';
      let resultStatus: UsageCallResultStatus = 'api_error';
      let httpStatus = 502;
      let retryable = true;

      let quotaDetails: ReturnType<typeof parseGeminiQuotaErrorDetails> | undefined;

      if (code === 'SAFETY_BLOCKED' || /safety|blocked/i.test(rawMsg)) {
        vietnameseError =
          'Nội dung phản hồi bị bộ lọc an toàn của Gemini chặn. Hãy điều chỉnh ghi chú hoặc hồ sơ kênh rồi thử lại.';
        errorType = 'SAFETY_BLOCKED';
        resultStatus = 'blocked';
        httpStatus = 422;
        retryable = false;
      } else if (code === 'TIMEOUT' || /timeout|thời gian chờ/i.test(rawMsg)) {
        vietnameseError = `Kết nối tới model "${targetModel}" bị quá thời gian chờ (Timeout) sau khi đã tự thử lại. Vui lòng bấm Thử lại.`;
        errorType = 'TIMEOUT';
      } else if (/503|UNAVAILABLE|high demand/i.test(rawMsg)) {
        vietnameseError = `Model "${targetModel}" cấu hình trong env hiện đang quá tải tạm thời (503 High Demand). Hệ thống không tự chuyển sang model khác — vui lòng đợi ít giây rồi bấm Thử lại hoặc đổi cấu hình MODEL_PRO/MODEL_FLASH trong env.`;
        errorType = 'MODEL_OVERLOADED';
        httpStatus = 503;
      } else if (status === 429 || /429|RESOURCE_EXHAUSTED|quota/i.test(rawMsg)) {
        const formattedQuota = formatGeminiQuotaErrorMessage(targetModel, err);
        vietnameseError = formattedQuota.message;
        quotaDetails = formattedQuota.details;
        errorType = 'QUOTA_EXCEEDED';
        httpStatus = 429;
      } else if (code === 'MISSING_API_KEY' || /API_KEY/i.test(rawMsg)) {
        vietnameseError = 'Chưa cấu hình khóa GEMINI_API_KEY hợp lệ trong mục Secrets trên server.';
        errorType = 'MISSING_API_KEY';
        httpStatus = 401;
        retryable = false;
      } else if (status === 404 || /\b404\b|NOT_FOUND|is not found for API version/i.test(rawMsg)) {
        vietnameseError = `Model "${targetModel}" cấu hình trong env không tồn tại hoặc không khả dụng trên Gemini API (404 NOT_FOUND). Hệ thống không tự động chuyển sang model dự phòng — vui lòng kiểm tra lại MODEL_PRO / MODEL_FLASH trong .env. Chi tiết: ${rawMsg}`;
        errorType = 'MODEL_NOT_FOUND';
        httpStatus = 404;
        retryable = false;
      } else if (status === 403 || /\b403\b|PERMISSION_DENIED/i.test(rawMsg)) {
        vietnameseError = `Khóa API hiện tại không có quyền sử dụng model "${targetModel}" (403 PERMISSION_DENIED). Hệ thống không tự động chuyển sang model dự phòng — vui lòng kiểm tra lại khóa API hoặc cấu hình model trong .env. Chi tiết: ${rawMsg}`;
        errorType = 'MODEL_PERMISSION_DENIED';
        httpStatus = 403;
        retryable = false;
      } else if (status === 400 || status === 401 || /\b(400|401)\b|INVALID_ARGUMENT|UNAUTHENTICATED/i.test(rawMsg)) {
        httpStatus = status === 401 || /\b401\b|UNAUTHENTICATED/i.test(rawMsg) ? 401 : 400;
        errorType = httpStatus === 401 ? 'UNAUTHENTICATED' : 'INVALID_ARGUMENT';
        vietnameseError = `Model "${targetModel}" từ chối yêu cầu (HTTP ${httpStatus}): ${rawMsg}`;
        retryable = false;
      }

      recordUsageCall({
        uid: user.uid,
        agentId: agentId as AgentId,
        model: targetModel,
        thinkingParamUsed: lastThinkingParamUsed,
        promptTokens: totalPromptTokens,
        outputTokens: totalOutputTokens,
        thoughtsTokens: totalThoughtsTokens,
        cachedTokens: totalCachedTokens,
        searchQueryCount: totalSearchQueries,
        latencyMs: durationMs,
        attempts: Math.max(1, totalApiAttempts),
        finishReason: resultStatus === 'blocked' ? 'SAFETY' : 'ERROR',
        resultStatus
      });

      recordErrorLog(agentId, errorType, vietnameseError);
      finalizeRunRecord({
        status: 'failed',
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
          ...(quotaDetails ? { quotaDetails } : {})
        });
      }
    } finally {
      res.off('close', onResClose);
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
    const { attachMediaAndBudgetRoutes } = await import('./mediaHandler');
    const subRouter = express.Router();
    attachMediaAndBudgetRoutes({
      router: subRouter,
      requireAuth
    });
    return subRouter;
  });

  router.use((req, res, next) => {
    if (
      req.path !== '/media' &&
      !req.path.startsWith('/media/') &&
      req.path !== '/testing' &&
      !req.path.startsWith('/testing/')
    ) {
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
