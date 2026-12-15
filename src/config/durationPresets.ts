import type { PlatformProfile } from '../types/domain';

export type VideoDurationPreset =
  | 'auto'
  | 'fast_25_40'
  | 'standard_45_75'
  | 'deep_75_120'
  | 'series_2_3m'
  | 'custom';

export const ALL_VIDEO_DURATION_PRESETS: readonly VideoDurationPreset[] = [
  'auto',
  'fast_25_40',
  'standard_45_75',
  'deep_75_120',
  'series_2_3m',
  'custom'
] as const;

export const MIN_CUSTOM_DURATION_SEC = 15;
export const MAX_CUSTOM_DURATION_SEC = 300;
export const DEFAULT_CUSTOM_DURATION_SEC = 60;
export const MULTI_PART_THRESHOLD_SEC = 120;

export type VideoDurationPolicySource = 'item_override' | 'channel_default' | 'auto';

export interface VideoDurationPresetMeta {
  id: VideoDurationPreset;
  labelVi: string;
  shortLabelVi: string;
  minSec: number | null;
  maxSec: number | null;
  targetSec: number | null;
  recommendedShotsMin: number | null;
  recommendedShotsMax: number | null;
  dialogueWordsMin: number | null;
  dialogueWordsMax: number | null;
  shouldRecommendMultiPart: boolean;
  pacingGuidanceEn: string;
  pacingGuidanceVi: string;
}

export interface EffectiveVideoDurationPolicy {
  preset: VideoDurationPreset;
  source: VideoDurationPolicySource;
  isExplicit: boolean;
  shouldRecommendMultiPart: boolean;
  labelVi: string;
  shortLabelVi: string;
  minSec: number | null;
  maxSec: number | null;
  targetSec: number | null;
  recommendedShotsMin: number | null;
  recommendedShotsMax: number | null;
  dialogueWordsMin: number | null;
  dialogueWordsMax: number | null;
  pacingGuidanceEn: string;
  pacingGuidanceVi: string;
}

export const VIDEO_DURATION_PRESETS: Record<VideoDurationPreset, VideoDurationPresetMeta> = {
  auto: {
    id: 'auto',
    labelVi: 'Tự động',
    shortLabelVi: 'Tự động',
    minSec: null,
    maxSec: null,
    targetSec: null,
    recommendedShotsMin: null,
    recommendedShotsMax: null,
    dialogueWordsMin: null,
    dialogueWordsMax: null,
    shouldRecommendMultiPart: false,
    pacingGuidanceEn: 'Follow platform profile and natural script rhythm without a forced duration target.',
    pacingGuidanceVi: 'Không ép mốc thời lượng; tự cân chỉnh theo nền tảng và nhịp kịch bản tự nhiên.'
  },
  fast_25_40: {
    id: 'fast_25_40',
    labelVi: 'Nhanh · 25–40s',
    shortLabelVi: '25–40s',
    minSec: 25,
    maxSec: 40,
    targetSec: 32,
    recommendedShotsMin: 5,
    recommendedShotsMax: 7,
    dialogueWordsMin: 55,
    dialogueWordsMax: 110,
    shouldRecommendMultiPart: false,
    pacingGuidanceEn: 'Snappy hook <2s, 1 conflict/point, tight payoff, zero filler.',
    pacingGuidanceVi: 'Nhịp nhanh, hook dưới 2 giây, tập trung 1 cao trào/ý chính, kết gọn không lan man.'
  },
  standard_45_75: {
    id: 'standard_45_75',
    labelVi: 'Chuẩn · 45–75s',
    shortLabelVi: '45–75s',
    minSec: 45,
    maxSec: 75,
    targetSec: 60,
    recommendedShotsMin: 8,
    recommendedShotsMax: 12,
    dialogueWordsMin: 100,
    dialogueWordsMax: 200,
    shouldRecommendMultiPart: false,
    pacingGuidanceEn: 'Balanced 3-act micro-arc with reaction beats and clear twist/payoff.',
    pacingGuidanceVi: 'Cấu trúc 3 hồi cân bằng, đủ nhịp phản ứng cảm xúc và cú chốt/twist rõ ràng.'
  },
  deep_75_120: {
    id: 'deep_75_120',
    labelVi: 'Tập sâu · 75–120s',
    shortLabelVi: '75–120s',
    minSec: 75,
    maxSec: 120,
    targetSec: 95,
    recommendedShotsMin: 12,
    recommendedShotsMax: 18,
    dialogueWordsMin: 165,
    dialogueWordsMax: 310,
    shouldRecommendMultiPart: false,
    pacingGuidanceEn: 'Deeper arc with mid-video retention reset around 40-50s.',
    pacingGuidanceVi: 'Đào sâu xung đột/phân tích, chèn nhịp giữ chân giữa video quanh giây 40–50.'
  },
  series_2_3m: {
    id: 'series_2_3m',
    labelVi: 'Series · 2–3 phút',
    shortLabelVi: '2–3 phút',
    minSec: 120,
    maxSec: 180,
    targetSec: 150,
    recommendedShotsMin: 18,
    recommendedShotsMax: 26,
    dialogueWordsMin: 265,
    dialogueWordsMax: 480,
    shouldRecommendMultiPart: true,
    pacingGuidanceEn: 'Split into 2-3 short parts sharing locked CHAR_xx/LOC_xx assets.',
    pacingGuidanceVi:
      'Khuyến nghị tách thành 2–3 phần ngắn nối tiếp, dùng chung CHAR_xx/LOC_xx đã khóa để giữ nhất quán mặt và bối cảnh.'
  },
  custom: {
    id: 'custom',
    labelVi: 'Tùy chỉnh...',
    shortLabelVi: 'Tùy chỉnh',
    minSec: 51,
    maxSec: 69,
    targetSec: DEFAULT_CUSTOM_DURATION_SEC,
    recommendedShotsMin: 9,
    recommendedShotsMax: 11,
    dialogueWordsMin: 112,
    dialogueWordsMax: 193,
    shouldRecommendMultiPart: false,
    pacingGuidanceEn: 'Tight pacing scaled to target seconds, shots, and natural VI dialogue.',
    pacingGuidanceVi: 'Tự động nội suy số cảnh và dung lượng thoại tiếng Việt theo mốc giây tùy chỉnh.'
  }
};

