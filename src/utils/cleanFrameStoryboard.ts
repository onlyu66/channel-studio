import { AgentOutput, CameraAngleId } from '../types/domain';

export type SupportedAspectRatio = '1:1' | '3:4' | '4:3' | '9:16' | '16:9';
export type CleanFrameImageSize = '1K' | '2K' | '4K';
export type CleanFrameEngineProvider = 'free-horde' | 'gemini';

export interface RawCastSheetEntry {
  code?: string;
  character_code?: string;
  char_code?: string;
  id?: string;
  name?: string;
  character_name?: string;
  full_name?: string;
  label?: string;
  role_vi?: string;
  role?: string;
  visual_dna_vi?: string;
  appearance_vi?: string;
  description_vi?: string;
  visual_dna_en?: string;
  visual_dna?: string;
  appearance_en?: string;
  description_en?: string;
  default_outfit_en?: string;
  outfit_en?: string;
  wardrobe_en?: string;
  outfit?: string;
  signature_props_en?: string;
  props_en?: string;
  props?: string;
}

/**
 * Chuẩn hóa một danh sách hoặc map `cast_sheet` từ Agent 6a về mảng `RawCastSheetEntry` chuẩn.
 * Trả `undefined` nếu không có trường `cast_sheet` (phân biệt rõ với `[]` — video không có nhân vật).
 */
export function normalizeRawCastSheetEntries(raw?: unknown): RawCastSheetEntry[] | undefined {
  if (raw === undefined || raw === null) return undefined;

  const normalizeSingle = (
    item: unknown,
    fallbackCode?: string
  ): RawCastSheetEntry | null => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const obj = item as Record<string, unknown>;
    const code = String(
      obj.code ?? obj.character_code ?? obj.char_code ?? obj.id ?? fallbackCode ?? ''
    ).trim();
    const name = String(
      obj.name ?? obj.character_name ?? obj.full_name ?? obj.label ?? ''
    ).trim();
    const roleVi = String(obj.role_vi ?? obj.role ?? '').trim();
    const visualDnaVi = String(
      obj.visual_dna_vi ?? obj.appearance_vi ?? obj.description_vi ?? ''
    ).trim();
    const visualDnaEn = String(
      obj.visual_dna_en ??
        obj.appearance_en ??
        obj.description_en ??
        obj.visual_dna ??
        ''
    ).trim();
    const defaultOutfitEn = String(
      obj.default_outfit_en ?? obj.outfit_en ?? obj.wardrobe_en ?? obj.outfit ?? ''
    ).trim();
    const signaturePropsEn = String(
      obj.signature_props_en ?? obj.props_en ?? obj.props ?? ''
    ).trim();

    if (!code && !name && !visualDnaEn && !visualDnaVi) return null;
    return {
      ...(code ? { code } : {}),
      ...(name ? { name } : {}),
      ...(roleVi ? { role_vi: roleVi } : {}),
      ...(visualDnaVi ? { visual_dna_vi: visualDnaVi } : {}),
      ...(visualDnaEn ? { visual_dna_en: visualDnaEn } : {}),
      ...(defaultOutfitEn ? { default_outfit_en: defaultOutfitEn } : {}),
      ...(signaturePropsEn ? { signature_props_en: signaturePropsEn } : {})
    };
  };

  if (Array.isArray(raw)) {
    const normalized: RawCastSheetEntry[] = [];
    for (const entry of raw) {
      const item = normalizeSingle(entry);
      if (item) normalized.push(item);
    }
    return normalized;
  }

  if (typeof raw === 'object') {
    const entries = Object.entries(raw as Record<string, unknown>);
    if (entries.length === 0) return [];
    const normalized: RawCastSheetEntry[] = [];
    for (const [key, val] of entries) {
      if (typeof val === 'string' && val.trim()) {
        normalized.push({
          code: key.trim(),
          name: key.trim(),
          visual_dna_en: val.trim()
        });
      } else {
        const item = normalizeSingle(val, key.trim());
        if (item) normalized.push(item);
      }
    }
    return normalized;
  }

  return undefined;
}

const CAST_SHEET_ALIAS_KEYS = [
  'cast_sheet',
  'character_sheet',
  'character_bible',
  'characters',
  'cast'
] as const;

export function extractRawCastSheetFromResult(
  result?: Record<string, unknown> | null
): {
  entries: RawCastSheetEntry[];
  hasAuthoritativeCastSheet: boolean;
} {
  if (!result || typeof result !== 'object') {
    return { entries: [], hasAuthoritativeCastSheet: false };
  }
  const core =
    result.core && typeof result.core === 'object'
      ? (result.core as Record<string, unknown>)
      : {};
  const platform =
    result.platform && typeof result.platform === 'object'
      ? (result.platform as Record<string, unknown>)
      : {};

  for (const src of [core, platform, result]) {
    for (const key of CAST_SHEET_ALIAS_KEYS) {
      if (Object.prototype.hasOwnProperty.call(src, key)) {
        const normalized = normalizeRawCastSheetEntries(src[key]);
        if (normalized !== undefined) {
          return { entries: normalized, hasAuthoritativeCastSheet: true };
        }
      }
    }
  }
  return { entries: [], hasAuthoritativeCastSheet: false };
}

export interface RawSceneBibleEntry {
  id?: string;
  code?: string;
  location_id?: string;
  locationId?: string;
  name_vi?: string;
  name?: string;
  location_name?: string;
  location_name_vi?: string;
  title?: string;
  setting_dna_en?: string;
  setting_dna?: string;
  setting_en?: string;
  environment_dna_en?: string;
  description_en?: string;
  lighting_time_en?: string;
  lighting_en?: string;
  lighting?: string;
  key_props_en?: string;
  props_en?: string;
  color_palette_en?: string;
  palette_en?: string;
}

export interface SceneBibleEntry {
  id: string;
  nameVi: string;
  settingDnaVi?: string;
  settingDnaEn: string;
  lightingTimeEn: string;
  keyPropsEn?: string;
  colorPaletteEn?: string;
}

export interface StoryboardCore {
  visual_style_guide?: string;
  character_consistency_notes?: string;
  cast_sheet?: RawCastSheetEntry[];
  scene_bible?: RawSceneBibleEntry[];
  pacing_plan?: string;
  audio_direction?: string;
}

export interface RawCoverImage {
  base_prompt_en?: string;
  prompt_en?: string;
  image_prompt_en?: string;
  visual_prompt_en?: string;
  overlay_text_vi?: string;
  text_position?: string;
  composition_notes?: string;
  characters_present?: string[];
  charactersPresent?: string[];
  location_id?: string;
  locationId?: string;
}

export interface RawSceneImage {
  scene?: number | string;
  scene_number?: number | string;
  sceneNumber?: number | string;
  shot_code?: string;
  shotCode?: string;
  is_scene_anchor?: boolean;
  isSceneAnchor?: boolean;
  camera_angle?: string;
  cameraAngle?: string;
  location_id?: string;
  locationId?: string;
  characters_present?: string[];
  charactersPresent?: string[];
  spatial_blocking?: string;
  spatialBlocking?: string;
  outfit_override_en?: string;
  outfit_override?: string;
  outfitOverrideEn?: string;
  static_overlay_in_post?: boolean;
  staticOverlayInPost?: boolean;
  base_prompt_en?: string;
  prompt_en?: string;
  image_prompt_en?: string;
  visual_prompt_en?: string;
  overlay_text_vi?: string;
  text_position?: string;
  visual_goal?: string;
  render_mode?: 'video' | 'static_ken_burns';
  renderMode?: 'video' | 'static_ken_burns';
}

export type ClipSpeechMode = 'on_camera_lipsync' | 'off_camera_voiceover' | 'silent';

export type MotionAudioExportMode = 'veo3_native_lipsync' | 'external_dubbing' | 'silent_render';

