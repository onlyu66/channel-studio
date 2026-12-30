import { AgentResultPayload, ChannelStyleLock } from '../types/domain';
import type { EffectiveVideoDurationPolicy } from '../config/durationPresets';
import {
  CleanSceneFrame,
  syncImageAndVideoStoryboards
} from './cleanFrameStoryboard';
import {
  detectLexicalDialectMismatch,
  extractCharacterSidesFromText,
  hasDynamicCameraMovement,
  validateImageVideoPackAlignment
} from './sceneConsistencyEngine';

/** Khóa cứng tối đa đúng 1 lượt tự vá bằng AI cho mỗi lần chạy Agent. */
export const MAX_AUTO_SURGICAL_REPAIR_PASSES = 1;

export type ProductionAgentStep = 'image_gen' | 'video_gen';
export type ProductionLintSeverity = 'ERROR' | 'WARNING';

export type ProductionLintCode =
  | 'LIPSYNC_OCCLUSION'
  | 'PROP_DUPLICATION_RISK'
  | 'BLOCKING_DRIFT_6A_6B'
  | 'VOICEOVER_SPEAKER_MISMATCH'
  | 'MOTION_PROMPT_BLOATED'
  | 'ACTION_DRIFT_6A_6B'
  | 'FULL_BODY_HEAVY_LOCOMOTION'
  | 'RED_SMUDGE_BLOOD_RISK'
  | 'ACCENT_INCONSISTENCY'
  | 'WET_SHEER_FABRIC_RISK'
  | 'HEAVY_PROP_ONE_HAND_RISK'
  | 'CAUSALITY_PREMATURE_RESULT'
  | 'UNRESOLVED_SETUP_ACTION'
  | 'VANISHING_CHARACTER_RISK'
  | 'CAMERA_MONOTONY_WARNING'
  | 'DURATION_TARGET_DRIFT'
  | 'DIALECT_LEXICAL_DRIFT_RISK';

export interface ProductionLintIssue {
  code: ProductionLintCode;
  severity: ProductionLintSeverity;
  step: ProductionAgentStep;
  shotCode?: string;
  path?: string;
  messageVi: string;
  fixInstructionEn: string;
}

export interface ProductionQualityAuditMeta {
  autoPatchedNotes: string[];
  autoRepairedByAi: boolean;
  repairPassesUsed: number;
  repairFallbackUsed: boolean;
  remainingErrorCount: number;
  remainingWarningCount: number;
  auditedAt: string;
}

export interface ProductionAutoPatchResult {
  patchedResult: AgentResultPayload;
  autoPatchedNotes: string[];
  changed: boolean;
}

export interface ProductionLintResult {
  issues: ProductionLintIssue[];
  errors: ProductionLintIssue[];
  warnings: ProductionLintIssue[];
  errorCount: number;
  warningCount: number;
  passed: boolean;
}

export interface ImageToVideoHandoffShotLock {
  shot_code: string;
  scene: number;
  camera_angle?: string;
  location_id?: string;
  characters_present: string[];
  spatial_blocking?: string;
  character_sides_lock?: Record<string, 'left' | 'right'>;
  start_frame_action_props_en?: string;
  next_shot_preview?: string;
}

export interface ImageToVideoHandoffLock {
  total_shots: number;
  required_shot_codes: string[];
  cast_voice_roster: Array<{
    code: string;
    name: string;
    role_vi?: string;
    gender_hint: 'male' | 'female' | 'unknown';
  }>;
  shots: ImageToVideoHandoffShotLock[];
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function cloneJson<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

function normalizeShotCode(rawShotCode: unknown, rawShotId: unknown, sceneNum: number): string {
  const candidate = String(rawShotCode || rawShotId || '')
    .trim()
    .toUpperCase();
  if (candidate) return candidate;
  return `${Math.max(1, Math.round(sceneNum || 1))}A`;
}

function normalizeCharCode(raw: unknown): string {
  const s = String(raw ?? '')
    .trim()
    .toUpperCase();
  if (!s) return '';
  const match = s.match(/^CHAR[_-]?(\d+)$/i);
  if (match) {
    return `CHAR_${match[1].padStart(2, '0')}`;
  }
  return s;
}

function isNarratorOrEmptySpeaker(raw: unknown): boolean {
  const norm = normalizeCharCode(raw);
  return (
    !norm ||
    norm === 'NARRATOR' ||
    norm === 'HOST' ||
    norm === 'VOICEOVER' ||
    norm === 'OFF_CAMERA' ||
    norm === 'SILENT' ||
    norm === 'NONE' ||
    norm === 'N/A'
  );
}

function stripVietnameseDiacritics(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

function countWords(text: string): number {
  const cleaned = String(text || '').trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

/**
 * Loại bỏ `core.quality_audit_meta` khỏi bản sao payload trước khi gửi vào prompt
 * (cả `contextBuilder.ts` 6a → 6b lẫn payload gọi Surgical Self-Repair) để giữ prompt sạch và tiết kiệm token.
 */
export function stripQualityAuditMetaFromResult(
  result: AgentResultPayload | null | undefined
): AgentResultPayload | null {
  if (!result || !isPlainObject(result)) return null;
  const cloned = cloneJson(result);
  if (isPlainObject(cloned.core) && 'quality_audit_meta' in cloned.core) {
    delete (cloned.core as Record<string, unknown>).quality_audit_meta;
  }
  return cloned;
}

/**
 * Đính kèm metadata kiểm định nhẹ không phá vỡ schema vào `result.core.quality_audit_meta`.
 */
export function attachQualityAuditMetaToResult(
  result: AgentResultPayload,
  meta: ProductionQualityAuditMeta
): AgentResultPayload {
  const cloned = cloneJson(result);
  const coreObj = isPlainObject(cloned.core) ? cloned.core : {};
  cloned.core = {
    ...coreObj,
    quality_audit_meta: meta
  };
  return cloned;
}

export function extractQualityAuditMeta(
  result: AgentResultPayload | null | undefined
): ProductionQualityAuditMeta | null {
  if (!result || !isPlainObject(result.core)) return null;
  const raw = (result.core as Record<string, unknown>).quality_audit_meta;
  if (!isPlainObject(raw)) return null;
  return {
    autoPatchedNotes: Array.isArray(raw.autoPatchedNotes)
      ? raw.autoPatchedNotes.map((s) => String(s)).filter(Boolean)
      : [],
    autoRepairedByAi: Boolean(raw.autoRepairedByAi),
    repairPassesUsed: Number.isFinite(Number(raw.repairPassesUsed)) ? Number(raw.repairPassesUsed) : 0,
    repairFallbackUsed: Boolean(raw.repairFallbackUsed),
    remainingErrorCount: Number.isFinite(Number(raw.remainingErrorCount))
      ? Number(raw.remainingErrorCount)
      : 0,
    remainingWarningCount: Number.isFinite(Number(raw.remainingWarningCount))
      ? Number(raw.remainingWarningCount)
      : 0,
    auditedAt: String(raw.auditedAt || '')
  };
}

const MALE_CAST_HINT_RE =
  /\b(?:man|male|boy|gentleman|husband|father|dad|son|brother|uncle|grandfather|grandpa|boyfriend|groom|widower|mr\.?|he\b|his\b|bearded|mustache|stubble)\b/i;
const FEMALE_CAST_HINT_RE =
  /\b(?:woman|female|girl|lady|wife|mother|mom|daughter|sister|aunt|grandmother|grandma|girlfriend|bride|widow|mrs\.?|ms\.?|she\b|her\b|blouse|skirt|dress|ao dai|hair bun|ponytail)\b/i;

const MALE_VI_HINT_RE =
  /(?:^|[\s,.;:()/-])(?:nam|dan ong|con trai|chong|bo|cha|ong|anh|chu|bac trai|cau|anh trai|em trai|chu re|trai)(?:$|[\s,.;:()/-])/i;
const FEMALE_VI_HINT_RE =
  /(?:^|[\s,.;:()/-])(?:nu|phu nu|con gai|vo|me|ma|ba|chi|co|di|bac gai|mo|chi gai|em gai|con dau|co dau|gai)(?:$|[\s,.;:()/-])/i;

export function inferCharacterGenderFromCastEntry(entry: Record<string, unknown>): 'male' | 'female' | 'unknown' {
  const enText = [entry.visual_dna_en, entry.default_outfit_en]
    .map((v) => String(v || '').trim())
    .filter(Boolean)
    .join(' ');
  const viText = stripVietnameseDiacritics(
    [entry.role_vi, entry.visual_dna_vi, entry.name]
      .map((v) => String(v || '').trim())
      .filter(Boolean)
      .join(' ')
  );

  let maleScore = 0;
  let femaleScore = 0;

  if (MALE_CAST_HINT_RE.test(enText)) maleScore += 2;
  if (FEMALE_CAST_HINT_RE.test(enText)) femaleScore += 2;
  if (MALE_VI_HINT_RE.test(viText)) maleScore += 2;
  if (FEMALE_VI_HINT_RE.test(viText)) femaleScore += 2;

  if (maleScore > femaleScore) return 'male';
  if (femaleScore > maleScore) return 'female';
  return 'unknown';
}

function summarizeStartFrameActionAndProps(basePromptEn: string, visualGoal?: string): string | undefined {
  const cleanedPrompt = String(basePromptEn || '')
    .replace(/\b(?:zero\s+text|no\s+text|no\s+letters|no\s+watermark|no\s+typography|35mm\s+cinema\s+still|shallow\s+depth\s+of\s+field)[^.,;]*/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,\s.;]+|[,\s.;]+$/g, '')
    .trim();

  const source = cleanedPrompt || String(visualGoal || '').trim();
  if (!source) return undefined;
  if (source.length <= 180) return source;
  const sliced = source.slice(0, 180);
  const lastBreak = Math.max(sliced.lastIndexOf('.'), sliced.lastIndexOf(','), sliced.lastIndexOf(' '));
  return `${(lastBreak > 110 ? sliced.slice(0, lastBreak) : sliced).trimEnd()}…`;
}

/**
 * Sinh chuỗi tóm tắt ngắn gọn (<= 100 ký tự) trạng thái của shot kế tiếp (N+1)
 * để Agent 6b biết trước biến cố/chuyển cảnh (ướt, bỏ khăn, rời phòng...) và viết động tác nối mượt ở cuối shot N.
 */
export function buildCompactNextShotPreview(
  nextRaw: unknown,
  nextIdx: number
): string | undefined {
  if (!isPlainObject(nextRaw)) return undefined;
  const nextSceneNum = Number(nextRaw.scene) || nextIdx + 1;
  const nextShotCode = normalizeShotCode(nextRaw.shot_code, nextRaw.shot_id, nextSceneNum);
  const nextLoc = String(nextRaw.location_id || '').trim();
  const nextChars = Array.isArray(nextRaw.characters_present)
    ? nextRaw.characters_present.map((c) => normalizeCharCode(c)).filter(Boolean)
    : [];
  const nextPrompt = String(nextRaw.base_prompt_en || nextRaw.prompt_en || '').trim();
  const nextGoal = String(nextRaw.visual_goal || '').trim();

  const headerParts = [nextLoc, nextChars.length > 0 ? nextChars.join(',') : ''].filter(Boolean);
  const prefix = `${nextShotCode}${headerParts.length > 0 ? ` (${headerParts.join(' · ')})` : ''}`;

  // Ưu tiên gom tín hiệu trạng thái chuyển tiếp nổi bật (ướt, tháo đồ, ngã, rời đi...)
  const stateSignals: string[] = [];
  if (/\b(?:soaked|drenched|dripping\s+wet|wet\s+hair|wet\s+clothes|splashed)\b/i.test(nextPrompt)) {
    stateSignals.push('wet/soaked');
  }
  if (/\b(?:bareheaded|without\s+(?:the\s+|her\s+|his\s+)?(?:headband|mourning|apron|hat)|lies\s+on\s+the\s+floor|dropped\s+on\s+the\s+floor)\b/i.test(nextPrompt)) {
    stateSignals.push('item removed/on floor');
  }
  if (/\b(?:knocked\s+down|reeling|holding\s+(?:his|her)\s+cheek|red\s+cheek|falls?\s+to\s+the\s+floor|kneeling|crouched)\b/i.test(nextPrompt)) {
    stateSignals.push('impact/fallen');
  }
  if (/\b(?:leaves?|walking\s+out|slips?\s+out|doorway|exiting)\b/i.test(nextPrompt)) {
    stateSignals.push('exiting');
  }

  const rawSnippet = summarizeStartFrameActionAndProps(nextPrompt, nextGoal) || '';
  const detail =
    stateSignals.length > 0
      ? `${stateSignals.join(', ')}${rawSnippet ? `; ${rawSnippet}` : ''}`
      : rawSnippet;

  const full = detail ? `${prefix}: ${detail}` : prefix;
  if (full.length <= 100) return full;
  const sliced = full.slice(0, 99);
  const lastBreak = Math.max(sliced.lastIndexOf(','), sliced.lastIndexOf(' '));
  return `${(lastBreak > 60 ? sliced.slice(0, lastBreak) : sliced).trimEnd()}…`;
}

/**
 * Xây dựng khối `handoff_lock_6a` gọn từ kết quả Bước 6a (`image_gen`) để nhúng vào context Bước 6b (`video_gen`).
 * Không chứa `quality_audit_meta`, giữ đủ khóa shot_code, camera_angle, location_id, characters_present,
 * spatial_blocking, character_sides_lock, tóm tắt hành động/đạo cụ Start Frame và `next_shot_preview`.
 */
export function buildImageToVideoHandoffLock(
  rawImageResult: AgentResultPayload | null | undefined
): ImageToVideoHandoffLock | null {
  const cleanImage = stripQualityAuditMetaFromResult(rawImageResult);
  if (!cleanImage) return null;

  const core = isPlainObject(cleanImage.core) ? cleanImage.core : {};
  const platform = isPlainObject(cleanImage.platform) ? cleanImage.platform : {};
  const rawScenes = Array.isArray(platform.scene_images) ? platform.scene_images : [];
  if (rawScenes.length === 0) return null;

  const rawCast = Array.isArray(core.cast_sheet) ? core.cast_sheet : [];
  const castVoiceRoster: ImageToVideoHandoffLock['cast_voice_roster'] = [];
  for (const item of rawCast) {
    if (!isPlainObject(item)) continue;
    const code = normalizeCharCode(item.code);
    if (!code) continue;
    const name = String(item.name || code).trim();
    const roleVi = String(item.role_vi || '').trim();
    castVoiceRoster.push({
      code,
      name,
      ...(roleVi ? { role_vi: roleVi } : {}),
      gender_hint: inferCharacterGenderFromCastEntry(item)
    });
  }

  const shots: ImageToVideoHandoffShotLock[] = [];
  const requiredShotCodes: string[] = [];

  rawScenes.forEach((raw, idx) => {
    if (!isPlainObject(raw)) return;
    const sceneNum = Number(raw.scene) || idx + 1;
    const shotCode = normalizeShotCode(raw.shot_code, raw.shot_id, sceneNum);
    requiredShotCodes.push(shotCode);

    const charactersPresent = Array.isArray(raw.characters_present)
      ? raw.characters_present.map((c) => normalizeCharCode(c)).filter(Boolean)
      : [];
    const spatialBlocking = String(raw.spatial_blocking || '').trim() || undefined;
    const basePromptEn = String(raw.base_prompt_en || raw.prompt_en || '').trim();
    const sidesMap = extractCharacterSidesFromText(
      [spatialBlocking, basePromptEn].filter(Boolean).join('. ')
    );
    const characterSidesLock: Record<string, 'left' | 'right'> = {};
    for (const [charCode, side] of sidesMap.entries()) {
      characterSidesLock[charCode] = side;
    }

    const summary = summarizeStartFrameActionAndProps(
      basePromptEn,
      String(raw.visual_goal || '').trim()
    );
    const nextShotPreview =
      idx + 1 < rawScenes.length ? buildCompactNextShotPreview(rawScenes[idx + 1], idx + 1) : undefined;

    shots.push({
      shot_code: shotCode,
      scene: sceneNum,
      ...(raw.camera_angle ? { camera_angle: String(raw.camera_angle).trim() } : {}),
      ...(raw.location_id ? { location_id: String(raw.location_id).trim() } : {}),
      characters_present: charactersPresent,
      ...(spatialBlocking ? { spatial_blocking: spatialBlocking } : {}),
      ...(Object.keys(characterSidesLock).length > 0 ? { character_sides_lock: characterSidesLock } : {}),
      ...(summary ? { start_frame_action_props_en: summary } : {}),
      ...(nextShotPreview ? { next_shot_preview: nextShotPreview } : {})
    });
  });

  if (shots.length === 0) return null;

  return {
    total_shots: shots.length,
    required_shot_codes: requiredShotCodes,
    cast_voice_roster: castVoiceRoster,
    shots
  };
}

// ============================================================================
// TẦNG 2A: AUTO-PATCH 0 TOKEN (DETERMINISTIC, ZERO SCHEMA BREAKAGE)
// ============================================================================

const GARBAGE_NONE_RE = /^(?:none|n\/a|na|null|nil|undefined|không\s*có|khong\s*co|-+)$/i;

function isGarbageNoneString(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return GARBAGE_NONE_RE.test(trimmed);
}

const MOTION_BOILERPLATE_PATTERNS: RegExp[] = [
  /(?:^|\s+)Hold\s+exact\s+Start\s+Frame[^.!?\n]*[.!?]?/gi,
  /(?:^|\s+)Start\s+from\s+the\s+exact\s+Start\s+Frame[^.!?\n]*[.!?]?/gi,
  /(?:^|\s+)Others\s+keep\s+mouths?\s+closed\.?/gi
];

function stripSystemBoilerplateFromMotionPrompt(rawMotion: string): {
  cleaned: string;
  changed: boolean;
} {
  const original = String(rawMotion || '');
  let next = original;
  for (const re of MOTION_BOILERPLATE_PATTERNS) {
    next = next.replace(re, ' ');
  }
  next = next
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,;!?])/g, '$1')
    .replace(/^[.,;\s]+/, '')
    .trim();

  // Không bao giờ xóa trắng hoàn toàn motion_prompt_en nếu toàn bộ chuỗi là boilerplate
  if (!next) {
    return { cleaned: original.trim(), changed: false };
  }
  return { cleaned: next, changed: next !== original.trim() };
}