export const VIDEO_DURATION_PRESET_LIST: readonly VideoDurationPresetMeta[] =
  ALL_VIDEO_DURATION_PRESETS.map((id) => VIDEO_DURATION_PRESETS[id]);

const VALID_PRESET_SET = new Set<string>(ALL_VIDEO_DURATION_PRESETS);

export function normalizeVideoDurationPreset(raw: unknown): VideoDurationPreset | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || !VALID_PRESET_SET.has(trimmed)) return undefined;
  return trimmed as VideoDurationPreset;
}

export function clampCustomDurationSec(
  raw: unknown,
  fallback: number = DEFAULT_CUSTOM_DURATION_SEC
): number {
  const num =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim() !== ''
        ? Number(raw.trim())
        : NaN;
  if (!Number.isFinite(num)) {
    return Math.max(MIN_CUSTOM_DURATION_SEC, Math.min(MAX_CUSTOM_DURATION_SEC, Math.round(fallback)));
  }
  return Math.max(MIN_CUSTOM_DURATION_SEC, Math.min(MAX_CUSTOM_DURATION_SEC, Math.round(num)));
}

export function parseCustomDurationSecOrUndefined(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : NaN;
  if (!Number.isFinite(num)) return undefined;
  return clampCustomDurationSec(num);
}

const EXPLICIT_NON_VIDEO_FORMAT_IDS = new Set<string>([
  'text_photo',
  'carousel_album',
  'photo_carousel',
  'community_post',
  'ig_carousel',
  'single_post',
  'thread_series',
  'text_with_image',
  'digest_post',
  'quick_update',
  'poll_post',
  'oa_article',
  'short_notice',
  'static_image',
  'infographic',
  'text_only',
  'photo_only'
]);

const VIDEO_FORMAT_PATTERN =
  /(?:^|[_-])(video|reel|reels|short|shorts|clip|film|vlog|tutorial|storytelling|livestream|stream|podcast_video)(?:$|[_-])/i;

const NON_VIDEO_FORMAT_PATTERN =
  /(?:^|[_-])(text_photo|carousel|album|photo_mode|photo|image|community_post|single_post|thread|digest|poll|article|notice|infographic|blog|newsletter|text_only|static)(?:$|[_-])/i;