export interface RawSceneClip {
  scene?: number | string;
  shot_code?: string;
  shotCode?: string;
  location_id?: string;
  locationId?: string;
  characters_present?: string[];
  charactersPresent?: string[];
  duration_sec?: number;
  camera_movement?: string;
  motion_prompt_en?: string;
  speech_mode?: string;
  speechMode?: string;
  speaker_code?: string;
  speakerCode?: string;
  speaker_name?: string;
  speakerName?: string;
  speaker?: string;
  character?: string;
  delivery_tone_en?: string;
  deliveryToneEn?: string;
  spoken_line_vi?: string;
  on_screen_caption_vi?: string;
  render_mode?: 'video' | 'static_ken_burns';
  renderMode?: 'video' | 'static_ken_burns';
}

export interface ScriptDialogueLineEntry {
  sceneNo: number | null;
  speakerCode: string;
  speakerName: string;
  lineVi: string;
  emotionTone?: string;
}

export interface RawStoryboardJson {
  core?: StoryboardCore;
  platform?: {
    aspect_ratio?: string;
    assembly_notes?: string;
    cover_image?: RawCoverImage;
    scene_images?: RawSceneImage[];
    scene_clips?: RawSceneClip[];
    voiceover?: {
      voice_preset?: string;
      estimated_duration_sec?: number;
    };
    background_music?: {
      bpm?: number;
      mood?: string;
    };
  };
}

export type ExcludedFieldKey =
  | 'overlay_text_vi'
  | 'text_position'
  | 'visual_goal'
  | 'composition_notes'
  | 'on_screen_caption_vi'
  | 'spoken_line_vi';

export interface SyncedVideoPrompt {
  durationSec: number | null;
  cameraMovement: string;
  motionPromptEn: string;
  cleanMotionPrompt: string;
  shotCode?: string;
  charactersPresent?: string[];
  /** Kiểu thoại cấu trúc do Agent 6b trả về (undefined nếu là dữ liệu 6b cũ chưa có trường này) */
  speechMode?: ClipSpeechMode;
  /** Mã nhân vật trực tiếp nói trên khung hình (ví dụ CHAR_01) */
  speakerCode?: string | null;
  /** Nguyên văn câu thoại hoặc lời dẫn của clip */
  spokenLineVi?: string;
  /** Sắc thái diễn thoại / biểu cảm bằng tiếng Anh */
  deliveryToneEn?: string;
  /** Chế độ render video (static_ken_burns bỏ render AI video, dựng bằng zoompan ảnh tĩnh) */
  renderMode?: 'video' | 'static_ken_burns';
  excludedFields: Array<{
    key: ExcludedFieldKey;
    value: string;
  }>;
}

export interface CleanSceneFrame {
  id: string;
  kind: 'cover' | 'scene';
  label: string;
  sceneNumber: number | null;
  shotCode?: string;
  cameraAngle?: CameraAngleId;
  isSceneAnchor?: boolean;
  locationId?: string;
  charactersPresent?: string[];
  spatialBlocking?: string;
  /** Ghi đè trạng thái trang phục riêng cho shot này (VD: đã tháo tạp dề) */
  outfitOverrideEn?: string;
  /** Đánh dấu màn hình UI (sao kê, tin nhắn...) sẽ ghép tĩnh ở hậu kỳ CapCut thay vì bắt AI vẽ chữ */
  staticOverlayInPost?: boolean;
  anchorSlotKey?: string;
  aspectRatio: SupportedAspectRatio;
  basePromptEn: string;
  cleanPrompt: string;
  overlayTextVi?: string;
  excludedFields: Array<{
    key: ExcludedFieldKey;
    value: string;
  }>;
  renderMode?: 'video' | 'static_ken_burns';
  videoPrompt: SyncedVideoPrompt | null;
}

export interface ParsedStoryboardResult {
  ok: true;
  schemaType: 'image_storyboard' | 'video_script';
  aspectRatio: SupportedAspectRatio;
  visualStyleGuide: string;
  characterConsistencyNotes: string;
  castSheet?: RawCastSheetEntry[];
  hasAuthoritativeCastSheet?: boolean;
  sceneBible?: SceneBibleEntry[];
  scriptMetaSummary: string;
  frames: CleanSceneFrame[];
}

export interface ParsedStoryboardError {
  ok: false;
  error: string;
}

export interface SyncedStoryboardsResult {
  imageStatus: ParsedStoryboardResult | ParsedStoryboardError;
  videoStatus: {
    ok: boolean;
    error?: string;
    clipCount: number;
    matchedCount: number;
    metaSummary: string;
    unmatchedImageShotCodes?: string[];
    unmatchedVideoShotCodes?: string[];
    mismatchWarningVi?: string;
  };
  frames: CleanSceneFrame[];
  aspectRatio: SupportedAspectRatio;
}

export interface VideoOutputStalenessCheck {
  isStale: boolean;
  code:
    | 'ok'
    | 'missing'
    | 'marked_stale'
    | 'older_image_version'
    | 'older_script_version'
    | 'older_timestamp';
  reasonVi: string | null;
}

/**
 * Kiểm tra xem kết quả Bước 6b (video_gen) có đang cũ/lệch so với Bước 6a (image_gen) hoặc Bước 4 (script) hay không.
 * Dùng để chặn triệt để lỗi trộn Motion Prompt từ kịch bản cũ sang Storyboard 6a mới.
 */
export function evaluateVideoOutputStaleness(params: {
  imageOutput?: AgentOutput | null;
  videoOutput?: AgentOutput | null;
  scriptOutput?: AgentOutput | null;
}): VideoOutputStalenessCheck {
  const { imageOutput, videoOutput, scriptOutput } = params;
  if (!videoOutput) {
    return { isStale: false, code: 'missing', reasonVi: null };
  }
  if (videoOutput.status === 'stale') {
    return {
      isStale: true,
      code: 'marked_stale',
      reasonVi:
        'Bước 6b (Video & Motion) đã cũ (stale) sau khi kịch bản hoặc Bước 6a thay đổi. Đã tạm tách Motion Prompt cũ để tránh lệch nhân vật/góc máy — hãy chạy lại Bước 6b.'
    };
  }
  const basedOn = videoOutput.basedOn || {};
  if (
    imageOutput &&
    typeof basedOn.image_gen === 'number' &&
    typeof imageOutput.version === 'number' &&
    basedOn.image_gen < imageOutput.version
  ) {
    return {
      isStale: true,
      code: 'older_image_version',
      reasonVi: `Bước 6b (v${videoOutput.version}) được tạo từ Bước 6a v${basedOn.image_gen}, nhưng hiện tại Bước 6a đã lên v${imageOutput.version}. Đã chặn trộn Motion Prompt cũ — hãy chạy lại Bước 6b.`
    };
  }
  if (
    scriptOutput &&
    typeof basedOn.script === 'number' &&
    typeof scriptOutput.version === 'number' &&
    basedOn.script < scriptOutput.version
  ) {
    return {
      isStale: true,
      code: 'older_script_version',
      reasonVi: `Bước 6b (v${videoOutput.version}) được tạo từ Kịch bản v${basedOn.script}, nhưng hiện tại Kịch bản đã lên v${scriptOutput.version}. Đã chặn trộn Motion Prompt cũ — hãy chạy lại Bước 6b.`
    };
  }
  // Fallback timestamp check when basedOn metadata is missing on older saved outputs
  const videoTs = videoOutput.createdAt ? Date.parse(videoOutput.createdAt) : Number.NaN;
  const imageTs = imageOutput?.createdAt ? Date.parse(imageOutput.createdAt) : Number.NaN;
  const scriptTs = scriptOutput?.createdAt ? Date.parse(scriptOutput.createdAt) : Number.NaN;
  if (
    Number.isFinite(videoTs) &&
    Number.isFinite(imageTs) &&
    basedOn.image_gen === undefined &&
    imageTs - videoTs > 5000
  ) {
    return {
      isStale: true,
      code: 'older_timestamp',
      reasonVi:
        'Bước 6a (Storyboard ảnh) mới hơn Bước 6b hiện có. Đã chặn trộn Motion Prompt cũ để tránh lệch kịch bản — hãy chạy lại Bước 6b.'
    };
  }
  if (
    Number.isFinite(videoTs) &&
    Number.isFinite(scriptTs) &&
    basedOn.script === undefined &&
    scriptTs - videoTs > 5000
  ) {
    return {
      isStale: true,
      code: 'older_timestamp',
      reasonVi:
        'Bước 4 (Kịch bản) đã được cập nhật mới hơn Bước 6b hiện có. Đã chặn trộn Motion Prompt cũ — hãy chạy lại Bước 6b.'
    };
  }
  return { isStale: false, code: 'ok', reasonVi: null };
}

