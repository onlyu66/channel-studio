/**
 * Cấu hình đơn giá Gemini API (Mục 1).
 * Mặc định để TRỐNG (null) để người dùng tự điền từ trang giá chính thức của Google AI.
 * - Khi có giá: hiện "Ước tính chi phí", LUÔN tính theo giá KHÔNG cache (cache chỉ là khoản may mắn).
 * - Khi chưa có giá (null): hiện "Chưa nhập giá".
 */

export interface ModelTokenPricing {
  /** Giá USD cho mỗi 1.000.000 token đầu vào (promptTokens - tính toàn bộ không trừ cache) */
  inputPricePerMillionUsd: number | null;
  /** Giá USD cho mỗi 1.000.000 token đầu ra (outputTokens + thoughtsTokens) */
  outputPricePerMillionUsd: number | null;
}

export interface PricingConfig {
  models: Record<string, ModelTokenPricing>;
  /** Giá USD cho mỗi 1.000 truy vấn Google Search Grounding */
  searchPricePerThousandQueriesUsd: number | null;
}

export interface MediaPricingSchedule {
  image21Per1KUsd: number;
  image21Per2KUsd: number;
  image21Per4KUsd: number;
  lyriaClipUsd: number;
  omniVideoTokensPerSec720p: number;
  omniVideoOutputPerMillionUsd: number;
  ttsFlashLiteInputPerMillionUsd: number;
  ttsFlashLiteOutputPerMillionUsd: number;
  ttsFlashInputPerMillionUsd: number;
  ttsFlashOutputPerMillionUsd: number;
  flash38InputPerMillionUsd: number;
  flash38OutputPerMillionUsd: number;
  priceHikeEffectiveDateIso: string;
}

export const DEFAULT_MEDIA_PRICING_SCHEDULE: MediaPricingSchedule = {
  image21Per1KUsd: 0.0336,
  image21Per2KUsd: 0.0504,
  image21Per4KUsd: 0.0672,
  lyriaClipUsd: 0.04,
  omniVideoTokensPerSec720p: 5792,
  omniVideoOutputPerMillionUsd: 12.0,
  ttsFlashLiteInputPerMillionUsd: 0.1,
  ttsFlashLiteOutputPerMillionUsd: 2.0,
  ttsFlashInputPerMillionUsd: 0.5,
  ttsFlashOutputPerMillionUsd: 10.0,
  flash38InputPerMillionUsd: 0.5,
  flash38OutputPerMillionUsd: 3.0,
  priceHikeEffectiveDateIso: '2027-01-01T00:00:00Z'
};

export function isPost2027PriceHike(nowIso: string = new Date().toISOString()): boolean {
  return Date.parse(nowIso) >= Date.parse(DEFAULT_MEDIA_PRICING_SCHEDULE.priceHikeEffectiveDateIso);
}

export function estimateMediaCallCostUsd(params: {
  mediaKind: 'image' | 'voice' | 'music' | 'video';
  model: string;
  resolution?: '360p' | '720p' | '1080p';
  imageTier?: '1K' | '2K' | '4K';
  durationSec?: number;
  inputChars?: number;
  nowIso?: string;
}): number {
  const sched = DEFAULT_MEDIA_PRICING_SCHEDULE;
  const hikeMultiplier = isPost2027PriceHike(params.nowIso) ? 2.0 : 1.0;

  if (params.mediaKind === 'image') {
    if (params.imageTier === '4K') return sched.image21Per4KUsd;
    if (params.imageTier === '2K') return sched.image21Per2KUsd;
    return sched.image21Per1KUsd;
  }

  if (params.mediaKind === 'music') {
    return /lyria-3-pro/i.test(params.model) ? Number((sched.lyriaClipUsd * 2).toFixed(4)) : sched.lyriaClipUsd;
  }

  if (params.mediaKind === 'voice') {
    const chars = Math.max(100, params.inputChars || 800);
    const inputTokens = Math.ceil(chars / 3.5);
    const estAudioSec = Math.max(5, params.durationSec || Math.ceil(chars / 14));
    const audioOutputTokens = estAudioSec * 25;
    const isPremium = /flash-tts|pro.*tts/i.test(params.model) && !/lite/i.test(params.model);
    const inRate =
      (isPremium ? sched.ttsFlashInputPerMillionUsd : sched.ttsFlashLiteInputPerMillionUsd) *
      hikeMultiplier;
    const outRate =
      (isPremium ? sched.ttsFlashOutputPerMillionUsd : sched.ttsFlashLiteOutputPerMillionUsd) *
      hikeMultiplier;
    return Number(
      ((inputTokens / 1_000_000) * inRate + (audioOutputTokens / 1_000_000) * outRate).toFixed(6)
    );
  }

  if (params.mediaKind === 'video') {
    const dur = Math.max(1, params.durationSec || 6);
    const resMult =
      params.resolution === '360p' ? 1 / 3 : params.resolution === '1080p' ? 1.5 : 1.0;
    const videoTokens = dur * sched.omniVideoTokensPerSec720p * resMult;
    return Number(((videoTokens / 1_000_000) * sched.omniVideoOutputPerMillionUsd).toFixed(6));
  }

  return 0;
}