/**
 * Nhận diện bài đăng phi-video (bài ảnh tĩnh, bộ ảnh carousel, văn bản/thread/poll)
 * để không bơm <target_duration_policy> dù Kênh đang bật preset thời lượng mặc định.
 */
export function isNonVideoContentFormat(
  formatId?: string | null,
  platformProfile?: PlatformProfile | null
): boolean {
  const normalizedId = String(formatId || '').trim().toLowerCase();
  if (!normalizedId) return false;
  if (EXPLICIT_NON_VIDEO_FORMAT_IDS.has(normalizedId)) return true;
  if (VIDEO_FORMAT_PATTERN.test(normalizedId)) return false;
  if (NON_VIDEO_FORMAT_PATTERN.test(normalizedId)) return true;

  if (platformProfile && Array.isArray(platformProfile.formats)) {
    const matched = platformProfile.formats.find(
      (f) => String(f.id || '').trim().toLowerCase() === normalizedId
    );
    if (matched) {
      const combined = `${matched.name || ''} ${matched.spec || ''}`.toLowerCase();
      if (/(video|reels|shorts|phim|clip|quay)/i.test(combined)) {
        return false;
      }
      if (/(văn bản|bộ ảnh|album|ảnh đơn|ảnh trượt|khảo sát|bài viết|carousel|poll)/i.test(combined)) {
        return true;
      }
    }
  }
  return false;
}

function buildCustomPolicy(
  rawCustomSec: unknown,
  source: VideoDurationPolicySource
): EffectiveVideoDurationPolicy {
  const targetSec = clampCustomDurationSec(rawCustomSec, DEFAULT_CUSTOM_DURATION_SEC);
  const minSec = Math.max(MIN_CUSTOM_DURATION_SEC, Math.round(targetSec * 0.85));
  const maxSec = Math.min(MAX_CUSTOM_DURATION_SEC, Math.round(targetSec * 1.15));
  const centerShots = Math.max(3, Math.min(20, Math.round(targetSec / 6)));
  const shotSpread = targetSec >= 90 ? 2 : 1;
  const recommendedShotsMin = Math.max(3, Math.min(20, centerShots - shotSpread));
  const recommendedShotsMax = Math.max(
    recommendedShotsMin,
    Math.min(20, centerShots + shotSpread)
  );
  const dialogueWordsMin = Math.round(minSec * 2.2);
  const dialogueWordsMax = Math.round(maxSec * 2.8);
  const shouldRecommendMultiPart = targetSec >= MULTI_PART_THRESHOLD_SEC;

  return {
    preset: 'custom',
    source,
    isExplicit: true,
    shouldRecommendMultiPart,
    labelVi: `Tùy chỉnh · ${targetSec}s`,
    shortLabelVi: `${targetSec}s`,
    minSec,
    maxSec,
    targetSec,
    recommendedShotsMin,
    recommendedShotsMax,
    dialogueWordsMin,
    dialogueWordsMax,
    pacingGuidanceEn: shouldRecommendMultiPart
      ? 'Split into 2-3 short parts sharing locked CHAR_xx/LOC_xx assets.'
      : 'Tight pacing scaled to target seconds, shots, and natural VI dialogue.',
    pacingGuidanceVi: shouldRecommendMultiPart
      ? 'Mốc ≥ 120s: khuyến nghị tách thành 2–3 phần ngắn nối tiếp, dùng chung CHAR_xx/LOC_xx đã khóa để giữ nhất quán AI.'
      : 'Giữ nhịp gọn khớp số giây tùy chỉnh, số cảnh và dung lượng thoại tiếng Việt tự nhiên.'
  };
}

function buildPresetPolicy(
  preset: VideoDurationPreset,
  rawCustomSec: unknown,
  source: VideoDurationPolicySource
): EffectiveVideoDurationPolicy {
  if (preset === 'custom') {
    return buildCustomPolicy(rawCustomSec, source);
  }
  const meta = VIDEO_DURATION_PRESETS[preset];
  return {
    preset: meta.id,
    source: preset === 'auto' && source === 'channel_default' ? 'auto' : source,
    isExplicit: preset !== 'auto',
    shouldRecommendMultiPart: meta.shouldRecommendMultiPart,
    labelVi: meta.labelVi,
    shortLabelVi: meta.shortLabelVi,
    minSec: meta.minSec,
    maxSec: meta.maxSec,
    targetSec: meta.targetSec,
    recommendedShotsMin: meta.recommendedShotsMin,
    recommendedShotsMax: meta.recommendedShotsMax,
    dialogueWordsMin: meta.dialogueWordsMin,
    dialogueWordsMax: meta.dialogueWordsMax,
    pacingGuidanceEn: meta.pacingGuidanceEn,
    pacingGuidanceVi: meta.pacingGuidanceVi
  };
}