const SUPPORTED_ASPECT_RATIOS: ReadonlySet<string> = new Set([
  '1:1',
  '3:4',
  '4:3',
  '9:16',
  '16:9'
]);

export const TEXT_NEGATIVE_GUARD =
  'Strictly clean photographic frame only: zero text, no words, no letters, no captions, no titles, no UI text overlays, no watermarks, no typography anywhere in the image.';

export const VIDEO_NEGATIVE_GUARD =
  'Clean visual motion only: no on-screen captions, no subtitles, no text overlays, no watermarks.';

export function normalizeAspectRatio(
  raw?: string,
  fallbackNotes?: string
): SupportedAspectRatio {
  if (raw) {
    const trimmed = raw.trim();
    if (trimmed === '4:5') return '3:4';
    if (SUPPORTED_ASPECT_RATIOS.has(trimmed)) {
      return trimmed as SupportedAspectRatio;
    }
  }
  if (fallbackNotes) {
    const match = fallbackNotes.match(/\b(9:16|16:9|3:4|4:3|1:1)\b/);
    if (match && SUPPORTED_ASPECT_RATIOS.has(match[1])) {
      return match[1] as SupportedAspectRatio;
    }
  }
  return '9:16';
}

const VN_DIACRITIC_RE =
  /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]/;

function filterEnglishNotesForImagePrompt(rawNotes?: string): string {
  const cleaned = sanitizeBasePrompt(rawNotes || '');
  if (!cleaned) return '';
  if (!VN_DIACRITIC_RE.test(cleaned)) return cleaned;
  // Keep only English sentences/clauses; drop Vietnamese-only guidance notes
  const kept = cleaned
    .split(/(?<=[.!?;])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 10 && !VN_DIACRITIC_RE.test(s));
  return kept.join(' ').trim();
}

const REDUNDANT_NO_TEXT_CHAIN_RE =
  /(?:[,;.\s]*)\b(?:zero|no)\s+(?:on-screen\s+|burned-in\s+)?(?:text|words|letters|captions|titles|subtitles|ui\s+text\s+overlays?|text\s+overlays?|ui\s+overlays?|watermarks?|typography|labels?|logos?)\b(?:(?:\s*,\s*|\s+and\s+|\s+)\b(?:zero|no)\s+(?:on-screen\s+|burned-in\s+)?(?:text|words|letters|captions|titles|subtitles|ui\s+text\s+overlays?|text\s+overlays?|ui\s+overlays?|watermarks?|typography|labels?|logos?)\b)+(?:\s+anywhere(?:\s+in\s+the\s+image)?)?\.?/gi;

export function sanitizeBasePrompt(rawPrompt: string): string {
  return String(rawPrompt || '')
    .replace(/clean background space for text overlay,?\s*/gi, '')
    .replace(REDUNDANT_NO_TEXT_CHAIN_RE, ' ')
    .replace(/(?:[,;\s]*)\b(?:no\s+subtitles|no\s+captions|no\s+watermarks?|no\s+text\s+overlays?|no\s+ui\s+text\s+overlays?)\b\.?/gi, ' ')
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/(?:,\s*){2,}/g, ', ')
    .replace(/\.{2,}/g, '.')
    .replace(/\s{2,}/g, ' ')
    .replace(/[,;\s]+$/, '')
    .trim();
}

export function buildCleanPrompt(
  core: StoryboardCore | undefined,
  basePromptEn: string
): string {
  const parts: string[] = [];
  const cleanScenePrompt = sanitizeBasePrompt(basePromptEn);
  if (cleanScenePrompt) {
    parts.push(cleanScenePrompt);
  }
  const cleanStyle = filterEnglishNotesForImagePrompt(core?.visual_style_guide);
  if (cleanStyle && !cleanScenePrompt.toLowerCase().includes(cleanStyle.toLowerCase().slice(0, 28))) {
    parts.push(`Visual Style: ${cleanStyle}`);
  }
  const cleanConsistency = filterEnglishNotesForImagePrompt(core?.character_consistency_notes);
  if (
    cleanConsistency &&
    !cleanScenePrompt.toLowerCase().includes(cleanConsistency.toLowerCase().slice(0, 28))
  ) {
    parts.push(`Subject & Lighting Consistency: ${cleanConsistency}`);
  }
  parts.push(TEXT_NEGATIVE_GUARD);
  return parts.join('\n\n');
}

function buildClipMotionPrompt(clip: RawSceneClip): string {
  const parts: string[] = [];
  const motion = sanitizeBasePrompt(
    clip.motion_prompt_en ?? (clip as Record<string, unknown>).video_motion_prompt_en as string ?? ''
  );
  const camera = sanitizeBasePrompt(clip.camera_movement ?? '');
  if (motion) {
    parts.push(motion);
  }
  if (camera) {
    parts.push(`Camera Movement: ${camera}`);
  }
  parts.push(VIDEO_NEGATIVE_GUARD);
  return parts.join('\n\n');
}

function collectExcludedFields(
  item: RawCoverImage | RawSceneImage
): Array<{ key: ExcludedFieldKey; value: string }> {
  const excluded: Array<{ key: ExcludedFieldKey; value: string }> = [];
  const pushIf = (key: ExcludedFieldKey, val?: string) => {
    if (typeof val === 'string' && val.trim()) {
      excluded.push({ key, value: val.trim() });
    }
  };
  pushIf('overlay_text_vi', item.overlay_text_vi);
  pushIf('text_position', item.text_position);
  if ('visual_goal' in item) {
    pushIf('visual_goal', item.visual_goal);
  }
  if ('composition_notes' in item) {
    pushIf('composition_notes', item.composition_notes);
  }
  return excluded;
}

function collectClipExcludedFields(
  clip: RawSceneClip
): Array<{ key: ExcludedFieldKey; value: string }> {
  const excluded: Array<{ key: ExcludedFieldKey; value: string }> = [];
  if (typeof clip.on_screen_caption_vi === 'string' && clip.on_screen_caption_vi.trim()) {
    excluded.push({ key: 'on_screen_caption_vi', value: clip.on_screen_caption_vi.trim() });
  }
  if (typeof clip.spoken_line_vi === 'string' && clip.spoken_line_vi.trim()) {
    excluded.push({ key: 'spoken_line_vi', value: clip.spoken_line_vi.trim() });
  }
  return excluded;
}

function parseCameraAngleSafe(raw?: string): CameraAngleId | undefined {
  if (!raw || !raw.trim()) return undefined;
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const valid: Record<string, CameraAngleId> = {
    establishing_wide: 'establishing_wide',
    medium_two_shot: 'medium_two_shot',
    over_the_shoulder: 'over_the_shoulder',
    closeup_reaction: 'closeup_reaction',
    reverse_shot: 'reverse_shot',
    low_angle: 'low_angle',
    high_angle: 'high_angle',
    insert_detail: 'insert_detail'
  };
  if (valid[key]) return valid[key];
  if (key.includes('ots') || key.includes('shoulder')) return 'over_the_shoulder';
  if (key.includes('close') || key.includes('reaction')) return 'closeup_reaction';
  if (key.includes('reverse')) return 'reverse_shot';
  if (key.includes('two') || key.includes('medium')) return 'medium_two_shot';
  if (key.includes('low')) return 'low_angle';
  if (key.includes('high')) return 'high_angle';
  if (key.includes('insert') || key.includes('detail')) return 'insert_detail';
  return 'establishing_wide';
}

