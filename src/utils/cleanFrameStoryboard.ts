import { AgentOutput, CameraAngleId } from '../types/domain';

export type SupportedAspectRatio = '1:1' | '3:4' | '4:3' | '9:16' | '16:9';
export type CleanFrameImageSize = '1K' | '2K' | '4K';
export type CleanFrameEngineProvider = 'free-horde' | 'gemini';

export interface RawCastSheetEntry {
  code?: string;
  name?: string;
  role_vi?: string;
  visual_dna_vi?: string;
  visual_dna_en?: string;
  default_outfit_en?: string;
  signature_props_en?: string;
}

export interface StoryboardCore {
  visual_style_guide?: string;
  character_consistency_notes?: string;
  cast_sheet?: RawCastSheetEntry[];
  pacing_plan?: string;
  audio_direction?: string;
}

export interface RawCoverImage {
  base_prompt_en?: string;
  overlay_text_vi?: string;
  text_position?: string;
  composition_notes?: string;
  characters_present?: string[];
}

export interface RawSceneImage {
  scene?: number | string;
  shot_code?: string;
  shotCode?: string;
  is_scene_anchor?: boolean;
  isSceneAnchor?: boolean;
  camera_angle?: string;
  cameraAngle?: string;
  characters_present?: string[];
  charactersPresent?: string[];
  spatial_blocking?: string;
  spatialBlocking?: string;
  base_prompt_en?: string;
  overlay_text_vi?: string;
  text_position?: string;
  visual_goal?: string;
}

export interface RawSceneClip {
  scene?: number | string;
  shot_code?: string;
  shotCode?: string;
  characters_present?: string[];
  charactersPresent?: string[];
  duration_sec?: number;
  camera_movement?: string;
  motion_prompt_en?: string;
  spoken_line_vi?: string;
  on_screen_caption_vi?: string;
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
  charactersPresent?: string[];
  spatialBlocking?: string;
  anchorSlotKey?: string;
  aspectRatio: SupportedAspectRatio;
  basePromptEn: string;
  cleanPrompt: string;
  overlayTextVi?: string;
  excludedFields: Array<{
    key: ExcludedFieldKey;
    value: string;
  }>;
  videoPrompt: SyncedVideoPrompt | null;
}

export interface ParsedStoryboardResult {
  ok: true;
  schemaType: 'image_storyboard' | 'video_script';
  aspectRatio: SupportedAspectRatio;
  visualStyleGuide: string;
  characterConsistencyNotes: string;
  castSheet?: RawCastSheetEntry[];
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
  };
  frames: CleanSceneFrame[];
  aspectRatio: SupportedAspectRatio;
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

export function sanitizeBasePrompt(rawPrompt: string): string {
  return rawPrompt
    .replace(/clean background space for text overlay,?\s*/gi, '')
    .replace(/\s{2,}/g, ' ')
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
  if (core?.visual_style_guide?.trim()) {
    parts.push(`Visual Style: ${sanitizeBasePrompt(core.visual_style_guide)}`);
  }
  if (core?.character_consistency_notes?.trim()) {
    parts.push(
      `Subject & Lighting Consistency: ${core.character_consistency_notes.trim()}`
    );
  }
  parts.push(TEXT_NEGATIVE_GUARD);
  return parts.join('\n\n');
}

