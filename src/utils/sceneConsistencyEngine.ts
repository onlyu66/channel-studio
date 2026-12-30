import {
  ChannelCharacter,
  ChannelLocation,
  ChannelStyleLock,
  VisionContinuityAuditResult
} from '../types/domain';
import type { EffectiveVideoDurationPolicy } from '../config/durationPresets';
import {
  CleanSceneFrame,
  ClipSpeechMode,
  MotionAudioExportMode,
  RawCastSheetEntry,
  SceneBibleEntry,
  ScriptDialogueLineEntry,
  SupportedAspectRatio,
  TEXT_NEGATIVE_GUARD
} from './cleanFrameStoryboard';
import {
  buildCharacterPortraitPromptEn,
  buildEffectiveCharacterPoolForStoryboard,
  buildExternalCharacterPromptEn,
  buildExternalRenderPromptForFrame,
  detectApronStateTransition,
  groupFramesBySceneWithAnchors,
  isNarratorSpeakerToken,
  normalizeCharacterNameForMatch,
  resolveCharacterByCodeAndName,
  resolveCharacterFromPool,
  resolveCharactersForFrame,
  resolveConcreteLocationSpec,
  resolveEffectiveSceneBible,
  resolveLocationForFrame,
  sanitizeConflictingTvGlowLighting,
  sanitizeEnglishPromptSegment,
  stripInteractiveHandheldPropsFromFixedSet,
  stripTrailingPeriod,
  transliterateCharacterNamesToAscii
} from './characterContinuity';
import {
  getMuseWorkflowTemplate,
  MUSE_EXPORT_MODE_STORAGE_KEY,
  MUSE_INCLUDE_PHASE5_STORAGE_KEY,
  MUSE_VOICE_ACCENT_STORAGE_KEY,
  MuseExportMode,
  MuseVoiceAccent,
  UNIVERSAL_MUSE_WORKFLOW_V2,
  UNIVERSAL_MUSE_WORKFLOW_V2_1,
  UNIVERSAL_MUSE_WORKFLOW_V2_2
} from '../config/museExportTemplates';
import { buildMusePart5PostProductionSpec } from './postProductionCutSheet';
import type { VideoEditorSfxCue } from './manifestAndSrtBuilder';

export {
  getMuseWorkflowTemplate,
  MUSE_EXPORT_MODE_STORAGE_KEY,
  MUSE_INCLUDE_PHASE5_STORAGE_KEY,
  MUSE_VOICE_ACCENT_STORAGE_KEY,
  UNIVERSAL_MUSE_WORKFLOW_V2,
  UNIVERSAL_MUSE_WORKFLOW_V2_1,
  UNIVERSAL_MUSE_WORKFLOW_V2_2
};
export type { MuseExportMode, MuseVoiceAccent };

export type MultiPlatformExportFormat = 'google_flow' | 'standard' | 'midjourney_video' | 'muse_ai';

export interface GoogleFlowIngredientRecipe {
  flowMode: 'ingredients_to_video' | 'frames_to_video';
  ingredients: Array<{
    kind: 'character' | 'location' | 'style' | 'prev_frame';
    code: string;
    labelVi: string;
    labelEn: string;
  }>;
  instructionVi: string;
  instructionEn: string;
}

export interface ClipSpeechOverride {
  speechMode?: ClipSpeechMode;
  speakerCode?: string | null;
  spokenLineVi?: string;
  deliveryToneEn?: string;
  durationSec?: number;
}

export interface SpeechPacingEvaluation {
  wordCount: number;
  estimatedSec: number;
  targetDurationSec: number;
  recommendedDurationSec: number;
  status: 'empty' | 'ok' | 'tight' | 'overflow';
  messageVi: string;
}

export type ClipSpeakerResolutionSource =
  | 'override'
  | 'clip_code'
  | 'line_prefix'
  | 'script_dialogue'
  | 'scene_fallback'
  | 'narrator'
  | 'none';

export interface ClipSpeechResolution {
  speechMode: ClipSpeechMode;
  speakerCode: string | null;
  speakerName: string | null;
  listenerCodes: string[];
  spokenLineVi: string;
  deliveryToneEn: string;
  durationSec: number;
  languageLabelEn: string;
  pacing: SpeechPacingEvaluation;
  speakerSource?: ClipSpeakerResolutionSource;
  speakerAutoSyncedToScene?: boolean;
}

export interface ClipDialogueCue {
  speakerCode: string | null;
  speakerLabelVi: string;
  speechMode: ClipSpeechMode;
  spokenLineVi: string;
  durationSec: number;
  pacing: SpeechPacingEvaluation;
  cueTextVi: string;
}

export interface MultiPlatformShotEntry {
  frameId: string;
  slotKey: string;
  shotCode: string;
  sceneNumber: number | null;
  label: string;
  matchedCharacterCodes: string[];
  matchedLocation: SceneBibleEntry | null;
  matchedChannelLocation: ChannelLocation | null;
  previousShotCode: string | null;
  continuityNote: string;
  flowRecipe: GoogleFlowIngredientRecipe;
  museReferenceMappingEn?: string;
  imagePromptEn: string;
  motionPromptEn: string;
  effectiveVoiceAccentEn?: string;
  sfxCue?: VideoEditorSfxCue;
  speechSpec: ClipSpeechResolution | null;
  dialogueCue: ClipDialogueCue | null;
}

export interface ImageVideoAlignmentIssue {
  shotCode: string;
  kind: 'missing_motion' | 'character_mismatch' | 'blocking_drift' | 'framing_shift';
  messageVi: string;
}

export interface ImageVideoAlignmentValidation {
  isAligned: boolean;
  checkedShotCount: number;
  matchedMotionCount: number;
  missingMotionShotCodes: string[];
  issues: ImageVideoAlignmentIssue[];
  summaryVi: string;
}

export interface MultiPlatformExternalRenderPack {
  format: MultiPlatformExportFormat;
  museExportMode?: MuseExportMode;
  motionAudioMode: MotionAudioExportMode;
  aspectRatio: SupportedAspectRatio;
  characters: Array<{
    id: string;
    code: string;
    name: string;
    roleVi: string;
    portraitPromptEn: string;
    bodyPromptEn: string;
  }>;
  locations: Array<{
    id: string;
    code: string;
    nameVi: string;
    settingSummaryEn: string;
    emptyPlatePromptEn: string;
    hasLockedPlate: boolean;
  }>;
  styleLockSummary: {
    enabled: boolean;
    styleNameVi: string;
    styleLockBlockEn: string;
    styleAnchorPromptEn: string;
    hasAnchorImage: boolean;
  };
  shots: MultiPlatformShotEntry[];
  hasMotionPrompts: boolean;
  alignmentValidation: ImageVideoAlignmentValidation;
  museSanitizationNotesVi?: string[];
  sectionTexts: {
    part1Characters: string;
    part2Locations: string;
    part3StyleLock: string;
    part4Shots: string;
  };
  /** Khối PHẦN 5: POST-PRODUCTION SPEC (chỉ có khi muse_ai + agent_workflow + có clip 6b + bật includeMusePhase5PostSpec) */
  part5PostProductionSpec?: string;
  fullText: string;
  estimatedTokens: number;
}

export function normalizeLocationCode(raw?: string | null, fallbackIndex = 1): string {
  const cleaned = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  if (!cleaned) {
    return `LOC_${String(Math.max(1, fallbackIndex)).padStart(2, '0')}`;
  }
  const match = cleaned.match(/^LOC_?(\d+)$/);
  if (match) {
    return `LOC_${match[1].padStart(2, '0')}`;
  }
  return cleaned.startsWith('LOC_') ? cleaned : `LOC_${cleaned}`;
}

export function isLocationEditedAfterOutput(
  location: Pick<ChannelLocation, 'updatedAt'>,
  outputTimestamp?: string | null
): boolean {
  if (!outputTimestamp || !location.updatedAt) return false;
  const locMs = Date.parse(location.updatedAt);
  const outMs = Date.parse(outputTimestamp);
  if (!Number.isFinite(locMs) || !Number.isFinite(outMs)) return false;
  return locMs > outMs;
}

function normalizeLocationLookupKey(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function extractRawSceneBibleFromImageResult(
  imageResult?: Record<string, unknown> | null
): SceneBibleEntry[] {
  if (!imageResult || typeof imageResult !== 'object') return [];
  const core = (imageResult.core as Record<string, unknown> | undefined) || {};
  const platform = (imageResult.platform as Record<string, unknown> | undefined) || {};
  const rawList =
    (Array.isArray(core.scene_bible) && core.scene_bible) ||
    (Array.isArray(platform.scene_bible) && platform.scene_bible) ||
    (Array.isArray(imageResult.scene_bible) && imageResult.scene_bible) ||
    [];

  const entries: SceneBibleEntry[] = [];
  const seen = new Set<string>();
  rawList.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const obj = item as Record<string, unknown>;
    const code = normalizeLocationCode(
      String(obj.id || obj.code || obj.location_id || ''),
      idx + 1
    );
    if (seen.has(code)) return;
    seen.add(code);
    const nameVi = String(
      obj.name_vi || obj.nameVi || obj.name || obj.location_name || `Bối cảnh ${code}`
    ).trim();
    const settingDnaEn = String(
      obj.setting_dna_en ||
        obj.settingDnaEn ||
        obj.environment_en ||
        obj.description_en ||
        obj.setting ||
        ''
    ).trim();
    const lightingTimeEn = String(
      obj.lighting_time_en || obj.lightingTimeEn || obj.lighting || ''
    ).trim();
    const keyPropsEn = String(obj.key_props_en || obj.keyPropsEn || obj.props || '').trim();
    const colorPaletteEn = String(
      obj.color_palette_en || obj.colorPaletteEn || obj.palette || ''
    ).trim();

    entries.push({
      id: code,
      nameVi: nameVi || `Bối cảnh ${code}`,
      settingDnaEn,
      lightingTimeEn: lightingTimeEn || '',
      keyPropsEn: keyPropsEn || undefined,
      colorPaletteEn: colorPaletteEn || undefined
    });
  });

  return entries;
}

/**
 * Tự động đồng bộ `scene_bible` từ Agent 6a vào Thư viện Bối cảnh theo Kênh (Location Bible).
 * - Không bao giờ ghi đè bối cảnh đã khóa (`isLocked`) hoặc bối cảnh đã có ảnh Bối cảnh Trống.
 * - Không bao giờ ghi đè ngược bối cảnh người dùng đã chỉnh sửa thủ công (`updatedAt > imageOutputUpdatedAt`).
 */
export function extractAutoSyncLocationsFromOutputs(params: {
  imageResult?: Record<string, unknown> | null;
  sceneBibleOverride?: SceneBibleEntry[];
  existingLocations: ChannelLocation[];
  channelId: string;
  ownerId: string;
  imageOutputUpdatedAt?: string | null;
}): {
  toUpsert: ChannelLocation[];
  mergedLocations: ChannelLocation[];
} {
  const {
    imageResult,
    sceneBibleOverride,
    existingLocations,
    channelId,
    ownerId,
    imageOutputUpdatedAt = null
  } = params;

  const rawEntries =
    sceneBibleOverride && sceneBibleOverride.length > 0
      ? sceneBibleOverride
      : extractRawSceneBibleFromImageResult(imageResult);

  if (rawEntries.length === 0) {
    return { toUpsert: [], mergedLocations: existingLocations };
  }

  const nowIso = new Date().toISOString();
  const syncStampIso = imageOutputUpdatedAt || nowIso;
  const merged = [...existingLocations];
  const toUpsert: ChannelLocation[] = [];

  for (const entry of rawEntries) {
    const code = normalizeLocationCode(entry.id);
    const normName = normalizeLocationLookupKey(entry.nameVi);

    const existingIdx = merged.findIndex(
      (loc) =>
        normalizeLocationCode(loc.code) === code ||
        (normName.length >= 3 && normalizeLocationLookupKey(loc.nameVi) === normName)
    );

    if (existingIdx >= 0) {
      const existing = merged[existingIdx];
      const hasLockedPlate = Boolean(existing.referencePlateLocalKey || existing.referencePlateDriveFileId);
      const editedAfterOutput = isLocationEditedAfterOutput(existing, imageOutputUpdatedAt);

      if (existing.isLocked || hasLockedPlate || editedAfterOutput) {
        continue;
      }

      const nextName = entry.nameVi || existing.nameVi;
      const nextSettingEn = entry.settingDnaEn || existing.settingDnaEn;
      const nextLighting = entry.lightingTimeEn || existing.lightingTimeEn || '';
      const nextProps = entry.keyPropsEn || existing.keyPropsEn || '';
      const nextPalette = entry.colorPaletteEn || existing.colorPaletteEn || '';

      const changed =
        nextName !== existing.nameVi ||
        nextSettingEn !== existing.settingDnaEn ||
        nextLighting !== (existing.lightingTimeEn || '') ||
        nextProps !== (existing.keyPropsEn || '') ||
        nextPalette !== (existing.colorPaletteEn || '');

      if (changed) {
        const updated: ChannelLocation = {
          ...existing,
          nameVi: nextName,
          settingDnaEn: nextSettingEn,
          lightingTimeEn: nextLighting || undefined,
          keyPropsEn: nextProps || undefined,
          colorPaletteEn: nextPalette || undefined,
          updatedAt: syncStampIso
        };
        merged[existingIdx] = updated;
        toUpsert.push(updated);
      }
      continue;
    }

    const safeSlug = code.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const created: ChannelLocation = {
      id: `loc_auto_${channelId}_${safeSlug}`.slice(0, 120),
      ownerId,
      channelId,
      code,
      nameVi: entry.nameVi || `Bối cảnh ${code}`,
      settingDnaVi: entry.nameVi || '',
      settingDnaEn: entry.settingDnaEn || '',
      lightingTimeEn: entry.lightingTimeEn || undefined,
      keyPropsEn: entry.keyPropsEn || undefined,
      colorPaletteEn: entry.colorPaletteEn || undefined,
      negativeTraitsEn: undefined,
      referencePlateLocalKey: null,
      referencePlateDriveFileId: null,
      referencePlateDriveUrl: null,
      referencePlateMimeType: null,
      referencePlateSource: null,
      isLocked: false,
      createdAt: syncStampIso,
      updatedAt: syncStampIso
    };
    merged.push(created);
    toUpsert.push(created);
  }

  merged.sort((a, b) => a.code.localeCompare(b.code));
  return { toUpsert, mergedLocations: merged };
}

/**
 * Hợp nhất Location Bible của Kênh với `scene_bible` của Agent 6a.
 * Mọi chỉnh sửa thủ công hoặc bối cảnh đã khóa / có ảnh chuẩn luôn thắng 100% trước Agent 6a cũ.
 */
export function mergeChannelLocationsWithSceneBible(params: {
  channelLocations: ChannelLocation[];
  sceneBibleFallback?: SceneBibleEntry[];
  frames?: CleanSceneFrame[];
  visualStyleGuide?: string;
  imageOutputUpdatedAt?: string | null;
}): {
  effectiveSceneBible: SceneBibleEntry[];
  locationByCode: Map<string, ChannelLocation>;
  displayedLocations: ChannelLocation[];
} {
  const {
    channelLocations = [],
    sceneBibleFallback = [],
    frames = [],
    visualStyleGuide,
    imageOutputUpdatedAt = null
  } = params;

  const baseSceneBible = resolveEffectiveSceneBible({
    sceneBible: sceneBibleFallback,
    frames,
    visualStyleGuide
  });

  const channelByCode = new Map<string, ChannelLocation>();
  for (const loc of channelLocations) {
    const code = normalizeLocationCode(loc.code);
    channelByCode.set(code, loc);
  }

  const effectiveSceneBible: SceneBibleEntry[] = [];
  const locationByCode = new Map<string, ChannelLocation>();
  const usedCodes = new Set<string>();

  for (const rawLoc of baseSceneBible) {
    const code = normalizeLocationCode(rawLoc.id);
    usedCodes.add(code);
    const saved = channelByCode.get(code);
    if (saved) {
      const hasPlate = Boolean(saved.referencePlateLocalKey || saved.referencePlateDriveFileId);
      const preferSaved =
        saved.isLocked ||
        hasPlate ||
        isLocationEditedAfterOutput(saved, imageOutputUpdatedAt) ||
        Boolean(saved.settingDnaEn?.trim());

      locationByCode.set(code, saved);
      effectiveSceneBible.push({
        id: code,
        nameVi: preferSaved ? saved.nameVi : rawLoc.nameVi || saved.nameVi,
        settingDnaEn: preferSaved
          ? saved.settingDnaEn || rawLoc.settingDnaEn
          : rawLoc.settingDnaEn || saved.settingDnaEn,
        lightingTimeEn:
          (preferSaved
            ? saved.lightingTimeEn || rawLoc.lightingTimeEn
            : rawLoc.lightingTimeEn || saved.lightingTimeEn) || '',
        keyPropsEn: preferSaved
          ? saved.keyPropsEn || rawLoc.keyPropsEn
          : rawLoc.keyPropsEn || saved.keyPropsEn,
        colorPaletteEn: preferSaved
          ? saved.colorPaletteEn || rawLoc.colorPaletteEn
          : rawLoc.colorPaletteEn || saved.colorPaletteEn
      });
    } else {
      effectiveSceneBible.push({ ...rawLoc, id: code });
    }
  }

  // Append any additional channel locations referenced explicitly by frames or locked by user
  const frameLocCodes = new Set<string>();
  for (const fr of frames) {
    if (fr.locationId) {
      frameLocCodes.add(normalizeLocationCode(fr.locationId));
    }
  }

  for (const loc of channelLocations) {
    const code = normalizeLocationCode(loc.code);
    if (usedCodes.has(code)) continue;
    if (frameLocCodes.has(code) || loc.isLocked || isLocationEditedAfterOutput(loc, imageOutputUpdatedAt)) {
      usedCodes.add(code);
      locationByCode.set(code, loc);
      effectiveSceneBible.push({
        id: code,
        nameVi: loc.nameVi,
        settingDnaEn: loc.settingDnaEn,
        lightingTimeEn: loc.lightingTimeEn || '',
        keyPropsEn: loc.keyPropsEn,
        colorPaletteEn: loc.colorPaletteEn
      });
    }
  }

  effectiveSceneBible.sort((a, b) => a.id.localeCompare(b.id));

  const displayedLocations: ChannelLocation[] = effectiveSceneBible.map((entry) => {
    const existing = locationByCode.get(entry.id);
    if (existing) return existing;
    const nowIso = imageOutputUpdatedAt || new Date().toISOString();
    return {
      id: `ephemeral_${entry.id.toLowerCase()}`,
      ownerId: 'local',
      channelId: channelLocations[0]?.channelId || '',
      code: entry.id,
      nameVi: entry.nameVi,
      settingDnaVi: entry.nameVi,
      settingDnaEn: entry.settingDnaEn,
      lightingTimeEn: entry.lightingTimeEn,
      keyPropsEn: entry.keyPropsEn,
      colorPaletteEn: entry.colorPaletteEn,
      isLocked: false,
      createdAt: nowIso,
      updatedAt: nowIso
    };
  });

  return {
    effectiveSceneBible,
    locationByCode,
    displayedLocations
  };
}

export function buildMasterStyleLockBlockEn(styleLock?: ChannelStyleLock | null): {
  active: boolean;
  styleBlockEn: string;
  negativeStyleEn: string;
} {
  if (!styleLock || !styleLock.enabled) {
    return { active: false, styleBlockEn: '', negativeStyleEn: '' };
  }
  const parts: string[] = [];
  const visualStyle = sanitizeEnglishPromptSegment(styleLock.visualStyleEn);
  const cameraLens = sanitizeEnglishPromptSegment(styleLock.cameraLensEn);
  const lightingGrade = sanitizeEnglishPromptSegment(styleLock.lightingColorGradeEn);
  const negativeStyle = sanitizeEnglishPromptSegment(styleLock.negativeStyleEn);

  if (visualStyle) parts.push(`Visual Style: ${visualStyle}`);
  if (cameraLens) parts.push(`Camera & Lens: ${cameraLens}`);
  if (lightingGrade) parts.push(`Lighting & Color Grade: ${lightingGrade}`);

  if (parts.length === 0) {
    return { active: false, styleBlockEn: '', negativeStyleEn: negativeStyle };
  }

  return {
    active: true,
    styleBlockEn: parts.join('. ') + '.',
    negativeStyleEn: negativeStyle
  };
}

export function buildMasterStyleAnchorPromptEn(
  styleLock: ChannelStyleLock,
  aspectRatio: SupportedAspectRatio = '16:9',
  options?: { museAiMode?: boolean }
): string {
  const museAiMode = Boolean(options?.museAiMode);
  const { styleBlockEn, negativeStyleEn } = buildMasterStyleLockBlockEn({
    ...styleLock,
    enabled: true
  });
  const envSafeStyleDesc = stripTrailingPeriod(buildEnvironmentOnlyStyleLock(styleBlockEn));
  const baseDesc = envSafeStyleDesc
    ? `${envSafeStyleDesc}.`
    : 'Cinematic naturalistic photography, 35mm film lens, balanced warm tungsten and soft natural daylight, refined film grain.';
  if (museAiMode) {
    return [
      `MASTER STYLE & COLOR REFERENCE PLATE (Aspect Ratio ${aspectRatio}):`,
      `Atmospheric editorial mood-board frame showcasing exact lighting temperature, shadow roll-off, lens rendering, surface texture, and color palette for the entire series. Empty architectural still-life environment with zero human faces.`,
      baseDesc,
      `Clean atmospheric architectural still-life mood-board frame with natural unbranded surfaces, pure lighting consistency, authentic film grain, and zero human presence.`
    ].join('\n\n');
  }
  return [
    `MASTER STYLE & COLOR REFERENCE PLATE (Aspect Ratio ${aspectRatio}):`,
    `Atmospheric editorial mood-board frame showcasing exact lighting temperature, shadow roll-off, lens rendering, surface texture, and color palette for the entire series. Empty architectural still-life environment with zero human faces.`,
    baseDesc,
    `${TEXT_NEGATIVE_GUARD}${negativeStyleEn ? ` Avoid: ${negativeStyleEn}.` : ''}`
  ].join('\n\n');
}

const HUMAN_PORTRAIT_CLAUSE_RE =
  /\b(?:facial\s+expressions?|micro[- ]?expressions?|expressions?|facial\s+illumination|facial\s+distortion|melted\s+background\s+faces|background\s+faces|skin\s+textures?|skin\s+pores?|skin\s+tones?|close[- ]?up\s+portraits?|facial\s+features?|facial\s+geometry|human\s+faces?|\bfaces\b|eye\s+catchlights?|catchlights?|portraits?)\b/i;

const INLINE_HUMAN_PORTRAIT_TAIL_RE =
  /\s*(?:,?\s*(?:emphasizing|highlighting|capturing|focusing\s+on|preserving|showing|revealing|keeping)\s+|(?:\b(?:with|and)\s+))(?:[^,.;]*\b(?:facial\s+expressions?|micro[- ]?expressions?|expressions?|facial\s+illumination|facial\s+distortion|melted\s+background\s+faces|background\s+faces|skin\s+textures?|skin\s+pores?|skin\s+tones?|close[- ]?up\s+portraits?|facial\s+features?|facial\s+geometry|human\s+faces?|eye\s+catchlights?|catchlights?)\b[^,.;]*)/gi;