function normalizeCharTokenPreserveName(raw: unknown): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const charCodeMatch = trimmed.match(/^CHAR[\s_-]*(\d{1,3})$/i);
  if (charCodeMatch) {
    return `CHAR_${String(Number.parseInt(charCodeMatch[1], 10)).padStart(2, '0')}`;
  }
  return trimmed;
}

function normalizeCharacterCodeList(raw?: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const list: string[] = [];
  for (const item of raw) {
    const normalized = normalizeCharTokenPreserveName(item);
    if (!normalized) continue;
    const dedupeKey = normalized.toUpperCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    list.push(normalized);
  }
  return list;
}

function isNarratorTokenBasic(raw?: string | null): boolean {
  const norm = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return false;
  return (
    /^(narrator|voiceover|voice_over|vo|mc|dan chuyen|nguoi dan|nguoi dan chuyen|nguoi ke|nguoi ke chuyen|thuyet minh|giong doc|loi dan|off_camera|offscreen|off camera|off screen)$/.test(
      norm
    ) ||
    norm.includes('nguoi dan chuyen') ||
    norm.includes('voiceover') ||
    norm.includes('thuyet minh')
  );
}

/**
 * Trích xuất danh sách câu thoại phân vai chuẩn hóa từ Bước 4 (Script Agent: `platform.dialogue_lines`).
 * Dùng làm nguồn đối chiếu chuẩn cho Bước 6a/6b và CleanFrame Studio để đảm bảo thoại khớp đúng nhân vật.
 */
export function extractScriptDialogueLines(
  scriptResult?: Record<string, unknown> | null
): ScriptDialogueLineEntry[] {
  if (!scriptResult || typeof scriptResult !== 'object') return [];
  const platform = (scriptResult.platform || {}) as Record<string, unknown>;
  const core = (scriptResult.core || {}) as Record<string, unknown>;
  const rawList = Array.isArray(platform.dialogue_lines)
    ? platform.dialogue_lines
    : Array.isArray(core.dialogue_lines)
      ? core.dialogue_lines
      : [];

  const entries: ScriptDialogueLineEntry[] = [];
  for (const rawItem of rawList) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Record<string, unknown>;
    const lineVi = String(item.line_vi ?? item.lineVi ?? item.spoken_line_vi ?? item.text ?? '').trim();
    const rawScene = item.scene_no ?? item.sceneNo ?? item.scene ?? item.scene_number;
    const parsedScene =
      typeof rawScene === 'number'
        ? rawScene
        : Number.parseInt(String(rawScene ?? '').replace(/\D+/g, ''), 10);
    const sceneNo = Number.isFinite(parsedScene) && parsedScene > 0 ? parsedScene : null;
    const rawCode = String(item.speaker_code ?? item.speakerCode ?? '').trim();
    const speakerCode = normalizeCharTokenPreserveName(rawCode);
    const speakerName = String(
      item.speaker_name ?? item.speakerName ?? item.speaker ?? item.character ?? ''
    ).trim();
    const emotionTone = String(item.emotion_tone ?? item.emotionTone ?? '').trim() || undefined;
    if (!lineVi && !speakerCode && !speakerName) continue;
    entries.push({
      sceneNo,
      speakerCode,
      speakerName,
      lineVi,
      ...(emotionTone ? { emotionTone } : {})
    });
  }
  return entries;
}

function extractRawPromptEn(obj?: Record<string, unknown> | null): string {
  if (!obj) return '';
  const candidate =
    obj.base_prompt_en ?? obj.prompt_en ?? obj.image_prompt_en ?? obj.visual_prompt_en ?? '';
  return typeof candidate === 'string' ? candidate.trim() : String(candidate || '').trim();
}

export function normalizeLocationId(raw?: unknown): string | undefined {
  const cleaned = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return undefined;
  const locMatch = cleaned.match(/^LOC_?(\d{1,3})$/);
  if (locMatch) {
    return `LOC_${String(Number.parseInt(locMatch[1], 10)).padStart(2, '0')}`;
  }
  return cleaned;
}

export function normalizeSceneBibleEntries(raw?: unknown): SceneBibleEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: SceneBibleEntry[] = [];
  const seen = new Set<string>();
  raw.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const obj = item as RawSceneBibleEntry;
    const id =
      normalizeLocationId(obj.id ?? obj.code ?? obj.location_id ?? obj.locationId) ||
      `LOC_${String(idx + 1).padStart(2, '0')}`;
    if (seen.has(id)) return;
    seen.add(id);
    const nameVi = String(
      obj.name_vi ||
        obj.location_name_vi ||
        obj.location_name ||
        obj.name ||
        obj.title ||
        `Bối cảnh ${idx + 1}`
    ).trim();
    const settingDnaEn = String(
      obj.setting_dna_en ||
        obj.setting_dna ||
        obj.setting_en ||
        obj.environment_dna_en ||
        obj.description_en ||
        ''
    ).trim();
    const lightingTimeEn = String(
      obj.lighting_time_en || obj.lighting_en || obj.lighting || ''
    ).trim();
    const keyPropsEn = String(obj.key_props_en || obj.props_en || '').trim() || undefined;
    const colorPaletteEn =
      String(obj.color_palette_en || obj.palette_en || '').trim() || undefined;
    if (!nameVi && !settingDnaEn) return;
    entries.push({
      id,
      nameVi,
      settingDnaEn,
      lightingTimeEn,
      ...(keyPropsEn ? { keyPropsEn } : {}),
      ...(colorPaletteEn ? { colorPaletteEn } : {})
    });
  });
  return entries;
}

export function normalizeClipSpeechMode(raw?: string | null): ClipSpeechMode | undefined {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (!clean) return undefined;
  if (
    clean === 'on_camera_lipsync' ||
    clean === 'lipsync' ||
    clean === 'lip_sync' ||
    clean === 'dialogue' ||
    clean === 'on_camera' ||
    clean === 'speaking'
  ) {
    return 'on_camera_lipsync';
  }
  if (
    clean === 'off_camera_voiceover' ||
    clean === 'voiceover' ||
    clean === 'off_camera' ||
    clean === 'narration' ||
    clean === 'narrator'
  ) {
    return 'off_camera_voiceover';
  }
  if (clean === 'silent' || clean === 'none' || clean === 'mute' || clean === 'no_speech') {
    return 'silent';
  }
  return undefined;
}

export function buildSyncedVideoPrompt(clip: RawSceneClip): SyncedVideoPrompt {
  const durationSec =
    typeof clip.duration_sec === 'number' && Number.isFinite(clip.duration_sec)
      ? clip.duration_sec
      : null;
  const rawShotCode = (clip.shot_code ?? clip.shotCode ?? '').trim().toUpperCase();
  const chars = normalizeCharacterCodeList(clip.characters_present ?? clip.charactersPresent);
  const spokenLineVi = typeof clip.spoken_line_vi === 'string' ? clip.spoken_line_vi.trim() : '';
  let explicitSpeechMode = normalizeClipSpeechMode(clip.speech_mode ?? clip.speechMode);
  const rawSpeakerCandidate = String(
    clip.speaker_code ?? clip.speakerCode ?? clip.speaker_name ?? clip.speakerName ?? clip.speaker ?? clip.character ?? ''
  ).trim();
  const rawSpeakerUpper = rawSpeakerCandidate.toUpperCase();
  const isEmptyOrNullToken =
    !rawSpeakerCandidate || rawSpeakerUpper === 'NONE' || rawSpeakerUpper === 'NULL';
  const isNarratorSpeaker = !isEmptyOrNullToken && isNarratorTokenBasic(rawSpeakerCandidate);

  if (isNarratorSpeaker && !explicitSpeechMode) {
    explicitSpeechMode = 'off_camera_voiceover';
  }

  const speakerCode =
    !isEmptyOrNullToken && !isNarratorSpeaker
      ? normalizeCharTokenPreserveName(rawSpeakerCandidate)
      : null;
  const deliveryToneEn = String(clip.delivery_tone_en ?? clip.deliveryToneEn ?? '').trim();

  const rawMotionPromptEn = (
    clip.motion_prompt_en ??
    ((clip as Record<string, unknown>).video_motion_prompt_en as string | undefined) ??
    ''
  ).trim();
  const rawRenderMode = String(clip.render_mode ?? clip.renderMode ?? '').trim().toLowerCase();
  const renderMode: 'video' | 'static_ken_burns' | undefined =
    rawRenderMode === 'static_ken_burns' || /^STATIC\s+KEN\s+BURNS\b/i.test(rawMotionPromptEn)
      ? 'static_ken_burns'
      : undefined;

  return {
    durationSec,
    cameraMovement: clip.camera_movement?.trim() ?? '',
    motionPromptEn: rawMotionPromptEn,
    cleanMotionPrompt: buildClipMotionPrompt(clip),
    ...(rawShotCode ? { shotCode: rawShotCode } : {}),
    ...(chars ? { charactersPresent: chars } : {}),
    ...(explicitSpeechMode ? { speechMode: explicitSpeechMode } : {}),
    ...(speakerCode ? { speakerCode } : {}),
    ...(spokenLineVi ? { spokenLineVi } : {}),
    ...(deliveryToneEn ? { deliveryToneEn } : {}),
    ...(renderMode ? { renderMode } : {}),
    excludedFields: collectClipExcludedFields(clip)
  };
}