/**
 * Tầng 2 — Auto-Patch 0 token: chuẩn hóa tự động các lỗi định lượng/rác có thể sửa chắc chắn 100% bằng TypeScript
 * mà không cần gọi LLM và không làm phá vỡ schema của `agentOutputSchemas.ts`.
 */
export function autoPatchProductionJson(
  agentId: ProductionAgentStep,
  result: AgentResultPayload
): ProductionAutoPatchResult {
  const patched = cloneJson(result);
  const autoPatchedNotes: string[] = [];
  const core = isPlainObject(patched.core) ? patched.core : {};
  const platform = isPlainObject(patched.platform) ? patched.platform : {};
  patched.core = core;
  patched.platform = platform;

  let cleanedGarbageCount = 0;

  if (agentId === 'image_gen') {
    // Dọn rác "none"/"N/A" CHỈ trên các trường cho phép chuỗi rỗng / tùy chọn trong agentOutputSchemas.ts
    if (Array.isArray(core.cast_sheet)) {
      for (const entry of core.cast_sheet) {
        if (!isPlainObject(entry)) continue;
        if (isGarbageNoneString(entry.signature_props_en)) {
          entry.signature_props_en = '';
          cleanedGarbageCount += 1;
        }
      }
    }
    if (Array.isArray(core.scene_bible)) {
      for (const loc of core.scene_bible) {
        if (!isPlainObject(loc)) continue;
        if (isGarbageNoneString(loc.key_props_en)) {
          loc.key_props_en = '';
          cleanedGarbageCount += 1;
        }
      }
    }
    if (isPlainObject(platform.cover_image) && isGarbageNoneString(platform.cover_image.overlay_text_vi)) {
      platform.cover_image.overlay_text_vi = '';
      cleanedGarbageCount += 1;
    }
    if (Array.isArray(platform.scene_images)) {
      for (const scene of platform.scene_images) {
        if (!isPlainObject(scene)) continue;
        if (isGarbageNoneString(scene.overlay_text_vi)) {
          scene.overlay_text_vi = '';
          cleanedGarbageCount += 1;
        }
        if (isGarbageNoneString(scene.spatial_blocking)) {
          scene.spatial_blocking = '';
          cleanedGarbageCount += 1;
        }
        if ('outfit_override_en' in scene && isGarbageNoneString(scene.outfit_override_en)) {
          delete scene.outfit_override_en;
          cleanedGarbageCount += 1;
        }
      }
    }
  } else if (agentId === 'video_gen') {
    const clips = Array.isArray(platform.scene_clips) ? platform.scene_clips : [];
    const voiceover = isPlainObject(platform.voiceover) ? platform.voiceover : null;

    let strippedBoilerplateShots = 0;
    const spokenLinesInOrder: string[] = [];
    let totalDurationSec = 0;
    let validDurationClips = 0;

    for (const clip of clips) {
      if (!isPlainObject(clip)) continue;

      const speechMode = String(clip.speech_mode || '').trim();

      // 1. Dọn chuỗi rác "none"/"N/A" trên các trường cho phép chuỗi rỗng của scene_clips
      if (isGarbageNoneString(clip.on_screen_caption_vi)) {
        clip.on_screen_caption_vi = '';
        cleanedGarbageCount += 1;
      }
      if (isGarbageNoneString(clip.spoken_line_vi)) {
        clip.spoken_line_vi = '';
        cleanedGarbageCount += 1;
      }
      if (isGarbageNoneString(clip.speaker_code)) {
        clip.speaker_code = '';
        cleanedGarbageCount += 1;
      }
      if (isGarbageNoneString(clip.delivery_tone_en)) {
        clip.delivery_tone_en = '';
        cleanedGarbageCount += 1;
      }

      // 2. Gọt boilerplate hệ thống bị rò vào motion_prompt_en
      if (typeof clip.motion_prompt_en === 'string' && clip.motion_prompt_en.trim()) {
        const stripped = stripSystemBoilerplateFromMotionPrompt(clip.motion_prompt_en);
        if (stripped.changed) {
          clip.motion_prompt_en = stripped.cleaned;
          strippedBoilerplateShots += 1;
        }
      }

      // 3. Gom spoken_line_vi theo đúng thứ tự scene_clips (bỏ qua cảnh silent hoặc dòng rỗng)
      const spokenLine = String(clip.spoken_line_vi || '').trim();
      if (speechMode !== 'silent' && spokenLine) {
        spokenLinesInOrder.push(spokenLine.replace(/\s+/g, ' '));
      }

      // 4. Cộng dồn duration_sec
      const dur = Number(clip.duration_sec);
      if (Number.isFinite(dur) && dur > 0) {
        totalDurationSec += dur;
        validDurationClips += 1;
      }
    }

    if (strippedBoilerplateShots > 0) {
      autoPatchedNotes.push(
        `Đã gọt boilerplate hệ thống khỏi motion_prompt_en ở ${strippedBoilerplateShots} cảnh.`
      );
    }

    if (voiceover && clips.length > 0) {
      // Ép clean_text_vi khớp 100% chuỗi ghép từ spoken_line_vi theo đúng thứ tự scene_clips
      const expectedCleanText = spokenLinesInOrder.join(' ').replace(/\s{2,}/g, ' ').trim();
      const currentCleanText = String(voiceover.clean_text_vi || '')
        .replace(/\s{2,}/g, ' ')
        .trim();
      if (expectedCleanText && currentCleanText !== expectedCleanText) {
        voiceover.clean_text_vi = expectedCleanText;
        autoPatchedNotes.push(
          'Đã đồng bộ platform.voiceover.clean_text_vi khớp 100% thứ tự spoken_line_vi của scene_clips.'
        );
      }

      // Ép estimated_duration_sec bằng đúng tổng làm tròn duration_sec của scene_clips
      if (validDurationClips > 0) {
        const roundedDuration = Math.round(totalDurationSec);
        const currentDuration = Number(voiceover.estimated_duration_sec);
        if (!Number.isFinite(currentDuration) || currentDuration !== roundedDuration) {
          voiceover.estimated_duration_sec = roundedDuration;
          autoPatchedNotes.push(
            `Đã đồng bộ platform.voiceover.estimated_duration_sec = ${roundedDuration}s (tổng scene_clips).`
          );
        }
      }
    }
  }

  if (cleanedGarbageCount > 0) {
    autoPatchedNotes.push(
      `Đã dọn ${cleanedGarbageCount} giá trị rác ("none"/"N/A") về chuỗi rỗng an toàn.`
    );
  }

  return {
    patchedResult: patched,
    autoPatchedNotes,
    changed: autoPatchedNotes.length > 0
  };
}

// ============================================================================
// TẦNG 2B: PRODUCTION QUALITY LINTER (ERROR + WARNING, CHỐNG BÁO GIẢ)
// ============================================================================

const NEGATED_ACTION_CLAUSE_RE =
  /\b(?:without|no|never|not|avoid(?:s|ing)?|refrains?\s+from|keeps?\s+(?:(?:his|her|their)\s+)?hands?\s+away\s+from)\s+[^.,;]+/gi;

// Chỉ bắt hành động tay/đồ vật che miệng hoặc mặt; tuyệt đối KHÔNG bắt biểu cảm thụ động ("tears on cheeks", "red-rimmed eyes", "crying")
const ACTIVE_MOUTH_FACE_OCCLUSION_PATTERNS: RegExp[] = [
  /\b(?:covers?|covering|cups?|cupping|claps?|clapping|presses?|pressing|puts?|putting|brings?|bringing|raises?|raising|lifts?|lifting|holds?|holding|places?|placing)\s+(?:(?:his|her|their|one|a|both)\s+)?(?:hand|hands|palm|palms|fingers?|fist|sleeve|cloth|tissue|handkerchief|napkin|towel|arm|cup|mug|glass|bottle|phone)\s+(?:over|to|against|across|on|in\s+front\s+of)\s+(?:(?:his|her|their)\s+)?(?:mouth|lips|face)\b/i,
  /\b(?:covers?|covering)\s+(?:(?:his|her|their)\s+)?(?:mouth|lips)\b/i,
  /\b(?:hand|hands|fingers?|palm|sleeve|tissue|cloth|handkerchief)\s+(?:over|to|against|covering|blocking)\s+(?:(?:his|her|their)\s+)?(?:mouth|lips|face)\b/i,
  /\b(?:wipes?|wiping|dabs?|dabbing|rubs?|rubbing|brushes?\s+away)\s+(?:away\s+)?(?:(?:his|her|their)\s+)?(?:face|mouth|lips|tears|cheeks?|eyes?|nose)\b/i,
  /\b(?:eats?|eating|chews?|chewing|drinks?|drinking|sips?|sipping|gulps?|gulping|takes?\s+a\s+(?:bite|sip)|bites?\s+into\s+(?:a|an|the|his|her|some)?\s*(?:food|bread|rice|noodles?|apple|fruit|snack|cake|bun|meat|sandwich|bánh|phở|cơm)|puts?\s+(?:food|a\s+spoon|chopsticks|rice|noodles?|bread|snack|cup|glass)\s+(?:into|to)\s+(?:(?:his|her|their)\s+)?mouth)\b/i
];

function detectActiveLipsyncOcclusion(
  text: string,
  speakerCode?: string | null
): string | null {
  const raw = String(text || '').trim();
  if (!raw) return null;

  const normalizedSpeaker = speakerCode ? normalizeCharCode(speakerCode) : '';
  const clauses = raw
    .split(/[.;\n]+|\b(?:while|whereas|meanwhile)\b/i)
    .map((c) => c.trim())
    .filter(Boolean);

  for (const clause of clauses) {
    // Nếu mệnh đề chỉ gắn đích danh nhân vật KHÁC speaker_code (listener) thì bỏ qua
    if (normalizedSpeaker && /^CHAR_\d+$/.test(normalizedSpeaker)) {
      const mentionedChars = Array.from(
        new Set((clause.match(/\bCHAR_\d+\b/gi) || []).map((c) => normalizeCharCode(c)))
      );
      if (mentionedChars.length > 0 && !mentionedChars.includes(normalizedSpeaker)) {
        continue;
      }
    }

    const withoutNegation = clause.replace(NEGATED_ACTION_CLAUSE_RE, ' ').replace(/\s{2,}/g, ' ').trim();
    if (!withoutNegation) continue;

    for (const pattern of ACTIVE_MOUTH_FACE_OCCLUSION_PATTERNS) {
      const match = withoutNegation.match(pattern);
      if (match) {
        return match[0].trim();
      }
    }
  }
  return null;
}

const IMAGE_SPEAKING_INTENT_RE =
  /\b(?:speaking|speaks|talking|talks|shouting|shouts|arguing|argues|saying|says|mid-sentence|mouth\s+open\s+speaking)\b/i;

// Danh mục rộng các phụ kiện/đạo cụ có thể tháo bỏ hoặc biến đổi theo cảnh
interface RemovablePropSpec {
  id: string;
  label: string;
  isHeadgear?: boolean;
  matchRe: RegExp;
  nounPattern: string;
}