function maskSafeArchitecturalPhrasesForEnvLock(clause: string): string {
  let masked = clause
    .replace(/\bportrait\s+(?:lens(?:es)?|focal\s+length)\b/gi, 'optical_lens_safe')
    .replace(
      /\b(?:framed|family|wall|hanging|vintage|old|ancestral|wedding)\s+(?:family\s+)?portraits?\b/gi,
      'wall_decor_safe'
    )
    .replace(/\bbird(?:'s)?\s+eye\b/gi, 'bird_perspective_safe')
    .replace(/\b(?:zero|no|without)\s+(?:human\s+)?(?:faces?|characters?)\b/gi, 'empty_guard_safe');

  // Bảo vệ góc máy kiến trúc "eye-level" khỏi regex \beyes?\b KHI KHÔNG đi kèm mô tả khuôn mặt / hội thoại / chân dung
  if (!/\b(?:facial|dialogue|portrait|close[- ]?up|catchlights?)\b/i.test(masked)) {
    masked = masked.replace(/\beye[- ]level\b/gi, 'camera_level_safe');
  }
  return masked;
}

function splitOptionalStyleSentenceLabel(body: string): { label: string; content: string } {
  const match = body.match(/^(Visual Style|Camera & Lens|Lighting & Color Grade):\s*(.+)$/i);
  if (!match) {
    return { label: '', content: body };
  }
  return { label: match[1], content: match[2] };
}

/**
 * Lọc bỏ các mệnh đề mô tả gương mặt/biểu cảm/làn da/chân dung rò từ Style Guide toàn cục
 * khi xuất PHẦN 2 (Empty Location Plate — phòng trống không người).
 * Chỉ dùng cho VISUAL STYLE / STYLE & COLOR LOCK, tuyệt đối bảo toàn cụm ống kính như "portrait lens".
 */
export function stripHumanPortraitClausesForEmptyPlate(text?: string | null): string {
  const raw = String(text || '').trim();
  if (!raw) return '';

  const sentences = raw
    .split(/(?<=[.;])\s+|\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const keptSentences: string[] = [];
  for (const sentence of sentences) {
    const trailingPunct = /[.;]$/.test(sentence) ? sentence.slice(-1) : '';
    const body = trailingPunct ? sentence.slice(0, -1).trim() : sentence;
    const { label, content } = splitOptionalStyleSentenceLabel(body);
    const clauses = content
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);

    const keptClauses: string[] = [];
    for (const clause of clauses) {
      // Bảo toàn cụm ống kính "portrait lens" / "portrait focal length", tranh treo tường và góc "eye-level" thuần kiến trúc
      const cleanedInline = clause.replace(INLINE_HUMAN_PORTRAIT_TAIL_RE, '').trim();
      const maskedForCheck = maskSafeArchitecturalPhrasesForEnvLock(cleanedInline);
      if (!cleanedInline || HUMAN_PORTRAIT_CLAUSE_RE.test(maskedForCheck)) {
        continue;
      }
      keptClauses.push(cleanedInline.replace(/\s{2,}/g, ' ').trim());
    }

    if (keptClauses.length > 0) {
      const joined = keptClauses.join(', ').replace(/[,;:\s]+$/, '').trim();
      if (joined) {
        keptSentences.push(`${label ? `${label}: ` : ''}${joined}${trailingPunct}`);
      }
    }
  }

  return stripTrailingPeriod(
    keptSentences
      .join(' ')
      .replace(/\s{2,}/g, ' ')
      .replace(/\s+([,.;])/g, '$1')
      .trim()
  );
}

const SCENE_SPECIFIC_PROP_TAG_RE =
  /(?:\(\s*(?:only\s+in\s+|for\s+)?(?:scene|cảnh|canh|shot)\s*\d+[a-z]?(?:\s*[-–—,]\s*\d+[a-z]?)*\s*\)|\b(?:only\s+in|specifically\s+for|added\s+in|appearing\s+in)\s+(?:scene|cảnh|canh|shot)\s*\d+[a-z]?\b)/i;

/**
 * Loại bỏ các đạo cụ hoặc chi tiết phát sinh theo từng cảnh riêng (VD `(Scene 2)`, `(Scene 3)`, `(Cảnh 2)`)
 * khi dựng PHẦN 2 (Empty Location Plate dùng chung toàn tập).
 */
export function stripSceneSpecificPropsForEmptyPlate(text?: string | null): string {
  const raw = String(text || '').trim();
  if (!raw || !SCENE_SPECIFIC_PROP_TAG_RE.test(raw)) return raw;

  const items = raw
    .split(/[,;]+/)
    .map((item) => item.trim())
    .filter(Boolean)
    .filter((item) => !SCENE_SPECIFIC_PROP_TAG_RE.test(item));

  return stripTrailingPeriod(
    items
      .join(', ')
      .replace(/\s+([,.;])/g, '$1')
      .replace(/(?:,\s*){2,}/g, ', ')
      .replace(/^[,;\s]+|[,;\s]+$/g, '')
      .trim()
  );
}

const ENV_ONLY_DISALLOWED_CLAUSE_RE =
  /\b(?:attire|wardrobe|outfits?|clothing(?:\s+colors?)?|garments?|blouses?|polo\s+shirts?|t-?shirts?|trousers?|pants|skirts?|aprons?|balanced\s+headroom|headroom|focus\s+on\s+eyes?|eye-?level\s+portrait|\d+(?:\s+to\s+\d+)?\s+characters?|foreground\s+(?:and\s+secondary\s+)?characters?|secondary\s+characters?|characters?|clearly\s+recognizable|melted\s+background\s+faces|background\s+faces|\bfaces\b|dialogue\s+framing|medium\s+and\s+medium\s+close[- ]?up|medium\s+close[- ]?up|close[- ]?ups?|facial\s+illumination|facial\s+distortion|eye\s+catchlights?|catchlights?|eyes?|natural\s+pores|skin\s+pores|pores)\b/i;

const INLINE_ENV_DISALLOWED_TAIL_RE =
  /\s*(?:,?\s*(?:with|featuring|emphasizing|highlighting|preserving|showing|capturing|framing|keeping)\s+)(?:[^,.;]*\b(?:attire|wardrobe|outfits?|clothing(?:\s+colors?)?|garments?|blouses?|polo\s+shirts?|t-?shirts?|trousers?|pants|skirts?|aprons?|balanced\s+headroom|headroom|focus\s+on\s+eyes?|\d+(?:\s+to\s+\d+)?\s+characters?|foreground\s+(?:and\s+secondary\s+)?characters?|secondary\s+characters?|characters?|clearly\s+recognizable|melted\s+background\s+faces|dialogue\s+framing|medium\s+close[- ]?up|facial\s+illumination|facial\s+distortion|eye\s+catchlights?|catchlights?|eyes?|natural\s+pores|skin\s+pores|pores)\b[^,.;]*)/gi;

/**
 * Tách biến `style_lock_environment_only` cho PHẦN 2 (LOC_xx Empty Location Plate) và PHẦN 3 (Style Anchor):
 * loại bỏ hoàn toàn mô tả trang phục/da mặt/ánh sáng mặt/cỡ cảnh thoại/số nhân vật khỏi Style Lock,
 * nhưng vẫn bảo toàn tuyệt đối ống kính quang học (`50mm/85mm portrait lens`), góc máy kiến trúc (`eye-level` khi không đi kèm `facial`/`dialogue`), ánh sáng và bảng màu bối cảnh.
 */
export function buildEnvironmentOnlyStyleLock(text?: string | null): string {
  const portraitCleaned = stripHumanPortraitClausesForEmptyPlate(text);
  if (!portraitCleaned) return '';

  const sentences = portraitCleaned
    .split(/(?<=[.;])\s+|\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const keptSentences: string[] = [];
  for (const sentence of sentences) {
    const trailingPunct = /[.;]$/.test(sentence) ? sentence.slice(-1) : '';
    const body = trailingPunct ? sentence.slice(0, -1).trim() : sentence;
    const { label, content } = splitOptionalStyleSentenceLabel(body);
    const clauses = content
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);

    const keptClauses: string[] = [];
    for (const clause of clauses) {
      const cleanedInline = clause.replace(INLINE_ENV_DISALLOWED_TAIL_RE, '').trim();
      const maskedForCheck = maskSafeArchitecturalPhrasesForEnvLock(cleanedInline);
      if (!cleanedInline || ENV_ONLY_DISALLOWED_CLAUSE_RE.test(maskedForCheck)) {
        continue;
      }
      keptClauses.push(cleanedInline.replace(/\s{2,}/g, ' ').trim());
    }

    if (keptClauses.length > 0) {
      const joined = keptClauses.join(', ').replace(/[,;:\s]+$/, '').trim();
      if (joined) {
        keptSentences.push(`${label ? `${label}: ` : ''}${joined}${trailingPunct}`);
      }
    }
  }

  return stripTrailingPeriod(
    keptSentences
      .join(' ')
      .replace(/\s{2,}/g, ' ')
      .replace(/\s+([,.;])/g, '$1')
      .trim()
  );
}

const PALETTE_WARDROBE_COMPARISON_CLAUSE_RE =
  /\b(?:(?:contrasted|contrasting|paired|matched|matching|offset|against)\s+(?:with|against)?\s*[^,;]*?\b(?:cloth|fabric|cotton|silk|linen|blouse|shirt|t-?shirt|polo|dress|skirt|trousers?|pants|apron|outfit|wardrobe|attire|clothing|garment)\b|\b(?:cloth|fabric|cotton|blouse|shirt|dress|outfit|wardrobe|attire|garment)\s+colors?\b)/i;

const INLINE_PALETTE_WARDROBE_TAIL_RE =
  /\s*(?:,?\s*(?:contrasted\s+against|contrasting\s+(?:against|with)|offset\s+against|against|matching)\s+)[^,;]*?\b(?:cloth|fabric|cotton|silk|linen|blouse|shirt|t-?shirt|polo|dress|skirt|trousers?|pants|apron|outfit|wardrobe|attire|clothing|garment)\b[^,;]*/gi;

/**
 * Lọc nhẹ trường `COLOR PALETTE` của bối cảnh trống (PHẦN 2 · LOC_xx):
 * loại bỏ các cụm so sánh màu trang phục/vải áo nhân vật (VD "contrasted against crimson red and white cotton cloth"),
 * giữ nguyên bảng màu kiến trúc, tường, gỗ và ánh sáng của không gian.
 */
export function stripWardrobeColorComparisonsFromPalette(paletteEn?: string | null): string {
  const raw = String(paletteEn || '').trim();
  if (!raw) return '';

  const clauses = raw
    .split(/[,;]+/)
    .map((c) => c.trim())
    .filter(Boolean);

  const kept: string[] = [];
  for (const clause of clauses) {
    const cleanedInline = clause.replace(INLINE_PALETTE_WARDROBE_TAIL_RE, '').trim();
    if (!cleanedInline || PALETTE_WARDROBE_COMPARISON_CLAUSE_RE.test(cleanedInline)) {
      continue;
    }
    kept.push(cleanedInline.replace(/\s{2,}/g, ' ').trim());
  }

  return stripTrailingPeriod(
    kept
      .join(', ')
      .replace(/\s+([,.;])/g, '$1')
      .replace(/(?:,\s*){2,}/g, ', ')
      .replace(/^[,;\s]+|[,;\s]+$/g, '')
      .trim()
  );
}

/**
 * Sinh Prompt tiếng Anh chuẩn để tạo Ảnh Bối cảnh Trống góc rộng (Empty Establishing Plate)
 * phục vụ cả render in-app lẫn làm Scene Ingredient trên Google Flow / Google Whisk / Midjourney.
 */
export function buildEmptyLocationPlatePromptEn(
  location: Pick<
    ChannelLocation,
    'code' | 'nameVi' | 'settingDnaEn' | 'lightingTimeEn' | 'keyPropsEn' | 'colorPaletteEn' | 'negativeTraitsEn'
  >,
  options?: {
    styleLock?: ChannelStyleLock | null;
    visualStyleGuide?: string;
    aspectRatio?: SupportedAspectRatio;
    format?: MultiPlatformExportFormat;
  }
): string {
  const aspectRatio = options?.aspectRatio || '16:9';
  const format = options?.format || 'standard';
  const concrete = resolveConcreteLocationSpec(
    {
      id: normalizeLocationCode(location.code),
      nameVi: location.nameVi,
      settingDnaEn: location.settingDnaEn,
      lightingTimeEn: location.lightingTimeEn || '',
      keyPropsEn: location.keyPropsEn,
      colorPaletteEn: location.colorPaletteEn
    },
    options?.visualStyleGuide
  );

  const styleInfo = buildMasterStyleLockBlockEn(options?.styleLock);
  const cleanGuide = !styleInfo.active
    ? stripTrailingPeriod(sanitizeEnglishPromptSegment(options?.visualStyleGuide))
    : '';
  const negLocation = stripTrailingPeriod(sanitizeEnglishPromptSegment(location.negativeTraitsEn));
  const combinedNeg = [negLocation, stripTrailingPeriod(styleInfo.negativeStyleEn)]
    .filter(Boolean)
    .join(', ');
  const fixedProps = stripTrailingPeriod(
    stripSceneSpecificPropsForEmptyPlate(
      stripInteractiveHandheldPropsFromFixedSet(concrete.keyPropsEn)
    )
  );
  const cleanSetting = stripTrailingPeriod(
    stripSceneSpecificPropsForEmptyPlate(concrete.settingDnaEn)
  );
  const envSafeLighting = stripTrailingPeriod(buildEnvironmentOnlyStyleLock(concrete.lightingTimeEn));
  const cleanLighting = envSafeLighting || (concrete.lightingTimeEn ? 'Balanced natural ambient lighting' : '');
  const cleanPalette = stripWardrobeColorComparisonsFromPalette(concrete.colorPaletteEn);

  const style_lock_environment_only = buildEnvironmentOnlyStyleLock(
    styleInfo.active
      ? format === 'muse_ai'
        ? sanitizeConflictingTvGlowLighting(styleInfo.styleBlockEn).text
        : styleInfo.styleBlockEn
      : format === 'muse_ai'
        ? sanitizeConflictingTvGlowLighting(cleanGuide).text
        : cleanGuide
  );

  if (format === 'midjourney_video') {
    const mjParts = [
      `Wide establishing architectural reference plate of an EMPTY location (${normalizeLocationCode(location.code)}), completely uninhabited with zero people or characters`,
      cleanSetting,
      cleanLighting ? `lighting: ${cleanLighting}` : '',
      fixedProps ? `fixed props & furniture layout: ${fixedProps}` : '',
      cleanPalette ? `color palette: ${cleanPalette}` : '',
      style_lock_environment_only
    ].filter(Boolean);
    const noList = [
      'people',
      'humans',
      'characters',
      'silhouettes',
      'hands',
      'text',
      'typography',
      'watermark',
      'logo',
      combinedNeg
    ]
      .filter(Boolean)
      .join(', ');
    return `${mjParts.join('. ').replace(/\.{2,}/g, '.').replace(/\.\s*\./g, '.')} --ar ${aspectRatio} --style raw --no ${noList}`;
  }

  if (format === 'muse_ai') {
    const museSetting = stripTrailingPeriod(sanitizeConflictingTvGlowLighting(cleanSetting).text);
    const museLighting = stripTrailingPeriod(sanitizeConflictingTvGlowLighting(cleanLighting).text);
    const sections = [
      `EMPTY LOCATION PLATE (${normalizeLocationCode(location.code)} · Aspect Ratio ${aspectRatio}):`,
      `Wide eye-level architectural establishing still of the completely empty, uninhabited room ready to serve as a locked background reference plate.`,
      `ARCHITECTURE & FURNITURE:\n${museSetting}.`,
      museLighting ? `LIGHTING:\n${museLighting}.` : '',
      fixedProps ? `FIXED SET PROPS:\n${fixedProps}.` : '',
      cleanPalette ? `COLOR PALETTE:\n${cleanPalette}.` : '',
      styleInfo.active
        ? style_lock_environment_only
          ? `STYLE & COLOR LOCK:\n${style_lock_environment_only}.`
          : ''
        : style_lock_environment_only
          ? `VISUAL STYLE:\n${style_lock_environment_only}.`
          : '',
      `Clean uninhabited architectural still with natural unbranded surfaces. Aspect ratio ${aspectRatio}.`
    ];
    return sections.filter(Boolean).join('\n\n').replace(/\.{2,}/g, '.');
  }

  const sections = [
    `EMPTY LOCATION ESTABLISHING PLATE (${normalizeLocationCode(location.code)} · Aspect Ratio ${aspectRatio}):`,
    `Wide eye-level architectural establishing shot of the EMPTY environment with ZERO people, ZERO characters, ZERO silhouettes, and ZERO hands in frame. Clean spatial geometry so this exact room/location can be reused as a locked Scene Ingredient across multiple camera angles.`,
    `LOCKED ARCHITECTURE & FURNITURE:\n${cleanSetting}.`,
    cleanLighting ? `LIGHTING & TIME OF DAY:\n${cleanLighting}.` : '',
    fixedProps ? `FIXED SET PROPS & LAYOUT:\n${fixedProps}.` : '',
    cleanPalette ? `COLOR PALETTE:\n${cleanPalette}.` : '',
    styleInfo.active
      ? style_lock_environment_only
        ? `MASTER STYLE & COLOR LOCK:\n${style_lock_environment_only}.`
        : ''
      : style_lock_environment_only
        ? `VISUAL STYLE:\n${style_lock_environment_only}.`
        : '',
    `Strictly empty uninhabited space: no people, no humans, no faces, no crowds. ${TEXT_NEGATIVE_GUARD}${combinedNeg ? ` Avoid: ${combinedNeg}.` : ''}`
  ];

  return sections.filter(Boolean).join('\n\n').replace(/\.{2,}/g, '.');
}

/**
 * Tìm khung hình ngay liền trước (`N-1`) trong trình tự storyboard khi bật chế độ "Bám sát cảnh liền trước".
 * - Không lấy Cover làm cảnh trước.
 * - Không tự tham chiếu chính mình hoặc trùng với Scene Master Anchor (`1A`) của góc phụ (`1B`).
 */
export function resolvePreviousShotAnchor(
  frame: CleanSceneFrame,
  allFrames: CleanSceneFrame[],
  anchorFrame?: CleanSceneFrame | null
): CleanSceneFrame | null {
  if (frame.kind !== 'scene' || frame.sceneNumber === null) return null;

  const orderedScenes = allFrames
    .filter((f) => f.kind === 'scene')
    .sort((a, b) => {
      const sa = a.sceneNumber ?? 0;
      const sb = b.sceneNumber ?? 0;
      if (sa !== sb) return sa - sb;
      return String(a.shotCode || '').localeCompare(String(b.shotCode || ''));
    });

  const idx = orderedScenes.findIndex((f) => f.id === frame.id);
  if (idx <= 0) return null;

  for (let i = idx - 1; i >= 0; i--) {
    const candidate = orderedScenes[i];
    if (candidate.id === frame.id) continue;
    if (anchorFrame && candidate.id === anchorFrame.id) continue;
    return candidate;
  }
  return null;
}

export function buildGoogleFlowIngredientRecipe(params: {
  matchedCharacters: ChannelCharacter[];
  matchedLocation: SceneBibleEntry | null;
  hasLocationPlate?: boolean;
  styleLock?: ChannelStyleLock | null;
  prevShotFrame?: CleanSceneFrame | null;
  isChildShot?: boolean;
  anchorFrame?: CleanSceneFrame | null;
}): GoogleFlowIngredientRecipe {
  const {
    matchedCharacters,
    matchedLocation,
    hasLocationPlate = false,
    styleLock,
    prevShotFrame = null,
    isChildShot = false,
    anchorFrame = null
  } = params;

  const ingredients: GoogleFlowIngredientRecipe['ingredients'] = [];

  if (prevShotFrame) {
    const prevCode = prevShotFrame.shotCode || `${prevShotFrame.sceneNumber}A`;
    ingredients.push({
      kind: 'prev_frame',
      code: `PREV_${prevCode}`,
      labelVi: `Khung hình cảnh trước (${prevCode})`,
      labelEn: `Previous Scene Frame (${prevCode})`
    });
  } else if (isChildShot && anchorFrame) {
    const anchorCode = anchorFrame.shotCode || `${anchorFrame.sceneNumber}A`;
    ingredients.push({
      kind: 'prev_frame',
      code: `ANCHOR_${anchorCode}`,
      labelVi: `Ảnh Neo Master (${anchorCode})`,
      labelEn: `Scene Master Anchor (${anchorCode})`
    });
  }

  for (const ch of matchedCharacters.slice(0, 3)) {
    const cleanName = typeof ch.name === 'string' && ch.name.trim() ? ch.name.trim() : '';
    ingredients.push({
      kind: 'character',
      code: ch.code,
      labelVi: cleanName ? `${ch.code} (${cleanName})` : ch.code,
      labelEn: `${ch.code} Character Sheet`
    });
  }

  if (matchedLocation) {
    ingredients.push({
      kind: 'location',
      code: matchedLocation.id,
      labelVi: `${matchedLocation.id} (${matchedLocation.nameVi}${hasLocationPlate ? ' · Đã có ảnh trống' : ''})`,
      labelEn: `${matchedLocation.id} Empty Location Plate`
    });
  }

  if (styleLock?.enabled) {
    ingredients.push({
      kind: 'style',
      code: 'STYLE_LOCK',
      labelVi: `Neo Phong cách (${styleLock.styleNameVi || 'Kênh'})`,
      labelEn: 'Channel Master Style Anchor'
    });
  }

  const flowMode: GoogleFlowIngredientRecipe['flowMode'] =
    prevShotFrame ? 'frames_to_video' : 'ingredients_to_video';

  const codesSummaryVi = ingredients.map((i) => i.labelVi).join(' + ');
  const codesSummaryEn = ingredients.map((i) => i.code).join(' + ');

  const instructionVi =
    flowMode === 'frames_to_video'
      ? `Chế độ Google Flow Frames-to-Video / SceneBuilder: Nạp ${codesSummaryVi} để nối liền mạch từ cảnh trước.`
      : `Chế độ Google Flow Ingredients to Video / Whisk: Đính kèm ${codesSummaryVi || 'Prompt thuần'}.`;

  const instructionEn =
    flowMode === 'frames_to_video'
      ? `Google Flow Frames-to-Video / SceneBuilder: Attach ${codesSummaryEn} to maintain continuous visual transition.`
      : `Google Flow Ingredients to Video / Whisk: Attach ${codesSummaryEn || 'Text prompt only'}.`;

  return {
    flowMode,
    ingredients,
    instructionVi,
    instructionEn
  };
}

const VOICEOVER_DEFAULT_GENRES = new Set([
  'educational_explainer',
  'documentary_storytelling',
  'tutorial_howto',
  'product_review',
  'news_commentary',
  'listicle_tips',
  'educational',
  'documentary',
  'tutorial',
  'review',
  'news'
]);

export function resolveSpeechLanguageLabelEn(contentLanguage?: string | null): string {
  const lower = String(contentLanguage || '').trim().toLowerCase();
  if (!lower || lower.includes('việt') || lower.includes('viet') || lower === 'vi') {
    return 'Vietnamese';
  }
  if (lower.includes('anh') || lower.includes('english') || lower === 'en') {
    return 'English';
  }
  if (lower.includes('nhật') || lower.includes('japan') || lower === 'ja') {
    return 'Japanese';
  }
  if (lower.includes('hàn') || lower.includes('korea') || lower === 'ko') {
    return 'Korean';
  }
  return 'Vietnamese';
}

/**
 * Ước lượng thời lượng đọc thoại tiếng Việt tự nhiên cho clip video AI (4–8 giây)
 * Tốc độ điện ảnh tự nhiên ~2.8 từ/giây + 0.6 giây đệm thở đầu/cuối clip.
 */
export function estimateVietnameseSpeechPacing(
  spokenLineVi?: string | null,
  targetDurationSec?: number | null
): SpeechPacingEvaluation {
  const target =
    typeof targetDurationSec === 'number' && Number.isFinite(targetDurationSec) && targetDurationSec > 0
      ? Math.round(targetDurationSec * 10) / 10
      : 5;
  const cleaned = String(spokenLineVi || '')
    .replace(/[“”"()[\]{}…—–•]/g, ' ')
    .trim();
  if (!cleaned) {
    return {
      wordCount: 0,
      estimatedSec: 0,
      targetDurationSec: target,
      recommendedDurationSec: target,
      status: 'empty',
      messageVi: 'Không có lời thoại'
    };
  }

  const words = cleaned.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const pauseCount = (cleaned.match(/[,;:.!?]/g) || []).length;
  const rawEstimated = 0.6 + wordCount / 2.8 + Math.min(pauseCount, 3) * 0.15;
  const estimatedSec = Math.round(rawEstimated * 10) / 10;
  const recommendedDurationSec = Math.min(10, Math.max(4, Math.ceil(estimatedSec)));

  if (estimatedSec <= target) {
    return {
      wordCount,
      estimatedSec,
      targetDurationSec: target,
      recommendedDurationSec: target,
      status: 'ok',
      messageVi: 'Vừa nhịp'
    };
  }
  if (estimatedSec <= target * 1.18) {
    return {
      wordCount,
      estimatedSec,
      targetDurationSec: target,
      recommendedDurationSec,
      status: 'tight',
      messageVi: `Hơi nhanh cho ${target}s — cân nhắc rút 2–3 từ`
    };
  }
  return {
    wordCount,
    estimatedSec,
    targetDurationSec: target,
    recommendedDurationSec,
    status: 'overflow',
    messageVi: `Quá dài cho clip ${target}s — nên rút gọn hoặc tăng lên ${recommendedDurationSec}s`
  };
}

function normalizeDialogueCompareText(raw?: string | null): string {
  return normalizeCharacterNameForMatch(
    String(raw || '')
      .replace(/^["“”'«]+|["“”'»]+$/g, '')
      .trim()
  );
}

function computeDialogueTextSimilarity(a: string, b: string): number {
  const normA = normalizeDialogueCompareText(a);
  const normB = normalizeDialogueCompareText(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;
  if (normA.length >= 10 && normB.length >= 10) {
    if (normA.includes(normB) || normB.includes(normA)) {
      const ratio = Math.min(normA.length, normB.length) / Math.max(normA.length, normB.length);
      return Math.max(0.75, ratio);
    }
  }
  const tokensA = new Set(normA.split(' ').filter((t) => t.length >= 2));
  const tokensB = new Set(normB.split(' ').filter((t) => t.length >= 2));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap += 1;
  }
  const union = tokensA.size + tokensB.size - overlap;
  return union > 0 ? overlap / union : 0;
}

/**
 * Tách tiền tố tên/mã nhân vật nếu câu thoại bị ghi dạng "Tuấn: Em gửi anh..." hoặc "[CHAR_02]: ..."
 * để vừa nhận diện đúng Người nói vừa giữ câu thoại sạch (tránh Veo 3 đọc luôn tên nhân vật thành tiếng).
 */
export function parseSpeakerPrefixFromSpokenLine(
  rawLine: string,
  pool: ChannelCharacter[]
): {
  speakerChar: ChannelCharacter | null;
  isNarrator: boolean;
  cleanLine: string;
} {
  const trimmed = String(rawLine || '').trim();
  if (!trimmed) {
    return { speakerChar: null, isNarrator: false, cleanLine: '' };
  }

  const prefixMatch = trimmed.match(
    /^(?:\*\*|\[)?([A-Za-zÀ-ỹ0-9_()\s-]{2,42})(?:\*\*|\])?\s*[:：]\s*(.+)$/
  );
  if (prefixMatch) {
    const labelPart = prefixMatch[1].trim();
    const spokenPart = prefixMatch[2]
      .trim()
      .replace(/^["“”'«]+|["“”'»]+$/g, '')
      .trim();
    if (spokenPart) {
      if (isNarratorSpeakerToken(labelPart)) {
        return { speakerChar: null, isNarrator: true, cleanLine: spokenPart };
      }
      const matched = resolveCharacterFromPool(labelPart, pool);
      if (matched) {
        return { speakerChar: matched, isNarrator: false, cleanLine: spokenPart };
      }
    }
  }

  return {
    speakerChar: null,
    isNarrator: false,
    cleanLine: trimmed
  };
}

/**
 * Tìm dòng thoại tương ứng nhất trong `platform.dialogue_lines` (Bước 4 Script)
 * bằng so khớp văn bản câu thoại (ưu tiên cùng số cảnh) hoặc số cảnh + thứ tự góc quay trong cảnh.
 */
export function findMatchingScriptDialogueLine(params: {
  sceneNumber: number | null;
  spokenLineVi: string;
  scriptDialogueLines?: ScriptDialogueLineEntry[];
  shotIndexInScene?: number;
}): { entry: ScriptDialogueLineEntry; similarity: number } | null {
  const { sceneNumber, spokenLineVi, scriptDialogueLines = [], shotIndexInScene } = params;
  if (!scriptDialogueLines || scriptDialogueLines.length === 0) return null;

  const cleanSpoken = spokenLineVi.trim();
  if (cleanSpoken) {
    let best: { entry: ScriptDialogueLineEntry; similarity: number; score: number } | null = null;
    for (const entry of scriptDialogueLines) {
      if (!entry.lineVi) continue;
      const sim = computeDialogueTextSimilarity(cleanSpoken, entry.lineVi);
      if (sim < 0.45) continue;
      const sameSceneBonus =
        sceneNumber !== null && entry.sceneNo !== null && entry.sceneNo === sceneNumber ? 0.15 : 0;
      const score = sim + sameSceneBonus;
      if (!best || score > best.score) {
        best = { entry, similarity: sim, score };
      }
    }
    if (best) {
      return { entry: best.entry, similarity: best.similarity };
    }
  }

  // Fallback by scene number when unambiguous or mapped by shotIndexInScene
  if (sceneNumber !== null) {
    const inScene = scriptDialogueLines.filter((d) => d.sceneNo === sceneNumber);
    if (inScene.length === 1) {
      return { entry: inScene[0], similarity: 0 };
    }
    if (inScene.length > 1) {
      if (
        typeof shotIndexInScene === 'number' &&
        shotIndexInScene >= 0 &&
        shotIndexInScene < inScene.length
      ) {
        return { entry: inScene[shotIndexInScene], similarity: 0 };
      }
      // If all lines in this scene belong to the exact same speaker, return the first unambiguously
      const uniqueSpeakers = new Set(
        inScene.map((d) => `${d.speakerCode.toUpperCase()}|${normalizeCharacterNameForMatch(d.speakerName)}`)
      );
      if (uniqueSpeakers.size === 1) {
        return { entry: inScene[0], similarity: 0 };
      }
    }
  }

  return null;
}

/**
 * Resolves on-camera speaking character code(s) for a scene frame directly from Step 4 `dialogue_lines`
 * even before Step 6b (`video_gen`) has run — preventing Step 6a images from missing a character who
 * speaks on-camera in that shot.
 */
export function resolveScriptOnCameraSpeakerCodesForFrame(params: {
  frame: CleanSceneFrame;
  allCharacters: ChannelCharacter[];
  scriptDialogueLines?: ScriptDialogueLineEntry[];
  shotIndexInScene?: number;
}): string[] {
  const { frame, allCharacters, scriptDialogueLines = [], shotIndexInScene } = params;
  if (frame.kind !== 'scene' || scriptDialogueLines.length === 0 || allCharacters.length === 0) {
    return [];
  }
  const match = findMatchingScriptDialogueLine({
    sceneNumber: frame.sceneNumber,
    spokenLineVi: '',
    scriptDialogueLines,
    shotIndexInScene
  });
  if (!match) return [];
  const entry = match.entry;
  if (
    isNarratorSpeakerToken(entry.speakerCode) ||
    isNarratorSpeakerToken(entry.speakerName)
  ) {
    return [];
  }
  const resolved = resolveCharacterByCodeAndName({
    code: entry.speakerCode,
    name: entry.speakerName,
    pool: allCharacters
  });
  return resolved ? [resolved.code] : [];
}

/**
 * Hợp nhất dữ liệu thoại của Bước 6b + Bước 4 (dialogue_lines) + ghi đè trực tiếp từ người dùng trên từng cảnh,
 * đồng thời suy luận chuẩn xác Người nói (Speaker) vs Người nghe (Listeners) và nhịp thời lượng.
 */
export function resolveEffectiveClipSpeech(params: {
  frame: CleanSceneFrame;
  matchedCharacters: ChannelCharacter[];
  allCharacters?: ChannelCharacter[];
  scriptDialogueLines?: ScriptDialogueLineEntry[];
  shotIndexInScene?: number;
  speechOverride?: ClipSpeechOverride | null;
  contentLanguage?: string | null;
  contentGenre?: string | null;
}): ClipSpeechResolution | null {
  const {
    frame,
    matchedCharacters,
    allCharacters,
    scriptDialogueLines = [],
    shotIndexInScene,
    speechOverride,
    contentLanguage,
    contentGenre
  } = params;
  if (!frame.videoPrompt) return null;

  const characterPool =
    allCharacters && allCharacters.length > 0 ? allCharacters : matchedCharacters;

  const vp = frame.videoPrompt;
  const spokenFromExcluded =
    vp.excludedFields.find((f) => f.key === 'spoken_line_vi')?.value?.trim() || '';
  const rawSpokenLine =
    speechOverride?.spokenLineVi !== undefined
      ? speechOverride.spokenLineVi.trim()
      : (vp.spokenLineVi || spokenFromExcluded).trim();

  // Tách tiền tố "Tuấn: ..." hoặc "[CHAR_02]: ..." nếu có
  const prefixParsed = parseSpeakerPrefixFromSpokenLine(rawSpokenLine, characterPool);
  const cleanSpokenLine = prefixParsed.cleanLine;

  // Đối chiếu với Bước 4 (Script dialogue_lines) để biết chính xác ai là tác giả câu thoại
  const scriptMatch = findMatchingScriptDialogueLine({
    sceneNumber: frame.sceneNumber,
    spokenLineVi: cleanSpokenLine,
    scriptDialogueLines,
    shotIndexInScene
  });

  const scriptSpeakerIsNarrator = Boolean(
    scriptMatch &&
      (isNarratorSpeakerToken(scriptMatch.entry.speakerCode) ||
        isNarratorSpeakerToken(scriptMatch.entry.speakerName))
  );
  const scriptSpeakerChar =
    scriptMatch && !scriptSpeakerIsNarrator
      ? resolveCharacterByCodeAndName({
          code: scriptMatch.entry.speakerCode,
          name: scriptMatch.entry.speakerName,
          pool: characterPool
        })
      : null;

  const durationSec =
    typeof speechOverride?.durationSec === 'number' &&
    Number.isFinite(speechOverride.durationSec) &&
    speechOverride.durationSec > 0
      ? speechOverride.durationSec
      : typeof vp.durationSec === 'number' && Number.isFinite(vp.durationSec) && vp.durationSec > 0
        ? vp.durationSec
        : 5;

  const normalizedGenre = String(contentGenre || '').trim().toLowerCase();
  const isVoiceoverGenre = VOICEOVER_DEFAULT_GENRES.has(normalizedGenre);
  const clipSpeakerIsNarrator = Boolean(vp.speakerCode && isNarratorSpeakerToken(vp.speakerCode));

  let speechMode: ClipSpeechMode;
  if (speechOverride?.speechMode) {
    speechMode = speechOverride.speechMode;
  } else if (vp.speechMode) {
    speechMode = vp.speechMode;
  } else if (!cleanSpokenLine) {
    speechMode = 'silent';
  } else if (clipSpeakerIsNarrator || prefixParsed.isNarrator) {
    speechMode = 'off_camera_voiceover';
  } else if (scriptSpeakerIsNarrator && !vp.speakerCode) {
    speechMode = 'off_camera_voiceover';
  } else if ((matchedCharacters.length > 0 || Boolean(scriptSpeakerChar) || Boolean(prefixParsed.speakerChar)) && !isVoiceoverGenre) {
    speechMode = 'on_camera_lipsync';
  } else {
    speechMode = 'off_camera_voiceover';
  }

  let speakerChar: ChannelCharacter | null = null;
  let speakerCode: string | null = null;
  let speakerSource: ClipSpeakerResolutionSource = 'none';

  const matchedCodeSet = new Set(matchedCharacters.map((c) => c.code.trim().toUpperCase()));

  if (speechMode === 'on_camera_lipsync') {
    if (speechOverride?.speakerCode !== undefined) {
      const ovRaw = String(speechOverride.speakerCode || '').trim();
      if (ovRaw && !isNarratorSpeakerToken(ovRaw)) {
        speakerChar = resolveCharacterFromPool(ovRaw, characterPool);
        speakerCode = speakerChar ? speakerChar.code.trim().toUpperCase() : ovRaw.toUpperCase();
        speakerSource = 'override';
      }
    } else {
      // Priority 2: Explicit Step 6b speaker_code (resolved by code OR character name)
      const clipResolved =
        vp.speakerCode && !clipSpeakerIsNarrator
          ? resolveCharacterFromPool(vp.speakerCode, characterPool)
          : null;

      if (clipResolved) {
        // Guard against stale/swapped Step 6b code when exact line from Step 4 matches a character actually present in this scene
        const clipInScene = matchedCodeSet.has(clipResolved.code.trim().toUpperCase());
        const scriptInScene = Boolean(
          scriptSpeakerChar && matchedCodeSet.has(scriptSpeakerChar.code.trim().toUpperCase())
        );
        if (
          !clipInScene &&
          scriptSpeakerChar &&
          scriptInScene &&
          scriptMatch &&
          scriptMatch.similarity >= 0.75
        ) {
          speakerChar = scriptSpeakerChar;
          speakerCode = scriptSpeakerChar.code.trim().toUpperCase();
          speakerSource = 'script_dialogue';
        } else {
          speakerChar = clipResolved;
          speakerCode = clipResolved.code.trim().toUpperCase();
          speakerSource = 'clip_code';
        }
      } else if (prefixParsed.speakerChar) {
        // Priority 3: Speaker prefix inside spoken_line_vi ("Tuấn: ...")
        speakerChar = prefixParsed.speakerChar;
        speakerCode = prefixParsed.speakerChar.code.trim().toUpperCase();
        speakerSource = 'line_prefix';
      } else if (scriptSpeakerChar) {
        // Priority 4: Authoritative speaker from Step 4 script dialogue_lines
        speakerChar = scriptSpeakerChar;
        speakerCode = scriptSpeakerChar.code.trim().toUpperCase();
        speakerSource = 'script_dialogue';
      } else if (vp.speakerCode && !clipSpeakerIsNarrator) {
        speakerCode = vp.speakerCode.trim().toUpperCase();
        speakerSource = 'clip_code';
      } else if (matchedCharacters.length > 0) {
        // Priority 5: Safe fallback to primary character in scene
        speakerChar = matchedCharacters[0];
        speakerCode = matchedCharacters[0].code.trim().toUpperCase();
        speakerSource = 'scene_fallback';
      }
    }
  } else if (speechMode === 'off_camera_voiceover') {
    speakerSource = 'narrator';
  }

  const speakerName =
    speakerChar && typeof speakerChar.name === 'string' && speakerChar.name.trim()
      ? speakerChar.name.trim()
      : null;

  const speakerAutoSyncedToScene = Boolean(
    speechMode === 'on_camera_lipsync' &&
      speakerChar &&
      !matchedCodeSet.has(speakerChar.code.trim().toUpperCase())
  );

  // Listeners are all OTHER characters in this frame (never including the active speaker!)
  const listenerCodes = matchedCharacters
    .map((c) => c.code.trim().toUpperCase())
    .filter((code) => !speakerCode || code !== speakerCode);

  const deliveryToneEn =
    sanitizeEnglishPromptSegment(
      speechOverride?.deliveryToneEn !== undefined
        ? speechOverride.deliveryToneEn
        : vp.deliveryToneEn
    ) || 'natural, warm conversational tone with expressive facial cadence';

  const effectiveSpoken = speechMode === 'silent' ? '' : cleanSpokenLine;
  const pacing = estimateVietnameseSpeechPacing(effectiveSpoken, durationSec);

  return {
    speechMode,
    speakerCode,
    speakerName,
    listenerCodes,
    spokenLineVi: effectiveSpoken,
    deliveryToneEn,
    durationSec,
    languageLabelEn: resolveSpeechLanguageLabelEn(contentLanguage),
    pacing,
    speakerSource,
    speakerAutoSyncedToScene
  };
}

export function buildClipDialogueCue(
  speech: ClipSpeechResolution | null,
  shotCode: string
): ClipDialogueCue | null {
  if (!speech || speech.speechMode === 'silent' || !speech.spokenLineVi) return null;
  const speakerLabelVi =
    speech.speechMode === 'on_camera_lipsync'
      ? speech.speakerCode
        ? speech.speakerName
          ? `${speech.speakerCode} (${speech.speakerName}) — Nói trên hình`
          : `${speech.speakerCode} — Nói trên hình`
        : 'Nhân vật nói trên hình'
      : 'Lời dẫn ngoài hình (Voiceover)';

  const cueTextVi = [
    `[${shotCode} · ${speakerLabelVi} · ${speech.durationSec}s · ${speech.pacing.wordCount} từ (~${speech.pacing.estimatedSec}s)]`,
    `"${speech.spokenLineVi}"`
  ].join('\n');

  return {
    speakerCode: speech.speakerCode,
    speakerLabelVi,
    speechMode: speech.speechMode,
    spokenLineVi: speech.spokenLineVi,
    durationSec: speech.durationSec,
    pacing: speech.pacing,
    cueTextVi
  };
}

const GAZE_OR_POINTING_DIRECTION_RE =
  /\b(?:looking|look|looks|facing|face|faces|glaring|glare|glares|staring|stare|stares|pointing|point|points|angled|turning|turn|turns|glancing|glance|glances|gazing|gaze|gazes|gesturing|gesture|gestures|nodding|nod|nods|leaning|lean|leans|reaching|reach|reaches)\b(?:\s+(?:slightly|sharply|calmly|coldly|softly|slowly|quickly|directly|back|down|up|over|across|away|toward|towards|to|at|into|the|frame|screen|camera)){0,5}\s+\b(?:left|right)\b/gi;

const DIRECTIONAL_PREPOSITION_SIDE_RE =
  /\b(?:toward|towards|to)\s+(?:the\s+)?(?:frame\s+|screen\s+)?(?:left|right)\b/gi;

const STANDING_SIDE_AFTER_CHAR_RE =
  /\b(CHAR_\d+)\b(?:(?!\bCHAR_\d+\b)[^,;|]){0,64}\b(?:(?:on\s+(?:the\s+)?(?:frame\s+|screen\s+)?|(?:in\s+(?:the\s+)?)?(?:foreground|midground|background|frame|screen)\s+|at\s+(?:the\s+)?(?:frame\s+|screen\s+)?))?(left|right)\b(?!\s+(?:hand|hands|arm|arms|shoulder|shoulders|cheek|cheeks|eye|eyes|ear|ears|foot|feet|leg|legs|knee|knees|elbow|elbows|wrist|wrists|pocket|pockets|sleeve|sleeves)\b)/gi;

const STANDING_SIDE_BEFORE_CHAR_RE =
  /\b(?:on\s+(?:the\s+)?(?:frame\s+|screen\s+)?|(?:in\s+(?:the\s+)?)?(?:foreground|midground|background)\s+|at\s+(?:the\s+)?(?:frame\s+|screen\s+)?|(?:frame|screen)\s+)(left|right)\b(?!\s+(?:hand|hands|arm|arms|shoulder|shoulders|cheek|cheeks|eye|eyes|ear|ears|foot|feet|leg|legs|knee|knees|elbow|elbows|wrist|wrists|pocket|pockets|sleeve|sleeves)\b)(?:(?!\bCHAR_\d+\b)[^|]){0,40}\b(CHAR_\d+)\b/gi;

/**
 * Trích xuất vị trí đứng thực tế (left / right trong khung hình) của từng CHAR_xx
 * sau khi loại bỏ các cụm hướng nhìn / quay mặt / chỉ tay (facing right, looking left, toward frame right...)
 * và hỗ trợ cả vị trí đứng đặt trước lẫn sau mã CHAR_xx mà không băng ngang qua CHAR_yy khác.
 */
export function extractCharacterSidesFromText(text?: string | null): Map<string, 'left' | 'right'> {
  const result = new Map<string, 'left' | 'right'>();
  const raw = String(text || '');
  if (!raw) return result;

  const clauses = raw
    .split(/[.;\n]+|\b(?:while|whereas|meanwhile)\b/i)
    .map((c) => c.trim())
    .filter(Boolean);

  for (const clause of clauses) {
    if (!/\bCHAR_\d+\b/i.test(clause)) continue;

    // 1. Loại bỏ cụm hướng nhìn / quay mặt / chỉ tay trước khi đọc vị trí đứng
    const cleanedClause = clause
      .replace(GAZE_OR_POINTING_DIRECTION_RE, ' ')
      .replace(DIRECTIONAL_PREPOSITION_SIDE_RE, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim();

    // 2. Pass 1: vị trí đứng nằm SAU CHAR_xx (VD: "CHAR_01 on frame left", "CHAR_01 foreground right")
    //    Thay cụm đã khớp bằng dấu ngăn "|" để Pass 2 không gán nhầm sang CHAR_yy kế bên.
    const remainingClause = cleanedClause.replace(
      STANDING_SIDE_AFTER_CHAR_RE,
      (_full, charCode: string, side: string) => {
        const code = charCode.toUpperCase();
        const normalizedSide = side.toLowerCase() as 'left' | 'right';
        if (!result.has(code)) result.set(code, normalizedSide);
        return ' | ';
      }
    );

    // 3. Pass 2: vị trí đứng nằm TRƯỚC CHAR_xx (VD: "On frame left, wet CHAR_01...")
    STANDING_SIDE_BEFORE_CHAR_RE.lastIndex = 0;
    let beforeMatch: RegExpExecArray | null;
    while ((beforeMatch = STANDING_SIDE_BEFORE_CHAR_RE.exec(remainingClause)) !== null) {
      const side = beforeMatch[1].toLowerCase() as 'left' | 'right';
      const code = beforeMatch[2].toUpperCase();
      if (!result.has(code)) result.set(code, side);
    }
  }

  return result;
}

/**
 * Kiểm tra đối soát trước khi xuất (Pre-Export Validation) giữa Image Prompt (6a) và Motion Prompt (6b):
 * - Đảm bảo khớp 1-1 theo shot_code
 * - Đảm bảo danh sách nhân vật in_frame khớp giữa 6a và 6b
 * - Cảnh báo nếu Motion Prompt đảo vị trí trái/phải (blocking) hoặc nhảy cỡ cảnh đột ngột so với Start Frame
 */
export function validateImageVideoPackAlignment(params: {
  frames: CleanSceneFrame[];
  matchedCharactersByFrameId?: Map<string, string[]>;
}): ImageVideoAlignmentValidation {
  const sceneFrames = params.frames.filter((f) => f.kind === 'scene');
  const issues: ImageVideoAlignmentIssue[] = [];
  const missingMotionShotCodes: string[] = [];
  let matchedMotionCount = 0;
  const hasAnyMotion = sceneFrames.some((f) => Boolean(f.videoPrompt));

  for (const frame of sceneFrames) {
    const shotCode =
      frame.shotCode || (frame.sceneNumber !== null ? `${frame.sceneNumber}A` : frame.id);
    const vp = frame.videoPrompt;

    if (!vp) {
      if (hasAnyMotion) {
        missingMotionShotCodes.push(shotCode);
        issues.push({
          shotCode,
          kind: 'missing_motion',
          messageVi: `Cảnh ${shotCode} có Image Prompt (6a) nhưng thiếu Motion Prompt (6b).`
        });
      }
      continue;
    }

    matchedMotionCount += 1;

    // 1. Check in-frame character set alignment when 6b explicitly specifies characters_present
    const imageChars = new Set(
      (
        params.matchedCharactersByFrameId?.get(frame.id) ||
        frame.charactersPresent ||
        []
      )
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean)
    );
    const videoChars = new Set(
      (vp.charactersPresent || []).map((c) => c.trim().toUpperCase()).filter(Boolean)
    );
    if (imageChars.size > 0 && videoChars.size > 0) {
      const extraInVideo = [...videoChars].filter((c) => !imageChars.has(c));
      const missingInVideo = [...imageChars].filter((c) => !videoChars.has(c));
      if (extraInVideo.length > 0 || missingInVideo.length > 0) {
        issues.push({
          shotCode,
          kind: 'character_mismatch',
          messageVi: `Cảnh ${shotCode} lệch nhân vật giữa 6a (${[...imageChars].join(', ')}) và 6b (${[...videoChars].join(', ')}).`
        });
      }
    }

    // 2. Check left/right blocking drift between Start Frame and Motion Prompt
    const imgSides = extractCharacterSidesFromText(frame.spatialBlocking);
    const vidSides = extractCharacterSidesFromText(vp.motionPromptEn);
    for (const [charCode, imgSide] of imgSides.entries()) {
      const vidSide = vidSides.get(charCode);
      if (vidSide && vidSide !== imgSide) {
        issues.push({
          shotCode,
          kind: 'blocking_drift',
          messageVi: `Cảnh ${shotCode} bị đảo hướng trái/phải của ${charCode} (6a ở ${imgSide}, 6b viết ${vidSide}).`
        });
      }
    }

    // 3. Check sudden framing shift (Medium/Wide Start Frame switching to Close-Up in Motion Prompt)
    const isWideOrMedium =
      frame.cameraAngle === 'establishing_wide' || frame.cameraAngle === 'medium_two_shot';
    if (
      isWideOrMedium &&
      /\b(?:cut\s+to\s+close[- ]?up|switch(?:es|ing)?\s+to\s+close[- ]?up|extreme\s+close[- ]?up|tight\s+close[- ]?up)\b/i.test(
        vp.motionPromptEn
      )
    ) {
      issues.push({
        shotCode,
        kind: 'framing_shift',
        messageVi: `Cảnh ${shotCode} có Start Frame cỡ ${frame.cameraAngle} nhưng Motion Prompt yêu cầu đổi sang Close-Up.`
      });
    }
  }

  const isAligned = issues.length === 0;
  const summaryVi = !hasAnyMotion
    ? `Chưa có dữ liệu Motion Prompt (Bước 6b) cho ${sceneFrames.length} cảnh ảnh 6a.`
    : isAligned
      ? `Khớp 100% giữa 6a & 6b (${matchedMotionCount}/${sceneFrames.length} cảnh đúng shot_code, nhân vật và trục trái/phải).`
      : `Phát hiện ${issues.length} cảnh báo lệch 6a ↔ 6b (${matchedMotionCount}/${sceneFrames.length} cảnh có Motion Prompt).`;

  return {
    isAligned,
    checkedShotCount: sceneFrames.length,
    matchedMotionCount,
    missingMotionShotCodes,
    issues,
    summaryVi
  };
}

/**
 * Đảm bảo một khối DIALOGUE & LIP-SYNC chỉ chứa lời thoại của DUY NHẤT 1 nhân vật.
 */
function enforceSingleSpeakerLine(rawLine: string): string {
  const cleaned = String(rawLine || '').replace(/"/g, "'").trim();
  if (!cleaned) return '';
  // If multiple speaker lines were merged with newline + speaker prefix (e.g. "CHAR_02: ..." or "Con dâu: ...")
  const lines = cleaned
    .split(/\r?\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length <= 1) return cleaned;
  const first = lines[0];
  const secondLooksLikeNewSpeaker = /^(?:CHAR_\d+|[A-ZÀ-Ỹ][^\n:]{1,24})\s*[:\-–]/i.test(lines[1]);
  return secondLooksLikeNewSpeaker ? first : lines.join(' ');
}

function truncateToWordRange(
  text: string,
  maxWords: number,
  options?: { preferSentenceBoundary?: boolean }
): string {
  const words = String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length <= maxWords) return words.join(' ');
  const sliced = words.slice(0, maxWords).join(' ');
  if (options?.preferSentenceBoundary) {
    const minCutIndex = Math.floor(sliced.length * 0.6);
    const bestCut = Math.max(
      sliced.lastIndexOf('.'),
      sliced.lastIndexOf(';'),
      sliced.lastIndexOf(',')
    );
    if (bestCut > minCutIndex) {
      const rolledBack = sliced.slice(0, bestCut).replace(/[,;:\s.]+$/, '').trim();
      if (rolledBack) return `${rolledBack}.`;
    }
  }
  return `${sliced.replace(/[,;:\s.]+$/, '')}.`;
}

function buildMuseReferenceMappingEn(params: {
  matchedCharacters: ChannelCharacter[];
  matchedLocation: SceneBibleEntry | null;
  prevShotFrame?: CleanSceneFrame | null;
  styleLock?: ChannelStyleLock | null;
}): string {
  const refs: string[] = [];
  params.matchedCharacters.forEach((ch) => {
    refs.push(`Ref ${refs.length + 1} = ${ch.code} portrait/body`);
  });
  if (params.matchedLocation) {
    refs.push(`Ref ${refs.length + 1} = ${params.matchedLocation.id} empty plate`);
  }
  if (params.prevShotFrame) {
    const prevCode =
      params.prevShotFrame.shotCode || `${params.prevShotFrame.sceneNumber ?? 1}A`;
    refs.push(`Ref ${refs.length + 1} = Shot ${prevCode} keyframe`);
  }
  if (params.styleLock?.enabled) {
    refs.push(`Ref ${refs.length + 1} = Style Anchor`);
  }
  return refs.length > 0 ? `Reference Mapping: ${refs.join(', ')}` : '';
}

const NEGATED_CAMERA_MOVEMENT_RE =
  /\b(?:no|without|zero|avoid|never|not|does\s+not|doesn['’]t|do\s+not|don['’]t)\s+(?:camera\s+)?(?:(?:movement|motion|zoom(?:s|ing)?|pan(?:s|ning)?|tilt(?:s|ing)?|dolly(?:ing)?|track(?:s|ing)?|push[- ]?in|pushes\s+in|pushing\s+in|pull[- ]?(?:out|back)|pulls\s+back|pulling\s+(?:out|back)|orbit(?:s|ing)?|crane(?:s|ing)?|drift(?:s|ing)?|jolt(?:s|ing)?|handheld(?:\s+shake)?|follow(?:s|ing)?(?:\s+shot)?)(?:\s*(?:,|\/|\bor\b|\band\b|\bnor\b)\s*)?)+/gi;

const FULL_CAMERA_MOVEMENT_TERMS_RE =
  /\b(?:push[- ]?in|pushes\s+in|pushing\s+in|pull[- ]?out|pulling\s+out|pull[- ]?back|pulls\s+back|pulling\s+back|dolly(?:ing)?|pans?|panning|tilts?|tilting|tracks?|tracking|zooms?|zooming|orbits?|orbiting|cranes?|craning|drifts?|drifting|jolts?|jolting|handheld|follows?(?:\s+shot)?|following)\b/i;

const DIRECT_CAMERA_ONLY_MOTION_RE =
  /\b(?:push[- ]?in|pushes\s+in|pushing\s+in|pull[- ]?out|pulling\s+out|pull[- ]?back|pulls\s+back|pulling\s+back|dolly(?:ing)?|zooms?|zooming|orbits?|orbiting|handheld|whip[- ]?pan|follow\s+shot|camera\s+(?:drift(?:s|ing)?|jolt(?:s|ing)?|follows?|following))\b/i;

const CONTEXTUAL_CAMERA_MOTION_IN_PROMPT_RE =
  /\b(?:(?:camera|lens|shot|frame)\s+(?:(?:very|slowly|gently|smoothly|subtly|gradually|slightly|steadily|laterally|sideways)\s+){0,2}(?:pans?|panning|tilts?|tilting|tracks?|tracking|cranes?|craning|drifts?|drifting|jolts?|jolting|follows?|following)|(?:slow|gentle|smooth|subtle|steady|gradual|slight|whip|swish|horizontal|vertical|lateral|sideways|overhead|handheld|sudden|sharp)\s+(?:camera\s+)?(?:pans?|panning|tilts?|tilting|tracking|crane|drift(?:s|ing)?|jolt(?:s|ing)?)|(?:panning|pan)\s+(?:left|right|across|shot)|(?:tilting|tilt)\s+(?:up|down|shot)|(?:drift|drifting)\s+(?:sideways|laterally|left|right|forward|backward|in|out|across\s+the\s+frame)|tracking\s+shot|crane\s+(?:shot|up|down))\b/i;

/**
 * Xác định cảnh 6b có chuyển động máy quay thực sự (push-in, dolly, pan, tilt, zoom, track, pull back, orbit, handheld, drift, jolt, follow...)
 * hay là cảnh tĩnh (static / locked / stationary / phủ định như "no zoom", "no pan", "no camera drift").
 * - Trên `cameraMovement`: nhận diện đầy đủ mọi thuật ngữ chuyển động máy sau khi khử cụm phủ định.
 * - Trên `motionPrompt`: bắt trực tiếp cụm đặc thù máy quay; các từ dễ trùng hành động/hiện tượng (`pan`, `tilt`, `track`, `crane`, `drift`, `jolt`)
 *   chỉ tính khi có ngữ cảnh camera/chuyển động máy đi kèm (tránh nhầm "head tilt", "holds a pan", "dust motes drift").
 */
export function hasDynamicCameraMovement(
  cameraMovement?: string,
  motionPrompt?: string
): boolean {
  const cleanCameraField = String(cameraMovement || '')
    .replace(NEGATED_CAMERA_MOVEMENT_RE, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (cleanCameraField && FULL_CAMERA_MOVEMENT_TERMS_RE.test(cleanCameraField)) {
    return true;
  }

  const cleanMotionField = String(motionPrompt || '')
    .replace(NEGATED_CAMERA_MOVEMENT_RE, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleanMotionField) return false;

  return (
    DIRECT_CAMERA_ONLY_MOTION_RE.test(cleanMotionField) ||
    CONTEXTUAL_CAMERA_MOTION_IN_PROMPT_RE.test(cleanMotionField)
  );
}

const MUSE_ACCENT_LABEL_BY_KEY: Record<Exclude<MuseVoiceAccent, 'auto'>, string> = {
  northern: 'Northern Vietnamese accent',
  southern: 'Southern Vietnamese accent',
  central: 'Central Vietnamese accent'
};

const NEGATED_REGION_EN_RE =
  /\b(?:not|no|never|without|avoid(?:ing)?)\s+(?:a\s+)?(?:northern|southern|central|north|south|hanoi|saigon|hue)\b[^,.;]*/gi;
const NEGATED_REGION_VI_RE =
  /\b(?:khong|khong\s+phai|tranh)\s+(?:giong\s+)?(?:bac|nam|trung|mien\s+bac|mien\s+nam|mien\s+trung)\b[^,.;]*/gi;

function extractSingleRegionFromSpeakingStyle(
  speakingStylePrompt?: string | null
): Exclude<MuseVoiceAccent, 'auto'> | null {
  const raw = String(speakingStylePrompt || '').trim();
  if (!raw) return null;
  const cleanedEn = raw.replace(NEGATED_REGION_EN_RE, ' ');
  const cleanedVi = normalizeLocationLookupKey(cleanedEn).replace(NEGATED_REGION_VI_RE, ' ');

  const found = new Set<Exclude<MuseVoiceAccent, 'auto'>>();
  if (
    /\b(?:northern\s+vietnamese|northern\s+accent|north\s+vietnamese|hanoi\s+accent)\b/i.test(cleanedEn) ||
    /(?:^|\s)(?:giong\s+bac|giong\s+mien\s+bac|mien\s+bac|giong\s+ha\s+noi)(?:$|\s)/i.test(cleanedVi)
  ) {
    found.add('northern');
  }
  if (
    /\b(?:southern\s+vietnamese|southern\s+accent|south\s+vietnamese|saigon\s+accent|ho\s+chi\s+minh\s+accent)\b/i.test(cleanedEn) ||
    /(?:^|\s)(?:giong\s+nam|giong\s+mien\s+nam|mien\s+nam|giong\s+sai\s+gon)(?:$|\s)/i.test(cleanedVi)
  ) {
    found.add('southern');
  }
  if (
    /\b(?:central\s+vietnamese|central\s+accent|hue\s+accent|da\s+nang\s+accent)\b/i.test(cleanedEn) ||
    /(?:^|\s)(?:giong\s+trung|giong\s+mien\s+trung|mien\s+trung|giong\s+hue)(?:$|\s)/i.test(cleanedVi)
  ) {
    found.add('central');
  }

  if (found.size !== 1) return null;
  return Array.from(found)[0];
}

export function inferAccentEnFromVoiceVi(
  voiceAccentVi?: string | null,
  voiceStyleVi?: string | null
): string {
  const candidates = [voiceAccentVi, voiceStyleVi];
  for (const cand of candidates) {
    const raw = String(cand || '').trim();
    if (!raw) continue;
    const region = extractSingleRegionFromSpeakingStyle(raw);
    if (region) return MUSE_ACCENT_LABEL_BY_KEY[region];
  }
  return '';
}

export type DialectRegionKey = Exclude<MuseVoiceAccent, 'auto'>;

const DIALECT_REGION_LABEL_VI: Record<DialectRegionKey, string> = {
  northern: 'Giọng Bắc',
  southern: 'Giọng Nam',
  central: 'Giọng Trung'
};

const DIALECT_LEXICAL_MARKERS: Record<
  DialectRegionKey,
  Array<{ label: string; pattern: RegExp }>
> = {
  northern: [
    { label: 'vâng ạ', pattern: /(?:^|[\s,.;:!?()'"“”\-/])vâng\s+ạ(?=$|[\s,.;:!?()'"“”\-/])/iu },
    { label: 'thế ạ', pattern: /(?:^|[\s,.;:!?()'"“”\-/])thế\s+ạ(?=$|[\s,.;:!?()'"“”\-/])/iu },
    { label: 'đấy ạ', pattern: /(?:^|[\s,.;:!?()'"“”\-/])đấy\s+ạ(?=$|[\s,.;:!?()'"“”\-/])/iu },
    { label: 'nhé', pattern: /(?:^|[\s,.;:!?()'"“”\-/])nhé(?=$|[\s,.;:!?()'"“”\-/])/iu },
    { label: 'chẳng', pattern: /(?:^|[\s,.;:!?()'"“”\-/])chẳng(?=$|[\s,.;:!?()'"“”\-/])/iu },
    { label: 'giời ơi', pattern: /(?:^|[\s,.;:!?()'"“”\-/])giời\s+ơi(?=$|[\s,.;:!?()'"“”\-/])/iu },
    { label: 'thầy u', pattern: /(?:^|[\s,.;:!?()'"“”\-/])thầy\s+u(?=$|[\s,.;:!?()'"“”\-/])/iu },
    { label: 'nhỉ', pattern: /(?:^|[\s,.;:!?()'"“”\-/])nhỉ(?=$|[\s,.;:!?()'"“”\-/])/iu }
  ],
  southern: [
    { label: 'tui', pattern: /(?:^|[\s,.;:!?()'"“”\-/])tui(?=$|[\s,.;:!?()'"“”\-/])/iu },
    { label: 'hổng', pattern: /(?:^|[\s,.;:!?()'"“”\-/])hổng(?=$|[\s,.;:!?()'"“”\-/])/iu },
    { label: 'vậy ha', pattern: /(?:^|[\s,.;:!?()'"“”\-/])vậy\s+ha(?=$|[\s,.;:!?()'"“”\-/])/iu },
    { label: 'nghen', pattern: /(?:^|[\s,.;:!?()'"“”\-/])nghen(?=$|[\s,.;:!?()'"“”\-/])/iu },
    { label: 'mấy bả', pattern: /(?:^|[\s,.;:!?()'"“”\-/])mấy\s+bả(?=$|[\s,.;:!?()'"“”\-/])/iu },
    { label: 'ổng', pattern: /(?:^|[\s,.;:!?()'"“”\-/])ổng(?=$|[\s,.;:!?()'"“”\-/])/iu },
    { label: 'mần', pattern: /(?:^|[\s,.;:!?()'"“”\-/])mần(?=$|[\s,.;:!?()'"“”\-/])/iu },
    { label: 'bữa nay', pattern: /(?:^|[\s,.;:!?()'"“”\-/])bữa\s+nay(?=$|[\s,.;:!?()'"“”\-/])/iu },
    { label: 'nè', pattern: /(?:^|[\s,.;:!?()'"“”\-/])nè(?=$|[\s,.;:!?()'"“”\-/])/iu }
  ],
  central: [
    { label: 'răng rứa', pattern: /(?:^|[\s,.;:!?()'"“”\-/])răng\s+rứa(?=$|[\s,.;:!?()'"“”\-/])/iu },
    { label: 'mô tê', pattern: /(?:^|[\s,.;:!?()'"“”\-/])mô\s+tê(?=$|[\s,.;:!?()'"“”\-/])/iu },
    { label: 'làm chi rứa', pattern: /(?:^|[\s,.;:!?()'"“”\-/])làm\s+chi\s+rứa(?=$|[\s,.;:!?()'"“”\-/])/iu },
    { label: 'chừ', pattern: /(?:^|[\s,.;:!?()'"“”\-/])chừ(?=$|[\s,.;:!?()'"“”\-/])/iu },
    { label: 'mi', pattern: /(?:^|[\s,.;:!?()'"“”\-/])mi(?=$|[\s,.;:!?()'"“”\-/])/iu },
    { label: 'tau', pattern: /(?:^|[\s,.;:!?()'"“”\-/])tau(?=$|[\s,.;:!?()'"“”\-/])/iu }
  ]
};

export function detectDialectRegionKey(text?: string | null): DialectRegionKey | null {
  return extractSingleRegionFromSpeakingStyle(text);
}

export function detectLexicalDialectMismatch(
  spokenLineVi?: string | null,
  lockedRegion?: DialectRegionKey | null
): { mismatchedRegion: DialectRegionKey; matchedTerms: string[] } | null {
  const line = String(spokenLineVi || '').trim();
  if (!line || !lockedRegion) return null;

  const otherRegions: DialectRegionKey[] = (['northern', 'southern', 'central'] as const).filter(
    (r) => r !== lockedRegion
  );

  let bestRegion: DialectRegionKey | null = null;
  let bestTerms: string[] = [];

  for (const region of otherRegions) {
    const matched = DIALECT_LEXICAL_MARKERS[region]
      .filter((entry) => entry.pattern.test(line))
      .map((entry) => entry.label);
    if (matched.length > bestTerms.length) {
      bestRegion = region;
      bestTerms = matched;
    }
  }

  return bestRegion && bestTerms.length > 0
    ? { mismatchedRegion: bestRegion, matchedTerms: bestTerms }
    : null;
}

export function detectDialectDriftRisksForNativeAudio(params: {
  shots: Array<{
    shotCode: string;
    speechSpec: ClipSpeechResolution | null;
    effectiveVoiceAccentEn?: string;
  }>;
  characters: ChannelCharacter[];
  museVoiceAccent?: MuseVoiceAccent;
  voiceoverSpeakingStylePrompt?: string | null;
}): string[] {
  const { shots, characters, museVoiceAccent = 'auto', voiceoverSpeakingStylePrompt } = params;
  const notes: string[] = [];
  const charByCode = new Map(characters.map((c) => [c.code.trim().toUpperCase(), c]));
  const lipsyncCounts = new Map<string, number>();
  const toneRegionsBySpeaker = new Map<
    string,
    Array<{ region: DialectRegionKey; shotCode: string }>
  >();

  for (const shot of shots) {
    const sp = shot.speechSpec;
    if (!sp || sp.speechMode !== 'on_camera_lipsync' || !sp.spokenLineVi) continue;
    const speakerCode = (sp.speakerCode || '').trim().toUpperCase();
    const charObj = speakerCode ? charByCode.get(speakerCode) : undefined;
    const charAccentEn =
      stripTrailingPeriod(sanitizeEnglishPromptSegment(charObj?.voiceAccentEn)) ||
      inferAccentEnFromVoiceVi(charObj?.voiceAccentVi, charObj?.voiceStyleVi);
    const effectiveAccentEn =
      shot.effectiveVoiceAccentEn ||
      resolveEffectiveMuseVoiceAccentEn({
        museVoiceAccent,
        characterVoiceAccentEn: charAccentEn,
        voiceoverSpeakingStylePrompt
      });
    const effectiveRegion = detectDialectRegionKey(effectiveAccentEn);

    if (speakerCode) {
      lipsyncCounts.set(speakerCode, (lipsyncCounts.get(speakerCode) || 0) + 1);
    }

    if (effectiveRegion) {
      const lexical = detectLexicalDialectMismatch(sp.spokenLineVi, effectiveRegion);
      if (lexical) {
        const quotedTerms = lexical.matchedTerms.map((t) => `'${t}'`).join(', ');
        notes.push(
          `Cảnh ${shot.shotCode} (${speakerCode || 'NV'} · ${DIALECT_REGION_LABEL_VI[effectiveRegion]}): Lời thoại có từ ngữ dễ kéo model trôi sang ${DIALECT_REGION_LABEL_VI[lexical.mismatchedRegion]} (${quotedTerms}) — cân nhắc chỉnh khẩu ngữ cho thuần vùng miền hoặc kiểm tra kỹ tại GATE 4 (dùng SỬA ${shot.shotCode}: lock ${effectiveAccentEn}).`
        );
      }
    }

    const toneRegion = detectDialectRegionKey(sp.deliveryToneEn);
    if (speakerCode && toneRegion) {
      if (effectiveRegion && toneRegion !== effectiveRegion) {
        notes.push(
          `Xung đột vùng miền (${shot.shotCode}): Nhân vật ${speakerCode} đang khóa ${DIALECT_REGION_LABEL_VI[effectiveRegion]} nhưng delivery_tone_en ghi ${DIALECT_REGION_LABEL_VI[toneRegion]} — cần rà tại GATE 4 (dùng SỬA ${shot.shotCode}).`
        );
      }
      const list = toneRegionsBySpeaker.get(speakerCode) || [];
      list.push({ region: toneRegion, shotCode: shot.shotCode });
      toneRegionsBySpeaker.set(speakerCode, list);
    }
  }

  for (const [speakerCode, entries] of toneRegionsBySpeaker.entries()) {
    const distinct = Array.from(new Set(entries.map((e) => e.region)));
    if (distinct.length >= 2) {
      const labels = distinct.map((r) => DIALECT_REGION_LABEL_VI[r]).join(' ↔ ');
      const shotList = entries.map((e) => e.shotCode).join(', ');
      notes.push(
        `Nhân vật ${speakerCode} xuất hiện 2 vùng miền khác nhau trong delivery_tone_en (${labels} ở các cảnh ${shotList}) — dùng SỬA [ID] tại GATE 4 để khóa lại 1 vùng miền duy nhất.`
      );
    }
  }

  for (const [speakerCode, count] of lipsyncCounts.entries()) {
    if (count < 2) continue;
    const charObj = charByCode.get(speakerCode);
    const charAccentEn =
      stripTrailingPeriod(sanitizeEnglishPromptSegment(charObj?.voiceAccentEn)) ||
      inferAccentEnFromVoiceVi(charObj?.voiceAccentVi, charObj?.voiceStyleVi);
    const effectiveAccentEn = resolveEffectiveMuseVoiceAccentEn({
      museVoiceAccent,
      characterVoiceAccentEn: charAccentEn,
      voiceoverSpeakingStylePrompt
    });
    if (!effectiveAccentEn) {
      notes.push(
        `Lưu ý Native Audio: Nhân vật ${speakerCode} có ${count} clip thoại nhưng chưa khóa vùng miền — hãy chọn vùng miền trong Hồ sơ nhân vật hoặc mục 'Giọng vùng miền' để tránh đổi giọng giữa các clip.`
      );
    }
  }

  return notes;
}

const HIGH_EMOTION_DELIVERY_TONE_RE =
  /\b(?:angry|panick(?:ed|ing)?|cry(?:ing)?|sob(?:bing)?|shout(?:ing)?|scream(?:ing)?|trembl(?:e|ing)|furious|desperat(?:e|ely)|plead(?:ing)?|bitter(?:ly)?|harsh(?:ly)?|sharp(?:ly)?|tense|rage|enraged|frenzied|hysterical)\b/i;

const PANICKED_OR_HESITANT_TONE_RE =
  /\b(?:panick(?:ed|ing|y)?|stammer(?:ing)?|hesitant(?:ly)?|hesitat(?:e|ing)|cornered|flustered|shocked|falter(?:ing)?|chok(?:ed|ing)|sobbing|breathless|breaking\s+down|frantic(?:ally)?)\b/i;

const TREMBLING_TONE_RE = /\btrembl(?:ing|e)\b/i;

const CONTROLLED_RESTRAINT_TONE_RE = /\b(?:composed|firm|steady|restrained|calm)\b/i;

/**
 * Nhận diện sắc thái hoảng loạn / ngập ngừng / suy sụp chỉ từ `compactTone` của từng shot.
 * Khi xét `trembling`/`tremble`, loại trừ các sắc thái giữ bình tĩnh/kiềm chế
 * (`composed`, `firm`, `steady`, `restrained`, `calm`, kể cả khi đi kèm `but`/`yet`).
 */
export function isPanickedOrHesitantDeliveryTone(compactTone?: string | null): boolean {
  const normalized = (compactTone || '').trim();
  if (!normalized) return false;
  if (PANICKED_OR_HESITANT_TONE_RE.test(normalized)) {
    return true;
  }
  return TREMBLING_TONE_RE.test(normalized) && !CONTROLLED_RESTRAINT_TONE_RE.test(normalized);
}

/**
 * Phân giải giọng vùng miền tiếng Việt hiệu lực cho Muse AI theo thứ tự ưu tiên:
 * 1) Lựa chọn tường minh trên UI (`northern`/`southern`/`central`)
 * 2) `character.voiceAccentEn` (hoặc suy diễn từ `voiceAccentVi`/`voiceStyleVi`) trong Character Bible
 * 3) Vùng miền DUY NHẤT trích từ `6b.platform.voiceover.speaking_style_prompt`
 */
export function resolveEffectiveMuseVoiceAccentEn(params: {
  museVoiceAccent?: MuseVoiceAccent;
  characterVoiceAccentEn?: string | null;
  voiceoverSpeakingStylePrompt?: string | null;
}): string {
  const { museVoiceAccent = 'auto', characterVoiceAccentEn, voiceoverSpeakingStylePrompt } = params;
  if (museVoiceAccent && museVoiceAccent !== 'auto') {
    return MUSE_ACCENT_LABEL_BY_KEY[museVoiceAccent];
  }

  const charAccent = stripTrailingPeriod(sanitizeEnglishPromptSegment(characterVoiceAccentEn));
  if (charAccent) {
    const lower = charAccent.toLowerCase();
    if (lower === 'northern') return MUSE_ACCENT_LABEL_BY_KEY.northern;
    if (lower === 'southern') return MUSE_ACCENT_LABEL_BY_KEY.southern;
    if (lower === 'central') return MUSE_ACCENT_LABEL_BY_KEY.central;
    return charAccent;
  }

  const singleFromVoiceover = extractSingleRegionFromSpeakingStyle(voiceoverSpeakingStylePrompt);
  if (singleFromVoiceover) {
    return MUSE_ACCENT_LABEL_BY_KEY[singleFromVoiceover];
  }
  return '';
}

const DUPLICATE_ACCENT_IN_TONE_RE =
  /\b(?:consistent\s+)?(?:(?:northern|southern|central|north|south|hanoi|saigon|hue|da\s+nang)\s+vietnamese\s+accent|(?:northern|southern|central|hanoi|saigon|hue|vietnamese)\s+accent|(?:northern|southern|central)\s+vietnamese)\b/gi;

/**
 * Loại bỏ các cụm vùng miền tiếng Việt trùng lặp đã viết sẵn trong `delivery_tone_en`
 * trước khi bọc vào câu khóa giọng vùng miền Muse AI.
 */
export function stripDuplicateAccentFromToneEn(rawTone?: string | null): string {
  const cleaned = String(rawTone || '')
    .replace(DUPLICATE_ACCENT_IN_TONE_RE, ' ')
    .replace(/\b(?:with|in)\s*(?=,|;|$)/gi, ' ')
    .replace(/\s*,\s*(?:,\s*)+/g, ', ')
    .replace(/\s+([,;:])/g, '$1')
    .replace(/([,;:])(?=\S)/g, '$1 ')
    .replace(/^[\s,;:-]+|[\s,;:-]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return stripTrailingPeriod(cleaned);
}

const INCIDENTAL_EXTERIOR_VIEW_RE =
  /\b(?:open\s+doorway\s+leading\s+to\s+(?:the\s+)?(?:yard|front\s+yard|backyard|courtyard|garden|street|alley|patio|porch|veranda|outside)|doorway\s+(?:leading|opening)\s+(?:out\s+)?to\s+(?:the\s+)?(?:yard|front\s+yard|backyard|courtyard|garden|street|alley|outside)|window\s+(?:overlooking|facing|showing|with\s+(?:a\s+)?view\s+of)\s+(?:the\s+)?(?:yard|front\s+yard|backyard|courtyard|garden|street|alley|park|trees|road|outside)|(?:glimpse|view)\s+of\s+(?:the\s+)?(?:yard|front\s+yard|backyard|courtyard|garden|street|alley|park|outside)|through\s+(?:the\s+)?(?:open\s+)?(?:window|doorway|door|glass)|outside\s+(?:the\s+)?(?:window|doorway|door))\b/gi;

const NEGATED_AUDIO_WEATHER_RE =
  /\b(?:no|without|zero|never|not)\s+(?:falling\s+water|rain(?:\s+sound)?|rainstorm|birdsong|birds?(?:\s+chirping)?|background\s+music|live\s+music|music|splashing|pouring)\b/gi;

const INTENTIONAL_WEATHER_OR_MUSIC_AUDIO_RE =
  /\b(?:raining|rainstorm|heavy\s+rain|pouring\s+rain|under\s+the\s+rain|raindrops\s+falling|birdsong|birds?\s+chirping|birds?\s+singing|live\s+music|band\s+playing|loud\s+music|street\s+traffic\s+roaring|thunderstorm)\b/i;

const PRIMARY_INDOOR_RE =
  /\b(?:living\s+room|dining\s+room|bedroom|kitchen|bathroom|hallway|corridor|office|study|classroom|hospital\s+room|ward|clinic|restaurant\s+interior|cafe\s+interior|shop\s+interior|altar\s+room|ancestral\s+altar|interior|indoor|indoors|inside\s+(?:the\s+)?(?:house|home|room|apartment|flat|shop|cafe|office|hall|villa)|dry\s+ceiling|tiled\s+floor|wooden\s+wall)\b/i;
const PRIMARY_INDOOR_VI_RE =
  /(?:^|\s)(?:phong\s+khach|phong\s+ngu|nha\s+bep|trong\s+nha|noi\s+that|ban\s+tho|phong\s+an|van\s+phong|benh\s+vien|cua\s+hang|quan\s+an)(?:$|\s)/i;

const PRIMARY_OUTDOOR_RE =
  /\b(?:outdoor|outdoors|exterior|open\s+air|street|sidewalk|alleyway|alley|courtyard|front\s+yard|backyard|back\s+yard|garden|park|forest|woods|beach|riverside|riverbank|field|farm|market\s+street|parking\s+lot|rooftop|balcony|porch|veranda|highway|countryside\s+road)\b/i;
const PRIMARY_OUTDOOR_VI_RE =
  /(?:^|\s)(?:ngoai\s+troi|san\s+truoc|san\s+sau|con\s+pho|ngo\s+nho|vuon|cong\s+vien|cho\s+ngoai\s+troi|bo\s+song|bai\s+bien|duong\s+pho)(?:$|\s)/i;

/**
 * Xác định cảnh có nằm trong không gian nội thất tĩnh để khóa Indoor Room Tone cho Muse AI hay không.
 * Ưu tiên phân loại bối cảnh chính (`LOC_xx`) trước, bỏ qua các cụm phụ nhìn/dẫn ra ngoài
 * ("open doorway leading to the yard", "window overlooking the street"...).
 */
export function isIndoorQuietEnvironment(params: {
  location?: Pick<SceneBibleEntry, 'id' | 'nameVi' | 'settingDnaEn' | 'lightingTimeEn' | 'keyPropsEn'> | null;
  frameBasePromptEn?: string | null;
  motionPromptEn?: string | null;
}): boolean {
  const { location, frameBasePromptEn, motionPromptEn } = params;
  const allIntentText = [
    location?.settingDnaEn,
    location?.lightingTimeEn,
    frameBasePromptEn,
    motionPromptEn
  ]
    .filter(Boolean)
    .join('. ')
    .replace(NEGATED_AUDIO_WEATHER_RE, ' ');

  if (INTENTIONAL_WEATHER_OR_MUSIC_AUDIO_RE.test(allIntentText)) {
    return false;
  }

  const primaryLocEn = [location?.settingDnaEn, location?.lightingTimeEn]
    .filter(Boolean)
    .join('. ')
    .replace(INCIDENTAL_EXTERIOR_VIEW_RE, ' ');
  const primaryLocVi = normalizeLocationLookupKey(location?.nameVi || '');

  if (primaryLocEn.trim() || primaryLocVi) {
    const locIsIndoor =
      PRIMARY_INDOOR_RE.test(primaryLocEn) || PRIMARY_INDOOR_VI_RE.test(primaryLocVi);
    const locIsOutdoor =
      PRIMARY_OUTDOOR_RE.test(primaryLocEn) || PRIMARY_OUTDOOR_VI_RE.test(primaryLocVi);

    if (locIsIndoor) return true;
    if (locIsOutdoor) return false;
  }

  const fallbackText = [frameBasePromptEn, motionPromptEn]
    .filter(Boolean)
    .join('. ')
    .replace(INCIDENTAL_EXTERIOR_VIEW_RE, ' ');
  const fallbackIndoor = PRIMARY_INDOOR_RE.test(fallbackText);
  const fallbackOutdoor = PRIMARY_OUTDOOR_RE.test(fallbackText);
  return fallbackIndoor && !fallbackOutdoor;
}

const WET_STATE_FOR_GUARD_RE =
  /\b(?:wet\s+(?:hair|clothes|clothing|shirt|blouse|polo|dress|fabric|cotton|shoulders?|face|skin|t-shirt|tee|strands)|soaked|drenched|dripping\s+wet|water-soaked|damp\s+(?:clothes|clothing|shirt|blouse|polo|dress|fabric|cotton|hair))\b/i;
const ACTIVE_SPLASH_OR_RAIN_RE =
  /\b(?:splashing|splashes|pouring|pours|dumping|dumps|throwing\s+water|hurling\s+water|raining|rainstorm|heavy\s+rain|shower|under\s+the\s+rain|leaking\s+ceiling|water\s+falling\s+from\s+ceiling)\b/i;

/**
 * Kích hoạt chốt Static Wetness ("Already wet indoors under a dry ceiling, no falling water or rain.")
 * khi bối cảnh chính là trong nhà, nhân vật đang ở trạng thái đã ướt sẵn, và KHÔNG có hành động tạt/đổ/mưa rơi chủ đích.
 */
export function needsStaticIndoorWetnessGuard(params: {
  isIndoor: boolean;
  text: string;
}): boolean {
  if (!params.isIndoor) return false;
  const raw = String(params.text || '').trim();
  if (!raw) return false;
  if (/already\s+wet\s+indoors\s+under\s+a\s+dry\s+ceiling/i.test(raw)) return false;

  const cleaned = raw
    .replace(NEGATED_AUDIO_WEATHER_RE, ' ')
    .replace(/\b(?:not|no|without)\s+(?:wet|soaked|drenched)\b/gi, ' ');

  if (!WET_STATE_FOR_GUARD_RE.test(cleaned)) return false;
  if (ACTIVE_SPLASH_OR_RAIN_RE.test(cleaned)) return false;
  return true;
}

/**
 * Bảo vệ dấu ba chấm (`...`) bên trong lời thoại trích dẫn `"..."` khi chuẩn hóa dấu hai chấm thừa (`..` -> `.`) lúc ghép prompt.
 */
function normalizeJoinedPeriodsPreservingQuotedEllipsis(text: string): string {
  const savedQuotes: string[] = [];
  const protectedText = String(text || '').replace(/"[^"]*"/g, (quoted) => {
    const token = `__QUOTED_SPEECH_${savedQuotes.length}__`;
    savedQuotes.push(quoted);
    return token;
  });
  const collapsed = protectedText
    .replace(/\.{2,}/g, '.')
    .replace(/\.\s*\./g, '.')
    .trim();
  return collapsed.replace(/__QUOTED_SPEECH_(\d+)__/g, (_m, idxStr) => {
    const idx = Number.parseInt(idxStr, 10);
    return savedQuotes[idx] ?? '';
  });
}

/**
 * Sinh hồ sơ **Voice DNA** gọn cho từng nhân vật `CHAR_xx` trong chế độ Muse AI Native Audio:
 * chỉ xuất tuổi, giới tính và chất giọng/âm sắc (KHÔNG lặp lại tên vùng miền vì câu `Single speaker ...`
 * ngay trước đó đã khóa vùng miền).
 */
export function buildCharacterVoiceDnaEn(
  character?: Pick<
    ChannelCharacter,
    'name' | 'roleVi' | 'visualDnaEn' | 'visualDnaVi' | 'voiceStyleVi'
  > | null
): string {
  if (!character) return '';

  const dnaEn = String(character.visualDnaEn || '');
  const ageGenderMatch = dnaEn.match(
    /\b(\d{2})\s*-?\s*year-?old(?:\s+vietnamese)?\s+(woman|man|girl|boy|female|male|lady|gentleman|elderly\s+woman|elderly\s+man)\b/i
  );

  let ageGenderLabel = '';
  let inferredFemale = false;
  let inferredAge = 32;

  if (ageGenderMatch) {
    inferredAge = Number.parseInt(ageGenderMatch[1], 10);
    const rawGender = ageGenderMatch[2].toLowerCase();
    inferredFemale = /(?:woman|girl|female|lady)/i.test(rawGender);
    const cleanGender = inferredFemale
      ? inferredAge < 18
        ? 'girl'
        : 'woman'
      : inferredAge < 18
        ? 'boy'
        : 'man';
    ageGenderLabel = `${inferredAge}-year-old ${cleanGender}`;
  } else {
    const combinedNorm = normalizeLocationLookupKey(
      `${character.name || ''} ${character.roleVi || ''} ${character.visualDnaVi || ''} ${dnaEn}`
    );
    inferredFemale =
      /\b(?:woman|female|mother|daughter|wife|girl|lady|me|co|ba|chi|dau|vo|nu)\b/i.test(
        combinedNorm
      ) && !/\b(?:man|male|father|son|husband|boy|ong|bo|cha|chong|nam)\b/i.test(combinedNorm);
    const ageViMatch = `${character.visualDnaVi || ''}`.match(/\b(\d{2})\s*tuổi\b/i);
    const isOlder =
      /\b(?:elderly|older|senior|50s|60s|70s|me chong|bo chong|ong|ba)\b/i.test(combinedNorm);
    if (ageViMatch) {
      inferredAge = Number.parseInt(ageViMatch[1], 10);
      ageGenderLabel = `${inferredAge}-year-old ${inferredFemale ? 'woman' : 'man'}`;
    } else if (isOlder) {
      inferredAge = 58;
      ageGenderLabel = inferredFemale ? '58-year-old woman' : '58-year-old man';
    } else {
      ageGenderLabel = inferredFemale ? 'adult woman' : 'adult man';
    }
  }

  const rawVoiceStyle = String(character.voiceStyleVi || '').trim();
  const normStyle = normalizeLocationLookupKey(rawVoiceStyle);
  const styleTraits: string[] = [];

  if (/\b(?:tram|low|deep)\b/i.test(normStyle)) styleTraits.push('low-pitched');
  if (/\b(?:khan|raspy|hoarse)\b/i.test(normStyle)) styleTraits.push('slightly raspy');
  if (/\b(?:danh|gat|sac|stern|sharp|firm|cung)\b/i.test(normStyle)) styleTraits.push('firm stern');
  if (/\b(?:am|warm)\b/i.test(normStyle)) styleTraits.push('warm');
  if (/\b(?:nhe|diu|soft|gentle)\b/i.test(normStyle)) styleTraits.push('gentle');
  if (/\b(?:run|nghen|trembling|restrained)\b/i.test(normStyle)) styleTraits.push('restrained');
  if (/\b(?:trong|sang|clear|crisp|bright)\b/i.test(normStyle)) styleTraits.push('clear');
  if (/\b(?:diem tinh|cham|steady|calm)\b/i.test(normStyle)) styleTraits.push('steady');

  let timbreLabel = '';
  if (styleTraits.length > 0) {
    timbreLabel = `${Array.from(new Set(styleTraits)).slice(0, 3).join(' ')} voice`;
  } else {
    const combinedRoleNorm = normalizeLocationLookupKey(
      `${rawVoiceStyle} ${character.name || ''} ${character.roleVi || ''} ${character.visualDnaVi || ''} ${dnaEn}`
    );
    const isCoolCrispArrogant =
      /\b(?:ngao man|nhech mep|khinh khinh|khinh bi|trich thuong|mia mai|hong hach|coi thuong|cao ngao|kieu ngao|arrogant|smug|condescending|scornful|mocking)\b/i.test(
        combinedRoleNorm
      );
    const isBrightSharpDemeanor =
      /\b(?:tro tren|la loi|dong dua|uon eo|nung niu|gia tao|thao tung|khieu khich|sac sao|danh da|seductive|flirtatious|brazen|manipulative|coquettish|sharp-eyed)\b/i.test(
        combinedRoleNorm
      );
    const isFirmSternRole =
      /\b(?:nghiem khac|cay nghiet|day nghien|gia truong|chua ngoa|stern|harsh|strict)\b/i.test(
        combinedRoleNorm
      );
    const isSoftMeekRole =
      /\b(?:cam chiu|nhan nhin|uat uc|ton thuong|nhut nhat|yeu duoi|khoc loc|meek|submissive|vulnerable|sorrowful)\b/i.test(
        combinedRoleNorm
      );
    const isGenericMistressRole = /\b(?:tieu tam|bo nhi|nhan tinh)\b/i.test(combinedRoleNorm);

    const hasVnDiacritics =
      /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(
        rawVoiceStyle
      );
    const asciiStyle =
      !hasVnDiacritics &&
      !isCoolCrispArrogant &&
      !isBrightSharpDemeanor &&
      !isFirmSternRole &&
      !isSoftMeekRole &&
      !isGenericMistressRole
        ? stripDuplicateAccentFromToneEn(sanitizeEnglishPromptSegment(rawVoiceStyle))
        : '';

    if (asciiStyle && asciiStyle.split(/\s+/).length >= 2) {
      timbreLabel = asciiStyle;
    } else if (isCoolCrispArrogant) {
      timbreLabel = inferredFemale ? 'cool crisp mid-low voice' : 'smooth crisp mid-low voice';
    } else if (isBrightSharpDemeanor) {
      timbreLabel = inferredFemale
        ? inferredAge < 45
          ? 'bright sharp mid-high voice'
          : 'sharp resonant mid-range voice'
        : 'smooth agile mid-range voice';
    } else if (isFirmSternRole) {
      timbreLabel = inferredFemale ? 'firm mature mid-low voice' : 'firm deep resonant voice';
    } else if (isSoftMeekRole) {
      timbreLabel = 'soft gentle mid-range voice';
    } else if (isGenericMistressRole) {
      timbreLabel = inferredFemale
        ? inferredAge < 45
          ? 'bright sharp mid-high voice'
          : 'sharp resonant mid-range voice'
        : 'smooth agile mid-range voice';
    } else if (inferredFemale) {
      timbreLabel = inferredAge >= 50 ? 'firm mature mid-low voice' : 'clear warm natural voice';
    } else {
      timbreLabel = inferredAge >= 50 ? 'steady deep mature voice' : 'calm mid-range natural voice';
    }
  }

  return `${ageGenderLabel}, ${timbreLabel}`;
}

const SILENT_ACTING_ADVERB_MAP: Record<string, string> = {
  calmly: 'calm',
  firmly: 'firm',
  softly: 'soft',
  sharply: 'sharp',
  quietly: 'quiet',
  angrily: 'tense',
  gently: 'gentle',
  steadily: 'steady',
  dismissively: 'dismissive',
  coldly: 'cold',
  bitterly: 'bitter',
  sorrowfully: 'sorrowful',
  impatiently: 'impatient',
  sternly: 'stern',
  desperately: 'desperate',
  defensively: 'defensive',
  nervously: 'nervous',
  hesitantly: 'hesitant',
  tensely: 'tense',
  warmly: 'warm',
  sadly: 'sad',
  harshly: 'harsh',
  fiercely: 'fierce',
  proudly: 'proud',
  mockingly: 'mocking',
  scornfully: 'scornful',
  earnestly: 'earnest',
  resolutely: 'resolute',
  reproachfully: 'reproachful',
  anxiously: 'anxious',
  slowly: 'deliberate'
};

const NON_ACTING_ADVERBS = new Set([
  'only',
  'just',
  'actually',
  'barely',
  'nearly',
  'already',
  'really',
  'promptly',
  'slightly',
  'suddenly',
  'finally'
]);

function mapSpeakingAdverbToAdjective(adverb?: string): string {
  const lower = String(adverb || '').trim().toLowerCase();
  if (!lower || NON_ACTING_ADVERBS.has(lower)) return '';
  if (SILENT_ACTING_ADVERB_MAP[lower]) return SILENT_ACTING_ADVERB_MAP[lower];
  return 'restrained';
}

/**
 * Biến đổi các động từ/cụm phát ngôn trong `motion_prompt_en` thành diễn xuất không thoại tự nhiên,
 * áp dụng cho cả **Silent Render** (`mouths closed`) và **External Lip-Sync** (giữ môi thả lỏng không mấp máy sớm).
 */
export function sanitizeSpeakingVerbsForSilentRender(
  actionEn: string,
  _options?: { mode?: 'silent_render' | 'external_dubbing' }
): string {
  const raw = String(actionEn || '').trim();
  if (!raw) return '';

  let out = raw
    // 1. Dọn cụm chuyển cảnh thoại cũ & cụm unobstructed lips dư thừa trong action
    .replace(/,?\s*\b(?:after|before)\s+(?:finishing\s+)?(?:his|her|their|the)\s+(?:final\s+|last\s+)?lines?\b/gi, '')
    .replace(/,?\s*\bbetween\s+(?:dialogue\s+)?lines\b/gi, '')
    .replace(/,?\s*(?:with\s+)?(?:clear\s+)?unobstructed\s+lips\b[^,.;]*/gi, '')
    .replace(/,?\s*(?:keeping\s+)?(?:face\s+and\s+)?mouth\s+(?:area\s+)?unobstructed\b[^,.;]*/gi, '')
    // 2. Xử lý cụm "while speaking / while pleading / while arguing ..."
    .replace(
      /,?\s*\bwhile\s+pleading\b(?:\s+([a-z]+ly))?/gi,
      (_m, adv?: string) => {
        const adj = mapSpeakingAdverbToAdjective(adv);
        return adj ? ` in ${adj}, silent earnest tension` : ' in silent earnest tension';
      }
    )
    .replace(
      /,?\s*\bwhile\s+(?:speaking|talking|arguing|shouting|yelling|explaining|scolding)\b(?:\s+[a-z]+ly)?[^,.;]*/gi,
      ' with focused non-verbal intensity'
    )
    // 3. Xử lý "argues back <adverb>", "shouts <adverb>", "pleads <adverb>"
    .replace(
      /\b(argues?|arguing)\s+back(?:\s+([a-z]+ly))?\b/gi,
      (_m, verb: string, adv?: string) => {
        const isGerund = verb.toLowerCase().endsWith('ing');
        const head = isGerund ? 'reacting' : 'reacts';
        const adj = mapSpeakingAdverbToAdjective(adv);
        return adj
          ? `${head} with ${adj}, tense silent posture`
          : `${head} with tense silent posture`;
      }
    )
    .replace(
      /\b(shouts?|shouting|yells?|yelling|scolds?|scolding)(?:\s+([a-z]+ly))?\b/gi,
      (_m, verb: string, adv?: string) => {
        const isGerund = verb.toLowerCase().endsWith('ing');
        const head = isGerund ? 'reacting' : 'reacts';
        const adj = mapSpeakingAdverbToAdjective(adv);
        return adj && adj !== 'sharp'
          ? `${head} with sharp, ${adj} silent tension`
          : `${head} with sharp silent tension`;
      }
    )
    .replace(
      /\b(pleads?|pleading)(?:\s+([a-z]+ly))?\b/gi,
      (_m, verb: string) => {
        const isGerund = verb.toLowerCase().endsWith('ing');
        return isGerund
          ? 'looking earnestly in silent tension'
          : 'looks earnestly in silent tension';
      }
    )
    // 4. Xử lý "speaks to CHAR_xx"
    .replace(
      /\b(?:speaks?|speaking|talks?|talking|says?|tells?|asks?|explains?|whispers?)\s+to\s+(CHAR_\d+)\b/gi,
      'looks intently at $1 in silence'
    )
    // 5. Xử lý "speaks/speaking + <adverb>" tự nhiên (không dùng gaze để tránh lặp "gazes ... gaze" hay "gaze sharply")
    .replace(
      /\b(speaks?|speaking|talks?|talking|says?|answers?|replies?|responds?)\s+([a-z]+ly)\b/gi,
      (full, verb: string, adv: string, offset: number, source: string) => {
        const adj = mapSpeakingAdverbToAdjective(adv);
        if (!adj) {
          return `${verb} ${adv}`;
        }
        const before = source.slice(0, offset);
        const alreadyHasExpression = /\bexpression\b/i.test(before);
        const noun = alreadyHasExpression ? 'demeanor' : 'expression';
        const isGerund = verb.toLowerCase().endsWith('ing');
        return isGerund
          ? `reacting with a ${adj}, silent ${noun}`
          : `holds a ${adj}, silent ${noun}`;
      }
    )
    // 6. Động từ nói đơn lẻ còn sót
    .replace(/\b(speaks?|speaking|talks?|talking|explains?|explaining|asks?|asking)\b/gi, (_m, verb: string) => {
      const isGerund = verb.toLowerCase().endsWith('ing');
      return isGerund ? 'reacting non-verbally' : 'holds a quiet, silent expression';
    });

  // Dọn khoảng trắng và dấu câu dư sau khi cắt cụm thừa
  out = out
    .replace(/\bnon-verbally\s+([a-z]+ly)\b/gi, (_m, adv: string) => {
      const adj = mapSpeakingAdverbToAdjective(adv);
      return adj ? `with ${adj} non-verbal restraint` : 'non-verbally';
    })
    .replace(/\s+([,.;])/g, '$1')
    .replace(/(?:,\s*){2,}/g, ', ')
    .replace(/\b(?:and|with)\s*(?=[,.;]|$)/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,;\s]+|[,;\s]+$/g, '')
    .trim();

  return out;
}

/**
 * Làm mượt các cụm động từ nói xen ngang phần mở đầu hành động ở nhánh **Muse AI · Native Audio**
 * (`veo3_native_lipsync` khi shot có `on_camera_lipsync`) bằng các cụm diễn xuất ngắn 2–4 từ,
 * bảo toàn tâm lý/biểu cảm nhân vật và tuyệt đối KHÔNG chèn từ khóa câm lặng (`silent`/`non-verbally`)
 * để không mâu thuẫn với câu khóa thoại chính ở phía sau.
 */
export function sanitizeSpeakingVerbsForNativeAudioAction(actionEn: string): string {
  const raw = String(actionEn || '').trim();
  if (!raw) return '';

  let out = raw
    // 1. Dọn cụm chuyển cảnh thoại cũ & cụm unobstructed lips dư thừa trong action mở đầu
    .replace(/,?\s*\b(?:after|before)\s+(?:finishing\s+)?(?:his|her|their|the)\s+(?:final\s+|last\s+)?lines?\b/gi, '')
    .replace(/,?\s*\bbetween\s+(?:dialogue\s+)?lines\b/gi, '')
    .replace(/,?\s*(?:with\s+)?(?:clear\s+)?unobstructed\s+lips\b[^,.;]*/gi, '')
    .replace(/,?\s*(?:keeping\s+)?(?:face\s+and\s+)?mouth\s+(?:area\s+)?unobstructed\b[^,.;]*/gi, '')
    // 2. Xử lý cụm "while pleading ..." và "while speaking / arguing / shouting ..." bằng cụm ngắn gọn
    .replace(
      /,?\s*\bwhile\s+pleading\b(?:\s+([a-z]+ly))?/gi,
      (_m, adv?: string) => {
        const adj = mapSpeakingAdverbToAdjective(adv);
        return adj ? ` with ${adj} urgency` : ' with earnest urgency';
      }
    )
    .replace(
      /,?\s*\bwhile\s+(?:speaking|talking|arguing|shouting|yelling|explaining|scolding)\b(?:\s+to\s+(CHAR_\d+))?(?:\s+([a-z]+ly))?/gi,
      (_m, targetChar?: string, adv?: string) => {
        if (targetChar) {
          return ` looking intently at ${targetChar}`;
        }
        const adj = mapSpeakingAdverbToAdjective(adv);
        return adj ? ` with ${adj} intensity` : ' with tense focus';
      }
    )
    // 3. Xử lý "argues back <adverb>", "shouts <adverb>", "pleads <adverb>" không chèn "silent"
    .replace(
      /\b(argues?|arguing)\s+back(?:\s+([a-z]+ly))?\b/gi,
      (_m, verb: string, adv?: string) => {
        const isGerund = verb.toLowerCase().endsWith('ing');
        const head = isGerund ? 'reacting' : 'reacts';
        const adj = mapSpeakingAdverbToAdjective(adv);
        return adj ? `${head} with ${adj} tension` : `${head} with tense posture`;
      }
    )
    .replace(
      /\b(shouts?|shouting|yells?|yelling|scolds?|scolding)(?:\s+([a-z]+ly))?\b/gi,
      (_m, verb: string, adv?: string) => {
        const isGerund = verb.toLowerCase().endsWith('ing');
        const head = isGerund ? 'reacting' : 'reacts';
        const adj = mapSpeakingAdverbToAdjective(adv);
        return adj && adj !== 'sharp'
          ? `${head} with ${adj} intensity`
          : `${head} with sharp tension`;
      }
    )
    .replace(
      /\b(pleads?|pleading)(?:\s+([a-z]+ly))?\b/gi,
      (_m, verb: string, adv?: string) => {
        const isGerund = verb.toLowerCase().endsWith('ing');
        const head = isGerund ? 'looking' : 'looks';
        const adj = mapSpeakingAdverbToAdjective(adv);
        return adj ? `${head} with ${adj} urgency` : `${head} with earnest urgency`;
      }
    )
    // 4. Xử lý "speaks to CHAR_xx"
    .replace(
      /\b(?:speaks?|speaking|talks?|talking|says?|tells?|asks?|explains?|whispers?)\s+to\s+(CHAR_\d+)\b/gi,
      'looks intently at $1'
    )
    // 5. Xử lý "speaks/speaking + <adverb>" (VD "speaking dismissively", "speaks sharply")
    .replace(
      /\b(speaks?|speaking|talks?|talking|says?|answers?|replies?|responds?)\s+([a-z]+ly)\b/gi,
      (_full, verb: string, adv: string, offset: number, source: string) => {
        const isGerund = verb.toLowerCase().endsWith('ing');
        const adj = mapSpeakingAdverbToAdjective(adv);
        if (!adj) {
          return isGerund ? 'reacting intently' : 'holds a focused look';
        }
        const before = source.slice(0, offset);
        const alreadyHasExpression = /\bexpression\b/i.test(before);
        const noun = alreadyHasExpression ? 'demeanor' : 'expression';
        const article = /^[aeiou]/i.test(adj) ? 'an' : 'a';
        return isGerund
          ? `reacting with ${article} ${adj} ${noun}`
          : `holds ${article} ${adj} ${noun}`;
      }
    )
    // 6. Động từ nói đơn lẻ còn sót
    .replace(
      /\b(speaks?|speaking|talks?|talking|explains?|explaining|asks?|asking)\b/gi,
      (_m, verb: string) => {
        const isGerund = verb.toLowerCase().endsWith('ing');
        return isGerund ? 'reacting intently' : 'holds a focused look';
      }
    );

  // Dọn khoảng trắng và dấu câu dư sau khi làm mượt
  out = out
    .replace(/(\bwith\s+[^,.;]+?)\s+with\s+/gi, '$1 and ')
    .replace(/\s+([,.;])/g, '$1')
    .replace(/(?:,\s*){2,}/g, ', ')
    .replace(/\b(?:and|with)\s*(?=[,.;]|$)/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,;\s]+|[,;\s]+$/g, '')
    .trim();

  return out;
}

export function buildSyncedMotionPromptEn(params: {
  frame: CleanSceneFrame;
  matchedCharacters: ChannelCharacter[];
  allCharacters?: ChannelCharacter[];
  scriptDialogueLines?: ScriptDialogueLineEntry[];
  shotIndexInScene?: number;
  matchedLocation: SceneBibleEntry | null;
  styleLock?: ChannelStyleLock | null;
  continuityNote?: string;
  cameraMovement?: string;
  audioMode?: MotionAudioExportMode;
  exportFormat?: MultiPlatformExportFormat;
  museVoiceAccent?: MuseVoiceAccent;
  voiceoverSpeakingStylePrompt?: string | null;
  speechOverride?: ClipSpeechOverride | null;
  contentLanguage?: string | null;
  contentGenre?: string | null;
}): string {
  const {
    frame,
    matchedCharacters,
    allCharacters,
    scriptDialogueLines = [],
    shotIndexInScene,
    matchedLocation,
    styleLock,
    continuityNote,
    cameraMovement,
    audioMode = 'veo3_native_lipsync',
    exportFormat = 'google_flow',
    museVoiceAccent = 'auto',
    voiceoverSpeakingStylePrompt = null,
    speechOverride = null,
    contentLanguage,
    contentGenre
  } = params;

  // Chỉ sinh Motion Prompt khi khung hình thực sự có dữ liệu chuyển động từ Bước 6b (Video & Audio).
  // Ở Bước 6a (Tạo ảnh) khi chưa chạy Bước 6b, tuyệt đối không tự bịa Motion Prompt từ prompt ảnh.
  if (!frame.videoPrompt) return '';
  const effectiveCameraMovement = cameraMovement ?? frame.videoPrompt?.cameraMovement ?? '';
  const rawMotionBase = (frame.videoPrompt.motionPromptEn || frame.videoPrompt.cleanMotionPrompt || '')
    .replace(/Clean visual motion only:[\s\S]*$/i, '')
    .trim();
  const knownNamePool = [...matchedCharacters, ...(allCharacters || [])];
  const existingMotion = stripTrailingPeriod(
    sanitizeEnglishPromptSegment(transliterateCharacterNamesToAscii(rawMotionBase, knownNamePool))
  );
  if (!existingMotion) return '';

  const speech = resolveEffectiveClipSpeech({
    frame,
    matchedCharacters,
    allCharacters,
    scriptDialogueLines,
    shotIndexInScene,
    speechOverride,
    contentLanguage,
    contentGenre
  });

  // Đảm bảo nhân vật nói trên hình luôn được khóa ngoại hình trong Motion Prompt (không bị bỏ sót khỏi Keep CHAR_XX locked)
  const effectiveMotionChars: ChannelCharacter[] = [...matchedCharacters];
  let speakerCharObj: ChannelCharacter | null = null;
  if (speech?.speechMode === 'on_camera_lipsync' && speech.speakerCode) {
    speakerCharObj =
      effectiveMotionChars.find(
        (c) => c.code.trim().toUpperCase() === speech.speakerCode
      ) ||
      (allCharacters && allCharacters.length > 0
        ? resolveCharacterFromPool(speech.speakerCode, allCharacters)
        : null);
    if (
      speakerCharObj &&
      !effectiveMotionChars.some(
        (c) => c.code.trim().toUpperCase() === speakerCharObj!.code.trim().toUpperCase()
      )
    ) {
      effectiveMotionChars.push(speakerCharObj);
    }
  }

  const rawSpeakerAccentEn = stripTrailingPeriod(
    sanitizeEnglishPromptSegment(speakerCharObj?.voiceAccentEn)
  );
  const speakerAccentEn =
    rawSpeakerAccentEn ||
    inferAccentEnFromVoiceVi(speakerCharObj?.voiceAccentVi, speakerCharObj?.voiceStyleVi);
  const styleInfo = buildMasterStyleLockBlockEn(styleLock);
  const cleanCont = stripTrailingPeriod(
    sanitizeEnglishPromptSegment(transliterateCharacterNamesToAscii(continuityNote, knownNamePool))
  );

  // Chế độ Muse AI Video Motion Prompt chuẩn gọn:
  // 1 hành động đơn giản + 1 cảm xúc, Anti-Drift Tripod Lock, khóa giọng vùng miền + Indoor Room Tone + Static Wetness.
  if (exportFormat === 'muse_ai') {
    const baseSafeAction = stripTrailingPeriod(
      existingMotion
        .replace(
          /\b(?:cut\s+to\s+close[- ]?up|switch(?:es|ing)?\s+to\s+close[- ]?up|extreme\s+close[- ]?up)\b/gi,
          'steady framing'
        )
        .replace(/\s{2,}/g, ' ')
    );
    const isMuseNativeOnCameraSpeech =
      audioMode === 'veo3_native_lipsync' &&
      speech?.speechMode === 'on_camera_lipsync' &&
      Boolean(enforceSingleSpeakerLine(speech.spokenLineVi));
    const safeAction =
      audioMode === 'silent_render' || audioMode === 'external_dubbing'
        ? stripTrailingPeriod(
            sanitizeSpeakingVerbsForSilentRender(baseSafeAction, { mode: audioMode })
          )
        : isMuseNativeOnCameraSpeech
          ? stripTrailingPeriod(sanitizeSpeakingVerbsForNativeAudioAction(baseSafeAction))
          : baseSafeAction;
    const compactAction = truncateToWordRange(safeAction, 45, { preferSentenceBoundary: true });
    const charCodes = effectiveMotionChars.map((c) => c.code).join(', ');
    const hasMultipleCharacters =
      Math.max(
        effectiveMotionChars.length,
        frame.charactersPresent?.length || 0,
        frame.videoPrompt?.charactersPresent?.length || 0
      ) > 1;
    const isDynamicCamera = hasDynamicCameraMovement(effectiveCameraMovement, safeAction);
    const lockClause = isDynamicCamera
      ? charCodes
        ? `Start from the exact Start Frame framing, keeping left-to-right blocking and ${charCodes} appearance consistent throughout the camera movement.`
        : 'Start from the exact Start Frame framing, keeping left-to-right blocking consistent throughout the camera movement.'
      : charCodes
        ? `Locked tripod camera with zero unintended zoom or push-in; hold exact Start Frame shot size, left-to-right blocking, and ${charCodes} appearance steadily.`
        : 'Locked tripod camera with zero unintended zoom or push-in; hold exact Start Frame shot size and left-to-right blocking steadily.';

    const isIndoorQuiet = isIndoorQuietEnvironment({
      location: matchedLocation,
      frameBasePromptEn: frame.basePromptEn || frame.cleanPrompt,
      motionPromptEn: safeAction
    });
    const combinedWetCheckText = [
      frame.basePromptEn,
      frame.cleanPrompt,
      safeAction,
      cleanCont
    ]
      .filter(Boolean)
      .join('. ');
    const needsWetGuard = needsStaticIndoorWetnessGuard({
      isIndoor: isIndoorQuiet,
      text: combinedWetCheckText
    });
    const staticWetnessClause = needsWetGuard
      ? 'Already wet indoors under a dry ceiling, no falling water or rain.'
      : '';

    const indoorSilentRoomTone = needsWetGuard
      ? 'Quiet indoor room tone only, no dialogue, no birdsong, no background music, mouths closed or subtle natural reaction.'
      : 'Quiet indoor room tone only, no dialogue, no birdsong, no rain sound, no background music, mouths closed or subtle natural reaction.';
    const indoorVoRoomTone = needsWetGuard
      ? 'Quiet indoor room tone only, no dialogue, no birdsong, no background music, all characters keep mouths naturally closed for off-camera narration.'
      : 'Quiet indoor room tone only, no dialogue, no birdsong, no rain sound, no background music, all characters keep mouths naturally closed for off-camera narration.';
    const indoorDialogueRoomTone = needsWetGuard
      ? 'Quiet indoor room tone only, clean dialogue, no birdsong, no background music.'
      : 'Quiet indoor room tone only, clean dialogue, no birdsong, no rain sound, no background music.';
    const indoorExternalLipSyncRoomTone = needsWetGuard
      ? 'Quiet indoor room tone only, no dialogue audio, no birdsong, no background music.'
      : 'Quiet indoor room tone only, no dialogue audio, no birdsong, no rain sound, no background music.';

    let audioClause = isIndoorQuiet
      ? indoorSilentRoomTone
      : 'Audio: natural quiet room ambience only, no dialogue, mouths closed or subtle natural reaction.';

    if (audioMode === 'veo3_native_lipsync' && speech) {
      const singleLine = enforceSingleSpeakerLine(speech.spokenLineVi);
      if (speech.speechMode === 'on_camera_lipsync' && singleLine) {
        const speakerTag = speech.speakerCode || 'the speaker';
        const othersClosedSuffix = hasMultipleCharacters ? ' Others keep mouths closed.' : '';
        const resolvedAccentEn = resolveEffectiveMuseVoiceAccentEn({
          museVoiceAccent,
          characterVoiceAccentEn: speakerAccentEn,
          voiceoverSpeakingStylePrompt
        });
        const dedupedTone = stripDuplicateAccentFromToneEn(speech.deliveryToneEn);
        const compactTone = dedupedTone
          ? truncateToWordRange(dedupedTone, 6).replace(/\.$/, '')
          : '';
        const voiceDnaEn = buildCharacterVoiceDnaEn(speakerCharObj);
        const voiceDnaSentence = voiceDnaEn ? ` Voice DNA (${speakerTag}: ${voiceDnaEn}).` : '';

        const effectiveDurationSec = speech.durationSec ?? frame.videoPrompt?.durationSec ?? 5;
        const effectiveWordCount =
          estimateVietnameseSpeechPacing(singleLine, effectiveDurationSec).wordCount ||
          speech.pacing?.wordCount ||
          0;
        const needsBriskPacing = effectiveWordCount > 20 || effectiveDurationSec > 8;
        const isPanickedOrHesitant =
          !needsBriskPacing && isPanickedOrHesitantDeliveryTone(compactTone);
        const pacingSentence = needsBriskPacing
          ? 'Starts speaking immediately on frame 1 with brisk, crisp natural pacing and zero dead air to finish the full line cleanly.'
          : isPanickedOrHesitant
            ? 'Starts speaking promptly with natural hesitant pauses and a slightly trembling, hurried cadence, keeping the final words clear without clipping.'
            : 'Starts speaking promptly with tight natural pacing, no long silent pauses.';

        const isHighEmotionOrLong =
          effectiveWordCount > 20 ||
          effectiveDurationSec > 8 ||
          (compactTone ? HIGH_EMOTION_DELIVERY_TONE_RE.test(compactTone) : false);
        const antiDriftLockSentence = resolvedAccentEn
          ? isHighEmotionOrLong
            ? ' Keep the exact same regional pronunciation, cadence, and vocal timbre across emotional intensity with zero accent drift.'
            : ' Keep the exact same regional pronunciation, cadence, and vocal timbre from first word to last with zero accent drift.'
          : '';

        let speechSentence: string;
        if (resolvedAccentEn) {
          const bracketContent = compactTone
            ? `consistent voice timbre across shots, ${compactTone}`
            : 'consistent voice timbre across shots';
          speechSentence = `Single speaker ${speakerTag} speaks in consistent ${resolvedAccentEn} (${bracketContent}): "${singleLine}".${othersClosedSuffix} ${pacingSentence}${voiceDnaSentence}${antiDriftLockSentence}`;
        } else {
          const bracketContent = compactTone
            ? `consistent ${speech.languageLabelEn} voice accent and timbre across all shots, ${compactTone}`
            : `consistent ${speech.languageLabelEn} voice accent and timbre across all shots`;
          speechSentence = `Single speaker ${speakerTag} speaks in ${speech.languageLabelEn} (${bracketContent}): "${singleLine}".${othersClosedSuffix} ${pacingSentence}${voiceDnaSentence}${antiDriftLockSentence}`;
        }

        audioClause = isIndoorQuiet
          ? `${speechSentence} ${indoorDialogueRoomTone}`
          : speechSentence;
      } else if (speech.speechMode === 'off_camera_voiceover') {
        audioClause = isIndoorQuiet
          ? indoorVoRoomTone
          : 'Natural quiet room ambience only, all characters keep mouths naturally closed for off-camera narration.';
      }
    } else if (audioMode === 'external_dubbing' && speech) {
      if (speech.speechMode === 'on_camera_lipsync' && speech.spokenLineVi) {
        const speakerTag = speech.speakerCode || 'the speaker';
        const listenersSuffix = hasMultipleCharacters
          ? '; listeners stay quiet with mouths closed.'
          : '.';
        const baseDubbing = `${speakerTag} keeps face and mouth unobstructed with relaxed neutral lips ready for external lip-sync${listenersSuffix}`;
        audioClause = isIndoorQuiet
          ? `${baseDubbing} ${indoorExternalLipSyncRoomTone}`
          : baseDubbing;
      } else if (speech.speechMode === 'off_camera_voiceover') {
        audioClause = isIndoorQuiet
          ? indoorVoRoomTone
          : 'Natural quiet room ambience only, no dialogue, all characters keep mouths naturally closed for off-camera narration.';
      } else {
        audioClause = isIndoorQuiet
          ? indoorSilentRoomTone
          : 'Natural quiet room ambience only, no dialogue, mouths closed or subtle natural reaction.';
      }
    }

    const museParts = [
      `${stripTrailingPeriod(compactAction)}.`,
      lockClause,
      staticWetnessClause,
      audioClause
    ];
    return normalizeJoinedPeriodsPreservingQuotedEllipsis(museParts.filter(Boolean).join(' '));
  }

  const parts: string[] = [`${existingMotion}.`];

  // Biên soạn khối Đồng bộ Thoại & Nhép miệng theo chế độ đích (Silent Render / Veo 3 Native Audio / Lồng tiếng ngoài)
  if (audioMode === 'silent_render') {
    parts.push(
      'SILENT RENDER MODE: Natural quiet room ambience only, no dialogue, mouths closed or subtle natural reaction so voice & lip-sync can be added cleanly in post-production.'
    );
  } else if (speech) {
    const escapedDialogue = enforceSingleSpeakerLine(speech.spokenLineVi);
    const speakerLabel = speech.speakerCode
      ? speech.speakerName
        ? `${speech.speakerCode} (${speech.speakerName})`
        : speech.speakerCode
      : 'the speaking character';

    if (audioMode === 'veo3_native_lipsync') {
      if (speech.speechMode === 'on_camera_lipsync' && escapedDialogue) {
        const voiceSpec = [speakerAccentEn, speech.deliveryToneEn].filter(Boolean).join(', ');
        parts.push(
          `DIALOGUE & LIP-SYNC (NATIVE AUDIO): ${speakerLabel} (single speaker only) speaks directly in ${speech.languageLabelEn} (${voiceSpec}) with accurate synchronized lip movement and natural facial micro-expressions: "${escapedDialogue}".`
        );
        if (speech.listenerCodes.length > 0) {
          parts.push(
            `LISTENER LOCK: ${speech.listenerCodes.join(', ')} listens attentively with mouth naturally closed, no overlapping speech, subtle eye contact and authentic reaction.`
          );
        }
        parts.push(
          'Clean close-mic dialogue audio with subtle natural room ambiance. Strictly zero on-screen subtitles, zero burned-in captions, zero text overlays.'
        );
      } else if (speech.speechMode === 'off_camera_voiceover') {
        parts.push(
          'OFF-CAMERA VOICEOVER LOCK: All on-screen characters keep mouths naturally closed with zero talking or lip movement while performing natural visual actions for external narration. Strictly zero on-screen subtitles or captions.'
        );
      } else {
        parts.push(
          'SILENT ACTION: Natural physical acting and realistic ambient sound only; characters do not speak and keep mouths naturally closed. Zero on-screen text or subtitles.'
        );
      }
    } else {
      // external_dubbing (Voiceover / Kling Lip Sync / Runway / HeyGen)
      if (speech.speechMode === 'on_camera_lipsync' && escapedDialogue) {
        const voiceHint = [speakerAccentEn, speech.deliveryToneEn].filter(Boolean).join(', ');
        parts.push(
          `EXTERNAL LIP-SYNC READY: ${speakerLabel} faces clearly toward camera/listener with expressive conversational eye contact (${voiceHint}), keeping the mouth area well-lit and completely unobstructed by hands or props for external audio lip-sync alignment.`
        );
        if (speech.listenerCodes.length > 0) {
          parts.push(
            `LISTENER LOCK: ${speech.listenerCodes.join(', ')} listens quietly with mouth naturally closed and natural reactions.`
          );
        }
        parts.push('Zero on-screen text, zero subtitles, smooth physical motion.');
      } else {
        parts.push(
          'VOICEOVER / NON-SPEAKING LOCK: All on-screen characters keep mouths naturally closed with zero lip movement or random talking so external voiceover aligns cleanly. Zero on-screen text, zero subtitles.'
        );
      }
    }
  } else {
    parts.push('Zero on-screen text, zero subtitles, smooth physical motion.');
  }

  if (effectiveMotionChars.length > 0) {
    parts.push(
      `Keep ${effectiveMotionChars.map((c) => c.code).join(', ')} face, hair, and outfit 100% locked without morphing.`
    );
  }
  if (matchedLocation) {
    parts.push(`Maintain fixed ${matchedLocation.id} architecture and lighting.`);
  }
  if (cleanCont) {
    parts.push(`Continuity state: ${cleanCont}.`);
  }
  if (styleInfo.active) {
    parts.push(styleInfo.styleBlockEn);
  }
  return normalizeJoinedPeriodsPreservingQuotedEllipsis(parts.filter(Boolean).join(' '));
}

/**
 * Đóng gói trọn bộ Prompt đồng nhất 4 Phần hỗ trợ 3 chế độ xuất chuyên biệt:
 * 1) `google_flow`: Google Flow & Whisk (Ingredients + Empty Location Plates + Master Style + Scene Recipe + Motion Prompt)
 * 2) `standard`: Đa nền tảng (Gemini Web / ChatGPT / Flux / ImageFX)
 * 3) `midjourney_video`: Midjourney (--ar --style raw --no --cref/--sref) + Kling / Runway Motion Prompts
 */
export function buildMultiPlatformExternalRenderPack(params: {
  topicTitle?: string;
  frames: CleanSceneFrame[];
  characters: ChannelCharacter[];
  channelLocations?: ChannelLocation[];
  styleLock?: ChannelStyleLock | null;
  castSheetFallback?: RawCastSheetEntry[];
  hasAuthoritativeCastSheet?: boolean;
  imageOutputUpdatedAt?: string | null;
  sceneBible?: SceneBibleEntry[];
  aspectRatio: SupportedAspectRatio;
  visualStyleGuide?: string;
  format: MultiPlatformExportFormat;
  /** Chế độ xuất riêng cho Muse AI: 'single_shot' (mặc định đầy đủ tương thích ngược) hoặc 'agent_workflow' (dán 1 cục gọn) */
  museExportMode?: MuseExportMode;
  /** Bật giao trọn gói hậu kỳ PHASE 5 + PHẦN 5 trong chế độ muse_ai + agent_workflow (mặc định false ở pure function để giữ 100% tương thích ngược) */
  includeMusePhase5PostSpec?: boolean;
  /** Thông tin nhạc nền Bước 6b để nhúng vào PHẦN 5: POST-PRODUCTION SPEC */
  backgroundMusic?: string | null;
  /** Ghi chú dựng/ghép nối Bước 6b để nhúng vào PHẦN 5: POST-PRODUCTION SPEC */
  assemblyNotes?: string | null;
  /** Tiêu đề Hook 3 giây đầu (ưu tiên cover overlay / topicTitle) cho PHẦN 5 */
  hookTitle?: string | null;
  /** Tùy chọn Cold Open cho PHẦN 5 (mặc định 'Off') */
  coldOpenNote?: string | null;
  /** Chính sách thời lượng mục tiêu (nếu tường minh sẽ gắn Target post-trim vào PHẦN 5) */
  targetDurationPolicy?: EffectiveVideoDurationPolicy | null;
  /** Khóa giọng vùng miền cho Muse AI (mặc định 'auto' — tự lấy theo Character Bible hoặc speaking_style_prompt 6b) */
  museVoiceAccent?: MuseVoiceAccent;
  /** Mô tả giọng đọc từ 6b.platform.voiceover.speaking_style_prompt để tự phân giải vùng miền đơn vùng khi museVoiceAccent === 'auto' */
  voiceoverSpeakingStylePrompt?: string | null;
  motionAudioMode?: MotionAudioExportMode;
  clipSpeechOverrides?: Record<string, ClipSpeechOverride>;
  scriptDialogueLines?: ScriptDialogueLineEntry[];
  contentLanguage?: string | null;
  contentGenre?: string | null;
  chainPreviousShot?: boolean;
  frameChainOverrides?: Record<string, boolean>;
  frameContinuityNotes?: Record<string, string>;
  mapSlotKey?: (frame: CleanSceneFrame) => string;
}): MultiPlatformExternalRenderPack {
  const {
    topicTitle,
    frames,
    characters,
    channelLocations = [],
    styleLock = null,
    castSheetFallback = [],
    hasAuthoritativeCastSheet = false,
    imageOutputUpdatedAt = null,
    sceneBible = [],
    aspectRatio,
    visualStyleGuide,
    format,
    museExportMode = 'single_shot',
    includeMusePhase5PostSpec = false,
    backgroundMusic = null,
    assemblyNotes = null,
    hookTitle,
    coldOpenNote = null,
    targetDurationPolicy = null,
    museVoiceAccent = 'auto',
    voiceoverSpeakingStylePrompt = null,
    motionAudioMode = format === 'muse_ai'
      ? 'silent_render'
      : format === 'midjourney_video'
        ? 'external_dubbing'
        : 'veo3_native_lipsync',
    clipSpeechOverrides = {},
    scriptDialogueLines = [],
    contentLanguage,
    contentGenre,
    chainPreviousShot = false,
    frameChainOverrides = {},
    frameContinuityNotes = {},
    mapSlotKey
  } = params;

  const isMuseAi = format === 'muse_ai';
  const isMuseAgentWorkflow = isMuseAi && museExportMode === 'agent_workflow';

  const { pool: unifiedPool, authoritativeCastCodes } = buildEffectiveCharacterPoolForStoryboard({
    characters,
    castSheetFallback,
    hasAuthoritativeCastSheet,
    imageOutputUpdatedAt
  });

  const explicitFrameCodes = new Set<string>();
  for (const fr of frames) {
    for (const c of fr.charactersPresent || []) {
      const resolved = resolveCharacterFromPool(c, unifiedPool);
      const code = resolved ? resolved.code.trim().toUpperCase() : c.trim().toUpperCase();
      if (code) explicitFrameCodes.add(code);
    }
    if (fr.videoPrompt?.speakerCode) {
      const resolvedSpk = resolveCharacterFromPool(fr.videoPrompt.speakerCode, unifiedPool);
      if (resolvedSpk) explicitFrameCodes.add(resolvedSpk.code.trim().toUpperCase());
    }
    for (const c of fr.videoPrompt?.charactersPresent || []) {
      const resolved = resolveCharacterFromPool(c, unifiedPool);
      if (resolved) explicitFrameCodes.add(resolved.code.trim().toUpperCase());
    }
  }
  for (const ov of Object.values(clipSpeechOverrides)) {
    if (ov?.speakerCode) {
      const resolved = resolveCharacterFromPool(ov.speakerCode, unifiedPool);
      if (resolved) explicitFrameCodes.add(resolved.code.trim().toUpperCase());
    }
  }

  const mergedCast: ChannelCharacter[] =
    hasAuthoritativeCastSheet && authoritativeCastCodes.size > 0
      ? unifiedPool.filter(
          (ch) =>
            authoritativeCastCodes.has(ch.code.trim().toUpperCase()) ||
            explicitFrameCodes.has(ch.code.trim().toUpperCase())
        )
      : unifiedPool;

  const { effectiveSceneBible, locationByCode, displayedLocations } =
    mergeChannelLocationsWithSceneBible({
      channelLocations,
      sceneBibleFallback: sceneBible,
      frames,
      visualStyleGuide,
      imageOutputUpdatedAt
    });

  const styleInfo = buildMasterStyleLockBlockEn(styleLock);
  const museSanitizationNotesVi: string[] = [];
  const rawEffectiveVisualStyle = styleInfo.active
    ? styleInfo.styleBlockEn
    : visualStyleGuide || '';
  const sanitizedVisualStyleCheck = isMuseAi
    ? sanitizeConflictingTvGlowLighting(rawEffectiveVisualStyle)
    : { text: rawEffectiveVisualStyle, hadConflict: false };
  const effectiveVisualStyle = sanitizedVisualStyleCheck.text;
  if (isMuseAi && sanitizedVisualStyleCheck.hadConflict) {
    museSanitizationNotesVi.push(
      'Visual Style chứa nguồn sáng xung đột TV glow — đã tự động ép về consistent warm tungsten 3000K indoor lighting, TV switched off cho Muse AI.'
    );
  }

  const baseCharFormat = format === 'midjourney_video' ? 'midjourney' : 'standard';

  const charEntries = mergedCast.map((ch) => ({
    id: ch.id,
    code: ch.code,
    name: ch.name,
    roleVi: ch.roleVi || 'Nhân vật kênh',
    portraitPromptEn: buildCharacterPortraitPromptEn(ch, {
      format: baseCharFormat,
      visualStyleGuide: effectiveVisualStyle,
      museAiMode: isMuseAi
    }),
    bodyPromptEn: buildExternalCharacterPromptEn(ch, {
      format: baseCharFormat,
      visualStyleGuide: effectiveVisualStyle,
      part: 'body',
      museAiMode: isMuseAi
    })
  }));

  const locEntries = displayedLocations.map((loc) => {
    const concrete = resolveConcreteLocationSpec(
      {
        id: loc.code,
        nameVi: loc.nameVi,
        settingDnaEn: loc.settingDnaEn,
        lightingTimeEn: loc.lightingTimeEn || '',
        keyPropsEn: loc.keyPropsEn,
        colorPaletteEn: loc.colorPaletteEn
      },
      effectiveVisualStyle
    );
    const locLightingCheck = isMuseAi
      ? sanitizeConflictingTvGlowLighting(concrete.lightingTimeEn)
      : { text: concrete.lightingTimeEn, hadConflict: false };
    const locSettingCheck = isMuseAi
      ? sanitizeConflictingTvGlowLighting(concrete.settingDnaEn)
      : { text: concrete.settingDnaEn, hadConflict: false };
    if (isMuseAi && (locLightingCheck.hadConflict || locSettingCheck.hadConflict)) {
      museSanitizationNotesVi.push(
        `Bối cảnh ${normalizeLocationCode(loc.code)} chứa cụm TV glow gây ám tím/lệch màu — đã tự động chuẩn hóa về consistent warm tungsten 3000K indoor lighting, TV switched off.`
      );
    }
    const cleanedLocProps = stripSceneSpecificPropsForEmptyPlate(concrete.keyPropsEn);
    const cleanedLocPalette = stripWardrobeColorComparisonsFromPalette(concrete.colorPaletteEn);
    const cleanedLocSetting = stripSceneSpecificPropsForEmptyPlate(locSettingCheck.text);
    const summaryParts = [
      cleanedLocSetting,
      locLightingCheck.text ? `Lighting: ${locLightingCheck.text}` : '',
      cleanedLocProps ? `Props: ${cleanedLocProps}` : '',
      cleanedLocPalette ? `Palette: ${cleanedLocPalette}` : ''
    ].filter(Boolean);

    return {
      id: loc.id,
      code: normalizeLocationCode(loc.code),
      nameVi: loc.nameVi,
      settingSummaryEn: summaryParts.join(' | '),
      emptyPlatePromptEn: buildEmptyLocationPlatePromptEn(loc, {
        styleLock,
        visualStyleGuide: effectiveVisualStyle,
        aspectRatio,
        format
      }),
      hasLockedPlate: Boolean(loc.referencePlateLocalKey || loc.referencePlateDriveFileId)
    };
  });

  const effectiveStyleLockBlockEn = isMuseAi
    ? sanitizeConflictingTvGlowLighting(styleInfo.styleBlockEn).text
    : styleInfo.styleBlockEn;

  const rawStyleAnchorPromptEn = styleLock
    ? buildMasterStyleAnchorPromptEn(styleLock, aspectRatio, { museAiMode: isMuseAi })
    : '';
  const effectiveStyleAnchorPromptEn =
    isMuseAi && rawStyleAnchorPromptEn
      ? sanitizeConflictingTvGlowLighting(rawStyleAnchorPromptEn).text
      : rawStyleAnchorPromptEn;

  const styleLockSummary = {
    enabled: styleInfo.active,
    styleNameVi: styleLock?.styleNameVi || 'Phong cách kênh',
    styleLockBlockEn: effectiveStyleLockBlockEn,
    styleAnchorPromptEn: effectiveStyleAnchorPromptEn,
    hasAnchorImage: Boolean(styleLock?.styleAnchorLocalKey || styleLock?.styleAnchorDriveFileId)
  };

  const grouped = groupFramesBySceneWithAnchors(frames);
  const anchorByScene = new Map<number, CleanSceneFrame>();
  for (const s of grouped.scenes) {
    anchorByScene.set(s.sceneNumber, s.anchorFrame);
  }

  const sceneShotCounter = new Map<number, number>();
  // Theo dõi các nhân vật đã tháo/không mặc tạp dề theo từng bối cảnh (LOC_XX) xuyên suốt các shot kế tiếp
  const removedApronByLocation = new Map<string, Set<string>>();

  const shots: MultiPlatformShotEntry[] = frames.map((frame) => {
    const slotKey = mapSlotKey ? mapSlotKey(frame) : frame.id;
    let shotIndexInScene: number | undefined;
    if (frame.kind === 'scene' && frame.sceneNumber !== null) {
      const curIdx = sceneShotCounter.get(frame.sceneNumber) || 0;
      shotIndexInScene = curIdx;
      sceneShotCounter.set(frame.sceneNumber, curIdx + 1);
    }

    const anchorFrame =
      frame.kind === 'scene' && frame.sceneNumber !== null
        ? anchorByScene.get(frame.sceneNumber) || null
        : null;
    const isChildShot =
      frame.kind === 'scene' &&
      Boolean(anchorFrame && anchorFrame.id !== frame.id) &&
      frame.isSceneAnchor !== true;

    const shouldChainPrev =
      frame.kind === 'scene' &&
      (frameChainOverrides[slotKey] !== undefined
        ? frameChainOverrides[slotKey]
        : chainPreviousShot);
    const prevShotFrame = shouldChainPrev
      ? resolvePreviousShotAnchor(frame, frames, isChildShot ? anchorFrame : null)
      : null;

    // 1. Resolve initial frame characters from 6a / anchor / 6b
    const initialMatchedCharacters = resolveCharactersForFrame({
      frame,
      anchorFrame,
      characters: unifiedPool,
      castSheetFallback,
      hasAuthoritativeCastSheet,
      imageOutputUpdatedAt
    });

    // 2. Resolve authoritative speaker & dialogue (cross-referencing 6b + Step 4 dialogue_lines + user override)
    const speechOverride =
      clipSpeechOverrides[slotKey] || clipSpeechOverrides[frame.id] || null;
    const speechSpec = resolveEffectiveClipSpeech({
      frame,
      matchedCharacters: initialMatchedCharacters,
      allCharacters: unifiedPool,
      scriptDialogueLines,
      shotIndexInScene,
      speechOverride,
      contentLanguage,
      contentGenre
    });

    // 3. Bidirectional sync: if a resolved on-camera speaker (from 6b or Step 4 script dialogue_lines)
    // was missing from 6a characters_present, automatically include that speaker into matchedCharacters
    // so Image Prompt, Flow Recipe & Motion Prompt match 100% even at Step 6a before Step 6b runs!
    const extraRequiredCharacterCodes =
      speechSpec?.speechMode === 'on_camera_lipsync' && speechSpec.speakerCode
        ? [speechSpec.speakerCode]
        : !speechSpec
          ? resolveScriptOnCameraSpeakerCodesForFrame({
              frame,
              allCharacters: unifiedPool,
              scriptDialogueLines,
              shotIndexInScene
            })
          : [];

    const matchedCharacters =
      extraRequiredCharacterCodes.length > 0
        ? resolveCharactersForFrame({
            frame,
            anchorFrame,
            characters: unifiedPool,
            castSheetFallback,
            hasAuthoritativeCastSheet,
            imageOutputUpdatedAt,
            extraRequiredCharacterCodes
          })
        : initialMatchedCharacters;

    const matchedLocation = resolveLocationForFrame({
      frame,
      anchorFrame,
      sceneBible: effectiveSceneBible,
      visualStyleGuide: effectiveVisualStyle
    });
    const matchedChannelLocation = matchedLocation
      ? locationByCode.get(normalizeLocationCode(matchedLocation.id)) || null
      : null;

    const continuityNote = (frameContinuityNotes[slotKey] || '').trim();
    const cleanContinuityNoteEn = sanitizeEnglishPromptSegment(continuityNote);

    const locKey = matchedLocation ? normalizeLocationCode(matchedLocation.id) : '__DEFAULT__';
    const locRemovedApronSet = removedApronByLocation.get(locKey) || new Set<string>();
    const apronTransition =
      frame.kind === 'cover'
        ? { removedNowCodes: [], removedAfterShotCodes: [], restoredCodes: [] }
        : detectApronStateTransition(
            [frame.basePromptEn, frame.cleanPrompt, frame.outfitOverrideEn]
              .filter(Boolean)
              .join('. '),
            matchedCharacters
          );

    // Các nhân vật bị strip tạp dề NGAY ở shot hiện tại:
    // - COVER không bao giờ kế thừa hoặc làm thay đổi trạng thái tháo tạp dề của timeline cảnh.
    // - Shot đang thực hiện hành động tháo tạp dề (VD 3A "removes ... apron") GIỮ NGUYÊN tạp dề trong shot này,
    //   rồi mới thêm vào locRemovedApronSet cho các shot kế tiếp (4A -> 7A).
    const stripApronCodesForCurrentShot = new Set<string>(
      frame.kind === 'cover' ? [] : locRemovedApronSet
    );
    for (const code of apronTransition.removedNowCodes) stripApronCodesForCurrentShot.add(code);
    for (const code of apronTransition.restoredCodes) stripApronCodesForCurrentShot.delete(code);

    const baseShot = buildExternalRenderPromptForFrame({
      frame,
      anchorFrame,
      characters: unifiedPool,
      castSheetFallback,
      hasAuthoritativeCastSheet,
      imageOutputUpdatedAt,
      sceneBible: effectiveSceneBible,
      aspectRatio,
      visualStyleGuide:
        styleInfo.active && format !== 'midjourney_video' ? '' : effectiveVisualStyle,
      format: baseCharFormat,
      museAiMode: isMuseAi,
      museCompactAgentMode: isMuseAgentWorkflow,
      extraRequiredCharacterCodes,
      stripApronForCharacterCodes: Array.from(stripApronCodesForCurrentShot)
    });

    if (frame.kind !== 'cover') {
      for (const code of apronTransition.removedNowCodes) locRemovedApronSet.add(code);
      for (const code of apronTransition.removedAfterShotCodes) locRemovedApronSet.add(code);
      for (const code of apronTransition.restoredCodes) locRemovedApronSet.delete(code);
      removedApronByLocation.set(locKey, locRemovedApronSet);
    }

    const extraNegatives = [
      stripTrailingPeriod(sanitizeEnglishPromptSegment(matchedChannelLocation?.negativeTraitsEn)),
      stripTrailingPeriod(styleInfo.negativeStyleEn)
    ].filter(Boolean);

    const museReferenceMappingEn = isMuseAi
      ? buildMuseReferenceMappingEn({
          matchedCharacters,
          matchedLocation,
          prevShotFrame,
          styleLock
        })
      : undefined;

    let imagePromptEn = baseShot.promptEn;
    if (format === 'midjourney_video') {
      const additions: string[] = [];
      if (cleanContinuityNoteEn) {
        additions.push(`Continuity from previous shot: ${stripTrailingPeriod(cleanContinuityNoteEn)}`);
      }
      if (additions.length > 0) {
        imagePromptEn = imagePromptEn.replace(
          ' --ar ',
          `. ${additions.join('. ')} --ar `
        );
      }
      if (extraNegatives.length > 0) {
        imagePromptEn = `${imagePromptEn}, ${extraNegatives.join(', ')}`;
      }
      imagePromptEn = `${imagePromptEn} --cref [DÁN_URL_ẢNH_NHÂN_VẬT]${styleInfo.active ? ' --sref [DÁN_URL_STYLE_ANCHOR]' : ''}`;
    } else if (isMuseAi) {
      const extraBlocks: string[] = [];
      const isIndoorShot = isIndoorQuietEnvironment({
        location: matchedLocation,
        frameBasePromptEn: frame.basePromptEn || frame.cleanPrompt,
        motionPromptEn: frame.videoPrompt?.motionPromptEn
      });
      const needsStartFrameWetGuard =
        frame.kind !== 'cover' &&
        needsStaticIndoorWetnessGuard({
          isIndoor: isIndoorShot,
          text: [frame.basePromptEn, frame.cleanPrompt, cleanContinuityNoteEn]
            .filter(Boolean)
            .join('. ')
        });
      if (needsStartFrameWetGuard) {
        extraBlocks.push(
          'STATIC WETNESS LOCK:\nAlready wet indoors under a dry ceiling, no falling water or rain.'
        );
      }
      if (
        !isMuseAgentWorkflow &&
        styleInfo.active &&
        !imagePromptEn.includes('MASTER STYLE & COLOR LOCK')
      ) {
        extraBlocks.push(`MASTER STYLE & COLOR LOCK:\n${effectiveStyleLockBlockEn}`);
      }
      if (prevShotFrame) {
        const prevCode = prevShotFrame.shotCode || `${prevShotFrame.sceneNumber}A`;
        extraBlocks.push(
          `CONTINUITY FROM ${prevCode}:\nMatch lighting direction, wardrobe state, and prop placement from Shot ${prevCode}.${cleanContinuityNoteEn ? ` ${stripTrailingPeriod(cleanContinuityNoteEn)}.` : ''}`
        );
      } else if (cleanContinuityNoteEn) {
        extraBlocks.push(`CONTINUITY NOTE:\n${stripTrailingPeriod(cleanContinuityNoteEn)}.`);
      }
      const prefix = museReferenceMappingEn ? `${museReferenceMappingEn}\n\n` : '';
      imagePromptEn = `${prefix}${imagePromptEn}${extraBlocks.length > 0 ? `\n\n${extraBlocks.join('\n\n')}` : ''}`
        .replace(/\.{2,}/g, '.')
        .trim();
    } else {
      const extraBlocks: string[] = [];
      if (styleInfo.active && !imagePromptEn.includes('MASTER STYLE & COLOR LOCK')) {
        extraBlocks.push(`MASTER STYLE & COLOR LOCK:\n${styleInfo.styleBlockEn}`);
      }
      if (prevShotFrame) {
        const prevCode = prevShotFrame.shotCode || `${prevShotFrame.sceneNumber}A`;
        extraBlocks.push(
          `PREVIOUS-SHOT CONTINUITY (FROM ${prevCode}):\nPreserve exact lighting direction, wardrobe state, and prop placement from Shot ${prevCode}.${cleanContinuityNoteEn ? ` State note: ${stripTrailingPeriod(cleanContinuityNoteEn)}.` : ''}`
        );
      } else if (cleanContinuityNoteEn) {
        extraBlocks.push(`CONTINUITY STATE NOTE:\n${stripTrailingPeriod(cleanContinuityNoteEn)}.`);
      }
      if (extraNegatives.length > 0) {
        extraBlocks.push(`ADDITIONAL AVOID RULES:\nAvoid: ${extraNegatives.join('; ')}.`);
      }
      if (extraBlocks.length > 0) {
        imagePromptEn = `${imagePromptEn}\n\n${extraBlocks.join('\n\n')}`;
      }
      imagePromptEn = imagePromptEn.replace(/\.{2,}/g, '.');
    }

    const flowRecipe = buildGoogleFlowIngredientRecipe({
      matchedCharacters,
      matchedLocation,
      hasLocationPlate: Boolean(
        matchedChannelLocation?.referencePlateLocalKey ||
          matchedChannelLocation?.referencePlateDriveFileId
      ),
      styleLock,
      prevShotFrame,
      isChildShot,
      anchorFrame
    });

    const dialogueCue = buildClipDialogueCue(speechSpec, baseShot.shotCode);

    const motionPromptEn = buildSyncedMotionPromptEn({
      frame,
      matchedCharacters,
      allCharacters: unifiedPool,
      scriptDialogueLines,
      shotIndexInScene,
      matchedLocation,
      styleLock,
      continuityNote,
      cameraMovement: frame.videoPrompt?.cameraMovement,
      audioMode: motionAudioMode,
      exportFormat: format,
      museVoiceAccent,
      voiceoverSpeakingStylePrompt,
      speechOverride,
      contentLanguage,
      contentGenre
    });

    let effectiveVoiceAccentEn: string | undefined;
    if (
      isMuseAi &&
      motionAudioMode === 'veo3_native_lipsync' &&
      speechSpec?.speechMode === 'on_camera_lipsync' &&
      speechSpec.spokenLineVi
    ) {
      const spkCode = (speechSpec.speakerCode || '').trim().toUpperCase();
      const spkObj =
        (spkCode ? resolveCharacterFromPool(spkCode, unifiedPool) : null) ||
        matchedCharacters.find((c) => c.code.trim().toUpperCase() === spkCode) ||
        null;
      const charAccentEn =
        stripTrailingPeriod(sanitizeEnglishPromptSegment(spkObj?.voiceAccentEn)) ||
        inferAccentEnFromVoiceVi(spkObj?.voiceAccentVi, spkObj?.voiceStyleVi);
      effectiveVoiceAccentEn = resolveEffectiveMuseVoiceAccentEn({
        museVoiceAccent,
        characterVoiceAccentEn: charAccentEn,
        voiceoverSpeakingStylePrompt
      });
    }

    return {
      frameId: frame.id,
      slotKey,
      shotCode: baseShot.shotCode,
      sceneNumber: frame.sceneNumber,
      label: frame.label,
      matchedCharacterCodes: baseShot.matchedCharacterCodes,
      matchedLocation,
      matchedChannelLocation,
      previousShotCode: prevShotFrame
        ? prevShotFrame.shotCode || `${prevShotFrame.sceneNumber}A`
        : null,
      continuityNote,
      flowRecipe,
      ...(museReferenceMappingEn ? { museReferenceMappingEn } : {}),
      imagePromptEn,
      motionPromptEn,
      ...(effectiveVoiceAccentEn !== undefined ? { effectiveVoiceAccentEn } : {}),
      speechSpec,
      dialogueCue
    };
  });

  const matchedCharsByFrameId = new Map<string, string[]>(
    shots.map((s) => [s.frameId, s.matchedCharacterCodes])
  );
  const alignmentValidation = validateImageVideoPackAlignment({
    frames,
    matchedCharactersByFrameId: matchedCharsByFrameId
  });

  if (isMuseAi) {
    if (motionAudioMode === 'veo3_native_lipsync') {
      const longLipsyncShots = shots.filter(
        (s) =>
          s.speechSpec?.speechMode === 'on_camera_lipsync' &&
          (s.speechSpec.durationSec > 8 || s.speechSpec.pacing.wordCount > 22)
      );
      for (const s of longLipsyncShots) {
        const sp = s.speechSpec!;
        museSanitizationNotesVi.push(
          `Cảnh báo Native Audio (${s.shotCode}): Câu thoại ${sp.pacing.wordCount} từ / ${sp.durationSec}s vượt ngưỡng khuyến nghị Muse AI (≤ 8s, ≤ 22 từ) — nên rút gọn thoại hoặc chuyển sang External Lip-Sync để tránh lệch khẩu hình.`
        );
      }
      const dialectNotes = detectDialectDriftRisksForNativeAudio({
        shots,
        characters: unifiedPool,
        museVoiceAccent,
        voiceoverSpeakingStylePrompt
      });
      museSanitizationNotesVi.push(...dialectNotes);
    } else if (
      motionAudioMode === 'silent_render' &&
      shots.some((s) => s.speechSpec && s.speechSpec.speechMode !== 'silent')
    ) {
      museSanitizationNotesVi.push(
        'Chế độ Silent Render phù hợp nhất cho B-roll, chèn voiceover ngoài hoặc shot phản ứng không cần nhép miệng (đã tự động chuyển động từ nói sang biểu cảm im lặng).'
      );
    }
  }

  // Build 4 modular copyable sections
  const part1Lines: string[] = [];
  if (charEntries.length > 0) {
    part1Lines.push(
      `### PHẦN 1: NGUYÊN LIỆU NHÂN VẬT — CHÂN DUNG (CD) & TOÀN THÂN (CT) (${charEntries.length} NHÂN VẬT)`
    );
    charEntries.forEach((ch, idx) => {
      part1Lines.push(
        `\n[NV ${idx + 1} · Phần A: ẢNH CHÂN DUNG · ${ch.code} — ${ch.name} (${ch.roleVi})]\n${ch.portraitPromptEn}\n\n[NV ${idx + 1} · Phần B: ẢNH CƠ THỂ / TOÀN THÂN · ${ch.code} — ${ch.name}]\n${ch.bodyPromptEn}`
      );
    });
  }
  const part1Characters = part1Lines.join('\n').trim();

  const part2Lines: string[] = [];
  if (locEntries.length > 0) {
    part2Lines.push(
      `### PHẦN 2: NGUYÊN LIỆU BỐI CẢNH TRỐNG GÓC RỘNG — EMPTY ESTABLISHING PLATE (${locEntries.length} ĐỊA ĐIỂM)`
    );
    locEntries.forEach((loc, idx) => {
      part2Lines.push(
        `\n[BỐI CẢNH ${idx + 1} · ${loc.code} — ${loc.nameVi} (Tạo 1 lần làm Scene Ingredient)]\n${loc.emptyPlatePromptEn}`
      );
    });
  }
  const part2Locations = part2Lines.join('\n').trim();

  const part3Lines: string[] = [];
  part3Lines.push(`### PHẦN 3: KHÓA PHONG CÁCH & TÔNG MÀU TOÀN TẬP (MASTER STYLE & COLOR LOCK)`);
  if (styleLockSummary.enabled) {
    part3Lines.push(
      `Tên gói phong cách: ${styleLockSummary.styleNameVi}\nKhối khóa tự động nhúng vào mọi cảnh:\n${styleLockSummary.styleLockBlockEn}\n\n[PROMPT TẠO ẢNH NEO PHONG CÁCH (STYLE ANCHOR)]\n${styleLockSummary.styleAnchorPromptEn}`
    );
  } else {
    const displayGuide = isMuseAi
      ? stripTrailingPeriod(sanitizeConflictingTvGlowLighting(sanitizeEnglishPromptSegment(visualStyleGuide)).text)
      : stripTrailingPeriod(sanitizeEnglishPromptSegment(visualStyleGuide));
    part3Lines.push(
      `Chưa bật Khóa Phong cách riêng — đang dùng Visual Style Guide của bản 6a: ${displayGuide || 'Cinematic natural lighting'}.`
    );
  }
  if (museSanitizationNotesVi.length > 0) {
    part3Lines.push(
      `[LƯU Ý TỰ ĐỘNG CHUẨN HÓA MUSE AI]\n${museSanitizationNotesVi.map((n) => `- ${n}`).join('\n')}`
    );
  }
  const part3StyleLock = part3Lines.join('\n').trim();

  const hasMotionPrompts = shots.some((s) => Boolean(s.motionPromptEn));

  const part4Lines: string[] = [];
  if (shots.length > 0) {
    const headerSuffix =
      format === 'muse_ai'
        ? hasMotionPrompts
          ? motionAudioMode === 'silent_render'
            ? 'MUSE AI (MULTI-REFERENCE IMAGE + SILENT VIDEO MOTION 40-70 TỪ)'
            : 'MUSE AI (MULTI-REFERENCE IMAGE + VIDEO MOTION 40-70 TỪ)'
          : 'MUSE AI (MULTI-REFERENCE IMAGE · KHÔNG CỜ MIDJOURNEY)'
        : format === 'google_flow'
          ? hasMotionPrompts
            ? 'GOOGLE FLOW & WHISK (KÈM CÔNG THỨC ĐÍNH KÈM INGREDIENT + MOTION PROMPT 6b)'
            : 'GOOGLE FLOW & WHISK (KÈM CÔNG THỨC ĐÍNH KÈM INGREDIENT · PROMPT ẢNH 6a)'
          : format === 'midjourney_video'
            ? hasMotionPrompts
              ? 'MIDJOURNEY (--cref / --sref) + MOTION PROMPT KLING / RUNWAY (6b)'
              : 'MIDJOURNEY (--ar --style raw --cref / --sref · PROMPT ẢNH 6a)'
            : 'ĐA NỀN TẢNG (GEMINI WEB / CHATGPT / FLUX / IMAGEFX)';
    part4Lines.push(`### PHẦN 4: PROMPT TỪNG KHUNG HÌNH (${shots.length} CẢNH — ${headerSuffix})`);

    if (isMuseAi && motionAudioMode === 'veo3_native_lipsync') {
      const voiceLockPairs: string[] = [];
      const seenSpeakers = new Set<string>();
      for (const s of shots) {
        if (s.speechSpec?.speechMode !== 'on_camera_lipsync' || !s.speechSpec.spokenLineVi) continue;
        const spCode = (s.speechSpec.speakerCode || 'SPEAKER').trim().toUpperCase();
        if (seenSpeakers.has(spCode)) continue;
        seenSpeakers.add(spCode);
        const accentText =
          s.effectiveVoiceAccentEn && s.effectiveVoiceAccentEn.trim()
            ? s.effectiveVoiceAccentEn.trim()
            : 'Auto Vietnamese (chưa khóa vùng miền)';
        voiceLockPairs.push(`${spCode} = ${accentText}`);
      }
      if (voiceLockPairs.length > 0) {
        part4Lines.push(`[VOICE & ACCENT LOCK: ${voiceLockPairs.join(' | ')}]`);
      }
    }

    shots.forEach((shot, idx) => {
      const charTag =
        shot.matchedCharacterCodes.length > 0
          ? ` | NV: ${shot.matchedCharacterCodes.join(', ')}`
          : '';
      const locTag = shot.matchedLocation ? ` | Bối cảnh: ${shot.matchedLocation.id}` : '';
      const prevTag = shot.previousShotCode ? ` | Bám cảnh trước: ${shot.previousShotCode}` : '';

      if (format === 'muse_ai') {
        const blocks = [
          `\n[${idx + 1}. ${shot.label} (${shot.shotCode}) | ${aspectRatio}${charTag}${locTag}${prevTag}]`,
          `[MUSE AI IMAGE PROMPT]\n${shot.imagePromptEn}`
        ];
        if (shot.motionPromptEn) {
          const motionHeader =
            motionAudioMode === 'silent_render'
              ? '[MUSE AI VIDEO MOTION PROMPT — SILENT RENDER]'
              : motionAudioMode === 'veo3_native_lipsync'
                ? '[MUSE AI VIDEO MOTION PROMPT — NATIVE AUDIO]'
                : '[MUSE AI VIDEO MOTION PROMPT — EXTERNAL LIP-SYNC]';
          blocks.push(`${motionHeader}\n${shot.motionPromptEn}`);
          if (motionAudioMode !== 'veo3_native_lipsync' && shot.dialogueCue) {
            blocks.push(`[PHIẾU THOẠI TÁCH RIÊNG (PHONIC / CAPCUT)]\n${shot.dialogueCue.cueTextVi}`);
          }
        }
        part4Lines.push(blocks.join('\n'));
      } else if (format === 'google_flow') {
        const blocks = [
          `\n[${idx + 1}. ${shot.label} (${shot.shotCode}) | ${aspectRatio}${charTag}${locTag}${prevTag}]`,
          `>> ${shot.flowRecipe.instructionVi}`,
          `[KEYFRAME / FIRST-FRAME PROMPT]\n${shot.imagePromptEn}`
        ];
        if (shot.motionPromptEn) {
          blocks.push(
            motionAudioMode === 'silent_render'
              ? `[GOOGLE FLOW / VIDEO MOTION PROMPT — SILENT RENDER]\n${shot.motionPromptEn}`
              : motionAudioMode === 'veo3_native_lipsync'
                ? `[GOOGLE FLOW / VEO 3 MOTION + LIP-SYNC PROMPT]\n${shot.motionPromptEn}`
                : `[GOOGLE FLOW / VIDEO MOTION PROMPT — LỒNG TIẾNG NGOÀI]\n${shot.motionPromptEn}`
          );
          if (motionAudioMode !== 'veo3_native_lipsync' && shot.dialogueCue) {
            blocks.push(`[PHIẾU THOẠI & LIP-SYNC NGOÀI]\n${shot.dialogueCue.cueTextVi}`);
          }
        }
        part4Lines.push(blocks.join('\n'));
      } else if (format === 'midjourney_video') {
        const blocks = [
          `\n[${idx + 1}. ${shot.label} (${shot.shotCode}) | ${aspectRatio}${charTag}${locTag}${prevTag}]`,
          `[MIDJOURNEY IMAGE PROMPT]\n${shot.imagePromptEn}`
        ];
        if (shot.motionPromptEn) {
          blocks.push(
            motionAudioMode === 'silent_render'
              ? `[VIDEO AI MOTION PROMPT — SILENT RENDER]\n${shot.motionPromptEn}`
              : motionAudioMode === 'veo3_native_lipsync'
                ? `[VEO 3 / VIDEO AI MOTION + LIP-SYNC PROMPT]\n${shot.motionPromptEn}`
                : `[KLING / RUNWAY IMAGE-TO-VIDEO MOTION PROMPT]\n${shot.motionPromptEn}`
          );
          if (motionAudioMode !== 'veo3_native_lipsync' && shot.dialogueCue) {
            blocks.push(`[PHIẾU THOẠI TTS / KLING LIP SYNC / HEYGEN]\n${shot.dialogueCue.cueTextVi}`);
          }
        }
        part4Lines.push(blocks.join('\n'));
      } else {
        part4Lines.push(
          `\n[${idx + 1}. ${shot.label} (${shot.shotCode}) | ${aspectRatio}${charTag}${locTag}${prevTag}]\n${shot.imagePromptEn}`
        );
      }
    });
  }
  const part4Shots = part4Lines.join('\n').trim();

  const formatLabel =
    format === 'muse_ai'
      ? `${
          hasMotionPrompts
            ? motionAudioMode === 'silent_render'
              ? 'Muse AI (Image + Video · Silent Render tách voice ngoài)'
              : motionAudioMode === 'veo3_native_lipsync'
                ? 'Muse AI (Image + Video · Native Audio)'
                : 'Muse AI (Image + Video · External Lip-Sync)'
            : 'Muse AI (Multi-Reference Image · Bước 6a)'
        } · ${isMuseAgentWorkflow ? 'Agent Workflow (Dán 1 cục)' : 'Thủ công từng cảnh (Đầy đủ)'}`
      : format === 'google_flow'
        ? hasMotionPrompts
          ? motionAudioMode === 'silent_render'
            ? 'Google Flow & Whisk (Silent Render tách voice ngoài)'
            : motionAudioMode === 'veo3_native_lipsync'
              ? 'Google Flow & Whisk (Veo 3 Native Audio & Lip-Sync)'
              : 'Google Flow & Whisk (Lồng tiếng ngoài / Voiceover)'
          : 'Google Flow & Whisk (Tạo ảnh Keyframe kèm Ingredients)'
        : format === 'midjourney_video'
          ? hasMotionPrompts
            ? motionAudioMode === 'veo3_native_lipsync'
              ? 'Midjourney (--cref --sref) + Veo 3 Native Audio & Lip-Sync'
              : 'Midjourney (--ar --style raw --no --cref --sref) + Kling / Runway Lip-Sync'
            : 'Midjourney (--ar --style raw --no --cref --sref)'
          : 'Đa nền tảng (Gemini Web / ChatGPT / Flux / ImageFX)';

  const hasTimelineVideoClips = shots.some(
    (s) =>
      s.sceneNumber !== null &&
      s.shotCode.trim().toUpperCase() !== 'COVER' &&
      Boolean(s.motionPromptEn)
  );
  const hasPart5 = Boolean(
    includeMusePhase5PostSpec && isMuseAgentWorkflow && hasTimelineVideoClips
  );
  const part5PostProductionSpec = hasPart5
    ? buildMusePart5PostProductionSpec({
        aspectRatio,
        hookTitle: hookTitle !== undefined ? hookTitle : topicTitle,
        coldOpenNote,
        shots,
        backgroundMusic,
        assemblyNotes,
        targetDurationPolicy,
        motionAudioMode
      })
    : undefined;

  const guideLine =
    format === 'muse_ai'
      ? isMuseAgentWorkflow
        ? hasPart5
          ? 'Quy trình Muse AI Agent Workflow (Dán 1 cục · Hậu kỳ tự động Phase 5): Copy toàn bộ gói (đã gắn sẵn UNIVERSAL MUSE AI WORKFLOW v2.2 ở đầu + PHẦN 5 hậu kỳ ở cuối) hoặc tải file .txt rồi dán thẳng 1 lần vào Muse AI. Agent tự chạy theo từng Gate (PHASE 1 -> PHASE 5); bạn chỉ cần nhắn DUYỆT / TIẾP / SỬA [ID] / SỬA FINAL: [fix].'
          : 'Quy trình Muse AI Agent Workflow (Dán 1 cục): Copy toàn bộ gói (đã gắn sẵn UNIVERSAL MUSE AI WORKFLOW v2.1 ở đầu) hoặc tải file .txt rồi dán thẳng 1 lần vào Muse AI. Agent tự chạy theo từng Gate (PHASE 1 -> PHASE 4); bạn chỉ cần nhắn DUYỆT / TIẾP / SỬA [ID].'
        : hasMotionPrompts
          ? motionAudioMode === 'silent_render'
            ? 'Quy trình Muse AI (Silent Render chuẩn): (1) Render Phần 1 (Nhân vật nền studio trung tính) & Phần 2 (Bối cảnh trống) -> (2) Ở Phần 4, nạp đúng ảnh theo dòng Reference Mapping (Ref 1, Ref 2, Ref 3...) để tạo Start Frame sạch (không cờ Midjourney) -> (3) Dùng Motion Prompt gọn 40–70 từ ở chế độ Silent Render (chỉ giữ ambient phòng nhẹ) rồi ghép giọng vùng miền chuẩn từ Phonic/CapCut.'
            : 'Quy trình Muse AI (Image + Video): (1) Render Phần 1 (Nhân vật nền studio) & Phần 2 (Bối cảnh trống) -> (2) Nạp ảnh theo dòng Reference Mapping (Ref 1, Ref 2...) tạo Start Frame -> (3) Đưa Start Frame cùng Motion Prompt gọn 40–70 từ sang Muse Video (khóa nguyên cỡ cảnh & vị trí trái/phải).'
          : 'Quy trình Muse AI (Bước 6a Tạo ảnh): Render Phần 1 (Nhân vật nền studio) & Phần 2 (Bối cảnh trống) -> nạp đúng ảnh theo dòng Reference Mapping (Ref 1, Ref 2...) ở Phần 4. (Motion Prompt gọn 40–70 từ sẽ tự hiện sau khi chạy Bước 6b.)'
      : format === 'google_flow'
        ? hasMotionPrompts
          ? motionAudioMode === 'veo3_native_lipsync'
            ? 'Quy trình Google Flow (Veo 3 Nói trực tiếp): (1) Render Phần 1 (Nhân vật) & Phần 2 (Bối cảnh trống) làm Ingredients -> (2) Render Phần 3 làm Style Anchor -> (3) Ở Phần 4, gắn đúng các Ingredient rồi dán Keyframe & Motion Prompt đã nhúng sẵn lời thoại khớp khẩu hình (khóa cấm phụ đề).'
            : 'Quy trình Google Flow (Lồng tiếng ngoài / Silent Render): Render Ingredients & Keyframe như chuẩn, sau đó dùng Motion Prompt đã khóa miệng khép + Phiếu Thoại riêng để ghép TTS / Kling Lip Sync.'
          : 'Quy trình Google Flow & Whisk (Bước 6a Tạo ảnh): (1) Render Phần 1 (Nhân vật) & Phần 2 (Bối cảnh trống không người) làm Ingredients -> (2) Render Phần 3 làm Style Anchor nếu cần -> (3) Ở Phần 4, gắn đúng các Ingredient ghi ở dòng ">>" rồi dán Keyframe Prompt để tạo ảnh đồng nhất. (Motion Prompt sẽ tự xuất hiện sau khi chạy Bước 6b Video & Audio.)'
        : format === 'midjourney_video'
          ? hasMotionPrompts
            ? 'Quy trình Midjourney + Video AI: Tạo trước Nhân vật (Phần 1) & Bối cảnh trống (Phần 2), thay URL vào --cref / --sref ở Phần 4, rồi đưa ảnh kết quả + Motion Prompt + Phiếu Thoại sang Kling Lip Sync / Runway / HeyGen.'
            : 'Quy trình Midjourney (Bước 6a Tạo ảnh): Tạo trước Nhân vật (Phần 1) & Bối cảnh trống (Phần 2), rồi thay URL vào --cref / --sref ở Phần 4 để render ảnh đồng nhất. (Motion Prompt cho Kling/Runway sẽ tự xuất hiện sau khi chạy Bước 6b Video & Audio.)'
          : 'Quy trình Đa nền tảng: Tạo trước Nhân vật (Phần 1) & Bối cảnh trống (Phần 2), đính kèm làm ảnh tham chiếu cùng Prompt từng khung hình ở Phần 4.';

  const bodyText = [
    '====================================================================',
    `BỘ PROMPT ĐỒNG NHẤT CẢNH TOÀN DIỆN${topicTitle ? ` — ${topicTitle}` : ''}`,
    `Định dạng: ${formatLabel} | Tỉ lệ: ${aspectRatio}`,
    guideLine,
    '====================================================================',
    part1Characters,
    part2Locations,
    part3StyleLock,
    part4Shots,
    part5PostProductionSpec || ''
  ]
    .filter(Boolean)
    .join('\n\n');

  const fullText = isMuseAgentWorkflow
    ? `${getMuseWorkflowTemplate({ includePhase5: hasPart5 })}\n\n${bodyText}`
    : bodyText;
  const estimatedTokens = Math.round(fullText.length / 4);

  return {
    format,
    ...(isMuseAi ? { museExportMode } : {}),
    motionAudioMode,
    aspectRatio,
    characters: charEntries,
    locations: locEntries,
    styleLockSummary,
    shots,
    hasMotionPrompts,
    alignmentValidation,
    ...(museSanitizationNotesVi.length > 0 ? { museSanitizationNotesVi } : {}),
    sectionTexts: {
      part1Characters,
      part2Locations,
      part3StyleLock,
      part4Shots
    },
    ...(part5PostProductionSpec ? { part5PostProductionSpec } : {}),
    fullText,
    estimatedTokens
  };
}

export interface ContinuityAuditRequestBody {
  slotKey: string;
  sceneNumber: number | null;
  shotCode?: string;
  targetImage: {
    mimeType: string;
    base64Data: string;
  };
  references: Array<{
    role: string;
    label: string;
    mimeType: string;
    base64Data: string;
  }>;
  expectedSummary?: {
    charactersEn?: string;
    locationEn?: string;
    styleEn?: string;
    actionEn?: string;
    continuityNoteEn?: string;
  };
}

export function validateContinuityAuditPayload(
  raw: unknown
): { ok: true; data: ContinuityAuditRequestBody } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Thiếu dữ liệu yêu cầu kiểm tra đồng nhất.' };
  }
  const body = raw as Record<string, unknown>;
  const slotKey = typeof body.slotKey === 'string' ? body.slotKey.trim() : '';
  if (!slotKey || slotKey.length > 120) {
    return { ok: false, error: 'Thiếu mã khung hình (slotKey) hợp lệ.' };
  }
  const target = body.targetImage as Record<string, unknown> | undefined;
  const mimeType = typeof target?.mimeType === 'string' ? target.mimeType.trim() : '';
  const base64Data = typeof target?.base64Data === 'string' ? target.base64Data.trim() : '';
  if (!mimeType.startsWith('image/') || base64Data.length < 64) {
    return { ok: false, error: 'Cần có ảnh khung hình hợp lệ để AI Vision đối soát.' };
  }
  if (base64Data.length > 8_000_000) {
    return { ok: false, error: 'Ảnh khung hình quá lớn (tối đa ~6MB sau mã hóa).' };
  }

  const rawRefs = Array.isArray(body.references) ? body.references : [];
  const references: ContinuityAuditRequestBody['references'] = [];
  for (const item of rawRefs.slice(0, 4)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const rMime = typeof r.mimeType === 'string' ? r.mimeType.trim() : '';
    const rData = typeof r.base64Data === 'string' ? r.base64Data.trim() : '';
    if (!rMime.startsWith('image/') || rData.length < 64 || rData.length > 6_000_000) {
      continue;
    }
    references.push({
      role: typeof r.role === 'string' ? r.role.slice(0, 40) : 'reference',
      label: typeof r.label === 'string' ? r.label.slice(0, 160) : 'Reference Image',
      mimeType: rMime,
      base64Data: rData
    });
  }

  const sceneNumber =
    typeof body.sceneNumber === 'number' && Number.isFinite(body.sceneNumber)
      ? body.sceneNumber
      : null;
  const shotCode =
    typeof body.shotCode === 'string' && body.shotCode.trim()
      ? body.shotCode.trim().slice(0, 32)
      : undefined;

  const exp = (body.expectedSummary as Record<string, unknown> | undefined) || {};
  const expectedSummary = {
    charactersEn: typeof exp.charactersEn === 'string' ? exp.charactersEn.slice(0, 1800) : '',
    locationEn: typeof exp.locationEn === 'string' ? exp.locationEn.slice(0, 1200) : '',
    styleEn: typeof exp.styleEn === 'string' ? exp.styleEn.slice(0, 800) : '',
    actionEn: typeof exp.actionEn === 'string' ? exp.actionEn.slice(0, 1000) : '',
    continuityNoteEn:
      typeof exp.continuityNoteEn === 'string' ? exp.continuityNoteEn.slice(0, 500) : ''
  };

  return {
    ok: true,
    data: {
      slotKey,
      sceneNumber,
      shotCode,
      targetImage: { mimeType, base64Data },
      references,
      expectedSummary
    }
  };
}

function clampScore(v: unknown): number {
  const num = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(100, Math.round(num)));
}

export function normalizeVisionAuditResponse(
  rawParsed: unknown,
  meta: { slotKey: string; sceneNumber: number | null; shotCode?: string }
): VisionContinuityAuditResult {
  if (!rawParsed || typeof rawParsed !== 'object') {
    throw new Error('Phản hồi kiểm duyệt từ Gemini Vision không đúng định dạng JSON.');
  }
  const obj = rawParsed as Record<string, unknown>;
  const rawScores = (obj.scores as Record<string, unknown> | undefined) || obj;

  const character = clampScore(rawScores.character ?? rawScores.characterScore);
  const outfit = clampScore(rawScores.outfit ?? rawScores.outfitScore);
  const location = clampScore(rawScores.location ?? rawScores.locationScore);
  const styleColor = clampScore(rawScores.styleColor ?? rawScores.styleColorScore);

  const computedAvg = Math.round((character + outfit + location + styleColor) / 4);
  const overallScore =
    obj.overallScore !== undefined && Number.isFinite(Number(obj.overallScore))
      ? clampScore(obj.overallScore)
      : computedAvg;

  const status: VisionContinuityAuditResult['status'] =
    overallScore >= 82 && character >= 75 && location >= 75
      ? 'pass'
      : overallScore >= 65
        ? 'warn'
        : 'fail';

  const rawIssues = Array.isArray(obj.driftIssuesVi) ? obj.driftIssuesVi : [];
  const driftIssuesVi = rawIssues
    .map((x) => (typeof x === 'string' ? x.trim() : ''))
    .filter(Boolean)
    .slice(0, 6);

  const fixPromptPatchEn = sanitizeEnglishPromptSegment(
    typeof obj.fixPromptPatchEn === 'string' ? obj.fixPromptPatchEn : ''
  );

  return {
    slotKey: meta.slotKey,
    sceneNumber: meta.sceneNumber,
    shotCode: meta.shotCode,
    overallScore,
    scores: {
      character,
      outfit,
      location,
      styleColor
    },
    status,
    driftIssuesVi,
    fixPromptPatchEn,
    auditedAt: new Date().toISOString()
  };
}

export function applyVisionFixPatchToPromptEn(basePromptEn: string, fixPromptPatchEn: string): string {
  const cleanPatch = sanitizeEnglishPromptSegment(fixPromptPatchEn);
  if (!cleanPatch) return basePromptEn;
  const stripped = basePromptEn
    .replace(/\n\nCONTINUITY CORRECTION PATCH:\n[\s\S]*?(?=\n\n[A-Z]|$)/g, '')
    .trim();
  return `${stripped}\n\nCONTINUITY CORRECTION PATCH:\n${cleanPatch}`;
}