export function parseStoryboardJson(
  rawJson: string
): ParsedStoryboardResult | ParsedStoryboardError {
  if (!rawJson || !rawJson.trim()) {
    return {
      ok: false,
      error: 'Chưa có JSON Storyboard. Hãy chạy Agent 6a/6b hoặc dán JSON vào trình chỉnh sửa.'
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? `Lỗi cú pháp JSON: ${err.message}`
          : 'Lỗi cú pháp JSON không hợp lệ.'
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      error: 'JSON gốc phải là đối tượng chứa mục "platform" hoặc "core".'
    };
  }

  const data = parsed as RawStoryboardJson;
  const aspectRatio = normalizeAspectRatio(
    data.platform?.aspect_ratio,
    data.platform?.assembly_notes
  );
  const frames: CleanSceneFrame[] = [];

  const hasSceneImageCandidates =
    Array.isArray(data.platform?.scene_images) &&
    data.platform.scene_images.some((s) => Boolean(extractRawPromptEn(s as Record<string, unknown>)));

  if (data.platform?.cover_image) {
    const cover = data.platform.cover_image;
    const basePrompt = extractRawPromptEn(cover as Record<string, unknown>);
    if (!basePrompt) {
      if (!hasSceneImageCandidates) {
        return {
          ok: false,
          error: 'platform.cover_image đang thiếu trường "base_prompt_en".'
        };
      }
    } else {
      const coverLocationId = normalizeLocationId(cover.location_id ?? cover.locationId);
      const coverChars = normalizeCharacterCodeList(
        cover.characters_present ??
          cover.charactersPresent ??
          (Array.isArray((cover as Record<string, unknown>).character_codes)
            ? ((cover as Record<string, unknown>).character_codes as string[])
            : undefined)
      );
      frames.push({
        id: 'cover',
        kind: 'cover',
        label: 'Ảnh bìa (Cover)',
        sceneNumber: null,
        ...(coverLocationId ? { locationId: coverLocationId } : {}),
        ...(coverChars !== undefined ? { charactersPresent: coverChars } : {}),
        aspectRatio,
        basePromptEn: basePrompt,
        cleanPrompt: buildCleanPrompt(data.core, basePrompt),
        overlayTextVi: cover.overlay_text_vi?.trim() || undefined,
        excludedFields: collectExcludedFields(cover),
        videoPrompt: null
      });
    }
  }

  if (Array.isArray(data.platform?.scene_images)) {
    const sceneCountMap = new Map<number, number>();
    const rawItems = data.platform.scene_images
      .map((sceneItem, idx) => {
        const basePrompt = extractRawPromptEn(sceneItem as Record<string, unknown>);
        if (!basePrompt) return null;
        const rawSceneVal = sceneItem.scene ?? sceneItem.scene_number ?? sceneItem.sceneNumber;
        const numericScene =
          typeof rawSceneVal === 'number'
            ? rawSceneVal
            : Number.parseInt(String(rawSceneVal ?? idx + 1).replace(/[^\d-]/g, ''), 10);
        const sceneNum = Number.isFinite(numericScene) && numericScene > 0 ? numericScene : idx + 1;
        sceneCountMap.set(sceneNum, (sceneCountMap.get(sceneNum) || 0) + 1);
        return { sceneItem, basePrompt, sceneNum };
      })
      .filter(Boolean) as Array<{
      sceneItem: RawSceneImage;
      basePrompt: string;
      sceneNum: number;
    }>;

    const seenInScene = new Map<number, number>();
    rawItems.forEach(({ sceneItem, basePrompt, sceneNum }) => {
      const occurrence = (seenInScene.get(sceneNum) || 0) + 1;
      seenInScene.set(sceneNum, occurrence);
      const totalInScene = sceneCountMap.get(sceneNum) || 1;

      const explicitShotCode = (sceneItem.shot_code ?? sceneItem.shotCode ?? '').trim().toUpperCase();
      const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      const derivedShotCode =
        explicitShotCode ||
        (totalInScene > 1 ? `${sceneNum}${letters[Math.min(occurrence - 1, letters.length - 1)]}` : undefined);

      const explicitAnchor = sceneItem.is_scene_anchor ?? sceneItem.isSceneAnchor;
      const isSceneAnchor =
        typeof explicitAnchor === 'boolean'
          ? explicitAnchor
          : occurrence === 1;

      const isChildShot = !isSceneAnchor && (totalInScene > 1 || Boolean(explicitShotCode));
      const frameId =
        isChildShot && derivedShotCode
          ? `scene-${sceneNum}-shot-${derivedShotCode.toLowerCase()}`
          : occurrence > 1
            ? `scene-${sceneNum}-shot-${occurrence}`
            : `scene-${sceneNum}`;

      const cameraAngle = parseCameraAngleSafe(sceneItem.camera_angle ?? sceneItem.cameraAngle);
      const locationId = normalizeLocationId(sceneItem.location_id ?? sceneItem.locationId);
      const rawSceneChars =
        sceneItem.characters_present ??
        sceneItem.charactersPresent ??
        (sceneItem as Record<string, unknown>).character_codes;
      const charactersPresent = normalizeCharacterCodeList(
        Array.isArray(rawSceneChars) ? (rawSceneChars as string[]) : undefined
      );
      const spatialBlocking = (sceneItem.spatial_blocking ?? sceneItem.spatialBlocking)?.trim() || undefined;
      const outfitOverrideEn = (
        sceneItem.outfit_override_en ??
        sceneItem.outfitOverrideEn ??
        sceneItem.outfit_override
      )?.trim() || undefined;
      const staticOverlayInPost = Boolean(
        sceneItem.static_overlay_in_post ?? sceneItem.staticOverlayInPost
      );

      const rawSceneRenderMode = String(sceneItem.render_mode ?? sceneItem.renderMode ?? '')
        .trim()
        .toLowerCase();
      const sceneRenderMode: 'static_ken_burns' | undefined =
        rawSceneRenderMode === 'static_ken_burns' ? 'static_ken_burns' : undefined;

      frames.push({
        id: frameId,
        kind: 'scene',
        label: derivedShotCode ? `Cảnh ${sceneNum} · Góc ${derivedShotCode}` : `Cảnh ${sceneNum}`,
        sceneNumber: sceneNum,
        ...(derivedShotCode ? { shotCode: derivedShotCode } : {}),
        ...(cameraAngle ? { cameraAngle } : {}),
        isSceneAnchor,
        ...(locationId ? { locationId } : {}),
        ...(charactersPresent !== undefined ? { charactersPresent } : {}),
        ...(spatialBlocking ? { spatialBlocking } : {}),
        ...(outfitOverrideEn ? { outfitOverrideEn } : {}),
        ...(staticOverlayInPost ? { staticOverlayInPost: true } : {}),
        ...(sceneRenderMode ? { renderMode: sceneRenderMode } : {}),
        ...(isChildShot ? { anchorSlotKey: `scene_${sceneNum}_image` } : {}),
        aspectRatio,
        basePromptEn: basePrompt,
        cleanPrompt: buildCleanPrompt(data.core, basePrompt),
        overlayTextVi: sceneItem.overlay_text_vi?.trim() || undefined,
        excludedFields: collectExcludedFields(sceneItem),
        videoPrompt: null
      });
    });
  }

  const isClipSchema =
    frames.length === 0 &&
    Array.isArray(data.platform?.scene_clips) &&
    data.platform.scene_clips.length > 0;

  if (isClipSchema && data.platform?.scene_clips) {
    const seenClipScene = new Map<number, number>();
    data.platform.scene_clips.forEach((clipItem, idx) => {
      const motionPrompt = (
        clipItem.motion_prompt_en ??
        ((clipItem as Record<string, unknown>).video_motion_prompt_en as string | undefined) ??
        ''
      ).trim();
      const isStaticKb =
        String(clipItem.render_mode ?? clipItem.renderMode ?? '').trim().toLowerCase() === 'static_ken_burns';
      if (!motionPrompt && !isStaticKb) return;
      const numericScene =
        typeof clipItem.scene === 'number'
          ? clipItem.scene
          : Number.parseInt(String(clipItem.scene ?? idx + 1), 10);
      const sceneNum = Number.isFinite(numericScene) ? numericScene : idx + 1;
      const occ = (seenClipScene.get(sceneNum) || 0) + 1;
      seenClipScene.set(sceneNum, occ);
      const synced = buildSyncedVideoPrompt(clipItem);
      const shotCode = synced.shotCode;
      frames.push({
        id: shotCode ? `clip-scene-${sceneNum}-${shotCode.toLowerCase()}` : `clip-scene-${sceneNum}`,
        kind: 'scene',
        label: shotCode ? `Cảnh ${sceneNum} · Góc ${shotCode}` : `Cảnh ${sceneNum}`,
        sceneNumber: sceneNum,
        ...(shotCode ? { shotCode } : {}),
        isSceneAnchor: occ === 1,
        ...(synced.charactersPresent ? { charactersPresent: synced.charactersPresent } : {}),
        ...(synced.renderMode ? { renderMode: synced.renderMode } : {}),
        aspectRatio,
        basePromptEn: motionPrompt,
        cleanPrompt: synced.cleanMotionPrompt,
        overlayTextVi: clipItem.on_screen_caption_vi?.trim() || undefined,
        excludedFields: synced.excludedFields,
        videoPrompt: synced
      });
    });
  }

  if (frames.length === 0) {
    return {
      ok: false,
      error:
        'Không tìm thấy khung hình hợp lệ. Cần có "platform.cover_image" / "platform.scene_images" hoặc "platform.scene_clips".'
    };
  }

  let scriptMetaSummary = '';
  if (isClipSchema) {
    const metaParts: string[] = ['Định dạng kịch bản Video (scene_clips)'];
    if (data.platform?.voiceover?.voice_preset) {
      const dur = data.platform.voiceover.estimated_duration_sec
        ? ` (${data.platform.voiceover.estimated_duration_sec}s)`
        : '';
      metaParts.push(`Giọng ${data.platform.voiceover.voice_preset}${dur}`);
    }
    if (data.platform?.background_music?.bpm) {
      metaParts.push(`Nhạc ${data.platform.background_music.bpm} BPM`);
    }
    scriptMetaSummary = metaParts.join(' · ');
  }

  const sceneBible = normalizeSceneBibleEntries(data.core?.scene_bible);
  const castExtraction = extractRawCastSheetFromResult(data as unknown as Record<string, unknown>);

  return {
    ok: true,
    schemaType: isClipSchema ? 'video_script' : 'image_storyboard',
    aspectRatio,
    visualStyleGuide: data.core?.visual_style_guide?.trim() ?? '',
    characterConsistencyNotes: data.core?.character_consistency_notes?.trim() ?? '',
    ...(castExtraction.hasAuthoritativeCastSheet
      ? { castSheet: castExtraction.entries, hasAuthoritativeCastSheet: true }
      : {}),
    ...(sceneBible.length > 0 ? { sceneBible } : {}),
    scriptMetaSummary,
    frames
  };
}