const REMOVABLE_PROP_SPECS: RemovablePropSpec[] = [
  {
    id: 'mourning_headband',
    label: 'mourning headband / headband',
    isHeadgear: true,
    matchRe: /\b(?:(?:white\s+)?mourning\s+headband|headband|khăn\s*tang|khan\s*tang)\b/i,
    nounPattern: '(?:(?:white\\s+)?mourning\\s+headband|headband|mourning\\s+band|cloth\\s+band|khăn\\s*tang)'
  },
  {
    id: 'helmet',
    label: 'helmet',
    isHeadgear: true,
    matchRe: /\b(?:helmet|hard\s*hat|motorbike\s+helmet)\b/i,
    nounPattern: '(?:motorbike\\s+)?helmet|hard\\s*hat'
  },
  {
    id: 'hat_cap',
    label: 'hat / cap',
    isHeadgear: true,
    matchRe: /\b(?:conical\s+hat|straw\s+hat|sun\s+hat|baseball\s+cap|bucket\s+hat|beanie|beret|cap|hat|nón\s*lá)\b/i,
    nounPattern: '(?:conical\\s+hat|straw\\s+hat|sun\\s+hat|baseball\\s+cap|bucket\\s+hat|beanie|beret|cap|hat|nón\\s*lá)'
  },
  {
    id: 'veil_bandana',
    label: 'veil / bandana / headscarf',
    isHeadgear: true,
    matchRe: /\b(?:veil|headscarf|bandana|turban|kerchief)\b/i,
    nounPattern: 'veil|headscarf|bandana|turban|kerchief'
  },
  {
    id: 'scarf_shawl',
    label: 'scarf / shawl',
    matchRe: /\b(?:scarf|shawl|muffler)\b/i,
    nounPattern: 'scarf|shawl|muffler'
  },
  {
    id: 'raincoat',
    label: 'raincoat / poncho',
    matchRe: /\b(?:raincoat|rain\s+poncho|poncho)\b/i,
    nounPattern: 'raincoat|rain\\s+poncho|poncho'
  },
  {
    id: 'coat_jacket',
    label: 'coat / jacket / cardigan',
    matchRe: /\b(?:overcoat|trench\s+coat|rain\s+jacket|coat|jacket|cardigan|hoodie|blazer|vest)\b/i,
    nounPattern: 'overcoat|trench\\s+coat|rain\\s+jacket|coat|jacket|cardigan|hoodie|blazer|vest'
  },
  {
    id: 'apron',
    label: 'apron',
    matchRe: /\b(?:apron|tạp\s*dề)\b/i,
    nounPattern: 'apron|tạp\\s*dề'
  },
  {
    id: 'mask',
    label: 'face mask',
    matchRe: /\b(?:face\s+mask|surgical\s+mask|medical\s+mask|mask)\b/i,
    nounPattern: '(?:face\\s+|surgical\\s+|medical\\s+)?mask'
  },
  {
    id: 'sunglasses',
    label: 'sunglasses',
    matchRe: /\b(?:sunglasses|shades)\b/i,
    nounPattern: 'sunglasses|shades'
  },
  {
    id: 'gloves',
    label: 'gloves',
    matchRe: /\b(?:gloves|rubber\s+gloves|work\s+gloves)\b/i,
    nounPattern: '(?:rubber\\s+|work\\s+)?gloves'
  },
  {
    id: 'umbrella',
    label: 'umbrella',
    matchRe: /\b(?:umbrella|parasol)\b/i,
    nounPattern: 'umbrella|parasol'
  },
  {
    id: 'bag',
    label: 'bag / backpack / purse',
    matchRe: /\b(?:shopping\s+bag|plastic\s+bag|tote\s+bag|shoulder\s+bag|handbag|backpack|satchel|briefcase|purse|messenger\s+bag|bag|basket|suitcase)\b/i,
    nounPattern: '(?:shopping\\s+|plastic\\s+|tote\\s+|shoulder\\s+|messenger\\s+)?bag|handbag|backpack|satchel|briefcase|purse|basket|suitcase'
  },
  {
    id: 'bucket',
    label: 'bucket / pail',
    matchRe: /\b(?:bucket|pail|mop\s+bucket|water\s+bucket)\b/i,
    nounPattern: '(?:mop\\s+|water\\s+|plastic\\s+|metal\\s+)?(?:bucket|pail)'
  },
  {
    id: 'phone',
    label: 'phone / smartphone',
    matchRe: /\b(?:smartphone|mobile\s+phone|cellphone|cell\s+phone|phone)\b/i,
    nounPattern: 'smartphone|mobile\\s+phone|cellphone|cell\\s+phone|phone'
  },
  {
    id: 'handheld_tool',
    label: 'handheld prop (broom / mop / tray / towel / bowl / cup / notebook / envelope)',
    matchRe: /\b(?:broom|mop|tray|towel|handkerchief|bowl|plate|cup|mug|teapot|bottle|notebook|ledger|folder|envelope|letter|wallet|keys|bouquet|candle|lantern|box)\b/i,
    nounPattern: 'broom|mop|tray|towel|handkerchief|bowl|plate|cup|mug|teapot|bottle|notebook|ledger|folder|envelope|letter|wallet|keys|bouquet|candle|lantern|box'
  }
];

const BAREHEADED_SIGNAL_RE =
  /\b(?:bareheaded|bare-headed|bare\s+head|head\s+uncovered|uncovered\s+head|without\s+(?:any\s+)?(?:headband|hat|cap|helmet|veil|headscarf|bandana)|no\s+(?:headband|hat|cap|helmet|veil))\b/i;