export const DEFAULT_PRICING_CONFIG: PricingConfig = {
  models: {
    'gemini-4-neon': {
      inputPricePerMillionUsd: null,
      outputPricePerMillionUsd: null
    },
    'gemini-4-hydrogen': {
      inputPricePerMillionUsd: null,
      outputPricePerMillionUsd: null
    },
    'gemini-4-carbon': {
      inputPricePerMillionUsd: null,
      outputPricePerMillionUsd: null
    },
    'gemini-4-argon': {
      inputPricePerMillionUsd: null,
      outputPricePerMillionUsd: null
    },
    'gemini-3.1-flash-lite': {
      inputPricePerMillionUsd: null,
      outputPricePerMillionUsd: null
    },
    'gemini-3-flash-preview': {
      inputPricePerMillionUsd: null,
      outputPricePerMillionUsd: null
    },
    'gemini-3.8-flash': {
      inputPricePerMillionUsd: null,
      outputPricePerMillionUsd: null
    },
    'gemini-2.5-pro': {
      inputPricePerMillionUsd: null,
      outputPricePerMillionUsd: null
    },
    'gemini-2.5-flash': {
      inputPricePerMillionUsd: null,
      outputPricePerMillionUsd: null
    },
    'gemini-2.5-flash-lite': {
      inputPricePerMillionUsd: null,
      outputPricePerMillionUsd: null
    },
    'gemini-flash-lite-latest': {
      inputPricePerMillionUsd: null,
      outputPricePerMillionUsd: null
    },
    'gemini-flash-latest': {
      inputPricePerMillionUsd: null,
      outputPricePerMillionUsd: null
    }
  },
  searchPricePerThousandQueriesUsd: null
};

let runtimePricingConfig: PricingConfig = JSON.parse(JSON.stringify(DEFAULT_PRICING_CONFIG));

export function getPricingConfig(): PricingConfig {
  return JSON.parse(JSON.stringify(runtimePricingConfig));
}

export function updatePricingConfig(patch: Partial<PricingConfig>): PricingConfig {
  if (patch.models) {
    runtimePricingConfig.models = {
      ...runtimePricingConfig.models,
      ...patch.models
    };
  }
  if (patch.searchPricePerThousandQueriesUsd !== undefined) {
    runtimePricingConfig.searchPricePerThousandQueriesUsd = patch.searchPricePerThousandQueriesUsd;
  }
  return getPricingConfig();
}

/**
 * Tính chi phí ước tính KHÔNG trừ cache (cache chỉ là khoản may mắn).
 * Trả về null nếu model hoặc Search chưa được nhập giá.
 */
export function estimateUncachedCostUsd(params: {
  model: string;
  promptTokens: number;
  outputTokens: number;
  thoughtsTokens: number;
  searchQueryCount: number;
  pricing?: PricingConfig;
}): {
  hasPricing: boolean;
  totalUsd: number | null;
  formattedLabel: string;
} {
  const cfg = params.pricing || runtimePricingConfig;
  const modelPrice = cfg.models[params.model];

  const hasModelPrice =
    modelPrice &&
    typeof modelPrice.inputPricePerMillionUsd === 'number' &&
    modelPrice.inputPricePerMillionUsd >= 0 &&
    typeof modelPrice.outputPricePerMillionUsd === 'number' &&
    modelPrice.outputPricePerMillionUsd >= 0;

  if (!hasModelPrice) {
    return {
      hasPricing: false,
      totalUsd: null,
      formattedLabel: 'Chưa nhập giá'
    };
  }

  const inputCost =
    (Math.max(0, params.promptTokens) / 1_000_000) * (modelPrice.inputPricePerMillionUsd as number);
  // Thinking tính tiền như token đầu ra (Mục 4)
  const billableOutputTokens = Math.max(0, params.outputTokens) + Math.max(0, params.thoughtsTokens);
  const outputCost =
    (billableOutputTokens / 1_000_000) * (modelPrice.outputPricePerMillionUsd as number);

  let searchCost = 0;
  if (params.searchQueryCount > 0) {
    if (
      typeof cfg.searchPricePerThousandQueriesUsd !== 'number' ||
      cfg.searchPricePerThousandQueriesUsd < 0
    ) {
      return {
        hasPricing: false,
        totalUsd: null,
        formattedLabel: 'Chưa nhập giá (thiếu giá Search)'
      };
    }
    searchCost = (params.searchQueryCount / 1_000) * cfg.searchPricePerThousandQueriesUsd;
  }

  const totalUsd = inputCost + outputCost + searchCost;
  return {
    hasPricing: true,
    totalUsd,
    formattedLabel: `$${totalUsd.toFixed(5)}`
  };
}