export interface ResolveVideoDurationParams {
  channelPreset?: unknown;
  channelCustomSec?: unknown;
  itemPreset?: unknown;
  itemCustomSec?: unknown;
}

/**
 * Quy tắc kế thừa 2 tầng:
 * 1. Nếu Item đặt rõ preset hợp lệ (kể cả 'auto' để tắt preset của Kênh) -> source='item_override'.
 * 2. Ngược lại nếu Kênh có preset hợp lệ -> source='channel_default' (hoặc 'auto' nếu là 'auto').
 * 3. Mặc định -> 'auto' (isExplicit=false).
 */
export function resolveEffectiveVideoDurationPolicy(
  params?: ResolveVideoDurationParams | null
): EffectiveVideoDurationPolicy {
  const normalizedItemPreset = normalizeVideoDurationPreset(params?.itemPreset);
  if (normalizedItemPreset) {
    return buildPresetPolicy(normalizedItemPreset, params?.itemCustomSec, 'item_override');
  }

  const normalizedChannelPreset = normalizeVideoDurationPreset(params?.channelPreset);
  if (normalizedChannelPreset) {
    return buildPresetPolicy(normalizedChannelPreset, params?.channelCustomSec, 'channel_default');
  }

  return buildPresetPolicy('auto', undefined, 'auto');
}

/**
 * Dựng dòng nội dung siêu gọn bên trong thẻ <target_duration_policy> (bảo đảm toàn khối XML <= 250 ký tự).
 * Trả về chuỗi rỗng nếu policy là 'auto' (isExplicit === false).
 */
export function buildTargetDurationPolicyXmlLine(
  policy: EffectiveVideoDurationPolicy | null | undefined
): string {
  if (!policy || !policy.isExplicit || policy.minSec === null || policy.maxSec === null) {
    return '';
  }

  const base = `preset=${policy.preset} | target=${policy.minSec}-${policy.maxSec}s (~${policy.targetSec}s) | shots=${policy.recommendedShotsMin}-${policy.recommendedShotsMax} | dialogue_vi=${policy.dialogueWordsMin}-${policy.dialogueWordsMax}w`;
  const maxInnerChars = 194; // <target_duration_policy>\n...\n</target_duration_policy> = 51 chars => total <= 245 <= 250
  const rawRule = policy.pacingGuidanceEn.replace(/\s+/g, ' ').trim();
  const remainingForRule = maxInnerChars - base.length - ' | rule='.length;
  if (remainingForRule <= 12 || !rawRule) {
    return base.slice(0, maxInnerChars);
  }
  const clippedRule =
    rawRule.length <= remainingForRule
      ? rawRule
      : `${rawRule.slice(0, Math.max(0, remainingForRule - 1)).trimEnd()}…`;
  return `${base} | rule=${clippedRule}`;
}

export function buildTargetDurationPolicyXmlBlock(
  policy: EffectiveVideoDurationPolicy | null | undefined
): string {
  const line = buildTargetDurationPolicyXmlLine(policy);
  if (!line) return '';
  return `<target_duration_policy>\n${line}\n</target_duration_policy>`;
}

/**
 * Chuẩn hóa payload targetDurationPolicy gửi từ client lên /api/agent/run
 * bằng cách tái tính qua Single Source of Truth (không tin cậy số/chuỗi thô từ request).
 */
export function sanitizeIncomingDurationPolicy(raw: unknown): EffectiveVideoDurationPolicy | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const preset = normalizeVideoDurationPreset(obj.preset);
  if (!preset || preset === 'auto') return null;

  const customSec =
    preset === 'custom'
      ? clampCustomDurationSec(obj.targetSec ?? obj.customSec, DEFAULT_CUSTOM_DURATION_SEC)
      : undefined;
  const source: VideoDurationPolicySource =
    obj.source === 'item_override' || obj.source === 'channel_default'
      ? obj.source
      : 'channel_default';
  return buildPresetPolicy(preset, customSec, source);
}
