import { AgentModelTier, AgentThinkingTier } from '../types/domain';

/**
 * Tập tin duy nhất khai báo tên model Gemini (3 tầng PRO / FLASH / LITE) và cấu hình thinkingMode.
 * Đọc trực tiếp biến môi trường MODEL_PRO, MODEL_FLASH, MODEL_LITE trên server (hoặc bản ghi đè runtime do người dùng chọn).
 * Tuyệt đối KHÔNG tự động chuyển sang model dự phòng khác khi model cấu hình lỗi.
 */

export const DEFAULT_PRO_MODEL = 'gemini-4-neon';
export const DEFAULT_FLASH_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_LITE_MODEL = 'gemini-3.1-flash-lite';
export const DEFAULT_IMAGE_MODEL = 'gemini-nano-banana-2.1';
export const DEFAULT_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
export const DEFAULT_MUSIC_MODEL = 'lyria-3-clip-preview';

export const MODEL_VIDEO_OMNI = 'gemini-omni-1.2-flash';
export const MODEL_TTS_LITE = 'gemini-3.8-flash-lite-tts';
export const MODEL_TTS_PRO = 'gemini-3.8-flash-tts';

export interface RuntimeModelTierOverrides {
  modelPro?: string;
  modelFlash?: string;
  modelLite?: string;
  modelImage?: string;
  modelTts?: string;
  modelMusic?: string;
}

let runtimeModelTierOverrides: RuntimeModelTierOverrides = {};

export function getRuntimeModelTierOverrides(): RuntimeModelTierOverrides {
  return { ...runtimeModelTierOverrides };
}

export function hasActiveRuntimeModelOverrides(): boolean {
  return Boolean(
    runtimeModelTierOverrides.modelPro ||
      runtimeModelTierOverrides.modelFlash ||
      runtimeModelTierOverrides.modelLite ||
      runtimeModelTierOverrides.modelImage ||
      runtimeModelTierOverrides.modelTts ||
      runtimeModelTierOverrides.modelMusic
  );
}

export function setRuntimeModelTierOverrides(patch: RuntimeModelTierOverrides): RuntimeModelTierOverrides {
  const next: RuntimeModelTierOverrides = { ...runtimeModelTierOverrides };
  if (typeof patch.modelPro === 'string') {
    const clean = patch.modelPro.trim();
    if (clean) next.modelPro = clean;
    else delete next.modelPro;
  }
  if (typeof patch.modelFlash === 'string') {
    const clean = patch.modelFlash.trim();
    if (clean) next.modelFlash = clean;
    else delete next.modelFlash;
  }
  if (typeof patch.modelLite === 'string') {
    const clean = patch.modelLite.trim();
    if (clean) next.modelLite = clean;
    else delete next.modelLite;
  }
  if (typeof patch.modelImage === 'string') {
    const clean = patch.modelImage.trim();
    if (clean) next.modelImage = clean;
    else delete next.modelImage;
  }
  if (typeof patch.modelTts === 'string') {
    const clean = patch.modelTts.trim();
    if (clean) next.modelTts = clean;
    else delete next.modelTts;
  }
  if (typeof patch.modelMusic === 'string') {
    const clean = patch.modelMusic.trim();
    if (clean) next.modelMusic = clean;
    else delete next.modelMusic;
  }
  runtimeModelTierOverrides = next;
  return { ...runtimeModelTierOverrides };
}

export function clearRuntimeModelTierOverrides(): void {
  runtimeModelTierOverrides = {};
}

function readEnvModelStrict(
  envKey:
    | 'MODEL_PRO'
    | 'MODEL_FLASH'
    | 'MODEL_LITE'
    | 'MODEL_IMAGE'
    | 'MODEL_IMAGE_GEN'
    | 'MODEL_TTS'
    | 'MODEL_MUSIC'
    | 'MODEL_MUSIC_LYRIA',
  defaultModel: string
): string {
  const runtimeEnv =
    typeof process !== 'undefined' && process.env
      ? process.env
      : ({} as Record<string, string | undefined>);
  const raw = runtimeEnv[envKey];
  if (typeof raw === 'string' && raw.trim()) {
    return raw.trim();
  }
  return defaultModel;
}

