import { AgentThinkingTier } from '../types/domain';

/**
 * Tập tin duy nhất khai báo tên model Gemini và cấu hình thinkingMode cho toàn bộ hệ thống (Mục 4).
 * Có thể ghi đè qua biến môi trường MODEL_PRO và MODEL_FLASH trên server.
 */

const env =
  typeof process !== 'undefined' && process.env
    ? process.env
    : ({} as Record<string, string | undefined>);

export const DEFAULT_PRO_MODEL = 'gemini-3-flash-preview';
export const DEFAULT_FLASH_MODEL = 'gemini-2.5-flash';
export const BACKUP_FLASH_MODEL = 'gemini-flash-latest';

export const MODEL_IMAGE_GEN = 'gemini-nano-banana-2.1';
export const MODEL_VIDEO_OMNI = 'gemini-omni-1.2-flash';
export const MODEL_TTS_LITE = 'gemini-3.8-flash-lite-tts';
export const MODEL_TTS_PRO = 'gemini-3.8-flash-tts';
export const MODEL_MUSIC_LYRIA = 'lyria-3-clip-preview';

function sanitizeEnvModel(raw: string | undefined, fallback: string): string {
  if (!raw || !raw.trim()) return fallback;
  const trimmed = raw.trim();
  if (trimmed === 'gemini-4-argon') {
    return fallback;
  }
  return trimmed;
}

export const MODEL_PRO: string = sanitizeEnvModel(env.MODEL_PRO, DEFAULT_PRO_MODEL);
export const MODEL_FLASH: string = sanitizeEnvModel(env.MODEL_FLASH, DEFAULT_FLASH_MODEL);

export type ModelTier = 'PRO' | 'FLASH';

export type ModelThinkingMode = 'level' | 'budget' | 'none';

export interface ModelCapabilityConfig {
  modelName: string;
  thinkingMode: ModelThinkingMode;
  supportedLevels?: AgentThinkingTier[];
  budgetMap?: Record<AgentThinkingTier, number>;
  /** Gemini 3.8 / 4 không khuyến khích truyền sampling temperature khi dùng thinkingLevel */
  omitTemperature?: boolean;
}

export const MODEL_CAPABILITIES: Record<string, ModelCapabilityConfig> = {
  'gemini-3-flash-preview': {
    modelName: 'gemini-3-flash-preview',
    thinkingMode: 'level',
    supportedLevels: ['minimal', 'low', 'medium', 'high'],
    omitTemperature: false
  },
  'gemini-2.5-flash': {
    modelName: 'gemini-2.5-flash',
    thinkingMode: 'budget',
    budgetMap: {
      minimal: 0,
      low: 512,
      medium: 1536,
      high: 4096
    }
  },
  'gemini-3.8-flash': {
    modelName: 'gemini-3.8-flash',
    thinkingMode: 'level',
    // gemini-3.8-flash hỗ trợ low | medium | high (minimal sẽ ánh xạ sang mức thấp nhất model cho phép là 'low')
    supportedLevels: ['low', 'medium', 'high'],
    omitTemperature: false
  },
  'gemini-4-argon': {
    modelName: 'gemini-4-argon',
    thinkingMode: 'level',
    supportedLevels: ['low', 'medium', 'high'],
    omitTemperature: false
  },
  'gemini-3.1-flash-lite': {
    modelName: 'gemini-3.1-flash-lite',
    thinkingMode: 'level',
    supportedLevels: ['minimal', 'low', 'medium', 'high'],
    omitTemperature: false
  },
  'gemini-flash-lite-latest': {
    modelName: 'gemini-flash-lite-latest',
    thinkingMode: 'budget',
    budgetMap: {
      minimal: 0,
      low: 512,
      medium: 1536,
      high: 4096
    }
  },
  'gemini-flash-latest': {
    modelName: 'gemini-flash-latest',
    thinkingMode: 'budget',
    budgetMap: {
      minimal: 0,
      low: 512,
      medium: 2048,
      high: 4096
    }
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
  if (runtimeUnsupportedThinkingModels.has(modelName)) {
    return {
      modelName,
      thinkingMode: 'none'
    };
  }
  const existing = MODEL_CAPABILITIES[modelName];
  if (existing) return existing;

  if (modelName.includes('3.') || modelName.includes('4.')) {
    return {
      modelName,
      thinkingMode: 'level',
      supportedLevels: modelName.includes('lite')
        ? ['minimal', 'low', 'medium', 'high']
        : ['low', 'medium', 'high']
    };
  }

  return {
    modelName,
    thinkingMode: 'none'
  };
}

/**
 * Ánh xạ mức thinking của agent (minimal | low | medium | high) sang đúng tham số của model đang dùng:
 * - thinkingMode === 'level' -> { thinkingLevel: 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' }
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
      // Nếu agent yêu cầu 'minimal' nhưng model chỉ có từ 'low', lấy mức thấp nhất model cho phép ('low')
      effectiveTier = supported[0] || 'low';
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
      high: 4096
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
  DEFAULT_PRO_MODEL,
  DEFAULT_FLASH_MODEL,
  BACKUP_FLASH_MODEL,
  'MODEL_PRO',
  'MODEL_FLASH'
]);

export function resolveModelName(modelOrTier: string): string {
  if (modelOrTier === 'PRO' || modelOrTier === 'MODEL_PRO' || modelOrTier === MODEL_PRO) {
    return MODEL_PRO;
  }
  if (modelOrTier === 'FLASH' || modelOrTier === 'MODEL_FLASH' || modelOrTier === MODEL_FLASH) {
    return MODEL_FLASH;
  }
  return MODEL_PRO;
}

export function getFallbackModels(primaryModel: string): string[] {
  const candidates = [
    'gemini-2.5-flash',
    'gemini-flash-latest',
    'gemini-flash-lite-latest',
    'gemini-3-flash-preview',
    DEFAULT_FLASH_MODEL,
    BACKUP_FLASH_MODEL,
    MODEL_FLASH,
    MODEL_PRO,
    DEFAULT_PRO_MODEL
  ];
  return Array.from(new Set(candidates)).filter((m) => Boolean(m) && m !== primaryModel);
}

export function isThinkingModel(modelName: string): boolean {
  return getModelThinkingSpec(modelName).thinkingMode !== 'none';
}
