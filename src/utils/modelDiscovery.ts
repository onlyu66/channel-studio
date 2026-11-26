import {
  AgentModelTier,
  AgentThinkingTier,
  DiscoveredGeminiModel,
  DiscoveredModelCategory,
  DiscoveryModelTier,
  TierModelRecommendation
} from '../types/domain';
import {
  DEFAULT_IMAGE_MODEL,
  DEFAULT_MUSIC_MODEL,
  DEFAULT_TTS_MODEL,
  getModelThinkingSpec
} from '../config/models.config';

export interface RawGeminiApiModel {
  name?: string;
  displayName?: string;
  description?: string;
  inputTokenLimit?: number;
  outputTokenLimit?: number;
  supportedActions?: string[];
  supportedGenerationMethods?: string[];
}

const DEPRECATED_OR_LEGACY_PATTERNS = [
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

const MEDIA_OR_SPECIALIZED_PATTERNS = [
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

const PAID_MODEL_PATTERNS = [
  /^gemini-4-(?:neon|carbon|argon)(?:$|-)/i,
  /^gemini-3(?:\.\d+)?-pro/i,
  /nano-banana/i,
  /pro-image/i,
  /flash-lite-image/i,
  /omni-1\.2-flash/i,
  /^genie-4/i,
  /^lyria-3/i
];

export function normalizeModelId(rawName: string): string {
  return String(rawName || '')
    .trim()
    .replace(/^models\//i, '');
}

export function isDeprecatedModelId(modelId: string): boolean {
  return DEPRECATED_OR_LEGACY_PATTERNS.some((rx) => rx.test(modelId));
}

export function isMediaOrSpecializedModelId(modelId: string): boolean {
  return MEDIA_OR_SPECIALIZED_PATTERNS.some((rx) => rx.test(modelId));
}

export function requiresPaidApiKey(modelId: string): boolean {
  const spec = getModelThinkingSpec(modelId);
  if (typeof spec.requiresPaidKey === 'boolean' && spec.requiresPaidKey) return true;
  return PAID_MODEL_PATTERNS.some((rx) => rx.test(modelId));
}

export function classifyDiscoveredModels(rawModels: RawGeminiApiModel[]): DiscoveredGeminiModel[] {
  const seen = new Set<string>();
  const results: DiscoveredGeminiModel[] = [];

  for (const raw of rawModels) {
    const resourceName = String(raw.name || '').trim();
    const id = normalizeModelId(resourceName);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const actions = Array.isArray(raw.supportedActions)
      ? raw.supportedActions
      : Array.isArray(raw.supportedGenerationMethods)
        ? raw.supportedGenerationMethods
        : [];
    const supportsGenerateContent = actions.some((a) => /generateContent/i.test(String(a)));
    const deprecated = isDeprecatedModelId(id);
    const isMedia = isMediaOrSpecializedModelId(id);
    const isImageGenerationModel =
      supportsGenerateContent &&
      !deprecated &&
      /(?:nano-banana|^gemini-.*-image)/i.test(id);
    const isTtsModel =
      supportsGenerateContent &&
      !deprecated &&
      /(?:-tts(?:$|-)|^gemini-.*-tts)/i.test(id);
    const isMusicModel =
      !deprecated &&
      /^lyria-/i.test(id) &&
      (supportsGenerateContent ||
        actions.length === 0 ||
        actions.some((a) => /generate|predict|stream|audio/i.test(String(a))));
    const isGeminiTextFamily = /^gemini-/i.test(id) && !isMedia && !deprecated;

    let category: DiscoveredModelCategory = 'other';
    if (isMedia) {
      category = 'media_or_specialized';
    } else if (supportsGenerateContent && isGeminiTextFamily) {
      category = 'text_agent';
    } else if (supportsGenerateContent && /^gemma-/i.test(id)) {
      category = 'other';
    }

    const spec = getModelThinkingSpec(id);
    const supportedThinkingLevels: AgentThinkingTier[] =
      spec.thinkingMode === 'level'
        ? ([...(spec.supportedLevels || ['low', 'medium', 'high'])] as AgentThinkingTier[])
        : spec.thinkingMode === 'budget'
          ? (['minimal', 'low', 'medium', 'high'] as AgentThinkingTier[])
          : [];

    results.push({
      id,
      resourceName: resourceName || `models/${id}`,
      displayName: String(raw.displayName || id).trim(),
      description: String(raw.description || '').trim(),
      category,
      isImageGenerationModel,
      isTtsModel,
      isMusicModel,
      supportsGenerateContent,
      supportedActions: actions.map(String),
      inputTokenLimit:
        typeof raw.inputTokenLimit === 'number' && Number.isFinite(raw.inputTokenLimit)
          ? raw.inputTokenLimit
          : null,
      outputTokenLimit:
        typeof raw.outputTokenLimit === 'number' && Number.isFinite(raw.outputTokenLimit)
          ? raw.outputTokenLimit
          : null,
      thinkingMode: spec.thinkingMode,
      supportedThinkingLevels,
      omitTemperature: Boolean(spec.omitTemperature),
      requiresPaidKey: requiresPaidApiKey(id),
      deprecated,
      recommendedTierFit: null
    });
  }

  return results.sort((a, b) => {
    const catRank = (c: DiscoveredModelCategory) =>
      c === 'text_agent' ? 0 : c === 'media_or_specialized' ? 1 : 2;
    const diffCat = catRank(a.category) - catRank(b.category);
    if (diffCat !== 0) return diffCat;
    if (a.category === 'media_or_specialized') {
      const subRank = (m: DiscoveredGeminiModel) =>
        m.isImageGenerationModel ? 0 : m.isTtsModel ? 1 : m.isMusicModel ? 2 : 3;
      const diffSub = subRank(a) - subRank(b);
      if (diffSub !== 0) return diffSub;
      if (a.isImageGenerationModel && b.isImageGenerationModel) {
        return scoreModelPriorityForTier(b.id, 'MODEL_IMAGE') - scoreModelPriorityForTier(a.id, 'MODEL_IMAGE');
      }
      if (a.isTtsModel && b.isTtsModel) {
        return scoreModelPriorityForTier(b.id, 'MODEL_TTS') - scoreModelPriorityForTier(a.id, 'MODEL_TTS');
      }
      if (a.isMusicModel && b.isMusicModel) {
        return scoreModelPriorityForTier(b.id, 'MODEL_MUSIC') - scoreModelPriorityForTier(a.id, 'MODEL_MUSIC');
      }
    }
    return scoreModelPriorityForTier(b.id, 'MODEL_PRO') - scoreModelPriorityForTier(a.id, 'MODEL_PRO');
  });
}

function matchPriorityIndex(modelId: string, patterns: RegExp[]): number {
  for (let i = 0; i < patterns.length; i += 1) {
    if (patterns[i].test(modelId)) return patterns.length - i;
  }
  return 0;
}

const PRO_PRIORITY_PATTERNS: RegExp[] = [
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

const FLASH_PRIORITY_PATTERNS: RegExp[] = [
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

const LITE_PRIORITY_PATTERNS: RegExp[] = [
  /^gemini-3\.1-flash-lite$/i,
  /^gemini-3\.1-flash-lite-/i,
  /^gemini-2\.5-flash-lite$/i,
  /^gemini-2\.5-flash-lite-/i,
  /^gemini-flash-lite-latest$/i,
  /^gemini-4-hydrogen$/i,
  /^gemini-3-flash-preview$/i,
  /^gemini-2\.5-flash$/i
];

const IMAGE_PRIORITY_PATTERNS: RegExp[] = [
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

const TTS_PRIORITY_PATTERNS: RegExp[] = [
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

const MUSIC_PRIORITY_PATTERNS: RegExp[] = [
  /^lyria-3-pro-preview$/i,
  /^lyria-3-pro/i,
  /^lyria-3-clip-preview$/i,
  /^lyria-3-clip/i,
  /^lyria-/i
];

export function scoreModelPriorityForTier(modelId: string, tier: DiscoveryModelTier): number {
  if (isDeprecatedModelId(modelId)) return 0;
  if (tier === 'MODEL_IMAGE') {
    return matchPriorityIndex(modelId, IMAGE_PRIORITY_PATTERNS);
  }
  if (tier === 'MODEL_TTS') {
    return matchPriorityIndex(modelId, TTS_PRIORITY_PATTERNS);
  }
  if (tier === 'MODEL_MUSIC') {
    return matchPriorityIndex(modelId, MUSIC_PRIORITY_PATTERNS);
  }
  if (isMediaOrSpecializedModelId(modelId)) return 0;
  if (tier === 'MODEL_PRO') return matchPriorityIndex(modelId, PRO_PRIORITY_PATTERNS);
  if (tier === 'MODEL_FLASH') return matchPriorityIndex(modelId, FLASH_PRIORITY_PATTERNS);
  return matchPriorityIndex(modelId, LITE_PRIORITY_PATTERNS);
}

function buildTierReasonVi(
  tier: DiscoveryModelTier,
  picked: DiscoveredGeminiModel | null,
  fallbackUsed: boolean
): string {
  if (tier === 'MODEL_IMAGE') {
    if (!picked) {
      return 'API key hiện chưa liệt kê model tạo ảnh Gemini (Nano Banana / Gemini Image). Bạn vẫn có thể dùng AI Horde miễn phí ($0) hoặc sao chép Prompt.';
    }
    if (/^gemini-nano-banana-2\.1/i.test(picked.id)) {
      return 'Thế hệ tạo ảnh mới nhất (Nano Banana 2.1): ảnh sắc nét, bám sát bố cục sạch không chữ, hỗ trợ 1K/2K/4K cho CleanFrame Studio.';
    }
    if (/^gemini-3-pro-image/i.test(picked.id)) {
      return 'Model tạo ảnh dòng Pro (Nano Banana Pro): tối ưu chi tiết ánh sáng, chân dung và bố cục studio chất lượng cao.';
    }
    if (/^gemini-3\.1-flash-image/i.test(picked.id)) {
      return 'Model tạo ảnh nhanh (Nano Banana 2): cân bằng tốt giữa tốc độ xuất ảnh và chất lượng cho ảnh bìa/cảnh nền.';
    }
    return `Model tạo ảnh khả dụng tốt nhất trên API key (${picked.id}) để xuất ảnh nền sạch cho CleanFrame Studio.`;
  }

  if (tier === 'MODEL_TTS') {
    if (!picked) {
      return 'API key hiện chưa liệt kê model Gemini TTS trong danh sách models. Bạn vẫn có thể dùng miễn phí Edge Neural VI ($0) trong Phonic Studio hoặc thử gọi trực tiếp theo cấu hình .env.';
    }
    if (/^gemini-3\.8-flash-tts/i.test(picked.id)) {
      return 'Model giọng đọc cao cấp nhất (Gemini 3.8 Flash TTS): hỗ trợ đạo diễn phong cách, đối thoại 2 người, tiếng thở/cười tự nhiên cho Phonic Studio.';
    }
    if (/^gemini-3\.8-flash-lite-tts/i.test(picked.id)) {
      return 'Model giọng đọc tốc độ cao, tiết kiệm chi phí (Gemini 3.8 Flash-Lite TTS) cho thuyết minh tiếng Việt chuẩn WAV 24kHz.';
    }
    return `Model tạo giọng đọc khả dụng tốt nhất trên API key (${picked.id}) cho Phonic Studio.`;
  }

  if (tier === 'MODEL_MUSIC') {
    if (!picked) {
      return 'API key hiện chưa liệt kê model tạo nhạc nền Lyria trong danh sách models. Bạn vẫn có thể dùng Bộ tổng hợp trình duyệt ($0 WAV) trong Phonic Studio hoặc tạo trên Gemini Web.';
    }
    if (/^lyria-3-pro/i.test(picked.id)) {
      return 'Lyria 3 Pro: tạo bản nhạc nền không lời đầy đủ thời lượng, hòa âm mượt và xuất trực tiếp âm thanh MP3 cho Phonic Studio.';
    }
    if (/^lyria-3-clip/i.test(picked.id)) {
      return 'Lyria 3 Clip: tạo nhanh đoạn nhạc nền không lời 30 giây tối ưu cho video ngắn Reels / TikTok / Shorts.';
    }
    return `Model tạo nhạc nền khả dụng tốt nhất trên API key (${picked.id}) cho Phonic Studio.`;
  }

  if (!picked) {
    return 'API key hiện chưa trả về model văn bản (generateContent) phù hợp. Hãy kiểm tra lại quyền truy cập khóa API.';
  }
  if (tier === 'MODEL_PRO') {
    if (/^gemini-4-neon/i.test(picked.id)) {
      return 'Ưu tiên chất lượng cao nhất: mạnh nhất cho tư duy chiến lược, nghiên cứu ngách, viết kịch bản tự nhiên, kiểm duyệt QA và phân tích số liệu.';
    }
    if (/^gemini-4-carbon/i.test(picked.id)) {
      return 'Suy luận cực sâu có sẵn trên API key, phù hợp cho Research, Strategy, QA và Analytics.';
    }
    if (/^gemini-4-hydrogen/i.test(picked.id)) {
      return 'Model Gemini 4 khả dụng mạnh nhất trên API key hiện tại; hỗ trợ Thinking cấp độ HIGH/XHIGH mà không cần mở khóa dòng trả phí.';
    }
    if (/pro/i.test(picked.id)) {
      return 'Model dòng Pro mạnh nhất hiện có trên API key cho các bước cần lập luận sâu và sáng tạo cao.';
    }
    return `Model văn bản tốt nhất khả dụng trên API key (${picked.id}) để gánh các bước chiến lược và viết kịch bản.`;
  }

  if (tier === 'MODEL_FLASH') {
    if (/^gemini-4-hydrogen/i.test(picked.id)) {
      return 'Cân bằng xuất sắc giữa chất lượng và tốc độ cho lập lịch 30 ngày, đóng gói bài đăng và bộ 3 Agent Media (6a Ảnh, 6b Video/Audio, 6c Hậu kỳ).';
    }
    return `Tốc độ nhanh và tuân thủ cấu trúc JSON tốt trên API key cho Planner, Packaging và các bước 6a/6b/6c.`;
  }

  if (fallbackUsed) {
    return `API key chưa liệt kê riêng dòng Flash Lite, nên gợi ý dùng chung ${picked.id} cho các bước nhẹ (Production & Post Publisher).`;
  }
  return 'Phản hồi siêu nhanh, tiết kiệm chi phí nhất cho các bước biên tập & kiểm kê cố định (6. Production Checklist và 7b. Post Publisher).';
}

export function buildRecommendedEnvSnippet(rec: {
  modelPro: string | null;
  modelFlash: string | null;
  modelLite: string | null;
  modelImage?: string | null;
  modelTts?: string | null;
  modelMusic?: string | null;
}): string {
  const lines = [
    `MODEL_PRO="${rec.modelPro || ''}"`,
    `MODEL_FLASH="${rec.modelFlash || ''}"`,
    `MODEL_LITE="${rec.modelLite || ''}"`
  ];
  if (rec.modelImage !== undefined) {
    lines.push(`MODEL_IMAGE="${rec.modelImage || ''}"`);
  }
  if (rec.modelTts !== undefined) {
    lines.push(`MODEL_TTS="${rec.modelTts || ''}"`);
  }
  if (rec.modelMusic !== undefined) {
    lines.push(`MODEL_MUSIC="${rec.modelMusic || ''}"`);
  }
  return lines.join('\n');
}

export function recommendModelTiersFromAvailable(params: {
  models: DiscoveredGeminiModel[];
  currentConfig: {
    modelPro: string;
    modelFlash: string;
    modelLite: string;
    modelImage?: string;
    modelTts?: string;
    modelMusic?: string;
  };
}): {
  recommendations: {
    MODEL_PRO: TierModelRecommendation;
    MODEL_FLASH: TierModelRecommendation;
    MODEL_LITE: TierModelRecommendation;
    MODEL_IMAGE: TierModelRecommendation;
    MODEL_TTS: TierModelRecommendation;
    MODEL_MUSIC: TierModelRecommendation;
  };
  annotatedModels: DiscoveredGeminiModel[];
  suggestedEnvSnippet: string;
} {
  const allIdSet = new Set(params.models.map((m) => m.id));
  const textCandidates = params.models.filter(
    (m) => m.category === 'text_agent' && m.supportsGenerateContent && !m.deprecated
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

  const pickBestText = (tier: AgentModelTier): DiscoveredGeminiModel | null => {
    if (textCandidates.length === 0) return null;
    const ranked = [...textCandidates].sort((a, b) => {
      const scoreDiff = scoreModelPriorityForTier(b.id, tier) - scoreModelPriorityForTier(a.id, tier);
      if (scoreDiff !== 0) return scoreDiff;
      return (b.outputTokenLimit || 0) - (a.outputTokenLimit || 0);
    });
    return ranked[0] || null;
  };

  const pickBestByTier = (
    candidates: DiscoveredGeminiModel[],
    tier: DiscoveryModelTier
  ): DiscoveredGeminiModel | null => {
    if (candidates.length === 0) return null;
    const ranked = [...candidates].sort((a, b) => {
      const scoreDiff = scoreModelPriorityForTier(b.id, tier) - scoreModelPriorityForTier(a.id, tier);
      if (scoreDiff !== 0) return scoreDiff;
      return a.id.localeCompare(b.id);
    });
    return ranked[0] || null;
  };

  const pickedPro = pickBestText('MODEL_PRO');
  const pickedFlash = pickBestText('MODEL_FLASH');
  const pickedLite = pickBestText('MODEL_LITE');
  const pickedImage = pickBestByTier(imageCandidates, 'MODEL_IMAGE');
  const pickedTts = pickBestByTier(ttsCandidates, 'MODEL_TTS');
  const pickedMusic = pickBestByTier(musicCandidates, 'MODEL_MUSIC');
  const liteIsFallbackToFlash = Boolean(
    pickedLite && !/lite/i.test(pickedLite.id) && pickedFlash && pickedLite.id === pickedFlash.id
  );

  const makeRec = (
    tier: DiscoveryModelTier,
    picked: DiscoveredGeminiModel | null,
    currentModel: string,
    agentCount: number,
    agentSummaryVi: string,
    fallbackUsed = false
  ): TierModelRecommendation => {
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
      'MODEL_PRO',
      pickedPro,
      params.currentConfig.modelPro,
      6,
      '1. Research · 2. Strategy · 4. Script · 7. QA · 8. Analytics · 9. Adapter'
    ),
    MODEL_FLASH: makeRec(
      'MODEL_FLASH',
      pickedFlash,
      params.currentConfig.modelFlash,
      5,
      '3. Planner · 5. Packaging · 6a. Image · 6b. Video/Audio · 6c. Video Edit'
    ),
    MODEL_LITE: makeRec(
      'MODEL_LITE',
      pickedLite,
      params.currentConfig.modelLite,
      2,
      '6. Production Checklist · 7b. Post Publisher',
      liteIsFallbackToFlash
    ),
    MODEL_IMAGE: makeRec(
      'MODEL_IMAGE',
      pickedImage,
      params.currentConfig.modelImage || DEFAULT_IMAGE_MODEL,
      1,
      'CleanFrame Studio & API Tạo ảnh nền'
    ),
    MODEL_TTS: makeRec(
      'MODEL_TTS',
      pickedTts,
      params.currentConfig.modelTts || DEFAULT_TTS_MODEL,
      1,
      'Phonic Studio & API Giọng đọc TTS'
    ),
    MODEL_MUSIC: makeRec(
      'MODEL_MUSIC',
      pickedMusic,
      params.currentConfig.modelMusic || DEFAULT_MUSIC_MODEL,
      1,
      'Phonic Studio & API Nhạc nền Lyria'
    )
  };

  const annotatedModels = params.models.map((m) => {
    let fit: DiscoveryModelTier | null = null;
    if (pickedPro && m.id === pickedPro.id) fit = 'MODEL_PRO';
    else if (pickedFlash && m.id === pickedFlash.id) fit = 'MODEL_FLASH';
    else if (pickedLite && m.id === pickedLite.id) fit = 'MODEL_LITE';
    else if (pickedImage && m.id === pickedImage.id) fit = 'MODEL_IMAGE';
    else if (pickedTts && m.id === pickedTts.id) fit = 'MODEL_TTS';
    else if (pickedMusic && m.id === pickedMusic.id) fit = 'MODEL_MUSIC';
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