function escapeRegexLiteral(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasPropStateChangeInScene(
  sceneText: string,
  spec: RemovablePropSpec,
  matchedPhrase: string
): boolean {
  if (!sceneText) return false;

  if (spec.isHeadgear && BAREHEADED_SIGNAL_RE.test(sceneText)) {
    return true;
  }

  const exactPhrasePattern = escapeRegexLiteral(matchedPhrase.trim()).replace(/\s+/g, '\\s+');
  const combinedNoun = `(?:${exactPhrasePattern}|${spec.nounPattern})`;

  const verbBeforeNounRe = new RegExp(
    `\\b(?:without|no\\s+longer\\s+(?:wearing|holding|carrying)|removes?|removing|removed|takes?\\s+off|taking\\s+off|took\\s+off|pulls?\\s+off|pulling\\s+off|unbuttons?|unbuttoning|unties?|untying|unwraps?|unwrapping|drops?|dropping|dropped|sets?\\s+down|setting\\s+down|puts?\\s+down|putting\\s+down|places?\\s+down|leaves?\\s+behind|hands?\\s+over|tossing|tosses?|throws?|throwing)\\s+(?:(?:his|her|their|a|an|the|white|black|wet|worn|old|plastic|metal)\\s+){0,3}(?:${combinedNoun})\\b`,
    'i'
  );
  if (verbBeforeNounRe.test(sceneText)) return true;

  const nounBeforeStateRe = new RegExp(
    `\\b(?:${combinedNoun})\\s+(?:is\\s+|lies\\s+|lying\\s+|resting\\s+|left\\s+|dropped\\s+|fallen\\s+|discarded\\s+|crumpled\\s+|removed|off|taken\\s+off)?\\s*(?:on\\s+the\\s+(?:floor|ground|table|chair|bed|counter|bench|steps|porch)|removed|taken\\s+off|discarded|dropped|in\\s+(?:his|her|their)\\s+hand)\\b`,
    'i'
  );
  if (nounBeforeStateRe.test(sceneText)) return true;

  return false;
}

function lintImageGenPropDuplication(
  core: Record<string, unknown>,
  platform: Record<string, unknown>,
  issues: ProductionLintIssue[]
): void {
  const castSheet = Array.isArray(core.cast_sheet) ? core.cast_sheet : [];
  const sceneImages = Array.isArray(platform.scene_images) ? platform.scene_images : [];
  if (castSheet.length === 0 || sceneImages.length === 0) return;

  for (const rawChar of castSheet) {
    if (!isPlainObject(rawChar)) continue;
    const charCode = normalizeCharCode(rawChar.code);
    if (!charCode) continue;

    const defaultOutfit = String(rawChar.default_outfit_en || '').trim();
    const signatureProps = String(rawChar.signature_props_en || '').trim();
    const castPropText = [defaultOutfit, signatureProps].filter(Boolean).join(', ');
    if (!castPropText) continue;

    // Thu thập các cảnh có mặt CHAR_xx
    const charScenes = sceneImages
      .map((raw, idx) => {
        if (!isPlainObject(raw)) return null;
        const sceneNum = Number(raw.scene) || idx + 1;
        const shotCode = normalizeShotCode(raw.shot_code, raw.shot_id, sceneNum);
        const chars = Array.isArray(raw.characters_present)
          ? raw.characters_present.map((c) => normalizeCharCode(c))
          : [];
        const basePrompt = String(raw.base_prompt_en || raw.prompt_en || '').trim();
        const outfitOverride = String(raw.outfit_override_en || '').trim();
        const visualGoal = String(raw.visual_goal || '').trim();
        const isPresent =
          chars.includes(charCode) ||
          new RegExp(`\\b${escapeRegexLiteral(charCode)}\\b`, 'i').test(basePrompt);
        if (!isPresent) return null;
        return {
          shotCode,
          combinedText: [basePrompt, outfitOverride, visualGoal].filter(Boolean).join('. ')
        };
      })
      .filter((x): x is { shotCode: string; combinedText: string } => Boolean(x));

    if (charScenes.length === 0) continue;

    const flaggedPropIds = new Set<string>();

    // 1. Kiểm tra theo danh mục phụ kiện/đạo cụ rộng
    for (const spec of REMOVABLE_PROP_SPECS) {
      const castMatch = castPropText.match(spec.matchRe);
      if (!castMatch) continue;
      const matchedPhrase = castMatch[0].trim();

      const triggeredShot = charScenes.find((sc) =>
        hasPropStateChangeInScene(sc.combinedText, spec, matchedPhrase)
      );
      if (triggeredShot && !flaggedPropIds.has(spec.id)) {
        flaggedPropIds.add(spec.id);
        issues.push({
          code: 'PROP_DUPLICATION_RISK',
          severity: 'ERROR',
          step: 'image_gen',
          shotCode: triggeredShot.shotCode,
          path: `core.cast_sheet (${charCode})`,
          messageVi: `Nhân vật ${charCode} đang khóa "${matchedPhrase}" trong cast_sheet (default_outfit_en/signature_props_en) nhưng cảnh ${triggeredShot.shotCode} có tín hiệu tháo bỏ/vắng mặt/thay đổi trạng thái — dễ gây nhân đôi hoặc giữ vật sai liên tục trên Muse AI.`,
          fixInstructionEn: `Remove transient/removable item "${matchedPhrase}" from ${charCode}'s core.cast_sheet.default_outfit_en and signature_props_en; describe "${matchedPhrase}" ONLY inside base_prompt_en of the specific scene_images where ${charCode} actually wears or holds it.`
        });
      }
    }

    // 2. Fallback cho các đạo cụ tùy biến viết trong signature_props_en chưa nằm trong danh mục sẵn
    if (signatureProps && !isGarbageNoneString(signatureProps)) {
      const customTokens = signatureProps
        .split(/[,;/]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 3 && t.length <= 45);
      for (const token of customTokens) {
        const alreadyMatched = REMOVABLE_PROP_SPECS.some((spec) => spec.matchRe.test(token));
        if (alreadyMatched) continue;
        const customSpec: RemovablePropSpec = {
          id: `custom_${token.toLowerCase()}`,
          label: token,
          matchRe: new RegExp(escapeRegexLiteral(token), 'i'),
          nounPattern: escapeRegexLiteral(token).replace(/\s+/g, '\\s+')
        };
        const triggeredShot = charScenes.find((sc) =>
          hasPropStateChangeInScene(sc.combinedText, customSpec, token)
        );
        if (triggeredShot && !flaggedPropIds.has(customSpec.id)) {
          flaggedPropIds.add(customSpec.id);
          issues.push({
            code: 'PROP_DUPLICATION_RISK',
            severity: 'ERROR',
            step: 'image_gen',
            shotCode: triggeredShot.shotCode,
            path: `core.cast_sheet (${charCode})`,
            messageVi: `Đạo cụ biến đổi "${token}" của ${charCode} đang bị khóa trong signature_props_en nhưng thay đổi trạng thái/tháo bỏ ở cảnh ${triggeredShot.shotCode}.`,
            fixInstructionEn: `Remove transient prop "${token}" from ${charCode}'s core.cast_sheet.signature_props_en and keep it only in base_prompt_en of shots where it appears.`
          });
        }
      }
    }
  }
}

const HEAVY_LOCOMOTION_RE =
  /\b(?:runs?|running|sprints?|sprinting|jogs?|jogging|jumps?|jumping|leaps?|leaping|rushes?\s+(?:across|out|into|toward|down|away)|storms?\s+(?:out|across|into|away)|strides?\s+(?:briskly|quickly|rapidly|across|away|toward)|walks?\s+(?:briskly|quickly|rapidly|across\s+the\s+(?:room|yard|street|courtyard|hall|alley|road)|all\s+the\s+way|down\s+the\s+(?:hall|street|alley|road|stairs))|spins?\s+around|turns?\s+around\s+quickly|chases?|chasing)\b/i;

function detectHeavyLocomotion(text: string): string | null {
  const withoutNeg = String(text || '')
    .replace(NEGATED_ACTION_CLAUSE_RE, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!withoutNeg) return null;
  const match = withoutNeg.match(HEAVY_LOCOMOTION_RE);
  return match ? match[0].trim() : null;
}

const POSTURE_SEATED_6A_RE = /\b(?:seated|sitting|sits\s+on|kneeling|kneels\s+on|crouching|squatting)\b/i;
const POSTURE_STANDING_MOVING_6B_RE =
  /\b(?:already\s+standing|stands?\s+tall|walking\s+(?:across|away|down|toward)|walks?\s+(?:across|away|down|toward)|striding|strides?|pacing|paces?|running|runs?)\b/i;
const POSTURE_TRANSITION_WHITELIST_RE =
  /\b(?:stands?\s+up|standing\s+up|rises?\s+from|rising\s+from|gets?\s+up|getting\s+up|lifts?\s+(?:himself|herself|themselves)\s+up|sits?\s+down|sitting\s+down|kneels?\s+down)\b/i;

const HAND_WIPE_FACE_6A_RE =
  /\b(?:wipes?|wiping|dabs?|dabbing|rubs?|rubbing)\s+(?:away\s+)?(?:(?:his|her|their)\s+)?(?:face|tears|eyes?|cheeks?|forehead|mouth)\b/i;
const CONFLICTING_GARMENT_OR_ARM_ACTION_6B_RE =
  /\b(?:tugs?|tugging|pulls?|pulling|adjusts?|adjusting|clutches?|clutching|grips?|gripping)\s+(?:at\s+)?(?:(?:his|her|their)\s+)?(?:collar|shirt\s+collar|necktie|tie|lapel|hem|sleeves?)|\b(?:crosses?|crossing)\s+(?:(?:his|her|their)\s+)?arms?\b|\b(?:puts?|putting|places?|placing)\s+(?:both\s+)?hands?\s+on\s+(?:(?:his|her|their)\s+)?hips\b/i;
const HAND_TRANSITION_WHITELIST_RE =
  /\b(?:stops?\s+(?:wiping|rubbing|holding)|lowers?\s+(?:(?:his|her|their)\s+)?hand|drops?\s+(?:(?:his|her|their)\s+)?hand|sets?\s+down|setting\s+down|puts?\s+down|putting\s+down|places?\s+[^.,;]{1,30}\s+down|releases?|releasing|lets?\s+go|hands?\s+over|pockets?|putting\s+[^.,;]{1,25}\s+away|then\s+)\b/i;

const HELD_PROP_6A_RE =
  /\b(?:holding|holds|carrying|carries|gripping|grips|clutching|clutches)\s+(?:a|an|the|his|her|their|one|both)?\s*(?:(?:plastic|metal|heavy|worn|small|old|ceramic|wooden|wet|white|black)\s+){0,2}(bucket|pail|smartphone|mobile\s+phone|phone|bowl|tray|knife|broom|mop|shopping\s+bag|bag|box|umbrella|cup|mug|teapot|ledger|notebook|envelope|bouquet|basket|suitcase)\b/i;
const INCOMPATIBLE_EMPTY_TWO_HAND_6B_RE =
  /\b(?:claps?\s+hands|wrings?\s+(?:(?:his|her|their)\s+)?hands|clasps?\s+both\s+hands|rubs?\s+both\s+hands|tugs?\s+(?:(?:his|her|their)\s+)?collar\s+with\s+both\s+hands|crosses?\s+(?:(?:his|her|their)\s+)?arms\s+tightly|puts?\s+both\s+hands\s+on\s+(?:hips|knees|table|face|head))\b/i;

function detectActionDriftBetween6aAnd6b(params: {
  imageBasePrompt: string;
  motionPrompt: string;
  cameraMovement: string;
}): { reasonVi: string; fixEn: string } | null {
  const img = String(params.imageBasePrompt || '').trim();
  const mot = String(params.motionPrompt || '').trim();
  if (!img || !mot) return null;

  // 1. Lệch tư thế ngồi/quỳ (6a) → đi lại/đứng sẵn (6b) không có động từ chuyển tiếp
  if (
    POSTURE_SEATED_6A_RE.test(img) &&
    POSTURE_STANDING_MOVING_6B_RE.test(mot) &&
    !POSTURE_TRANSITION_WHITELIST_RE.test(mot)
  ) {
    // Đảm bảo không nhầm chuyển động máy quay (ví dụ camera tracking/push-in) với việc nhân vật tự bước đi
    const strippedCameraWords = mot.replace(/\b(?:camera|lens|shot|frame)\s+\w+/gi, ' ');
    if (
      POSTURE_STANDING_MOVING_6B_RE.test(strippedCameraWords) ||
      !hasDynamicCameraMovement(params.cameraMovement, mot)
    ) {
      return {
        reasonVi:
          'Start Frame 6a đang ở tư thế ngồi/quỳ nhưng 6b mở đầu bằng tư thế đứng/đi mà không có động từ chuyển tiếp (như "stands up from").',
        fixEn:
          'Keep the character seated/kneeling from the Start Frame, or explicitly describe the transition first (e.g., "rises slowly from the chair") before moving.'
      };
    }
  }

  // 2. Xung đột hành động tay rõ rệt (VD: 6a đang lau mặt/nước mắt nhưng 6b đột ngột kéo cổ áo/khoanh tay không có nhịp chuyển)
  if (
    HAND_WIPE_FACE_6A_RE.test(img) &&
    CONFLICTING_GARMENT_OR_ARM_ACTION_6B_RE.test(mot) &&
    !HAND_TRANSITION_WHITELIST_RE.test(mot)
  ) {
    return {
      reasonVi:
        'Hành động tay ở 6b (kéo cổ áo/khoanh tay) xung đột trực tiếp với tư thế tay đang lau mặt/nước mắt ở Start Frame 6a mà không có nhịp hạ tay chuyển tiếp.',
      fixEn:
        'Continue naturally from the Start Frame hand gesture (lowering hand from face first) instead of jumping straight into tugging collar or crossing arms.'
    };
  }

  // 3. Xung đột đạo cụ đang cầm trên tay ở 6a với hành động hai tay rỗng ở 6b (không có động từ đặt xuống/buông ra)
  const heldPropMatch = img.match(HELD_PROP_6A_RE);
  if (heldPropMatch && !HAND_TRANSITION_WHITELIST_RE.test(mot)) {
    const heldProp = heldPropMatch[1].toLowerCase();
    const mentionsHeldPropIn6b = new RegExp(`\\b${escapeRegexLiteral(heldProp)}\\b`, 'i').test(mot);
    if (!mentionsHeldPropIn6b && INCOMPATIBLE_EMPTY_TWO_HAND_6B_RE.test(mot)) {
      return {
        reasonVi: `Start Frame 6a đang cầm "${heldProp}" nhưng 6b mô tả động tác hai tay rỗng đối nghịch mà không có động từ đặt "${heldProp}" xuống.`,
        fixEn: `Respect the "${heldProp}" held in the Start Frame—either keep holding it or explicitly describe setting the ${heldProp} down before using both hands.`
      };
    }
  }

  return null;
}

const MALE_VOICE_STYLE_RE =
  /(?:^|[\s,.;:()/-])(?:nam|giong\s+nam|male|man|men|dan\s+ong|anh|ong|chu|bo|cha|chong|baritone|deep\s+male|trai)(?:$|[\s,.;:()/-])/i;
const FEMALE_VOICE_STYLE_RE =
  /(?:^|[\s,.;:()/-])(?:nu|giong\s+nu|female|woman|women|phu\s+nu|chi|co|ba|me|vo|con\s+dau|soprano|gai)(?:$|[\s,.;:()/-])/i;

function isSpeakerCoveredInVoicePrompt(params: {
  speakerCode: string;
  speakerName?: string;
  gender: 'male' | 'female' | 'unknown';
  normalizedVoiceText: string;
}): boolean {
  const { speakerCode, speakerName, gender, normalizedVoiceText } = params;
  if (!normalizedVoiceText) return false;

  // 1. Khớp trực tiếp theo mã CHAR_xx
  if (new RegExp(`\\b${escapeRegexLiteral(speakerCode.toLowerCase())}\\b`, 'i').test(normalizedVoiceText)) {
    return true;
  }

  // 2. Khớp theo tên nhân vật (cả nguyên tên lẫn tên riêng cuối >= 2 ký tự nếu rõ nghĩa)
  if (speakerName) {
    const normName = stripVietnameseDiacritics(speakerName).trim();
    if (normName.length >= 2 && normalizedVoiceText.includes(normName)) {
      return true;
    }
    const nameTokens = normName.split(/\s+/).filter((t) => t.length >= 2);
    const lastToken = nameTokens[nameTokens.length - 1];
    if (
      lastToken &&
      lastToken.length >= 3 &&
      new RegExp(`(?:^|[\\s,.;:()/-])${escapeRegexLiteral(lastToken)}(?:$|[\\s,.;:()/-])`, 'i').test(
        normalizedVoiceText
      )
    ) {
      return true;
    }
  }

  // 3. Khớp theo từ khóa giới tính (nam/nữ, male/female...)
  if (gender === 'male') {
    return MALE_VOICE_STYLE_RE.test(normalizedVoiceText);
  }
  if (gender === 'female') {
    return FEMALE_VOICE_STYLE_RE.test(normalizedVoiceText);
  }

  // Không xác định được giới tính -> không báo giả
  return true;
}

// ============================================================================
// 8 RULE MỚI — MUSE CINEMATIC CONTINUITY & REALISM (CHỐNG BÁO GIẢ CHẶT CHẼ)
// ============================================================================

const INTENTIONAL_BLOOD_INJURY_RE =
  /\b(?:blood|bloody|bleeding\s+(?:lip|mouth|nose|cheek|wound|cut|forehead)|wound|wounded|slap\s+mark|split\s+lip|cut\s+lip|bruised\s+lip|máu|thương\s+tích|chảy\s+máu)\b/i;

const RED_SMUDGE_LIPSTICK_PATTERNS: RegExp[] = [
  /\b(?:smudged|smeared|running|streaked|bleeding|messy|dripping)\s+(?:[a-z0-9'-]+\s+){0,2}(?:red|crimson|scarlet|bright\s+red|dark\s+red)\s+lipstick\b/i,
  /\b(?:red|crimson|scarlet)\s+lipstick\s+(?:is\s+)?(?:smudged|smeared|running|streaked|bleeding|dripping)\b/i
];

function detectRedSmudgeBloodRisk(basePromptEn: string, visualGoal?: string): string | null {
  const raw = String(basePromptEn || '').trim();
  if (!raw) return null;
  const combinedIntent = `${raw} ${String(visualGoal || '')}`;
  if (INTENTIONAL_BLOOD_INJURY_RE.test(combinedIntent)) {
    return null;
  }
  const withoutNeg = raw.replace(NEGATED_ACTION_CLAUSE_RE, ' ').replace(/\s{2,}/g, ' ').trim();
  if (!withoutNeg) return null;
  for (const re of RED_SMUDGE_LIPSTICK_PATTERNS) {
    const m = withoutNeg.match(re);
    if (m) return m[0].trim();
  }
  return null;
}

const WET_CLOTHES_EXPLICIT_RE =
  /\b(?:soaked|drenched|dripping\s+wet|water-soaked|wet\s+through|clinging\s+wet)\b|\b(?:wet|damp|soaked|drenched|clinging)\s+(?:[a-z0-9'-]+\s+){0,4}(?:polo\s+shirt|polo|t-shirt|tshirt|tee|shirt|blouse|dress|ao\s+dai|ao\s+ba\s+ba|top|tunic|fabric|clothes|clothing|outfit|garment|attire|sleeves?|collar)\b/i;
const WET_ONLY_HAIR_OR_FLOOR_RE =
  /\b(?:wet|damp)\s+(?:hair|strands|locks|floor|tiles?|pavement|ground|courtyard|road|steps?)\b/gi;
const LIGHT_COLOR_GARMENT_RE =
  /\b(?:white|ivory|cream|off-white|beige|pale|light-colored|light\s+colored|light\s+cream)\s+(?:[a-z0-9'-]+\s+){0,4}(?:polo\s+shirt|polo|t-shirt|tshirt|tee|shirt|blouse|dress|ao\s+dai|ao\s+ba\s+ba|top|tunic|fabric|garment|outfit|clothes|clothing)\b/i;
const DARK_GARMENT_OVERRIDE_RE =
  /\b(?:black|navy|charcoal|dark\s+brown|dark\s+grey|dark\s+gray|dark\s+blue|dark\s+green|maroon)\s+(?:[a-z0-9'-]+\s+){0,3}(?:polo\s+shirt|polo|t-shirt|tshirt|tee|shirt|blouse|dress|ao\s+dai|ao\s+ba\s+ba|top|tunic|outfit|clothes|clothing)\b/i;
const OPAQUE_FABRIC_GUARD_RE =
  /\b(?:opaque|non-sheer|non\s+sheer|not\s+sheer|not\s+transparent|not\s+see-through|heavy\s+damp\s+cotton|thick\s+(?:damp\s+)?(?:cotton|fabric|weave))\b/i;

function detectWetSheerFabricRisk(params: {
  basePromptEn: string;
  outfitOverrideEn?: string;
  presentCharDefaultOutfitsEn: string[];
}): string | null {
  const basePrompt = String(params.basePromptEn || '').trim();
  if (!basePrompt) return null;
  if (OPAQUE_FABRIC_GUARD_RE.test(basePrompt)) return null;

  // Khử các cụm chỉ tả tóc ướt / sàn ướt để không ghép nhầm cast_sheet trên cảnh cực cận mắt/tay chỉ có tóc ướt
  const strippedHairFloor = basePrompt
    .replace(WET_ONLY_HAIR_OR_FLOOR_RE, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const hasWetClothingState = WET_CLOTHES_EXPLICIT_RE.test(strippedHairFloor);
  if (!hasWetClothingState) return null;

  const directLightMatch = basePrompt.match(LIGHT_COLOR_GARMENT_RE);
  if (directLightMatch) {
    return directLightMatch[0].trim();
  }

  const overrideText = String(params.outfitOverrideEn || '').trim();
  if (overrideText) {
    if (OPAQUE_FABRIC_GUARD_RE.test(overrideText)) return null;
    const overrideLight = overrideText.match(LIGHT_COLOR_GARMENT_RE);
    if (overrideLight) return overrideLight[0].trim();
    if (DARK_GARMENT_OVERRIDE_RE.test(overrideText)) return null;
  }

  // Nếu base_prompt_en đã nói rõ áo tối màu thì bỏ qua
  if (DARK_GARMENT_OVERRIDE_RE.test(basePrompt)) return null;

  for (const defaultOutfit of params.presentCharDefaultOutfitsEn) {
    if (!defaultOutfit || OPAQUE_FABRIC_GUARD_RE.test(defaultOutfit)) continue;
    const castLight = defaultOutfit.match(LIGHT_COLOR_GARMENT_RE);
    if (castLight) return castLight[0].trim();
  }

  return null;
}

const HEAVY_PROP_ACTIVE_LIFT_RE =
  /\b(?:holds?|holding|held|lifts?|lifting|lifted|raises?|raising|raised|carries?|carrying|carried|hoists?|hoisting|swings?|swinging|hefts?|hefting|wields?|wielding)\s+(?:[^.,;]{0,42}?)\b((?:water\s+bucket|mop\s+bucket|bucket\s+of\s+water|heavy\s+bucket|bucket|pail|water\s+basin|metal\s+basin|plastic\s+basin|basin|heavy\s+pot|cooking\s+pot|soup\s+pot|cauldron|crate|gas\s+cylinder|rice\s+sack|sack\s+of\s+rice|water\s+jug|jerrycan))\b/i;
const EMPTY_OR_LIGHT_PROP_RE =
  /\b(?:empty|small|light|lightweight|tiny|mini|toy)\s+(?:[a-z0-9'-]+\s+){0,2}(?:bucket|pail|basin|pot|crate|sack|jug|tray)\b/i;
const TWO_HAND_GRIP_RE =
  /\b(?:both\s+hands|two\s+hands|two-handed|both\s+arms|with\s+both\s+hands)\b/i;
const ONE_HAND_OR_OVERHEAD_RE =
  /\b(?:one\s+hand|single\s+hand|one-handed|with\s+(?:his|her|their)\s+(?:left|right)\s+hand|overhead|above\s+(?:his|her|their)\s+head|high\s+overhead)\b/i;

function detectHeavyPropOneHandRisk(text: string): { prop: string; reason: 'one_hand_or_overhead' | 'missing_both_hands' } | null {
  const raw = String(text || '').trim();
  if (!raw) return null;

  const clauses = raw
    .split(/[.;\n]+/)
    .map((c) => c.trim())
    .filter(Boolean);

  for (const clause of clauses) {
    const withoutNeg = clause.replace(NEGATED_ACTION_CLAUSE_RE, ' ').replace(/\s{2,}/g, ' ').trim();
    if (!withoutNeg) continue;
    const match = withoutNeg.match(HEAVY_PROP_ACTIVE_LIFT_RE);
    if (!match) continue;
    if (EMPTY_OR_LIGHT_PROP_RE.test(withoutNeg)) continue;

    const prop = match[1].trim();
    if (ONE_HAND_OR_OVERHEAD_RE.test(withoutNeg)) {
      return { prop, reason: 'one_hand_or_overhead' };
    }
    if (!TWO_HAND_GRIP_RE.test(withoutNeg)) {
      return { prop, reason: 'missing_both_hands' };
    }
  }
  return null;
}

export type VietnameseAccentRegion = 'northern' | 'southern' | 'central';

const NEGATED_ACCENT_CLAUSE_RE =
  /\b(?:not|no|never|without|avoid(?:ing)?)\s+(?:a\s+)?(?:northern|southern|central|north|south|hanoi|saigon|hue)\b[^,.;]*/gi;
const NEGATED_ACCENT_VI_RE =
  /\b(?:khong|khong\s+phai|tranh)\s+(?:giong\s+)?(?:bac|nam|trung|mien\s+bac|mien\s+nam|mien\s+trung)\b[^,.;]*/gi;

export function extractVietnameseAccentRegions(text?: string | null): VietnameseAccentRegion[] {
  const raw = String(text || '').trim();
  if (!raw) return [];
  const cleanedEn = raw.replace(NEGATED_ACCENT_CLAUSE_RE, ' ');
  const cleanedVi = stripVietnameseDiacritics(cleanedEn).replace(NEGATED_ACCENT_VI_RE, ' ');

  const found = new Set<VietnameseAccentRegion>();
  if (
    /\b(?:northern\s+vietnamese|northern\s+accent|north\s+vietnamese|hanoi\s+accent)\b/i.test(cleanedEn) ||
    /(?:^|[\s,.;:()/-])(?:giong\s+bac|giong\s+mien\s+bac|mien\s+bac|giong\s+ha\s+noi)(?:$|[\s,.;:()/-])/i.test(cleanedVi)
  ) {
    found.add('northern');
  }
  if (
    /\b(?:southern\s+vietnamese|southern\s+accent|south\s+vietnamese|saigon\s+accent|ho\s+chi\s+minh\s+accent)\b/i.test(cleanedEn) ||
    /(?:^|[\s,.;:()/-])(?:giong\s+nam|giong\s+mien\s+nam|mien\s+nam|giong\s+sai\s+gon)(?:$|[\s,.;:()/-])/i.test(cleanedVi)
  ) {
    found.add('southern');
  }
  if (
    /\b(?:central\s+vietnamese|central\s+accent|hue\s+accent|da\s+nang\s+accent)\b/i.test(cleanedEn) ||
    /(?:^|[\s,.;:()/-])(?:giong\s+trung|giong\s+mien\s+trung|mien\s+trung|giong\s+hue)(?:$|[\s,.;:()/-])/i.test(cleanedVi)
  ) {
    found.add('central');
  }

  return Array.from(found);
}

const ACCENT_REGION_LABEL_VI: Record<VietnameseAccentRegion, string> = {
  northern: 'Giọng Bắc (Northern)',
  southern: 'Giọng Nam (Southern)',
  central: 'Giọng Trung (Central)'
};

const CAUSALITY_PAST_REFLECTIVE_RE =
  /(?:^|[\s,.;:!?()/-])(?:da\s+(?:coi|thao|vut|bo|go)|(?:coi|thao|vut|bo|go)\s+roi|(?:sao|tai\s+sao)\s+(?:may|co|anh|em|chi|nguoi)\s+(?:dam\s+|lai\s+)?(?:coi|thao|vut|bo|go)|ai\s+cho\s+(?:may|co|anh|em|chi)\s+(?:coi|thao|vut|bo|go)|already\s+(?:took\s+off|removed|dropped|threw)|why\s+did\s+you\s+(?:remove|take\s+off|throw|drop)|who\s+(?:told|let)\s+you\s+(?:to\s+)?(?:remove|take\s+off|drop))(?:$|[\s,.;:!?()/-])/i;

interface CausalityPropGroup {
  id: string;
  labelVi: string;
  dialogueCommandRe: RegExp;
  startFrameAlreadyRemovedRe: RegExp;
  startFrameStillWearingRe: RegExp;
}

const CAUSALITY_PROP_GROUPS: CausalityPropGroup[] = [
  {
    id: 'headgear',
    labelVi: 'khăn tang / mũ',
    dialogueCommandRe:
      /(?:(?:coi|thao|vut|bo|go)\s+(?:ngay\s+|het\s+|cai\s+|chiec\s+)?(?:khan\s+tang|khan|mu|non)|(?:take\s+off|remove|untie|drop)\s+(?:the\s+|your\s+|that\s+)?(?:mourning\s+)?(?:headband|cloth|hat|cap|helmet|veil))/i,
    startFrameAlreadyRemovedRe:
      /\b(?:bareheaded|bare-headed|bare\s+head|without\s+(?:the\s+|her\s+|his\s+|any\s+)?(?:white\s+)?(?:mourning\s+)?(?:headband|cloth|hat|cap|helmet|veil)|no\s+(?:white\s+)?(?:mourning\s+)?(?:headband|hat|cap)|(?:mourning\s+headband|mourning\s+cloth|headband|white\s+cloth|hat|cap|helmet)\s+(?:is\s+|lies\s+|lying\s+|dropped\s+|discarded\s+|crumpled\s+|fallen\s+)?(?:on\s+the\s+(?:floor|ground|table)|discarded|dropped))\b/i,
    startFrameStillWearingRe:
      /\b(?:still\s+wearing|wearing\s+(?:a\s+|the\s+|her\s+|his\s+)?(?:white\s+)?(?:mourning\s+)?(?:headband|cloth|hat|cap|helmet)|tied\s+around\s+(?:her|his)\s+forehead|reaching\s+(?:up\s+)?to\s+(?:untie|remove|take\s+off)|begins?\s+to\s+(?:untie|remove|take\s+off))\b/i
  },
  {
    id: 'apron',
    labelVi: 'tạp dề',
    dialogueCommandRe:
      /(?:(?:coi|thao|vut|bo|go)\s+(?:ngay\s+|cai\s+|chiec\s+)?(?:tap\s+de)|(?:take\s+off|remove|untie|drop)\s+(?:the\s+|your\s+|that\s+)?apron)/i,
    startFrameAlreadyRemovedRe:
      /\b(?:without\s+(?:the\s+|her\s+|his\s+|any\s+)?apron|no\s+apron|apron\s+(?:is\s+|lies\s+|lying\s+|dropped\s+|discarded\s+|tossed\s+)?(?:on\s+the\s+(?:floor|ground|table|counter|chair)|discarded|dropped))\b/i,
    startFrameStillWearingRe:
      /\b(?:still\s+wearing|wearing\s+(?:a\s+|the\s+|her\s+|his\s+)?(?:[a-z-]+\s+)?apron|untying\s+(?:the\s+|her\s+|his\s+)?apron)\b/i
  },
  {
    id: 'wearable_or_handheld',
    labelVi: 'trang phục / đạo cụ cầm tay',
    dialogueCommandRe:
      /(?:(?:coi|thao|vut|bo|dat)\s+(?:ngay\s+|cai\s+|chiec\s+)?(?:ao\s+khoac|nhan|kinh|dien\s+thoai|tui\s+xach|tui|do)|(?:take\s+off|remove|drop|put\s+down|throw\s+away)\s+(?:the\s+|your\s+|that\s+)?(?:coat|jacket|ring|glasses|phone|smartphone|bag))/i,
    startFrameAlreadyRemovedRe:
      /\b(?:(?:coat|jacket|ring|glasses|phone|smartphone|bag)\s+(?:is\s+|lies\s+|lying\s+|dropped\s+|discarded\s+|shattered\s+)?(?:on\s+the\s+(?:floor|ground|table)|discarded|dropped))\b/i,
    startFrameStillWearingRe:
      /\b(?:still\s+(?:wearing|holding)|wearing\s+(?:a\s+|the\s+|her\s+|his\s+)?(?:coat|jacket|ring|glasses)|holding\s+(?:a\s+|the\s+|her\s+|his\s+)?(?:phone|smartphone|bag))\b/i
  }
];

function detectPrematureCausalityResult(params: {
  spokenLineVi: string;
  imageBasePromptEn: string;
}): { labelVi: string } | null {
  const spokenNorm = stripVietnameseDiacritics(params.spokenLineVi).trim();
  const imgPrompt = String(params.imageBasePromptEn || '').trim();
  if (!spokenNorm || !imgPrompt) return null;

  // Bỏ qua câu thoại quá khứ / trách móc hành động đã xảy ra
  if (CAUSALITY_PAST_REFLECTIVE_RE.test(spokenNorm)) return null;

  for (const group of CAUSALITY_PROP_GROUPS) {
    if (!group.dialogueCommandRe.test(spokenNorm)) continue;
    if (group.startFrameStillWearingRe.test(imgPrompt)) continue;
    if (group.startFrameAlreadyRemovedRe.test(imgPrompt)) {
      return { labelVi: group.labelVi };
    }
  }
  return null;
}

const SETUP_WATER_BUCKET_RE =
  /\b(?:holds?|holding|raises?|raising|lifts?|lifting|hoists?|hoisting|carries?|carrying|tilting|ready\s+to\s+(?:splash|pour|throw|dump))\s+[^.,;]{0,40}\b(?:water\s+bucket|bucket\s+of\s+water|mop\s+bucket|bucket|pail|water\s+basin|basin\s+of\s+water|bowl\s+of\s+water|glass\s+of\s+water|cup\s+of\s+water)\b/i;
const CONSEQUENCE_WATER_SOAKED_RE =
  /\b(?:soaked|drenched|dripping\s+wet|wet\s+hair|wet\s+clothes|splashed\s+with\s+water|water\s+dripping|water\s+streaming\s+down)\b/i;
const EXECUTION_WATER_SPLASH_RE =
  /\b(?:splashes?|splashing|pours?|pouring|throws?|throwing|dumps?|dumping|hurls?|hurling|flings?|flinging|douses?|dousing|heaves?|heaving|empties?|emptying|swings?\s+(?:the\s+)?(?:bucket|pail|basin)\s+forward)\b/i;

const SETUP_STRIKE_RAISE_RE =
  /\b(?:raises?|raising|lifts?|lifting|draws?\s+back|cocks?|cocking)\s+(?:(?:his|her|their)\s+)?(?:hand|palm|arm|fist|stick|broom)\b/i;
const CONSEQUENCE_STRIKE_IMPACT_RE =
  /\b(?:holding\s+(?:(?:his|her|their)\s+)?cheek|red\s+cheek|slap\s+mark|reeling|staggering\s+back|knocked\s+down|sprawled\s+on\s+the\s+floor|fallen\s+to\s+the\s+floor|clutches?\s+(?:his|her)\s+cheek)\b/i;
const EXECUTION_STRIKE_RE =
  /\b(?:slaps?|slapping|strikes?|striking|hits?|hitting|swings?|swinging|shoves?|shoving|pushes?|pushing|lunges?|lunging|smacks?|smacking)\b/i;

const CHARACTER_EXIT_ACTION_RE =
  /\b(?:leaves?|leaving|walks?\s+out|walking\s+out|steps?\s+out|stepping\s+out|slips?\s+out|slipping\s+out|flees?|fleeing|runs?\s+out|running\s+out|exits?|exiting|storms?\s+out|heads?\s+out|retreats?\s+out|goes?\s+outside|disappears?\s+(?:through|out))\b/i;
const CHARACTER_EXIT_VI_RE =
  /(?:^|[\s,.;:!?()/-])(?:ra\s+ngoai|bo\s+di|roi\s+khoi|di\s+ra|chay\s+ra|buoc\s+ra|lui\s+ra|ve\s+phong)(?:$|[\s,.;:!?()/-])/i;

const TIGHT_SOLO_CAMERA_ANGLES = new Set([
  'closeup_reaction',
  'close_up',
  'extreme_closeup',
  'insert_detail'
]);

const OPEN_ROOM_CAMERA_ANGLES = new Set([
  'establishing_wide',
  'medium_two_shot',
  'wide',
  'two_shot',
  'medium_wide',
  'full_shot',
  'group_shot'
]);

type CameraMovementFamily =
  | 'static'
  | 'push_in'
  | 'pull_out'
  | 'pan_tilt'
  | 'handheld'
  | 'track_orbit'
  | 'other';

const CAMERA_FAMILY_LABELS_VI: Record<Exclude<CameraMovementFamily, 'other'>, string> = {
  static: 'Static / Locked tripod',
  push_in: 'Push-in / Dolly-in / Zoom-in',
  pull_out: 'Pull-out / Pull-back',
  pan_tilt: 'Pan / Tilt',
  handheld: 'Handheld',
  track_orbit: 'Track / Orbit / Lateral'
};

const INTENTIONAL_STATIC_NOTE_RE =
  /\b(?:intentional\s+static|deliberate\s+static|talking\s+head|direct-to-camera|fixed\s+interview)\b/i;

function classifyCameraMovementFamily(cameraMovement: string): CameraMovementFamily {
  const norm = String(cameraMovement || '').trim().toLowerCase();
  if (!norm) return 'other';
  if (/\b(?:push[\s-]?in|dolly[\s-]?in|zoom[\s-]?in|creep(?:ing)?\s+in|slow\s+in)\b/.test(norm)) {
    return 'push_in';
  }
  if (/\b(?:pull[\s-]?out|pull[\s-]?back|dolly[\s-]?out|zoom[\s-]?out|reced(?:e|ing))\b/.test(norm)) {
    return 'pull_out';
  }
  if (/\b(?:handheld|hand[\s-]?held|shoulder[\s-]?cam|breathing\s+handheld|shaky)\b/.test(norm)) {
    return 'handheld';
  }
  if (/\b(?:track(?:ing)?|orbit(?:ing)?|lateral|arc(?:ing)?|slider|crane|follow\s+shot|rack\s+focus)\b/.test(norm)) {
    return 'track_orbit';
  }
  if (/\b(?:pan(?:ning)?|tilt(?:ing)?|whip)\b/.test(norm)) {
    return 'pan_tilt';
  }
  if (/\b(?:static|locked|tripod|still|fixed|stationary|no\s+camera\s+movement|steady\s+shot)\b/.test(norm)) {
    return 'static';
  }
  return 'other';
}

/**
 * Tầng 2 — Pure TypeScript Production Quality Linter cho Bước 6a (`image_gen`) & 6b (`video_gen`).
 * Tái sử dụng trực tiếp `extractCharacterSidesFromText`, `hasDynamicCameraMovement`, `validateImageVideoPackAlignment`.
 */
export function lintProductionJson(params: {
  agentId: ProductionAgentStep;
  result: AgentResultPayload;
  upstreamImageResult?: AgentResultPayload | null;
  targetDurationPolicy?: EffectiveVideoDurationPolicy | null;
}): ProductionLintResult {
  const { agentId, result, upstreamImageResult = null, targetDurationPolicy = null } = params;
  const issues: ProductionLintIssue[] = [];
  const core = isPlainObject(result.core) ? result.core : {};
  const platform = isPlainObject(result.platform) ? result.platform : {};

  if (agentId === 'image_gen') {
    // 1. ERROR: PROP_DUPLICATION_RISK
    lintImageGenPropDuplication(core, platform, issues);

    const sceneImages = Array.isArray(platform.scene_images) ? platform.scene_images : [];
    sceneImages.forEach((raw, idx) => {
      if (!isPlainObject(raw)) return;
      const sceneNum = Number(raw.scene) || idx + 1;
      const shotCode = normalizeShotCode(raw.shot_code, raw.shot_id, sceneNum);
      const basePrompt = String(raw.base_prompt_en || raw.prompt_en || '').trim();
      const visualGoal = String(raw.visual_goal || '').trim();
      const cameraAngle = String(raw.camera_angle || '').trim();

      // 2. ERROR: LIPSYNC_OCCLUSION trên 6a khi cảnh mang ý định nói trực diện + tay/đồ vật che miệng/mặt
      if (IMAGE_SPEAKING_INTENT_RE.test(`${basePrompt} ${visualGoal}`)) {
        const occluded = detectActiveLipsyncOcclusion(basePrompt);
        if (occluded) {
          issues.push({
            code: 'LIPSYNC_OCCLUSION',
            severity: 'ERROR',
            step: 'image_gen',
            shotCode,
            path: `platform.scene_images[${idx}].base_prompt_en`,
            messageVi: `Cảnh ${shotCode} vừa có hành động thoại trực diện vừa có tay/đồ vật che miệng hoặc mặt ("${occluded}") — dễ làm hỏng nhép miệng trên Muse AI.`,
            fixInstructionEn: `In shot ${shotCode} base_prompt_en, remove hand/object face or mouth occlusion ("${occluded}") while the character is speaking; keep hands clear of mouth and face.`
          });
        }
      }

      // 3. WARNING: FULL_BODY_HEAVY_LOCOMOTION trên establishing_wide
      if (cameraAngle === 'establishing_wide') {
        const heavyMove = detectHeavyLocomotion(basePrompt);
        if (heavyMove) {
          issues.push({
            code: 'FULL_BODY_HEAVY_LOCOMOTION',
            severity: 'WARNING',
            step: 'image_gen',
            shotCode,
            path: `platform.scene_images[${idx}].base_prompt_en`,
            messageVi: `Cảnh rộng establishing_wide ${shotCode} mô tả di chuyển toàn thân mạnh ("${heavyMove}") dễ gây biến dạng khi đưa sang video Muse AI.`,
            fixInstructionEn: `In establishing_wide shot ${shotCode}, replace heavy full-body locomotion ("${heavyMove}") with a grounded pose or subtle movement (e.g., standing still, shifting weight, taking one small step).`
          });
        }
      }

      // 4. ERROR: RED_SMUDGE_BLOOD_RISK (son đỏ lem dễ bị AI render thành máu miệng)
      const redSmudge = detectRedSmudgeBloodRisk(basePrompt, visualGoal);
      if (redSmudge) {
        issues.push({
          code: 'RED_SMUDGE_BLOOD_RISK',
          severity: 'ERROR',
          step: 'image_gen',
          shotCode,
          path: `platform.scene_images[${idx}].base_prompt_en`,
          messageVi: `Cảnh ${shotCode} mô tả "${redSmudge}" — Muse AI rất dễ hiểu nhầm son đỏ lem thành vết máu chảy quanh miệng.`,
          fixInstructionEn: `In shot ${shotCode} base_prompt_en, remove "${redSmudge}" and replace with clean or lightly faded lipstick (or wet clinging hair strands) so the model does not render fake blood around the mouth.`
        });
      }

      // 5. WARNING: WET_SHEER_FABRIC_RISK (áo trắng/sáng ướt thiếu khóa opaque/non-sheer)
      const castSheetFor6a = Array.isArray(core.cast_sheet) ? core.cast_sheet : [];
      const presentCodes = Array.isArray(raw.characters_present)
        ? raw.characters_present.map((c) => normalizeCharCode(c)).filter(Boolean)
        : [];
      const presentOutfits = castSheetFor6a
        .filter((c) => isPlainObject(c) && presentCodes.includes(normalizeCharCode(c.code)))
        .map((c) => String((c as Record<string, unknown>).default_outfit_en || '').trim())
        .filter(Boolean);
      const sheerGarment = detectWetSheerFabricRisk({
        basePromptEn: basePrompt,
        outfitOverrideEn: String(raw.outfit_override_en || '').trim(),
        presentCharDefaultOutfitsEn: presentOutfits
      });
      if (sheerGarment) {
        issues.push({
          code: 'WET_SHEER_FABRIC_RISK',
          severity: 'WARNING',
          step: 'image_gen',
          shotCode,
          path: `platform.scene_images[${idx}].base_prompt_en`,
          messageVi: `Cảnh ${shotCode} có trang phục sáng màu bị ướt ("${sheerGarment}") nhưng thiếu khóa vải mờ đục ("opaque heavy damp cotton, non-sheer") — dễ bị xuyên thấu.`,
          fixInstructionEn: `In shot ${shotCode} base_prompt_en, add "opaque heavy damp cotton fabric, non-sheer" to the wet light-colored garment ("${sheerGarment}") to prevent translucency.`
        });
      }

      // 6. WARNING: HEAVY_PROP_ONE_HAND_RISK trên 6a
      const heavyProp6a = detectHeavyPropOneHandRisk(basePrompt);
      if (heavyProp6a) {
        issues.push({
          code: 'HEAVY_PROP_ONE_HAND_RISK',
          severity: 'WARNING',
          step: 'image_gen',
          shotCode,
          path: `platform.scene_images[${idx}].base_prompt_en`,
          messageVi:
            heavyProp6a.reason === 'one_hand_or_overhead'
              ? `Cảnh ${shotCode} mô tả cầm/giơ vật nặng ("${heavyProp6a.prop}") bằng 1 tay hoặc quá đầu — dễ sai trọng lực.`
              : `Cảnh ${shotCode} mô tả nâng/cầm vật nặng ("${heavyProp6a.prop}") nhưng chưa khóa rõ cầm bằng hai tay ("both hands").`,
          fixInstructionEn: `In shot ${shotCode} base_prompt_en, describe holding the heavy "${heavyProp6a.prop}" firmly with both hands at chest or waist level instead of one hand or overhead.`
        });
      }
    });
  } else if (agentId === 'video_gen') {
    const sceneClips = Array.isArray(platform.scene_clips) ? platform.scene_clips : [];
    const cleanImage = stripQualityAuditMetaFromResult(upstreamImageResult);
    const imgCore = cleanImage && isPlainObject(cleanImage.core) ? cleanImage.core : {};
    const imgPlatform = cleanImage && isPlainObject(cleanImage.platform) ? cleanImage.platform : {};
    const imgScenes = Array.isArray(imgPlatform.scene_images) ? imgPlatform.scene_images : [];

    // Map tra cứu 6a theo shot_code
    const imageShotByCode = new Map<
      string,
      {
        idx: number;
        scene: number;
        shotCode: string;
        locationId: string;
        cameraAngle: string;
        spatialBlocking: string;
        basePromptEn: string;
        charactersPresent: string[];
      }
    >();
    const imageShotOrder: string[] = [];

    imgScenes.forEach((raw, idx) => {
      if (!isPlainObject(raw)) return;
      const sceneNum = Number(raw.scene) || idx + 1;
      const shotCode = normalizeShotCode(raw.shot_code, raw.shot_id, sceneNum);
      imageShotOrder.push(shotCode);
      imageShotByCode.set(shotCode, {
        idx,
        scene: sceneNum,
        shotCode,
        locationId: String(raw.location_id || '').trim().toUpperCase(),
        cameraAngle: String(raw.camera_angle || '').trim(),
        spatialBlocking: String(raw.spatial_blocking || '').trim(),
        basePromptEn: String(raw.base_prompt_en || raw.prompt_en || '').trim(),
        charactersPresent: Array.isArray(raw.characters_present)
          ? raw.characters_present.map((c) => normalizeCharCode(c)).filter(Boolean)
          : []
      });
    });

    // 1. Tái sử dụng trực tiếp validateImageVideoPackAlignment + kiểm tra 1-1 shot_code 6a ↔ 6b
    const blockingDedupKeys = new Set<string>();
    const pushBlockingIssue = (key: string, issue: ProductionLintIssue) => {
      if (blockingDedupKeys.has(key)) return;
      blockingDedupKeys.add(key);
      issues.push(issue);
    };

    if (cleanImage && imgScenes.length > 0 && sceneClips.length > 0) {
      const synced = syncImageAndVideoStoryboards(
        JSON.stringify(cleanImage),
        JSON.stringify(result)
      );
      const frames: CleanSceneFrame[] = synced.imageStatus.ok ? synced.imageStatus.frames : [];
      if (frames.length > 0) {
        const alignment = validateImageVideoPackAlignment({ frames });
        for (const alIssue of alignment.issues) {
          const normCode = alIssue.shotCode.toUpperCase();
          pushBlockingIssue(`${normCode}:${alIssue.kind}`, {
            code: 'BLOCKING_DRIFT_6A_6B',
            severity: 'ERROR',
            step: 'video_gen',
            shotCode: normCode,
            path: 'platform.scene_clips',
            messageVi: alIssue.messageVi,
            fixInstructionEn:
              alIssue.kind === 'missing_motion'
                ? `Add the missing scene_clip for shot_code "${normCode}" matching 6a's scene, location_id, and characters_present.`
                : alIssue.kind === 'character_mismatch'
                  ? `Fix shot ${normCode} characters_present so it matches 6a exactly.`
                  : alIssue.kind === 'blocking_drift'
                    ? `Fix shot ${normCode} motion_prompt_en so every character stays on the exact left/right frame side locked in 6a spatial_blocking.`
                    : `Keep shot ${normCode} at 6a's original shot size; remove any switch/cut to Close-Up in motion_prompt_en.`
          });
        }
      }

      // Kiểm tra thêm shot dư (phantom shot ở 6b không có trong 6a) & đảo left/right trên cả base_prompt_en của 6a
      const videoShotCodes = new Set<string>();
      sceneClips.forEach((rawClip, idx) => {
        if (!isPlainObject(rawClip)) return;
        const sceneNum = Number(rawClip.scene) || idx + 1;
        const shotCode = normalizeShotCode(rawClip.shot_code, rawClip.shot_id, sceneNum);
        videoShotCodes.add(shotCode);

        const matchedImg = imageShotByCode.get(shotCode);
        if (!matchedImg) {
          pushBlockingIssue(`${shotCode}:extra_shot`, {
            code: 'BLOCKING_DRIFT_6A_6B',
            severity: 'ERROR',
            step: 'video_gen',
            shotCode,
            path: `platform.scene_clips[${idx}].shot_code`,
            messageVi: `Clip 6b có mã cảnh "${shotCode}" không tồn tại trong 6a (6a chỉ có: ${imageShotOrder.join(', ')}).`,
            fixInstructionEn: `Remove phantom shot_code "${shotCode}" or align scene_clips 1-to-1 with 6a required_shot_codes: [${imageShotOrder.join(', ')}].`
          });
          return;
        }

        // Bắt thêm đảo vị trí left/right nếu 6a ghi vị trí đứng trong base_prompt_en (trường hợp spatial_blocking trống)
        const imgSideSource = [matchedImg.spatialBlocking, matchedImg.basePromptEn]
          .filter(Boolean)
          .join('. ');
        const imgSides = extractCharacterSidesFromText(imgSideSource);
        const vidSides = extractCharacterSidesFromText(String(rawClip.motion_prompt_en || ''));
        for (const [charCode, imgSide] of imgSides.entries()) {
          const vidSide = vidSides.get(charCode);
          if (vidSide && vidSide !== imgSide) {
            pushBlockingIssue(`${shotCode}:blocking_drift`, {
              code: 'BLOCKING_DRIFT_6A_6B',
              severity: 'ERROR',
              step: 'video_gen',
              shotCode,
              path: `platform.scene_clips[${idx}].motion_prompt_en`,
              messageVi: `Cảnh ${shotCode} bị đảo hướng trái/phải của ${charCode} (6a ở ${imgSide}, 6b viết ${vidSide}).`,
              fixInstructionEn: `In shot ${shotCode} motion_prompt_en, keep ${charCode} on frame ${imgSide} (matching 6a) instead of ${vidSide}.`
            });
          }
        }
      });

      // Nếu 6a có shot bị thiếu trong 6b nhưng không lọt qua synced (vd motion_prompt_en rỗng)
      for (const reqCode of imageShotOrder) {
        if (!videoShotCodes.has(reqCode)) {
          pushBlockingIssue(`${reqCode}:missing_motion`, {
            code: 'BLOCKING_DRIFT_6A_6B',
            severity: 'ERROR',
            step: 'video_gen',
            shotCode: reqCode,
            path: 'platform.scene_clips',
            messageVi: `Thiếu clip 6b cho cảnh ${reqCode} đã có ở Bước 6a.`,
            fixInstructionEn: `Add the missing scene_clip for shot_code "${reqCode}" matching 6a.`
          });
        }
      }
    }

    // 2. Rà từng clip trong 6b: LIPSYNC_OCCLUSION, VOICEOVER_SPEAKER_MISMATCH (on-camera), MOTION_PROMPT_BLOATED, ACTION_DRIFT_6A_6B, FULL_BODY_HEAVY_LOCOMOTION
    const activeCharSpeakers = new Set<string>();

    sceneClips.forEach((rawClip, idx) => {
      if (!isPlainObject(rawClip)) return;
      const sceneNum = Number(rawClip.scene) || idx + 1;
      const shotCode = normalizeShotCode(rawClip.shot_code, rawClip.shot_id, sceneNum);
      const speechMode = String(rawClip.speech_mode || '').trim();
      const speakerCode = normalizeCharCode(rawClip.speaker_code);
      const spokenLine = String(rawClip.spoken_line_vi || '').trim();
      const motionPrompt = String(rawClip.motion_prompt_en || '').trim();
      const cameraMovement = String(rawClip.camera_movement || '').trim();
      const clipChars = Array.isArray(rawClip.characters_present)
        ? rawClip.characters_present.map((c) => normalizeCharCode(c)).filter(Boolean)
        : [];
      const matchedImg = imageShotByCode.get(shotCode);

      if (speechMode !== 'silent' && spokenLine && !isNarratorOrEmptySpeaker(speakerCode)) {
        activeCharSpeakers.add(speakerCode);
      }

      // ERROR: LIPSYNC_OCCLUSION
      if (speechMode === 'on_camera_lipsync') {
        const occluded = detectActiveLipsyncOcclusion(motionPrompt, speakerCode);
        if (occluded) {
          issues.push({
            code: 'LIPSYNC_OCCLUSION',
            severity: 'ERROR',
            step: 'video_gen',
            shotCode,
            path: `platform.scene_clips[${idx}].motion_prompt_en`,
            messageVi: `Cảnh ${shotCode} đang ở chế độ on_camera_lipsync nhưng motion_prompt_en có hành động che miệng/mặt ("${occluded}") — sẽ làm méo nhép miệng trên Muse AI.`,
            fixInstructionEn: `In shot ${shotCode} motion_prompt_en (on_camera_lipsync), remove hand/object occlusion over mouth or face ("${occluded}") and keep the speaker's hands clear of the face while speaking.`
          });
        }

        // ERROR: VOICEOVER_SPEAKER_MISMATCH (speaker_code phải thuộc characters_present khi on_camera_lipsync)
        if (
          speakerCode &&
          !isNarratorOrEmptySpeaker(speakerCode) &&
          clipChars.length > 0 &&
          !clipChars.includes(speakerCode)
        ) {
          issues.push({
            code: 'VOICEOVER_SPEAKER_MISMATCH',
            severity: 'ERROR',
            step: 'video_gen',
            shotCode,
            path: `platform.scene_clips[${idx}].speaker_code`,
            messageVi: `Cảnh ${shotCode} bật on_camera_lipsync cho ${speakerCode} nhưng nhân vật này không có trong characters_present (${clipChars.join(', ')}).`,
            fixInstructionEn: `In shot ${shotCode}, speaker_code "${speakerCode}" is not in characters_present [${clipChars.join(', ')}]. Either switch speech_mode to "off_camera_voiceover" with speaker_code "" or fix speaker_code to the on-screen speaking character.`
          });
        }
      }

      // WARNING: MOTION_PROMPT_BLOATED (> 38 từ)
      const motionWordCount = countWords(motionPrompt);
      if (motionWordCount > 38) {
        issues.push({
          code: 'MOTION_PROMPT_BLOATED',
          severity: 'WARNING',
          step: 'video_gen',
          shotCode,
          path: `platform.scene_clips[${idx}].motion_prompt_en`,
          messageVi: `Cảnh ${shotCode} có motion_prompt_en dài ${motionWordCount} từ (> 38 từ; khuyến nghị gọn 18–30 từ chỉ tả chuyển động).`,
          fixInstructionEn: `Tighten shot ${shotCode} motion_prompt_en to 18–30 words describing pure motion/expression only, removing appearance repetition from 6a.`
        });
      }

      // WARNING: ACTION_DRIFT_6A_6B (so sánh Start Frame 6a vs Motion 6b)
      if (matchedImg) {
        const actionDrift = detectActionDriftBetween6aAnd6b({
          imageBasePrompt: matchedImg.basePromptEn,
          motionPrompt,
          cameraMovement
        });
        if (actionDrift) {
          issues.push({
            code: 'ACTION_DRIFT_6A_6B',
            severity: 'WARNING',
            step: 'video_gen',
            shotCode,
            path: `platform.scene_clips[${idx}].motion_prompt_en`,
            messageVi: `Cảnh ${shotCode} có khả năng lệch hành động 6a ↔ 6b: ${actionDrift.reasonVi}`,
            fixInstructionEn: `In shot ${shotCode} motion_prompt_en: ${actionDrift.fixEn}`
          });
        }

        // WARNING: FULL_BODY_HEAVY_LOCOMOTION khi 6a là establishing_wide
        if (matchedImg.cameraAngle === 'establishing_wide') {
          const heavyMove = detectHeavyLocomotion(motionPrompt);
          if (heavyMove) {
            issues.push({
              code: 'FULL_BODY_HEAVY_LOCOMOTION',
              severity: 'WARNING',
              step: 'video_gen',
              shotCode,
              path: `platform.scene_clips[${idx}].motion_prompt_en`,
              messageVi: `Cảnh rộng establishing_wide ${shotCode} có động tác di chuyển toàn thân mạnh ("${heavyMove}") dễ gây méo hình trên Muse AI.`,
              fixInstructionEn: `In establishing_wide shot ${shotCode}, replace heavy locomotion ("${heavyMove}") with subtle grounded motion (e.g., "shifts weight", "takes one small step", "turns head slowly").`
            });
          }
        }

        // ERROR: CAUSALITY_PREMATURE_RESULT (thoại ra lệnh tháo/vứt nhưng Start Frame 6a đã tháo sẵn)
        if (speechMode !== 'silent' && spokenLine) {
          const premature = detectPrematureCausalityResult({
            spokenLineVi: spokenLine,
            imageBasePromptEn: matchedImg.basePromptEn
          });
          if (premature) {
            issues.push({
              code: 'CAUSALITY_PREMATURE_RESULT',
              severity: 'ERROR',
              step: 'video_gen',
              shotCode,
              path: `platform.scene_clips[${idx}].spoken_line_vi`,
              messageVi: `Cảnh ${shotCode} bị ngược trình tự nhân quả: thoại ra lệnh tháo/vứt ${premature.labelVi} nhưng Start Frame Bước 6a đã vẽ sẵn trạng thái tháo xong / nằm dưới sàn.`,
              fixInstructionEn: `In shot ${shotCode}, Step 6a's locked Start Frame ALREADY shows the ${premature.labelVi} removed/on the floor (you cannot modify Step 6a here). Revise ONLY Step 6b's spoken_line_vi and motion_prompt_en for shot ${shotCode} to match the locked 6a Start Frame—for example, change spoken_line_vi to past-tense/reaction referencing the already-removed item on the floor and align motion_prompt_en accordingly.`
            });
          }
        }
      }

      // WARNING: HEAVY_PROP_ONE_HAND_RISK trên 6b
      const heavyProp6b = detectHeavyPropOneHandRisk(motionPrompt);
      if (heavyProp6b) {
        issues.push({
          code: 'HEAVY_PROP_ONE_HAND_RISK',
          severity: 'WARNING',
          step: 'video_gen',
          shotCode,
          path: `platform.scene_clips[${idx}].motion_prompt_en`,
          messageVi:
            heavyProp6b.reason === 'one_hand_or_overhead'
              ? `Cảnh ${shotCode} mô tả cầm/giơ vật nặng ("${heavyProp6b.prop}") bằng 1 tay hoặc quá đầu — dễ mất trọng lực trên video.`
              : `Cảnh ${shotCode} mô tả nâng/cầm vật nặng ("${heavyProp6b.prop}") nhưng thiếu khóa cầm hai tay ("both hands").`,
          fixInstructionEn: `In shot ${shotCode} motion_prompt_en, hold/swing the heavy "${heavyProp6b.prop}" using both hands at chest/waist level instead of one hand or overhead.`
        });
      }
    });

    // 3. ERROR: VOICEOVER_SPEAKER_MISMATCH — kiểm tra đủ chất giọng/nhân vật trong speaking_style_prompt (+ audio_direction)
    const castSheet = Array.isArray(imgCore.cast_sheet) ? imgCore.cast_sheet : [];
    const voiceover = isPlainObject(platform.voiceover) ? platform.voiceover : null;
    if (activeCharSpeakers.size > 0 && castSheet.length > 0 && voiceover) {
      const castByCode = new Map<
        string,
        { code: string; name: string; gender: 'male' | 'female' | 'unknown' }
      >();
      for (const rawChar of castSheet) {
        if (!isPlainObject(rawChar)) continue;
        const code = normalizeCharCode(rawChar.code);
        if (!code) continue;
        castByCode.set(code, {
          code,
          name: String(rawChar.name || '').trim(),
          gender: inferCharacterGenderFromCastEntry(rawChar)
        });
      }

      const combinedVoiceDesc = stripVietnameseDiacritics(
        [
          String(voiceover.speaking_style_prompt || ''),
          String(core.audio_direction || '')
        ].join(' ')
      );

      const missingSpeakers: Array<{ code: string; name: string; gender: 'male' | 'female' }> = [];
      for (const spCode of activeCharSpeakers) {
        const castEntry = castByCode.get(spCode);
        if (!castEntry || castEntry.gender === 'unknown') continue;
        const covered = isSpeakerCoveredInVoicePrompt({
          speakerCode: castEntry.code,
          speakerName: castEntry.name,
          gender: castEntry.gender,
          normalizedVoiceText: combinedVoiceDesc
        });
        if (!covered) {
          missingSpeakers.push({
            code: castEntry.code,
            name: castEntry.name || castEntry.code,
            gender: castEntry.gender
          });
        }
      }

      if (missingSpeakers.length > 0) {
        const missingSummaryVi = missingSpeakers
          .map((s) => `${s.code}${s.name && s.name !== s.code ? ` (${s.name})` : ''} — giọng ${s.gender === 'male' ? 'nam' : 'nữ'}`)
          .join(', ');
        const missingSummaryEn = missingSpeakers
          .map((s) => `${s.code} (${s.name || s.code}, ${s.gender} voice)`)
          .join(', ');
        issues.push({
          code: 'VOICEOVER_SPEAKER_MISMATCH',
          severity: 'ERROR',
          step: 'video_gen',
          path: 'platform.voiceover.speaking_style_prompt',
          messageVi: `Mô tả giọng đọc (speaking_style_prompt / audio_direction) đang bỏ sót nhân vật có thoại trong scene_clips: ${missingSummaryVi}.`,
          fixInstructionEn: `Update platform.voiceover.speaking_style_prompt and core.audio_direction to explicitly cover voice direction for all speaking characters, especially: ${missingSummaryEn}.`
        });
      }
    }

    // 4. ERROR: ACCENT_INCONSISTENCY (nhảy vùng miền trên cùng 1 nhân vật hoặc lệch giọng đơn vùng voiceover)
    {
      const speakingStyleRegions = voiceover
        ? extractVietnameseAccentRegions(String(voiceover.speaking_style_prompt || ''))
        : [];
      // Chỉ bật đối chiếu chéo với speaking_style_prompt khi nó khai báo ĐÚNG 1 vùng miền duy nhất
      const singleGlobalRegion: VietnameseAccentRegion | null =
        speakingStyleRegions.length === 1 ? speakingStyleRegions[0] : null;

      const speakerRegionsMap = new Map<
        string,
        Array<{ region: VietnameseAccentRegion; shotCode: string; idx: number }>
      >();

      sceneClips.forEach((rawClip, idx) => {
        if (!isPlainObject(rawClip)) return;
        const speechMode = String(rawClip.speech_mode || '').trim();
        if (speechMode === 'silent') return;
        const sceneNum = Number(rawClip.scene) || idx + 1;
        const shotCode = normalizeShotCode(rawClip.shot_code, rawClip.shot_id, sceneNum);
        const speakerCode = normalizeCharCode(rawClip.speaker_code);
        const deliveryTone = String(rawClip.delivery_tone_en || '').trim();
        if (!deliveryTone) return;

        const regions = extractVietnameseAccentRegions(deliveryTone);
        if (regions.length === 0) return;

        if (speakerCode && !isNarratorOrEmptySpeaker(speakerCode)) {
          const list = speakerRegionsMap.get(speakerCode) || [];
          for (const r of regions) {
            list.push({ region: r, shotCode, idx });
          }
          speakerRegionsMap.set(speakerCode, list);
        }

        // Nhánh (b): mâu thuẫn với vùng miền duy nhất trong voiceover.speaking_style_prompt
        if (singleGlobalRegion) {
          const conflicting = regions.find((r) => r !== singleGlobalRegion);
          if (conflicting) {
            issues.push({
              code: 'ACCENT_INCONSISTENCY',
              severity: 'ERROR',
              step: 'video_gen',
              shotCode,
              path: `platform.scene_clips[${idx}].delivery_tone_en`,
              messageVi: `Cảnh ${shotCode} ghi delivery_tone_en là ${ACCENT_REGION_LABEL_VI[conflicting]}, mâu thuẫn với giọng đơn vùng ${ACCENT_REGION_LABEL_VI[singleGlobalRegion]} trong voiceover.speaking_style_prompt.`,
              fixInstructionEn: `In shot ${shotCode} delivery_tone_en, align the Vietnamese accent to "${singleGlobalRegion} Vietnamese accent" to match platform.voiceover.speaking_style_prompt.`
            });
          }
        }

        // Nhánh (c - WARNING): kiểm tra từ vựng/tiểu từ spoken_line_vi có bị trộn vùng miền khác không
        const effectiveClipRegion = regions.length === 1 ? regions[0] : singleGlobalRegion;
        const rawSpokenVi = String(rawClip.spoken_line_vi || '').trim();
        if (effectiveClipRegion && rawSpokenVi) {
          const lexical = detectLexicalDialectMismatch(rawSpokenVi, effectiveClipRegion);
          if (lexical) {
            const termsLabel = lexical.matchedTerms.map((t) => `'${t}'`).join(', ');
            issues.push({
              code: 'DIALECT_LEXICAL_DRIFT_RISK',
              severity: 'WARNING',
              step: 'video_gen',
              shotCode,
              path: `platform.scene_clips[${idx}].spoken_line_vi`,
              messageVi: `Cảnh ${shotCode} đang khóa ${ACCENT_REGION_LABEL_VI[effectiveClipRegion]} nhưng lời thoại chứa từ ngữ dễ kéo AI trôi sang ${ACCENT_REGION_LABEL_VI[lexical.mismatchedRegion]} (${termsLabel}).`,
              fixInstructionEn: `Adjust dialect particles in shot ${shotCode} spoken_line_vi (${termsLabel}) to match ${effectiveClipRegion} Vietnamese phrasing without changing the meaning.`
            });
          }
        }
      });

      // Nhánh (a): cùng 1 speaker_code nhảy qua lại >= 2 vùng miền khác nhau
      for (const [spCode, entries] of speakerRegionsMap.entries()) {
        const distinct = Array.from(new Set(entries.map((e) => e.region)));
        if (distinct.length >= 2) {
          const primaryRegion = entries[0].region;
          const switched = entries.find((e) => e.region !== primaryRegion) || entries[1];
          const distinctLabels = distinct.map((r) => ACCENT_REGION_LABEL_VI[r]).join(' ↔ ');
          issues.push({
            code: 'ACCENT_INCONSISTENCY',
            severity: 'ERROR',
            step: 'video_gen',
            shotCode: switched.shotCode,
            path: `platform.scene_clips[${switched.idx}].delivery_tone_en`,
            messageVi: `Nhân vật ${spCode} bị nhảy vùng miền giữa các cảnh (${distinctLabels}), dễ làm Muse AI đổi giọng đột ngột.`,
            fixInstructionEn: `Lock ${spCode}'s delivery_tone_en across ALL clips to a single consistent Vietnamese regional accent (e.g., "${primaryRegion} Vietnamese accent") instead of mixing ${distinct.join(' and ')}.`
          });
        }
      }
    }

    // 5. WARNING: UNRESOLVED_SETUP_ACTION & VANISHING_CHARACTER_RISK (đối chiếu chuỗi cảnh liên tiếp khi có 6a)
    if (sceneClips.length >= 2) {
      const orderedClips = sceneClips
        .map((rawClip, idx) => {
          if (!isPlainObject(rawClip)) return null;
          const sceneNum = Number(rawClip.scene) || idx + 1;
          const shotCode = normalizeShotCode(rawClip.shot_code, rawClip.shot_id, sceneNum);
          const matchedImg = imageShotByCode.get(shotCode);
          const locationId =
            String(rawClip.location_id || '').trim().toUpperCase() ||
            matchedImg?.locationId ||
            '';
          const clipChars = Array.isArray(rawClip.characters_present)
            ? rawClip.characters_present.map((c) => normalizeCharCode(c)).filter(Boolean)
            : matchedImg?.charactersPresent || [];
          return {
            idx,
            shotCode,
            locationId,
            cameraAngle: matchedImg?.cameraAngle || '',
            charactersPresent: clipChars,
            imageBasePromptEn: matchedImg?.basePromptEn || '',
            motionPromptEn: String(rawClip.motion_prompt_en || '').trim(),
            spokenLineVi: String(rawClip.spoken_line_vi || '').trim(),
            cameraMovement: String(rawClip.camera_movement || '').trim()
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      // 5A. UNRESOLVED_SETUP_ACTION
      for (let i = 0; i < orderedClips.length - 1; i++) {
        const cur = orderedClips[i];
        const next = orderedClips[i + 1];
        if (!cur.locationId || !next.locationId || cur.locationId !== next.locationId) continue;

        const curCombined = `${cur.imageBasePromptEn} ${cur.motionPromptEn}`;
        const nextCombined = `${next.imageBasePromptEn} ${next.motionPromptEn}`;

        if (
          SETUP_WATER_BUCKET_RE.test(curCombined) &&
          CONSEQUENCE_WATER_SOAKED_RE.test(nextCombined) &&
          !EXECUTION_WATER_SPLASH_RE.test(cur.motionPromptEn)
        ) {
          issues.push({
            code: 'UNRESOLVED_SETUP_ACTION',
            severity: 'WARNING',
            step: 'video_gen',
            shotCode: cur.shotCode,
            path: `platform.scene_clips[${cur.idx}].motion_prompt_en`,
            messageVi: `Cảnh ${cur.shotCode} đang giơ/cầm xô nước và cảnh sau ${next.shotCode} (cùng ${cur.locationId}) đã ướt sũng, nhưng motion_prompt_en của ${cur.shotCode} thiếu động tác thực thi (splashes/pours/throws) để nối Cut-on-Action.`,
            fixInstructionEn: `In shot ${cur.shotCode} motion_prompt_en, end the beat with an explicit water-splashing execution verb (e.g., "swings the bucket forward and splashes water") so the cut into soaked shot ${next.shotCode} lands naturally.`
          });
        } else if (
          SETUP_STRIKE_RAISE_RE.test(curCombined) &&
          CONSEQUENCE_STRIKE_IMPACT_RE.test(nextCombined) &&
          !EXECUTION_STRIKE_RE.test(cur.motionPromptEn)
        ) {
          issues.push({
            code: 'UNRESOLVED_SETUP_ACTION',
            severity: 'WARNING',
            step: 'video_gen',
            shotCode: cur.shotCode,
            path: `platform.scene_clips[${cur.idx}].motion_prompt_en`,
            messageVi: `Cảnh ${cur.shotCode} giơ tay/đồ vật chuẩn bị đánh và cảnh sau ${next.shotCode} (cùng ${cur.locationId}) có hậu quả trúng đòn, nhưng motion_prompt_en của ${cur.shotCode} thiếu động từ ra đòn (slaps/swings/strikes).`,
            fixInstructionEn: `In shot ${cur.shotCode} motion_prompt_en, include the decisive execution motion (e.g., "swings hand forward to slap/strike") at the end of the clip to bridge into impact shot ${next.shotCode}.`
          });
        }
      }

      // 5B. VANISHING_CHARACTER_RISK (theo từng chuỗi liên tiếp cùng location_id; reset khi đổi location_id)
      let runStart = 0;
      while (runStart < orderedClips.length) {
        const loc = orderedClips[runStart].locationId;
        if (!loc) {
          runStart += 1;
          continue;
        }
        let runEnd = runStart;
        while (runEnd + 1 < orderedClips.length && orderedClips[runEnd + 1].locationId === loc) {
          runEnd += 1;
        }
        const run = orderedClips.slice(runStart, runEnd + 1);
        if (run.length >= 3) {
          const lastIdxByChar = new Map<string, number>();
          run.forEach((clip, rIdx) => {
            for (const ch of clip.charactersPresent) {
              if (/^CHAR_\d+$/.test(ch)) {
                lastIdxByChar.set(ch, rIdx);
              }
            }
          });

          for (const [charCode, lastIdx] of lastIdxByChar.entries()) {
            const remaining = run.slice(lastIdx + 1);
            if (remaining.length < 2) continue;

            // Chỉ cảnh báo nếu phía sau còn ít nhất 1 góc mở / cảnh >= 2 người để lộ không gian phòng
            const hasOpenRemainingShot = remaining.some((s) => {
              if (TIGHT_SOLO_CAMERA_ANGLES.has(s.cameraAngle) && s.charactersPresent.length <= 1) {
                return false;
              }
              if (s.cameraAngle === 'over_the_shoulder' && s.charactersPresent.length <= 1) {
                return false;
              }
              return (
                OPEN_ROOM_CAMERA_ANGLES.has(s.cameraAngle) ||
                (s.charactersPresent.length >= 2 && s.cameraAngle !== 'insert_detail')
              );
            });
            if (!hasOpenRemainingShot) continue;

            const lastClip = run[lastIdx];
            const exitCheckEn = `${lastClip.imageBasePromptEn} ${lastClip.motionPromptEn}`;
            const exitCheckVi = stripVietnameseDiacritics(lastClip.spokenLineVi);
            if (CHARACTER_EXIT_ACTION_RE.test(exitCheckEn) || CHARACTER_EXIT_VI_RE.test(exitCheckVi)) {
              continue;
            }

            issues.push({
              code: 'VANISHING_CHARACTER_RISK',
              severity: 'WARNING',
              step: 'video_gen',
              shotCode: lastClip.shotCode,
              path: `platform.scene_clips[${lastClip.idx}].motion_prompt_en`,
              messageVi: `Nhân vật ${charCode} xuất hiện lần cuối ở cảnh ${lastClip.shotCode} (${loc}) rồi biến mất hoàn toàn trong ${remaining.length} cảnh mở còn lại cùng bối cảnh mà không có động tác rời khung hình.`,
              fixInstructionEn: `In shot ${lastClip.shotCode} motion_prompt_en, add a brief exit beat for ${charCode} (e.g., "${charCode} steps back and slips out the doorway") or keep ${charCode} visible in subsequent open-room shots in ${loc}.`
            });
          }
        }
        runStart = runEnd + 1;
      }

      // 6. WARNING: CAMERA_MONOTONY_WARNING (>= 4 clip liên tiếp cùng 1 nhóm camera_movement)
      let camStart = 0;
      while (camStart < orderedClips.length) {
        const family = classifyCameraMovementFamily(orderedClips[camStart].cameraMovement);
        if (family === 'other') {
          camStart += 1;
          continue;
        }
        let camEnd = camStart;
        while (
          camEnd + 1 < orderedClips.length &&
          classifyCameraMovementFamily(orderedClips[camEnd + 1].cameraMovement) === family
        ) {
          camEnd += 1;
        }
        const runLen = camEnd - camStart + 1;
        if (runLen >= 4) {
          const camRun = orderedClips.slice(camStart, camEnd + 1);
          const hasIntentionalStatic =
            family === 'static' &&
            camRun.some((c) =>
              INTENTIONAL_STATIC_NOTE_RE.test(`${c.cameraMovement} ${c.motionPromptEn}`)
            );
          if (!hasIntentionalStatic) {
            const firstShot = camRun[0].shotCode;
            const lastShot = camRun[camRun.length - 1].shotCode;
            issues.push({
              code: 'CAMERA_MONOTONY_WARNING',
              severity: 'WARNING',
              step: 'video_gen',
              shotCode: firstShot,
              path: `platform.scene_clips[${camRun[0].idx}].camera_movement`,
              messageVi: `${firstShot} → ${lastShot}: ${runLen} cảnh liên tiếp dùng cùng kiểu chuyển động máy (${CAMERA_FAMILY_LABELS_VI[family]}) — nên xen kẽ handheld nhẹ, lateral drift hoặc tripod tĩnh để tăng nhịp điện ảnh.`,
              fixInstructionEn: `Vary camera_movement across shots ${firstShot}–${lastShot} instead of repeating "${CAMERA_FAMILY_LABELS_VI[family]}" ${runLen} times in a row (alternate between locked tripod, subtle handheld breathing, slow lateral drift, and reserved push-in for climax).`
            });
          }
        }
        camStart = camEnd + 1;
      }
    }

    // 7. WARNING (mềm duy nhất, KHÔNG ERROR & KHÔNG kích hoạt Auto Surgical Self-Repair): DURATION_TARGET_DRIFT
    if (
      targetDurationPolicy &&
      targetDurationPolicy.isExplicit &&
      !targetDurationPolicy.shouldRecommendMultiPart &&
      targetDurationPolicy.minSec !== null &&
      targetDurationPolicy.maxSec !== null
    ) {
      const clipsArr = Array.isArray(platform.scene_clips) ? platform.scene_clips : [];
      const clipDurationSum = clipsArr.reduce<number>((acc, rawClip) => {
        if (!isPlainObject(rawClip)) return acc;
        const d = Number(rawClip.duration_sec);
        return Number.isFinite(d) && d > 0 ? acc + d : acc;
      }, 0);
      const voiceoverObj = isPlainObject(platform.voiceover) ? platform.voiceover : {};
      const voDuration = Number(voiceoverObj.estimated_duration_sec);
      const actualSec =
        clipDurationSum > 0
          ? Math.round(clipDurationSum)
          : Number.isFinite(voDuration) && voDuration > 0
            ? Math.round(voDuration)
            : 0;

      if (actualSec > 0) {
        const { minSec, maxSec, labelVi } = targetDurationPolicy;
        const underDiff = minSec - actualSec;
        const overDiff = actualSec - maxSec;
        const isTooShort = underDiff > 10 && underDiff / minSec > 0.35;
        const isTooLong = overDiff > 10 && overDiff / maxSec > 0.35;

        if (isTooShort || isTooLong) {
          const directionVi = isTooShort ? 'ngắn hơn' : 'dài hơn';
          const directionEn = isTooShort ? 'shorter than' : 'longer than';
          issues.push({
            code: 'DURATION_TARGET_DRIFT',
            severity: 'WARNING',
            step: 'video_gen',
            path: 'platform.scene_clips',
            messageVi: `Tổng thời lượng ước tính bước 6b (~${actualSec}s) đang ${directionVi} đáng kể so với mốc mục tiêu "${labelVi}" (${minSec}–${maxSec}s). Bạn vẫn có thể duyệt hoặc chỉnh lại nhịp thoại/số cảnh nếu muốn sát mốc hơn.`,
            fixInstructionEn: `Adjust clip durations and pacing gently so total video duration (~${actualSec}s, currently ${directionEn} target ${minSec}-${maxSec}s) stays closer to ${minSec}-${maxSec}s without breaking dialogue flow or 6a shot count.`
          });
        }
      }
    }
  }

  const errors = issues.filter((i) => i.severity === 'ERROR');
  const warnings = issues.filter((i) => i.severity === 'WARNING');

  return {
    issues,
    errors,
    warnings,
    errorCount: errors.length,
    warningCount: warnings.length,
    passed: errors.length === 0
  };
}

// ============================================================================
// TẦNG 3: SURGICAL SELF-REPAIR PROMPT BUILDER & SAFE FALLBACK SELECTOR
// ============================================================================

/**
 * Trích xuất tóm tắt Khóa Phong cách (Master Style Lock) ngắn gọn từ ngữ cảnh XML hoặc đối tượng styleLock của kênh
 * để truyền đồng bộ vào lượt Auto-Repair (khi không có hoặc enabled !== true -> trả undefined).
 */
export function extractStyleLockSummaryForRepair(params: {
  contextXml?: string | null;
  styleLock?: ChannelStyleLock | null;
}): string | undefined {
  const { contextXml, styleLock } = params;
  const formatParts = (data: {
    style_name_vi?: unknown;
    visual_style_en?: unknown;
    camera_lens_en?: unknown;
    lighting_color_grade_en?: unknown;
    negative_style_en?: unknown;
  }): string | undefined => {
    const parts: string[] = [];
    const pushIf = (label: string, val: unknown) => {
      if (typeof val === 'string' && val.trim()) {
        parts.push(`${label}: ${val.trim()}`);
      }
    };
    pushIf('Style', data.style_name_vi);
    pushIf('Visual Style', data.visual_style_en);
    pushIf('Camera/Lens', data.camera_lens_en);
    pushIf('Lighting/Color', data.lighting_color_grade_en);
    pushIf('Negative Style', data.negative_style_en);
    return parts.length > 0 ? parts.join(' | ') : undefined;
  };

  if (typeof contextXml === 'string' && contextXml.includes('<channel_style_lock>')) {
    const match = contextXml.match(/<channel_style_lock>\s*([\s\S]*?)\s*<\/channel_style_lock>/i);
    if (match && match[1]) {
      try {
        const parsed = JSON.parse(match[1].trim());
        if (parsed && typeof parsed === 'object') {
          const summary = formatParts(parsed as Record<string, unknown>);
          if (summary) return summary;
        }
      } catch {
        const rawText = match[1].trim();
        if (rawText) return rawText.slice(0, 600);
      }
    }
  }

  if (styleLock && styleLock.enabled) {
    return formatParts({
      style_name_vi: styleLock.styleNameVi,
      visual_style_en: styleLock.visualStyleEn,
      camera_lens_en: styleLock.cameraLensEn,
      lighting_color_grade_en: styleLock.lightingColorGradeEn,
      negative_style_en: styleLock.negativeStyleEn
    });
  }

  return undefined;
}

/**
 * Tạo prompt vá lỗi tập trung theo từng `shot_code` / trường bị lỗi.
 * Dùng chung cho cả Auto Surgical Self-Repair trên server lẫn nút "Copy prompt vá lỗi" trên UI.
 * Luôn strip `core.quality_audit_meta` trước khi đưa JSON vào prompt.
 */
export function buildTargetedSurgicalRepairPrompt(params: {
  agentId: ProductionAgentStep;
  currentResult: AgentResultPayload;
  issues: ProductionLintIssue[];
  upstreamImageResult?: AgentResultPayload | null;
  includeWarnings?: boolean;
  styleLockSummary?: string | null;
}): string {
  const {
    agentId,
    currentResult,
    issues,
    upstreamImageResult = null,
    includeWarnings = false,
    styleLockSummary = null
  } = params;
  const cleanCurrent = stripQualityAuditMetaFromResult(currentResult) || currentResult;
  const targetIssues = includeWarnings
    ? issues
    : issues.filter((i) => i.severity === 'ERROR');
  const effectiveIssues = targetIssues.length > 0 ? targetIssues : issues;
  const trimmedStyleLock = typeof styleLockSummary === 'string' ? styleLockSummary.trim() : '';

  const issueLines = effectiveIssues.map((iss, idx) => {
    const scope = iss.shotCode ? `[Shot ${iss.shotCode}]` : `[${iss.path || 'global'}]`;
    return `${idx + 1}. (${iss.severity} · ${iss.code}) ${scope}: ${iss.fixInstructionEn}`;
  });

  const handoffLock =
    agentId === 'video_gen' && upstreamImageResult
      ? buildImageToVideoHandoffLock(upstreamImageResult)
      : null;

  const taskRules: string[] = [
    `Target step: ${agentId} (${agentId === 'image_gen' ? 'Step 6a Image Prompts' : 'Step 6b Video & Audio'}).`,
    `Fix ONLY the flagged issues below inside the current JSON. Keep all passing shots, character codes (CHAR_xx), location IDs (LOC_xx), shot_codes, and Vietnamese dialogues intact.`,
    `JSON Quote Safety: Inside any JSON string value, use single quotes '...' or escaped \\" for inner quotes/dialogue—NEVER leave raw unescaped " characters that break JSON.parse.`,
    `Clean Language & Format: Keep all *_en fields 100% English (no Vietnamese); keep base_prompt_en free of text/caption overlays (end with "zero text, no letters, no watermark, no typography"); keep motion_prompt_en concise (18-30 words, strictly <= 38 words) without system boilerplate ("Hold exact Start Frame...", "Others keep mouths closed."); use "" instead of "none" or "N/A" for empty-allowed fields.`,
    ...(trimmedStyleLock
      ? [
          `Master Style Lock: Strictly preserve the active channel Master Style & Color Lock in <channel_style_lock_summary> when editing visual/camera/lighting prompts.`
        ]
      : []),
    `Do NOT alter JSON schema structure or remove any required fields or shots. Return ONLY the complete valid JSON object.`
  ];

  const sections: string[] = [
    `<surgical_repair_task>`,
    ...taskRules,
    `</surgical_repair_task>`,
    `<issues_to_fix>`,
    ...issueLines,
    `</issues_to_fix>`
  ];

  if (trimmedStyleLock) {
    sections.push(
      `<channel_style_lock_summary>`,
      trimmedStyleLock,
      `</channel_style_lock_summary>`
    );
  }

  if (handoffLock) {
    sections.push(
      `<handoff_lock_6a>`,
      JSON.stringify(handoffLock),
      `</handoff_lock_6a>`
    );
  }

  sections.push(
    `<current_json>`,
    JSON.stringify(cleanCurrent),
    `</current_json>`
  );

  return sections.join('\n');
}

function getShotArrayCount(agentId: ProductionAgentStep, result: AgentResultPayload): number {
  const platform = isPlainObject(result.platform) ? result.platform : {};
  if (agentId === 'image_gen') {
    return Array.isArray(platform.scene_images) ? platform.scene_images.length : 0;
  }
  return Array.isArray(platform.scene_clips) ? platform.scene_clips.length : 0;
}

/**
 * Quyết định chấp nhận bản vá AI hay quay về Safe Fallback (giữ bản gốc đã Auto-Patch 0 token).
 * Chặn tuyệt đối trường hợp bản vá bị cắt bớt cảnh, phát sinh thêm ERROR hoặc không cải thiện chất lượng.
 */
export function selectSaferRepairResult(params: {
  agentId: ProductionAgentStep;
  originalResult: AgentResultPayload;
  originalLint: ProductionLintResult;
  repairedResult: AgentResultPayload | null;
  repairedLint: ProductionLintResult | null;
  upstreamImageResult?: AgentResultPayload | null;
}): {
  selectedResult: AgentResultPayload;
  selectedLint: ProductionLintResult;
  usedRepaired: boolean;
  fallbackUsed: boolean;
  reasonVi: string;
} {
  const {
    agentId,
    originalResult,
    originalLint,
    repairedResult,
    repairedLint,
    upstreamImageResult = null
  } = params;

  if (!repairedResult || !repairedLint) {
    return {
      selectedResult: originalResult,
      selectedLint: originalLint,
      usedRepaired: false,
      fallbackUsed: true,
      reasonVi: 'Bản vá AI không hợp lệ schema hoặc lỗi kết nối — giữ nguyên bản gốc đã Auto-Patch 0 token.'
    };
  }

  const originalShots = getShotArrayCount(agentId, originalResult);
  const repairedShots = getShotArrayCount(agentId, repairedResult);

  // Cho phép 6b xóa shot thừa nếu số shot 6a nhỏ hơn originalShots, nhưng tuyệt đối không được làm hụt dưới số shot 6a (hoặc hụt cảnh ở 6a)
  const expectedMinShots =
    agentId === 'video_gen' && upstreamImageResult
      ? Math.min(originalShots, getShotArrayCount('image_gen', upstreamImageResult) || originalShots)
      : originalShots;

  if (repairedShots === 0 || repairedShots < expectedMinShots) {
    return {
      selectedResult: originalResult,
      selectedLint: originalLint,
      usedRepaired: false,
      fallbackUsed: true,
      reasonVi: `Bản vá AI làm hụt số cảnh (${repairedShots} < ${expectedMinShots}) — tự động quay về bản gốc an toàn.`
    };
  }

  const improvedErrors = repairedLint.errorCount < originalLint.errorCount;
  const sameErrorsBetterWarnings =
    repairedLint.errorCount === originalLint.errorCount &&
    repairedLint.warningCount < originalLint.warningCount;

  if (improvedErrors || sameErrorsBetterWarnings) {
    return {
      selectedResult: repairedResult,
      selectedLint: repairedLint,
      usedRepaired: true,
      fallbackUsed: false,
      reasonVi: `Đã tự vá thành công (${originalLint.errorCount}→${repairedLint.errorCount} lỗi, ${originalLint.warningCount}→${repairedLint.warningCount} cảnh báo).`
    };
  }

  return {
    selectedResult: originalResult,
    selectedLint: originalLint,
    usedRepaired: false,
    fallbackUsed: true,
    reasonVi: `Bản vá AI không giảm lỗi (${originalLint.errorCount}→${repairedLint.errorCount} lỗi) — giữ nguyên bản gốc đã Auto-Patch 0 token.`
  };
}