export function syncImageAndVideoStoryboards(
  rawImageJson: string,
  rawVideoJson: string
): SyncedStoryboardsResult {
  const imageStatus = parseStoryboardJson(rawImageJson);
  const videoClipsBySceneList = new Map<number, SyncedVideoPrompt[]>();
  const videoClipsByShotCode = new Map<string, SyncedVideoPrompt>();
  let totalClipCount = 0;
  let videoOk = false;
  let videoError: string | undefined;
  let videoMetaSummary = '';

  if (rawVideoJson.trim()) {
    try {
      const parsedVideo = JSON.parse(rawVideoJson) as RawStoryboardJson;
      const clips = parsedVideo?.platform?.scene_clips;
      if (!Array.isArray(clips) || clips.length === 0) {
        videoError = 'Video JSON đang thiếu mảng "platform.scene_clips".';
      } else {
        clips.forEach((clip, idx) => {
          const isStaticKb =
            String(clip.render_mode ?? clip.renderMode ?? '').trim().toLowerCase() === 'static_ken_burns';
          if (!clip.motion_prompt_en?.trim() && !isStaticKb) return;
          const numericScene =
            typeof clip.scene === 'number'
              ? clip.scene
              : Number.parseInt(String(clip.scene ?? idx + 1), 10);
          const sceneNum = Number.isFinite(numericScene) ? numericScene : idx + 1;
          const built = buildSyncedVideoPrompt(clip);
          totalClipCount += 1;
          if (built.shotCode && !videoClipsByShotCode.has(built.shotCode.toUpperCase())) {
            videoClipsByShotCode.set(built.shotCode.toUpperCase(), built);
          }
          const existingList = videoClipsBySceneList.get(sceneNum) || [];
          existingList.push(built);
          videoClipsBySceneList.set(sceneNum, existingList);
        });
        if (totalClipCount === 0) {
          videoError = 'Không tìm thấy trường "motion_prompt_en" hợp lệ trong scene_clips.';
        } else {
          videoOk = true;
          const parts: string[] = [`${totalClipCount} cảnh chuyển động`];
          if (parsedVideo.platform?.voiceover?.voice_preset) {
            const dur = parsedVideo.platform.voiceover.estimated_duration_sec
              ? ` (${parsedVideo.platform.voiceover.estimated_duration_sec}s)`
              : '';
            parts.push(`Giọng ${parsedVideo.platform.voiceover.voice_preset}${dur}`);
          }
          if (parsedVideo.platform?.background_music?.bpm) {
            parts.push(`${parsedVideo.platform.background_music.bpm} BPM`);
          }
          videoMetaSummary = parts.join(' · ');
        }
      }
    } catch (err) {
      videoError =
        err instanceof Error
          ? `Lỗi cú pháp Video JSON: ${err.message}`
          : 'Lỗi cú pháp Video JSON.';
    }
  }

  let frames: CleanSceneFrame[] = [];
  let aspectRatio: SupportedAspectRatio = '9:16';
  let matchedCount = 0;
  const unmatchedImageShotCodes: string[] = [];
  const unmatchedVideoShotCodes: string[] = [];
  let mismatchWarningVi: string | undefined;

  if (imageStatus.ok) {
    aspectRatio = imageStatus.aspectRatio;
    const usedClips = new Set<SyncedVideoPrompt>();

    // Pass 1: Strict 1-to-1 match by normalized shot_code (e.g. 1A -> 1A, 6B -> 6B)
    const firstPassMatched = imageStatus.frames.map((frame) => {
      const byShot = frame.shotCode
        ? videoClipsByShotCode.get(frame.shotCode.toUpperCase())
        : undefined;
      if (byShot) {
        usedClips.add(byShot);
        matchedCount += 1;
        const resolvedRenderMode =
          byShot.renderMode === 'static_ken_burns' || frame.renderMode === 'static_ken_burns'
            ? ('static_ken_burns' as const)
            : frame.renderMode;
        return {
          ...frame,
          ...(resolvedRenderMode ? { renderMode: resolvedRenderMode } : {}),
          videoPrompt: byShot
        };
      }
      return frame;
    });

    // Pass 2: Legacy fallback ONLY for clips that have NO explicit shot_code (never cross-zip an explicit shot_code onto another shot!)
    frames = firstPassMatched.map((frame) => {
      if (frame.videoPrompt || frame.sceneNumber === null) return frame;
      const sceneList = videoClipsBySceneList.get(frame.sceneNumber) || [];
      const nextLegacyUnused = sceneList.find((c) => !usedClips.has(c) && !c.shotCode);
      if (!nextLegacyUnused) return frame;
      if (frame.isSceneAnchor !== false || sceneList.length > 1 || !frame.shotCode) {
        usedClips.add(nextLegacyUnused);
        matchedCount += 1;
        return { ...frame, videoPrompt: nextLegacyUnused };
      }
      return frame;
    });

    for (const fr of frames) {
      if (fr.kind === 'scene' && !fr.videoPrompt) {
        unmatchedImageShotCodes.push(
          fr.shotCode || (fr.sceneNumber !== null ? `${fr.sceneNumber}A` : fr.id)
        );
      }
    }
    for (const [code, clip] of videoClipsByShotCode.entries()) {
      if (!usedClips.has(clip)) {
        unmatchedVideoShotCodes.push(code);
      }
    }
    if (videoOk && totalClipCount > 0) {
      const sceneFrameCount = frames.filter((f) => f.kind === 'scene').length;
      if (matchedCount === 0) {
        mismatchWarningVi = `Bước 6b có ${totalClipCount} clip nhưng 0 clip khớp shot_code với Bước 6a (${sceneFrameCount} cảnh) — có thể đang giữ cache từ kịch bản cũ.`;
      } else if (unmatchedImageShotCodes.length > 0) {
        mismatchWarningVi = `Bước 6b mới khớp ${matchedCount}/${sceneFrameCount} cảnh của Bước 6a. Thiếu Motion Prompt cho: ${unmatchedImageShotCodes.join(', ')}.`;
      } else if (unmatchedVideoShotCodes.length > 0) {
        mismatchWarningVi = `Bước 6b còn dư ${unmatchedVideoShotCodes.length} clip không có trong Bước 6a (${unmatchedVideoShotCodes.join(', ')}).`;
      }
    }
  } else if (!rawImageJson.trim() && videoOk) {
    const fallbackVideoParsed = parseStoryboardJson(rawVideoJson);
    if (fallbackVideoParsed.ok) {
      frames = fallbackVideoParsed.frames;
      aspectRatio = fallbackVideoParsed.aspectRatio;
      matchedCount = frames.length;
    }
  }

  return {
    imageStatus,
    videoStatus: {
      ok: videoOk,
      error: videoError,
      clipCount: totalClipCount,
      matchedCount,
      metaSummary: videoMetaSummary,
      ...(unmatchedImageShotCodes.length > 0 ? { unmatchedImageShotCodes } : {}),
      ...(unmatchedVideoShotCodes.length > 0 ? { unmatchedVideoShotCodes } : {}),
      ...(mismatchWarningVi ? { mismatchWarningVi } : {})
    },
    frames,
    aspectRatio
  };
}