function readEnvImageModelStrict(): string {
  const runtimeEnv =
    typeof process !== 'undefined' && process.env
      ? process.env
      : ({} as Record<string, string | undefined>);
  const direct = runtimeEnv.MODEL_IMAGE;
  if (typeof direct === 'string' && direct.trim()) {
    return direct.trim();
  }
  const legacy = runtimeEnv.MODEL_IMAGE_GEN;
  if (typeof legacy === 'string' && legacy.trim()) {
    return legacy.trim();
  }
  return DEFAULT_IMAGE_MODEL;
}

function readEnvTtsModelStrict(): string {
  return readEnvModelStrict('MODEL_TTS', DEFAULT_TTS_MODEL);
}

function readEnvMusicModelStrict(): string {
  const runtimeEnv =
    typeof process !== 'undefined' && process.env
      ? process.env
      : ({} as Record<string, string | undefined>);
  const direct = runtimeEnv.MODEL_MUSIC;
  if (typeof direct === 'string' && direct.trim()) {
    return direct.trim();
  }
  const legacy = runtimeEnv.MODEL_MUSIC_LYRIA;
  if (typeof legacy === 'string' && legacy.trim()) {
    return legacy.trim();
  }
  return DEFAULT_MUSIC_MODEL;
}

export function getEnvConfiguredModels(): {
  modelPro: string;
  modelFlash: string;
  modelLite: string;
  modelImage: string;
  modelTts: string;
  modelMusic: string;
} {
  return {
    modelPro: readEnvModelStrict('MODEL_PRO', DEFAULT_PRO_MODEL),
    modelFlash: readEnvModelStrict('MODEL_FLASH', DEFAULT_FLASH_MODEL),
    modelLite: readEnvModelStrict('MODEL_LITE', DEFAULT_LITE_MODEL),
    modelImage: readEnvImageModelStrict(),
    modelTts: readEnvTtsModelStrict(),
    modelMusic: readEnvMusicModelStrict()
  };
}

export function getConfiguredProModel(): string {
  return runtimeModelTierOverrides.modelPro || readEnvModelStrict('MODEL_PRO', DEFAULT_PRO_MODEL);
}

export function getConfiguredFlashModel(): string {
  return (
    runtimeModelTierOverrides.modelFlash || readEnvModelStrict('MODEL_FLASH', DEFAULT_FLASH_MODEL)
  );
}

export function getConfiguredLiteModel(): string {
  return (
    runtimeModelTierOverrides.modelLite || readEnvModelStrict('MODEL_LITE', DEFAULT_LITE_MODEL)
  );
}

export function getConfiguredImageModel(): string {
  return runtimeModelTierOverrides.modelImage || readEnvImageModelStrict();
}

export function getConfiguredTtsModel(): string {
  return runtimeModelTierOverrides.modelTts || readEnvTtsModelStrict();
}

export function hasExplicitTtsModelConfig(): boolean {
  if (runtimeModelTierOverrides.modelTts) return true;
  const runtimeEnv =
    typeof process !== 'undefined' && process.env
      ? process.env
      : ({} as Record<string, string | undefined>);
  return Boolean(typeof runtimeEnv.MODEL_TTS === 'string' && runtimeEnv.MODEL_TTS.trim());
}

export function getConfiguredMusicModel(): string {
  return runtimeModelTierOverrides.modelMusic || readEnvMusicModelStrict();
}

export const MODEL_PRO: string = getConfiguredProModel();
export const MODEL_FLASH: string = getConfiguredFlashModel();
export const MODEL_LITE: string = getConfiguredLiteModel();
export const MODEL_IMAGE_GEN: string = getConfiguredImageModel();
export const MODEL_MUSIC_LYRIA: string = getConfiguredMusicModel();