function buildClipMotionPrompt(clip: RawSceneClip): string {
  const parts: string[] = [];
  const motion = sanitizeBasePrompt(clip.motion_prompt_en ?? '');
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

function normalizeCharacterCodeList(raw?: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const list = raw
    .map((item) => String(item || '').trim().toUpperCase())
    .filter(Boolean);
  return list.length > 0 ? Array.from(new Set(list)) : undefined;
}

export function buildSyncedVideoPrompt(clip: RawSceneClip): SyncedVideoPrompt {
  const durationSec =
    typeof clip.duration_sec === 'number' && Number.isFinite(clip.duration_sec)
      ? clip.duration_sec
      : null;
  const rawShotCode = (clip.shot_code ?? clip.shotCode ?? '').trim().toUpperCase();
  const chars = normalizeCharacterCodeList(clip.characters_present ?? clip.charactersPresent);
  return {
    durationSec,
    cameraMovement: clip.camera_movement?.trim() ?? '',
    motionPromptEn: clip.motion_prompt_en?.trim() ?? '',
    cleanMotionPrompt: buildClipMotionPrompt(clip),
    ...(rawShotCode ? { shotCode: rawShotCode } : {}),
    ...(chars ? { charactersPresent: chars } : {}),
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

  if (data.platform?.cover_image) {
    const cover = data.platform.cover_image;
    const basePrompt = cover.base_prompt_en?.trim() ?? '';
    if (!basePrompt) {
      return {
        ok: false,
        error: 'platform.cover_image đang thiếu trường "base_prompt_en".'
      };
    }
    frames.push({
      id: 'cover',
      kind: 'cover',
      label: 'Ảnh bìa (Cover)',
      sceneNumber: null,
      charactersPresent: normalizeCharacterCodeList(cover.characters_present),
      aspectRatio,
      basePromptEn: basePrompt,
      cleanPrompt: buildCleanPrompt(data.core, basePrompt),
      overlayTextVi: cover.overlay_text_vi?.trim() || undefined,
      excludedFields: collectExcludedFields(cover),
      videoPrompt: null
    });
  }

  if (Array.isArray(data.platform?.scene_images)) {
    const sceneCountMap = new Map<number, number>();
    const rawItems = data.platform.scene_images
      .map((sceneItem, idx) => {
        const basePrompt = sceneItem.base_prompt_en?.trim() ?? '';
        if (!basePrompt) return null;
        const numericScene =
          typeof sceneItem.scene === 'number'
            ? sceneItem.scene
            : Number.parseInt(String(sceneItem.scene ?? idx + 1), 10);
        const sceneNum = Number.isFinite(numericScene) ? numericScene : idx + 1;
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
      const charactersPresent = normalizeCharacterCodeList(
        sceneItem.characters_present ?? sceneItem.charactersPresent
      );
      const spatialBlocking = (sceneItem.spatial_blocking ?? sceneItem.spatialBlocking)?.trim() || undefined;

      frames.push({
        id: frameId,
        kind: 'scene',
        label: derivedShotCode ? `Cảnh ${sceneNum} · Góc ${derivedShotCode}` : `Cảnh ${sceneNum}`,
        sceneNumber: sceneNum,
        ...(derivedShotCode ? { shotCode: derivedShotCode } : {}),
        ...(cameraAngle ? { cameraAngle } : {}),
        isSceneAnchor,
        ...(charactersPresent ? { charactersPresent } : {}),
        ...(spatialBlocking ? { spatialBlocking } : {}),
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
      const motionPrompt = clipItem.motion_prompt_en?.trim() ?? '';
      if (!motionPrompt) return;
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

  return {
    ok: true,
    schemaType: isClipSchema ? 'video_script' : 'image_storyboard',
    aspectRatio,
    visualStyleGuide: data.core?.visual_style_guide?.trim() ?? '',
    characterConsistencyNotes: data.core?.character_consistency_notes?.trim() ?? '',
    ...(Array.isArray(data.core?.cast_sheet) ? { castSheet: data.core.cast_sheet } : {}),
    scriptMetaSummary,
    frames
  };
}

export function syncImageAndVideoStoryboards(
  rawImageJson: string,
  rawVideoJson: string
): SyncedStoryboardsResult {
  const imageStatus = parseStoryboardJson(rawImageJson);
  const videoClipsByScene = new Map<number, SyncedVideoPrompt>();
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
          if (!clip.motion_prompt_en?.trim()) return;
          const numericScene =
            typeof clip.scene === 'number'
              ? clip.scene
              : Number.parseInt(String(clip.scene ?? idx + 1), 10);
          const sceneNum = Number.isFinite(numericScene) ? numericScene : idx + 1;
          const built = buildSyncedVideoPrompt(clip);
          totalClipCount += 1;
          if (built.shotCode) {
            videoClipsByShotCode.set(built.shotCode.toUpperCase(), built);
          }
          if (!videoClipsByScene.has(sceneNum)) {
            videoClipsByScene.set(sceneNum, built);
          }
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

  if (imageStatus.ok) {
    aspectRatio = imageStatus.aspectRatio;
    frames = imageStatus.frames.map((frame) => {
      const byShot = frame.shotCode
        ? videoClipsByShotCode.get(frame.shotCode.toUpperCase())
        : undefined;
      const byScene =
        !byShot && frame.sceneNumber !== null && frame.isSceneAnchor !== false
          ? videoClipsByScene.get(frame.sceneNumber)
          : !byShot && frame.sceneNumber !== null && !frame.shotCode
            ? videoClipsByScene.get(frame.sceneNumber)
            : undefined;
      const matched = byShot || byScene;
      if (matched) {
        matchedCount += 1;
        return {
          ...frame,
          videoPrompt: matched
        };
      }
      return frame;
    });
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
      metaSummary: videoMetaSummary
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
    const core = (imageOutput.result.core || {}) as Record<string, unknown>;
    const platform = (imageOutput.result.platform || {}) as Record<string, unknown>;
    if (platform.cover_image || (Array.isArray(platform.scene_images) && platform.scene_images.length > 0)) {
      rawImageJson = JSON.stringify(
        {
          core: {
            ...(core.visual_style_guide ? { visual_style_guide: core.visual_style_guide } : {}),
            ...(core.character_consistency_notes
              ? { character_consistency_notes: core.character_consistency_notes }
              : {}),
            ...(Array.isArray(core.cast_sheet) && core.cast_sheet.length > 0
              ? { cast_sheet: core.cast_sheet }
              : {})
          },
          platform: {
            ...(platform.aspect_ratio ? { aspect_ratio: platform.aspect_ratio } : {}),
            ...(platform.cover_image ? { cover_image: platform.cover_image } : {}),
            ...(Array.isArray(platform.scene_images) ? { scene_images: platform.scene_images } : {})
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