export function getPixelDimensions(
  aspectRatio: SupportedAspectRatio,
  imageSize: CleanFrameImageSize = '1K'
): { width: number; height: number } {
  const baseMap: Record<SupportedAspectRatio, { w: number; h: number }> = {
    '9:16': { w: 512, h: 896 },
    '16:9': { w: 896, h: 512 },
    '3:4': { w: 576, h: 768 },
    '4:3': { w: 768, h: 576 },
    '1:1': { w: 640, h: 640 }
  };
  const chosen = baseMap[aspectRatio] ?? baseMap['9:16'];
  void imageSize;
  return {
    width: chosen.w,
    height: chosen.h
  };
}

export function formatAllCleanPromptsForCopy(
  frames: CleanSceneFrame[],
  aspectRatio: SupportedAspectRatio
): string {
  return frames
    .map(
      (frame, index) =>
        `[${index + 1}. ${frame.label} | Aspect Ratio: ${aspectRatio}]\n${frame.cleanPrompt}`
    )
    .join('\n\n---\n\n');
}

export function formatAllVideoPromptsForCopy(
  frames: CleanSceneFrame[],
  aspectRatio: SupportedAspectRatio
): string {
  const withVideo = frames.filter((f) => Boolean(f.videoPrompt));
  return withVideo
    .map((frame, index) => {
      const vp = frame.videoPrompt!;
      const dur = vp.durationSec ? ` | Duration: ${vp.durationSec}s` : '';
      return `[${index + 1}. ${frame.label} Video Motion | Aspect Ratio: ${aspectRatio}${dur}]\n${vp.cleanMotionPrompt}`;
    })
    .join('\n\n---\n\n');
}

/**
 * Ánh xạ một khung hình CleanFrame về đúng `slotKey` tài sản trong Channel Studio
 * để ảnh tạo ra tự động nạp vào ô ảnh bìa / cảnh N và đồng bộ Google Drive.
 * Giữ tương thích ngược: cảnh đơn hoặc góc Neo (1A) luôn dùng `scene_N_image`,
 * các góc phụ (1B, 1C...) dùng `scene_N_shot_1b_image`.
 */
export function mapCleanFrameToChannelSlotKey(frame: CleanSceneFrame): string {
  if (frame.kind === 'cover' || frame.sceneNumber === null) {
    return 'cover_image';
  }
  if (frame.shotCode && frame.isSceneAnchor === false) {
    const cleanCode = frame.shotCode.toLowerCase().replace(/[^a-z0-9_]/g, '');
    return `scene_${frame.sceneNumber}_shot_${cleanCode}_image`;
  }
  return `scene_${frame.sceneNumber}_image`;
}

/**
 * Chọn đúng bản đầu ra Agent mới nhất (version cao nhất, hòa thì ưu tiên createdAt mới hơn),
 * hoặc ưu tiên tuyệt đối bản đang được người dùng mở xem (`activeOutput`) khi đang đứng ở đúng bước Agent đó.
 * Tránh lỗi `.find(...)` bám dính vào bản v1 cũ sau khi người dùng chạy lại Agent 6a/6b/6c/4.
 */
export function resolveLatestOrActiveAgentOutput(params: {
  allItemOutputs: AgentOutput[];
  agentId: AgentOutput['agentId'];
  activeAgentId?: AgentOutput['agentId'] | null;
  activeOutput?: AgentOutput | null;
}): AgentOutput | null {
  const { allItemOutputs, agentId, activeAgentId, activeOutput } = params;
  if (activeAgentId === agentId && activeOutput && activeOutput.agentId === agentId) {
    return activeOutput;
  }
  const matches = allItemOutputs.filter((o) => o.agentId === agentId);
  if (matches.length === 0) return null;
  if (matches.length === 1) return matches[0];
  return [...matches].sort((a, b) => {
    const verDiff = (b.version ?? 0) - (a.version ?? 0);
    if (verDiff !== 0) return verDiff;
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  })[0];
}

/**
 * Chuẩn hóa đối tượng kết quả Agent 6a (`image_gen`) về cặp `cover_image` & `scene_images` thống nhất,
 * kể cả khi dữ liệu cũ lưu trong Firestore/LocalStorage dùng tên trường thay thế (`thumbnail_prompts`, `scene_image_prompts`).
 */