export type ModelTier = 'PRO' | 'FLASH' | 'LITE';

export type ModelThinkingMode = 'level' | 'budget' | 'none';

export interface ModelCapabilityConfig {
  modelName: string;
  thinkingMode: ModelThinkingMode;
  supportedLevels?: AgentThinkingTier[];
  budgetMap?: Record<AgentThinkingTier, number>;
  /** Gemini 4 không hỗ trợ truyền tham số sampling temperature */
  omitTemperature?: boolean;
  /** Các model cần API key trả phí (Paid Tier) */
  requiresPaidKey?: boolean;
}

export const MODEL_CAPABILITIES: Record<string, ModelCapabilityConfig> = {
  'gemini-4-neon': {
    modelName: 'gemini-4-neon',
    thinkingMode: 'level',
    supportedLevels: ['low', 'medium', 'high', 'xhigh'],
    omitTemperature: true,
    requiresPaidKey: true
  },
  'gemini-4-hydrogen': {
    modelName: 'gemini-4-hydrogen',
    thinkingMode: 'level',
    supportedLevels: ['low', 'medium', 'high', 'xhigh'],
    omitTemperature: true,
    requiresPaidKey: false
  },
  'gemini-4-carbon': {
    modelName: 'gemini-4-carbon',
    thinkingMode: 'level',
    supportedLevels: ['low', 'medium', 'high'],
    omitTemperature: true,
    requiresPaidKey: true
  },
  'gemini-4-argon': {
    modelName: 'gemini-4-argon',
    thinkingMode: 'level',
    supportedLevels: ['low', 'medium', 'high'],
    omitTemperature: true,
    requiresPaidKey: true
  },
  'gemini-3.1-flash-lite': {
    modelName: 'gemini-3.1-flash-lite',
    thinkingMode: 'level',
    supportedLevels: ['minimal', 'low', 'medium', 'high'],
    omitTemperature: false,
    requiresPaidKey: false
  },
  'gemini-3.1-pro-preview': {
    modelName: 'gemini-3.1-pro-preview',
    thinkingMode: 'level',
    supportedLevels: ['low', 'medium', 'high'],
    omitTemperature: false,
    requiresPaidKey: true
  },
  'gemini-3-pro-preview': {
    modelName: 'gemini-3-pro-preview',
    thinkingMode: 'level',
    supportedLevels: ['low', 'medium', 'high'],
    omitTemperature: false,
    requiresPaidKey: true
  },
  'gemini-3-flash-preview': {
    modelName: 'gemini-3-flash-preview',
    thinkingMode: 'level',
    supportedLevels: ['minimal', 'low', 'medium', 'high'],
    omitTemperature: false,
    requiresPaidKey: false
  },
  'gemini-3.8-flash': {
    modelName: 'gemini-3.8-flash',
    thinkingMode: 'level',
    supportedLevels: ['low', 'medium', 'high'],
    omitTemperature: false,
    requiresPaidKey: false
  },
  'gemini-2.5-pro': {
    modelName: 'gemini-2.5-pro',
    thinkingMode: 'budget',
    budgetMap: {
      minimal: 128,
      low: 1024,
      medium: 4096,
      high: 8192,
      xhigh: 16384
    },
    omitTemperature: false,
    requiresPaidKey: false
  },
  'gemini-2.5-flash': {
    modelName: 'gemini-2.5-flash',
    thinkingMode: 'budget',
    budgetMap: {
      minimal: 0,
      low: 512,
      medium: 1536,
      high: 4096,
      xhigh: 8192
    },
    omitTemperature: false,
    requiresPaidKey: false
  },
  'gemini-2.5-flash-lite': {
    modelName: 'gemini-2.5-flash-lite',
    thinkingMode: 'budget',
    budgetMap: {
      minimal: 0,
      low: 512,
      medium: 1024,
      high: 2048,
      xhigh: 4096
    },
    omitTemperature: false,
    requiresPaidKey: false
  },
  'gemini-flash-lite-latest': {
    modelName: 'gemini-flash-lite-latest',
    thinkingMode: 'budget',
    budgetMap: {
      minimal: 0,
      low: 512,
      medium: 1536,
      high: 4096,
      xhigh: 4096
    },
    omitTemperature: false,
    requiresPaidKey: false
  },
  'gemini-flash-latest': {
    modelName: 'gemini-flash-latest',
    thinkingMode: 'budget',
    budgetMap: {
      minimal: 0,
      low: 512,
      medium: 2048,
      high: 4096,
      xhigh: 4096
    },
    omitTemperature: false,
    requiresPaidKey: false
  }
};

// Nhớ các model bị API từ chối tham số thinking (HTTP 400) để không gửi lại ở các lần gọi tiếp theo (Mục 4 & O8)
const runtimeUnsupportedThinkingModels = new Set<string>();

export function markModelThinkingUnsupported(modelName: string): void {
  runtimeUnsupportedThinkingModels.add(modelName);
}

export function isModelThinkingMarkedUnsupported(modelName: string): boolean {
  return runtimeUnsupportedThinkingModels.has(modelName);
}

export function clearRuntimeUnsupportedThinkingModels(): void {
  runtimeUnsupportedThinkingModels.clear();
}

export function getModelThinkingSpec(modelName: string): ModelCapabilityConfig {
  const cleanName = modelName.replace(/^models\//i, '').trim();
  const existing = MODEL_CAPABILITIES[cleanName];
  const isGemini4 = /^gemini-4(?:-|\.)/i.test(cleanName);

  if (runtimeUnsupportedThinkingModels.has(cleanName)) {
    return {
      modelName: cleanName,
      thinkingMode: 'none',
      omitTemperature: existing?.omitTemperature ?? isGemini4,
      requiresPaidKey: existing?.requiresPaidKey ?? false
    };
  }
  if (existing) return existing;

  if (isGemini4 || /^gemini-3(?:\.\d+)?-/i.test(cleanName)) {
    const supportsXhigh = /^gemini-4-(?:neon|hydrogen)(?:$|-)/i.test(cleanName);
    const supportsMinimal = !isGemini4 && /lite|flash/i.test(cleanName);
    const levels: AgentThinkingTier[] = supportsMinimal
      ? ['minimal', 'low', 'medium', 'high']
      : supportsXhigh
        ? ['low', 'medium', 'high', 'xhigh']
        : ['low', 'medium', 'high'];
    return {
      modelName: cleanName,
      thinkingMode: 'level',
      supportedLevels: levels,
      omitTemperature: isGemini4,
      requiresPaidKey: /^gemini-4-(?:neon|carbon|argon)/i.test(cleanName)
    };
  }

  if (/^gemini-2\.5-/i.test(cleanName)) {
    return {
      modelName: cleanName,
      thinkingMode: 'budget',
      budgetMap: {
        minimal: /pro/i.test(cleanName) ? 128 : 0,
        low: 512,
        medium: 1536,
        high: 4096,
        xhigh: 8192
      },
      omitTemperature: false,
      requiresPaidKey: false
    };
  }

  return {
    modelName: cleanName,
    thinkingMode: 'none',
    omitTemperature: false,
    requiresPaidKey: false
  };
}

/**
 * Ánh xạ mức thinking của agent (minimal | low | medium | high | xhigh) sang đúng tham số của model đang dùng:
 * - thinkingMode === 'level' -> { thinkingLevel: 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH' }
 * - thinkingMode === 'budget' -> { thinkingBudget: number }
 * - thinkingMode === 'none' -> undefined
 */
export function resolveThinkingParameterForModel(
  modelName: string,
  requestedTier: AgentThinkingTier,
  enableMapping: boolean = true
): {
  thinkingMode: ModelThinkingMode;
  thinkingConfig?: { thinkingLevel?: string; thinkingBudget?: number };
  thinkingParamLabel: string;
} {
  if (!enableMapping) {
    return {
      thinkingMode: 'none',
      thinkingConfig: undefined,
      thinkingParamLabel: 'none'
    };
  }
  const spec = getModelThinkingSpec(modelName);

  if (spec.thinkingMode === 'none') {
    return {
      thinkingMode: 'none',
      thinkingConfig: undefined,
      thinkingParamLabel: 'none'
    };
  }

  if (spec.thinkingMode === 'level') {
    const supported = spec.supportedLevels || ['low', 'medium', 'high'];
    let effectiveTier: AgentThinkingTier = requestedTier;
    if (!supported.includes(effectiveTier)) {
      if (effectiveTier === 'xhigh') {
        effectiveTier = supported[supported.length - 1] || 'high';
      } else {
        // Nếu agent yêu cầu 'minimal' nhưng model chỉ có từ 'low', lấy mức thấp nhất model cho phép
        effectiveTier = supported[0] || 'low';
      }
    }
    const sdkLevel = effectiveTier.toUpperCase();
    return {
      thinkingMode: 'level',
      thinkingConfig: { thinkingLevel: sdkLevel },
      thinkingParamLabel: `thinkingLevel=${sdkLevel}`
    };
  }

  if (spec.thinkingMode === 'budget') {
    const budgetMap = spec.budgetMap || {
      minimal: 0,
      low: 512,
      medium: 1536,
      high: 4096,
      xhigh: 8192
    };
    const budget = budgetMap[requestedTier] ?? budgetMap.low;
    return {
      thinkingMode: 'budget',
      thinkingConfig: { thinkingBudget: budget },
      thinkingParamLabel: `thinkingBudget=${budget}`
    };
  }

  return {
    thinkingMode: 'none',
    thinkingConfig: undefined,
    thinkingParamLabel: 'none'
  };
}

/**
 * Hạ mức thinking xuống 1 bậc khi thử lại do MAX_TOKENS (Mục 4 & O5).
 */
export function lowerThinkingTierByOneStep(tier: AgentThinkingTier): AgentThinkingTier {
  switch (tier) {
    case 'xhigh':
      return 'high';
    case 'high':
      return 'medium';
    case 'medium':
      return 'low';
    case 'low':
    case 'minimal':
    default:
      return 'minimal';
  }
}

export const ALLOWED_MODELS = new Set<string>([
  MODEL_PRO,
  MODEL_FLASH,
  MODEL_LITE,
  DEFAULT_PRO_MODEL,
  DEFAULT_FLASH_MODEL,
  DEFAULT_LITE_MODEL,
  'MODEL_PRO',
  'MODEL_FLASH',
  'MODEL_LITE'
]);

export function resolveModelName(modelOrTier: string | AgentModelTier): string {
  const proModel = getConfiguredProModel();
  const flashModel = getConfiguredFlashModel();
  const liteModel = getConfiguredLiteModel();
  if (modelOrTier === 'PRO' || modelOrTier === 'MODEL_PRO' || modelOrTier === proModel) {
    return proModel;
  }
  if (modelOrTier === 'FLASH' || modelOrTier === 'MODEL_FLASH' || modelOrTier === flashModel) {
    return flashModel;
  }
  if (modelOrTier === 'LITE' || modelOrTier === 'MODEL_LITE' || modelOrTier === liteModel) {
    return liteModel;
  }
  return proModel;
}

/**
 * Hệ thống KHÔNG tự động chuyển sang model dự phòng khác khi model cấu hình trong env bị lỗi/không khả dụng.
 * Luôn trả về mảng rỗng để đảm bảo lỗi được báo trực tiếp cho người dùng.
 */
export function getFallbackModels(_primaryModel: string): string[] {
  return [];
}

export function isThinkingModel(modelName: string): boolean {
  return getModelThinkingSpec(modelName).thinkingMode !== 'none';
}