export function normalizeImageGenResultForStoryboard(
  result?: Record<string, unknown> | null
): {
  core: Record<string, unknown>;
  platform: Record<string, unknown>;
  coverImage: RawCoverImage | null;
  sceneImages: RawSceneImage[];
  aspectRatio?: string;
} {
  if (!result || typeof result !== 'object') {
    return { core: {}, platform: {}, coverImage: null, sceneImages: [] };
  }
  const rawCore = ((result.core && typeof result.core === 'object' ? result.core : {}) || {}) as Record<
    string,
    unknown
  >;
  const rawPlatform = ((result.platform && typeof result.platform === 'object'
    ? result.platform
    : {}) || {}) as Record<string, unknown>;

  const castExtraction = extractRawCastSheetFromResult(result);

  const mergedCore: Record<string, unknown> = {
    ...rawCore,
    ...(rawCore.visual_style_guide === undefined &&
    (rawPlatform.visual_style_guide !== undefined || result.visual_style_guide !== undefined)
      ? { visual_style_guide: rawPlatform.visual_style_guide ?? result.visual_style_guide }
      : {}),
    ...(rawCore.character_consistency_notes === undefined &&
    (rawPlatform.character_consistency_notes !== undefined ||
      result.character_consistency_notes !== undefined)
      ? {
          character_consistency_notes:
            rawPlatform.character_consistency_notes ?? result.character_consistency_notes
        }
      : {}),
    ...(castExtraction.hasAuthoritativeCastSheet
      ? { cast_sheet: castExtraction.entries }
      : {}),
    ...(!Array.isArray(rawCore.scene_bible) &&
    (Array.isArray(rawPlatform.scene_bible) || Array.isArray(result.scene_bible))
      ? {
          scene_bible: Array.isArray(rawPlatform.scene_bible)
            ? rawPlatform.scene_bible
            : result.scene_bible
        }
      : {})
  };

  const pickArray = (keys: string[]): Array<Record<string, unknown>> => {
    for (const src of [rawPlatform, rawCore, result]) {
      for (const k of keys) {
        if (Array.isArray(src[k]) && (src[k] as unknown[]).length > 0) {
          return src[k] as Array<Record<string, unknown>>;
        }
      }
    }
    return [];
  };

  const thumbList = pickArray(['thumbnail_prompts']);
  const rawCoverObj = [rawPlatform.cover_image, rawCore.cover_image, result.cover_image].find(
    (c) => c && typeof c === 'object'
  ) as RawCoverImage | undefined;

  let coverImage: RawCoverImage | null = null;
  if (rawCoverObj) {
    coverImage = rawCoverObj;
  } else if (thumbList.length > 0) {
    const firstThumb = thumbList[0];
    coverImage = {
      base_prompt_en: extractRawPromptEn(firstThumb),
      overlay_text_vi: String(firstThumb.overlay_text_vi || ''),
      text_position: String(firstThumb.text_position || 'top_safe'),
      composition_notes: String(firstThumb.composition_notes || firstThumb.safe_zone_note || ''),
      ...(Array.isArray(firstThumb.characters_present)
        ? { characters_present: firstThumb.characters_present as string[] }
        : {}),
      ...(firstThumb.location_id ? { location_id: String(firstThumb.location_id) } : {})
    };
  }

  const primarySceneList = pickArray(['scene_images']);
  const legacySceneList = pickArray(['scene_image_prompts', 'scenes', 'frames']);

  let sceneImages: RawSceneImage[] = [];
  if (primarySceneList.length > 0) {
    sceneImages = primarySceneList as unknown as RawSceneImage[];
  } else if (legacySceneList.length > 0) {
    sceneImages = legacySceneList.map((s, idx) => ({
      scene: Number(String(s.scene ?? s.scene_number ?? '').replace(/\D+/g, '')) || idx + 1,
      ...(s.shot_code ? { shot_code: String(s.shot_code) } : {}),
      ...(typeof s.is_scene_anchor === 'boolean' ? { is_scene_anchor: s.is_scene_anchor } : {}),
      ...(s.camera_angle ? { camera_angle: String(s.camera_angle) } : {}),
      ...(s.location_id ? { location_id: String(s.location_id) } : {}),
      ...(Array.isArray(s.characters_present)
        ? { characters_present: s.characters_present as string[] }
        : {}),
      ...(s.spatial_blocking ? { spatial_blocking: String(s.spatial_blocking) } : {}),
      base_prompt_en: extractRawPromptEn(s),
      overlay_text_vi: String(s.overlay_text_vi || ''),
      text_position: String(s.text_position || 'top_safe'),
      visual_goal: String(s.visual_goal || s.purpose || '')
    }));
  }

  const aspectRatioRaw =
    rawPlatform.aspect_ratio ||
    rawCore.aspect_ratio ||
    result.aspect_ratio ||
    (coverImage as Record<string, unknown> | null)?.aspect_ratio ||
    thumbList[0]?.aspect_ratio ||
    (sceneImages[0] as Record<string, unknown> | undefined)?.aspect_ratio ||
    legacySceneList[0]?.aspect_ratio;
  const aspectRatio = aspectRatioRaw ? String(aspectRatioRaw).trim() : undefined;

  return { core: mergedCore, platform: rawPlatform, coverImage, sceneImages, aspectRatio };
}

/**
 * Tự động chuyển đổi kết quả trực tiếp từ Agent 6a (`image_gen`) & Agent 6b (`video_gen`)
 * của Channel Studio thành cặp JSON chuẩn cho CleanFrame Studio mà không cần copy-paste tay.
 */
export function buildCleanFrameJsonFromChannelOutputs(
  imageOutput?: Pick<AgentOutput, 'result'> | null,
  videoOutput?: Pick<AgentOutput, 'result'> | null
): {
  rawImageJson: string;
  rawVideoJson: string;
} {
  let rawImageJson = '';
  let rawVideoJson = '';

  if (imageOutput?.result) {
    const normalized = normalizeImageGenResultForStoryboard(
      imageOutput.result as unknown as Record<string, unknown>
    );
    const { core, coverImage, sceneImages, aspectRatio } = normalized;
    if (coverImage || sceneImages.length > 0) {
      rawImageJson = JSON.stringify(
        {
          core: {
            ...(core.visual_style_guide ? { visual_style_guide: core.visual_style_guide } : {}),
            ...(core.character_consistency_notes
              ? { character_consistency_notes: core.character_consistency_notes }
              : {}),
            ...(Array.isArray(core.cast_sheet) ? { cast_sheet: core.cast_sheet } : {}),
            ...(Array.isArray(core.scene_bible) && core.scene_bible.length > 0
              ? { scene_bible: core.scene_bible }
              : {})
          },
          platform: {
            ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
            ...(coverImage ? { cover_image: coverImage } : {}),
            ...(sceneImages.length > 0 ? { scene_images: sceneImages } : {})
          }
        },
        null,
        2
      );
    }
  }

  if (videoOutput?.result) {
    const core = (videoOutput.result.core || {}) as Record<string, unknown>;
    const platform = (videoOutput.result.platform || {}) as Record<string, unknown>;
    if (Array.isArray(platform.scene_clips) && platform.scene_clips.length > 0) {
      rawVideoJson = JSON.stringify(
        {
          core: {
            ...(core.pacing_plan ? { pacing_plan: core.pacing_plan } : {}),
            ...(core.audio_direction ? { audio_direction: core.audio_direction } : {})
          },
          platform: {
            ...(platform.aspect_ratio ? { aspect_ratio: platform.aspect_ratio } : {}),
            ...(platform.voiceover ? { voiceover: platform.voiceover } : {}),
            ...(platform.background_music ? { background_music: platform.background_music } : {}),
            scene_clips: platform.scene_clips,
            ...(platform.assembly_notes ? { assembly_notes: platform.assembly_notes } : {})
          }
        },
        null,
        2
      );
    }
  }

  return { rawImageJson, rawVideoJson };
}
