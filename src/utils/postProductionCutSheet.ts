import type { MultiPlatformShotEntry } from './sceneConsistencyEngine';
import type { EffectiveVideoDurationPolicy } from '../config/durationPresets';
import type { MotionAudioExportMode } from './cleanFrameStoryboard';
import type { VideoEditorSfxCue } from './manifestAndSrtBuilder';

export interface SubtitlesSrtResult {
  srtText: string;
  cueCount: number;
  totalDurationSec: number;
}

export interface CutSheetTransitionRow {
  shotCode: string;
  label: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  locationCode: string;
  speakerLabelVi: string;
  speechMode: 'on_camera_lipsync' | 'off_camera_voiceover' | 'silent';
  spokenLineVi: string;
  trimAdviceVi: string;
  transitionToNextVi: string | null;
}

export interface CinematicCutSheetData {
  totalDurationSec: number;
  spokenCueCount: number;
  rows: CutSheetTransitionRow[];
  bgmGuidanceVi: string;
  assemblyNotesVi: string;
  formattedText: string;
}

/**
 * Định dạng số giây sang timestamp chuẩn SubRip `.srt` (`HH:MM:SS,mmm`),
 * làm tròn theo mili-giây nguyên để không bao giờ sinh ra `,1000`.
 */
export function formatSrtTimestamp(seconds: number): string {
  const safeSec = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalMs = Math.round(safeSec * 1000);
  const hours = Math.floor(totalMs / 3_600_000);
  const remAfterHours = totalMs % 3_600_000;
  const minutes = Math.floor(remAfterHours / 60_000);
  const remAfterMinutes = remAfterHours % 60_000;
  const secs = Math.floor(remAfterMinutes / 1000);
  const ms = remAfterMinutes % 1000;

  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function formatCompactMmSs(seconds: number): string {
  const safeSec = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalTenths = Math.round(safeSec * 10);
  const wholeSec = Math.floor(totalTenths / 10);
  const tenths = totalTenths % 10;
  const mins = Math.floor(wholeSec / 60);
  const secs = wholeSec % 60;
  const base = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return tenths > 0 ? `${base}.${tenths}` : base;
}

function getShotDurationSec(shot: MultiPlatformShotEntry): number {
  const raw = shot.speechSpec?.durationSec;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.round(raw * 10) / 10;
  }
  return 5;
}

function isTimelineSceneShot(shot: MultiPlatformShotEntry): boolean {
  if (shot.sceneNumber === null) return false;
  if (shot.shotCode.trim().toUpperCase() === 'COVER') return false;
  return true;
}

/**
 * Sinh nội dung file phụ đề `.srt` chuẩn CapCut / Premiere từ danh sách shot đã đồng bộ 6a ↔ 6b.
 * - Bỏ qua COVER và cảnh `silent` nhưng vẫn cộng dồn chính xác mốc thời gian timeline.
 * - Không bao giờ chồng thời gian giữa 2 cue liên tiếp.
 */
export function buildSubtitlesSrt(params: {
  shots: MultiPlatformShotEntry[];
}): SubtitlesSrtResult {
  const sceneShots = (params.shots || []).filter(isTimelineSceneShot);
  const blocks: string[] = [];
  let cursorSec = 0;
  let cueCount = 0;

  for (const shot of sceneShots) {
    const dur = getShotDurationSec(shot);
    const clipStart = cursorSec;
    const clipEnd = cursorSec + dur;

    const speech = shot.speechSpec;
    const spokenLine = speech && speech.speechMode !== 'silent'
      ? String(speech.spokenLineVi || '').replace(/\s+/g, ' ').trim()
      : '';

    if (spokenLine) {
      cueCount += 1;
      const leadIn = dur >= 1.2 ? 0.1 : 0;
      const tailOut = dur >= 1.2 ? 0.15 : 0.05;
      const cueStart = clipStart + leadIn;
      const cueEnd = Math.min(clipEnd, Math.max(cueStart + 0.4, clipEnd - tailOut));
      blocks.push(
        `${cueCount}\n${formatSrtTimestamp(cueStart)} --> ${formatSrtTimestamp(cueEnd)}\n${spokenLine}`
      );
    }

    cursorSec = clipEnd;
  }

  return {
    srtText: blocks.length > 0 ? `${blocks.join('\n\n')}\n` : '',
    cueCount,
    totalDurationSec: Math.round(cursorSec * 10) / 10
  };
}

const CUT_ON_ACTION_SPLASH_RE =
  /\b(?:splashes?|splashing|pours?|pouring|dumps?|dumping|throws?\s+water|hurls?\s+water|douses?|swings?\s+(?:the\s+)?(?:bucket|pail|basin))\b/i;
const CUT_ON_ACTION_IMPACT_RE =
  /\b(?:slaps?|slapped|slapping|strikes?|striking|hits?|hitting|swings?|shoves?|shoved|pushes?(?!\s+in\b)|pushed(?!\s+in\b)|drops?|dropped|smashes?|smashed|slams?|slammed|slamming|bangs?|banged|pounds?|pounded|throws?|threw|hurls?|hurled|closes?\s+(?:the\s+)?door|closed\s+(?:the\s+)?door|shuts?\s+(?:the\s+)?door|shut\s+(?:the\s+)?door|jumps?\s+up|jumped\s+up|springs?\s+up|sprang\s+up|bolts?\s+up|bolted\s+up|stand(?:s|ing)?\s+up\s+(?:abruptly|suddenly|sharply)|stood\s+up\s+(?:abruptly|suddenly|sharply)|tears?\s+off|tore\s+off|pulls?\s+off|pulled\s+off|unties?|untied|removes?|removed|yanks?|yanked)\b|đẩy\s*mạnh|đập\s*tay|đập\s*bàn|ném\b|đóng\s*(?:sầm\s*)?cửa|khép\s*cửa|đứng\s*bật\s*dậy|giật\s*mạnh|đặt\s*mạnh|hất\b/i;

const FIGURATIVE_EMOTION_IDIOM_RE =
  /đánh\s+thẳng\s+vào\s+sĩ\s*diện|đánh\s+vào\s+tâm\s*lý|đánh\s+vào\s+lòng\s*tự\s*trọng|\bstriking\s+directly\s+at\s+(?:his|her|their)?\s*pride\b|\bhits?\s+close\s+to\s+home\b/gi;

const SOFTENED_PUSH_ACTION_RE =
  /\b(?:gently|softly|lightly|slowly|quietly)\s+push(?:es|ed|ing)?\b|\bpush(?:es|ed|ing)?\s+(?:(?:the|her|his|their|a|an)\s+)?(?:\w+\s+){0,2}(?:gently|softly|lightly|slowly|quietly)\b|\b(?:gently|softly|lightly)\s+(?:closes?|closed|shuts?|shut)\s+(?:the\s+)?door\b|đẩy\s+nhẹ(?:\s+nhàng)?|đẩy\s+khẽ|khép\s+nhẹ(?:\s+cửa)?|đóng\s+nhẹ(?:\s+cửa)?/gi;

function extractPhysicalActionTextForSfx(shot: MultiPlatformShotEntry): string {
  // Chỉ quét trên hành động vật lý thực tế (`stage_direction` / `rawActionTextEn`),
  // tuyệt đối gỡ sạch mọi khối `(...)` tone/cảm xúc/accent, lời thoại `"..."`, thành ngữ ẩn dụ
  // và các động tác giảm nhẹ (`gently pushed` / `đẩy nhẹ`) để `3B` & `3F` không bị gán nhầm SFX va đập mạnh.
  const baseText =
    shot.rawActionTextEn && shot.rawActionTextEn.trim()
      ? shot.rawActionTextEn
      : String(shot.motionPromptEn || '');
  const stripped = baseText
    .replace(/"[^"]*"/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/Voice\s+DNA\s*:?[^.]*\.?/gi, ' ')
    .replace(FIGURATIVE_EMOTION_IDIOM_RE, ' ')
    .replace(SOFTENED_PUSH_ACTION_RE, ' ');
  return `${stripped} ${shot.continuityNote || ''}`;
}

export type MuseShotTrimTag = 'tight_dialogue' | 'action_tail' | 'emotional_hold';

type SharedTransitionKind =
  | 'splash_action'
  | 'impact_action'
  | 'location_cut'
  | 'dialogue_jcut'
  | 'reaction_lcut'
  | 'silent_to_speech_jcut'
  | 'clean_cut';

interface AnalyzedTimelineShot {
  shotCode: string;
  label: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  locationCode: string;
  speakerLabelVi: string;
  speechMode: 'on_camera_lipsync' | 'off_camera_voiceover' | 'silent';
  spokenLineVi: string;
  sfxCue: VideoEditorSfxCue | null;
  trimTag: MuseShotTrimTag;
  transitionKind: SharedTransitionKind | null;
  nextShotCode: string | null;
  nextLocationCode: string | null;
  renderMode?: 'video' | 'static_ken_burns';
  hasOpeningImpactSfx?: boolean;
}

function cleanSingleLine(raw?: string | null): string {
  return String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Helper dùng chung cho cả Phiếu dựng CapCut (`buildCinematicCutSheetData`)
 * lẫn `PHẦN 5: POST-PRODUCTION SPEC` (`buildMusePart5PostProductionSpec`),
 * đảm bảo không nhân bản regex/logic phân tích trim & transition.
 */
function normalizeOptionalSfxCue(raw: unknown): VideoEditorSfxCue | null {
  const v = String(raw || '').trim().toLowerCase();
  if (
    v === 'whoosh_soft' ||
    v === 'riser' ||
    v === 'pop' ||
    v === 'impact' ||
    v === 'none'
  ) {
    return v;
  }
  return null;
}

function analyzeShotTrimAndTransition(
  shots: MultiPlatformShotEntry[],
  sfxCueByShotCode?: Record<string, string | null | undefined>
): AnalyzedTimelineShot[] {
  const sceneShots = (shots || []).filter(isTimelineSceneShot);
  const analyzed: AnalyzedTimelineShot[] = [];
  let cursorSec = 0;

  sceneShots.forEach((shot, idx) => {
    const dur = getShotDurationSec(shot);
    const startSec = Math.round(cursorSec * 10) / 10;
    const endSec = Math.round((cursorSec + dur) * 10) / 10;
    const speech = shot.speechSpec;
    const speechMode = speech?.speechMode || 'silent';
    const spokenLineVi =
      speech && speechMode !== 'silent' ? cleanSingleLine(speech.spokenLineVi) : '';
    const hasDialogue = Boolean(spokenLineVi) && speechMode !== 'silent';

    const speakerLabelVi =
      speechMode === 'on_camera_lipsync'
        ? speech?.speakerCode
          ? speech.speakerName
            ? `${speech.speakerCode} (${speech.speakerName})`
            : speech.speakerCode
          : 'Nhân vật nói trên hình'
        : speechMode === 'off_camera_voiceover'
          ? 'Voiceover ngoài hình'
          : 'Im lặng / Phản ứng';

    const sfxCue = normalizeOptionalSfxCue(
      sfxCueByShotCode?.[shot.shotCode] ?? shot.sfxCue
    );
    const curMotion = extractPhysicalActionTextForSfx(shot);
    const isSplashAction = CUT_ON_ACTION_SPLASH_RE.test(curMotion);
    const isImpactFromMotion = !isSplashAction && CUT_ON_ACTION_IMPACT_RE.test(curMotion);
    const isSfxImpact = sfxCue === 'impact';
    const isImpactAction = !isSplashAction && (isImpactFromMotion || isSfxImpact);
    const isLastShot = idx + 1 >= sceneShots.length;
    const spokenWordCount = hasDialogue
      ? spokenLineVi.split(/\s+/).filter(Boolean).length
      : 0;
    // Clip gộp có hành động đập bàn/tác động mở đầu + thoại dài (vd 2G+2H: 20 từ):
    // ưu tiên tight_dialogue để không cắt mất lời thoại, đồng thời giữ ghi chú SFX va đập mở đầu.
    const isMergedActionWithLongDialogue =
      (isSplashAction || isImpactFromMotion) && hasDialogue && spokenWordCount >= 14;

    const trimTag: MuseShotTrimTag = isMergedActionWithLongDialogue
      ? 'tight_dialogue'
      : isSplashAction || isImpactFromMotion || (isSfxImpact && !hasDialogue && !isLastShot)
        ? 'action_tail'
        : !hasDialogue || isLastShot
          ? 'emotional_hold'
          : 'tight_dialogue';

    const nextShot = !isLastShot ? sceneShots[idx + 1] : null;
    const curLoc = shot.matchedLocation?.id || '';
    const nextLoc = nextShot?.matchedLocation?.id || '';

    let transitionKind: SharedTransitionKind | null = null;
    if (nextShot) {
      const curHasSpeech = hasDialogue;
      const nextSpeech = nextShot.speechSpec;
      const nextHasSpeech = Boolean(
        nextSpeech && nextSpeech.speechMode !== 'silent' && cleanSingleLine(nextSpeech.spokenLineVi)
      );

      if (isSplashAction) {
        transitionKind = 'splash_action';
      } else if (isImpactAction) {
        transitionKind = 'impact_action';
      } else if (curLoc && nextLoc && curLoc !== nextLoc) {
        transitionKind = 'location_cut';
      } else if (
        curHasSpeech &&
        nextHasSpeech &&
        speech?.speakerCode &&
        nextSpeech?.speakerCode &&
        speech.speakerCode !== nextSpeech.speakerCode
      ) {
        transitionKind = 'dialogue_jcut';
      } else if (curHasSpeech && !nextHasSpeech) {
        transitionKind = 'reaction_lcut';
      } else if (!curHasSpeech && nextHasSpeech) {
        transitionKind = 'silent_to_speech_jcut';
      } else {
        transitionKind = 'clean_cut';
      }
    }

    analyzed.push({
      shotCode: shot.shotCode,
      label: shot.label,
      startSec,
      endSec,
      durationSec: dur,
      locationCode: curLoc || 'LOC',
      speakerLabelVi,
      speechMode,
      spokenLineVi,
      sfxCue,
      trimTag,
      transitionKind,
      nextShotCode: nextShot ? nextShot.shotCode : null,
      nextLocationCode: nextLoc || null,
      ...(shot.renderMode === 'static_ken_burns' ? { renderMode: 'static_ken_burns' as const } : {}),
      ...(isMergedActionWithLongDialogue ? { hasOpeningImpactSfx: true } : {})
    });

    cursorSec = endSec;
  });

  return analyzed;
}

function formatCapCutTransitionVi(row: AnalyzedTimelineShot): string | null {
  if (!row.transitionKind || !row.nextShotCode) return null;
  switch (row.transitionKind) {
    case 'splash_action':
      return `Cut on Action + SFX (cắt đúng đỉnh động tác hất nước cuối ${row.shotCode} → vào thẳng ${row.nextShotCode}, chèn SFX nước tạt/văng 0dB ngay điểm cắt)`;
    case 'impact_action':
      return row.sfxCue === 'impact'
        ? `Cut on Action + SFX (impact — cắt ngay đỉnh chuyển động của ${row.shotCode} → nối ${row.nextShotCode}, chèn SFX va chạm/đập mạnh 0dB ngay điểm cắt)`
        : `Cut on Action + SFX (cắt ngay đỉnh chuyển động của ${row.shotCode} → nối ${row.nextShotCode}, chèn SFX tác động/đặt đồ ngay điểm cắt)`;
    case 'location_cut':
      return `Hard Cut chuyển bối cảnh (${row.locationCode} → ${row.nextLocationCode || 'LOC'}) · có thể kéo L-Cut âm phòng/BGM 0.3s để làm mềm nhịp chuyển`;
    case 'dialogue_jcut':
      return `J-Cut 0.3s (kéo tiếng thoại đầu cảnh ${row.nextShotCode} chớm vào trước 0.3s trên mặt phản ứng cuối ${row.shotCode} để xóa khoảng đơ đối thoại)`;
    case 'reaction_lcut':
      return `L-Cut 0.3s (giữ đuôi âm thanh/hơi thở cuối câu thoại ${row.shotCode} chảy sang 0.3s đầu khung hình phản ứng ${row.nextShotCode})`;
    case 'silent_to_speech_jcut':
      return `J-Cut 0.25s (mớm âm thoại đầu ${row.nextShotCode} vào cuối nhịp tĩnh ${row.shotCode} để giữ nhịp chặt)`;
    default:
      return `Clean Straight Cut (trim sát 0.15s khung hình đơ cuối ${row.shotCode} và đầu ${row.nextShotCode})`;
  }
}

function formatMusePhase5NextCut(row: AnalyzedTimelineShot): string {
  if (!row.transitionKind || !row.nextShotCode) {
    return 'end hold + fade out';
  }
  switch (row.transitionKind) {
    case 'splash_action':
      return row.hasOpeningImpactSfx
        ? 'clean cut (opening SFX: water splash impact)'
        : 'Cut on Action + SFX (water splash impact)';
    case 'impact_action':
      if (row.hasOpeningImpactSfx) {
        return 'clean cut (opening SFX: physical impact)';
      }
      return row.sfxCue === 'impact'
        ? 'Cut on Action + SFX (impact)'
        : 'Cut on Action + SFX (physical impact / prop sound)';
    case 'location_cut':
      return `clean hard cut (${row.locationCode} -> ${row.nextLocationCode || 'LOC'})`;
    default:
      // Strict A/V Lip-Sync Lock: NEVER instruct J-Cut / L-Cut for Muse AI auto-edit
      return 'clean cut';
  }
}

/**
 * Chuẩn hóa chuỗi thoại tiếng Việt đặt trong ngoặc kép cho khối `EXACT SUBTITLE LINES`:
 * - Gộp xuống dòng/khoảng trắng thừa thành 1 dòng sạch.
 * - Thay dấu ngoặc kép thẳng `"` bằng dấu nháy đơn `'` (tuyệt đối không dùng `\"`)
 *   để Muse AI khi đốt phụ đề nguyên văn (`USE VERBATIM`) không in nhầm ký tự `\`.
 */
export function escapeSubtitleQuotesVi(line: string): string {
  return cleanSingleLine(line).replace(/"/g, "'");
}

/**
 * Ánh xạ thông số xuất video chuẩn cho Muse AI Phase 5 từ `Project AR`.
 */
export function resolveMuseOutputSpec(aspectRatio?: string | null): string {
  const normalized = String(aspectRatio || '').trim();
  const resolutionLabel =
    normalized === '9:16'
      ? '1080x1920 (9:16)'
      : normalized === '16:9'
        ? '1920x1080 (16:9)'
        : normalized === '4:5'
          ? '1080x1350 (4:5)'
          : normalized === '1:1'
            ? '1080x1080 (1:1)'
            : normalized
              ? `>=1080p short-edge matching ${normalized}`
              : '>=1080p short-edge matching Project AR';
  return `${resolutionLabel} | 30fps CFR | 48kHz stereo AAC | yuv420p | H.264/AAC`;
}

/**
 * Rút gọn tiêu đề Hook 3 giây đầu theo ranh giới dấu câu/mệnh đề (ưu tiên 6–12 từ),
 * không cắt cụt giữa từ và không gắn `...`. Trả chuỗi rỗng nếu đầu vào rỗng.
 */
export function compactHookTitleVi(rawTitle?: string | null): string {
  const stripped = cleanSingleLine(rawTitle)
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .replace(/\.{2,}$/g, '')
    .trim();
  if (!stripped) return '';

  // Ưu tiên bỏ đuôi câu câu view "và cái kết..." trước khi đếm/cắt từ để không chặt cụt cụm danh/động từ chính
  const withoutEnding = stripped
    .replace(/\s+(?:và\s+cái\s+kết|va\s+cai\s+ket)(?:\s+.*)?$/i, '')
    .replace(/[\s,:;—–\-]+$/g, '')
    .trim();
  const base = withoutEnding && withoutEnding.split(/\s+/).length >= 4 ? withoutEnding : stripped;

  const words = base.split(/\s+/).filter(Boolean);
  if (words.length <= 12) {
    // Nếu câu không có dấu câu nhưng có vế chính trọn vẹn trước "với ..." dài > 9 từ (VD: "Chồng không cho vợ ngồi chung mâm với đàn ông trong nhà"),
    // tách trước "với" để giữ trọn cụm chủ-vị-bổ gọn 7–9 từ ("Chồng không cho vợ ngồi chung mâm").
    if (words.length > 9 && !/[:—–\-!?.…;,]/.test(base)) {
      const beforeWith = base
        .replace(/\s+(?:với|voi|khi|mà|ma|rồi|roi|bởi|boi|vì|vi)\s+.+$/i, '')
        .replace(/[\s,:;—–\-]+$/g, '')
        .trim();
      const beforeWords = beforeWith.split(/\s+/).filter(Boolean);
      if (beforeWords.length >= 6 && beforeWords.length <= 9) {
        return beforeWith;
      }
    }
    return base;
  }

  // Ưu tiên tách tại ranh giới dấu câu mạnh / mệnh đề trong khoảng 5–12 từ
  const clauseBoundaryRe = /[:—–\-!?.…;,]/;
  for (let i = Math.min(12, words.length) - 1; i >= 5; i--) {
    const token = words[i];
    if (clauseBoundaryRe.test(token)) {
      const candidate = words
        .slice(0, i + 1)
        .join(' ')
        .replace(/[\s,:;—–\-]+$/g, '')
        .trim();
      const candWords = candidate.split(/\s+/).filter(Boolean);
      if (candWords.length >= 5 && candWords.length <= 12) {
        return candidate;
      }
    }
  }

  // Fallback: tách trước giới từ/liên từ phụ ("với", "khi", "trong") trong khoảng 6–10 từ để không cụt giữa cụm danh/động từ
  const headPreposCut = base
    .replace(/\s+(?:với|voi|khi|mà|ma|rồi|roi|bởi|boi|vì|vi)\s+.+$/i, '')
    .replace(/[\s,:;—–\-]+$/g, '')
    .trim();
  const headPreposWords = headPreposCut.split(/\s+/).filter(Boolean);
  if (headPreposWords.length >= 6 && headPreposWords.length <= 10) {
    return headPreposCut;
  }

  // Fallback: tách tại dấu phân cách đầu tiên (VD "Tập 1: ...") nếu vế sau gọn hơn hoặc lấy 10 từ trọn vẹn
  const colonIdx = base.search(/[:—–\-]/);
  if (colonIdx > 0 && colonIdx < base.length - 1) {
    const rightSide = base.slice(colonIdx + 1).trim();
    const rightWords = rightSide.split(/\s+/).filter(Boolean);
    if (rightWords.length >= 5 && rightWords.length <= 12) {
      return rightSide.replace(/[\s,:;—–\-]+$/g, '').trim();
    }
  }

  return words
    .slice(0, 10)
    .join(' ')
    .replace(/[\s,:;—–\-]+$/g, '')
    .trim();
}

/**
 * Tự động đồng bộ thời lượng `target` cho PHẦN 5 (`TRIM & TRANSITION PLAN`):
 * Khi xuất `external_dubbing` hoặc `silent_render` mà clip có thoại/voiceover ước tính dài hơn
 * `durationSec` gốc, nâng `target` lên `Math.ceil(estimatedSec + 0.5)` giây để Phase 5 hậu kỳ không cắt cụt tiếng.
 */
export function resolveEffectivePart5TargetDurationSec(
  shot: Pick<MultiPlatformShotEntry, 'speechSpec'> | null | undefined,
  baseDurationSec: number,
  motionAudioMode?: MotionAudioExportMode
): {
  targetSec: number;
  expandedFromSec: number | null;
  estimatedSpeechSec: number | null;
} {
  const safeBase = Number.isFinite(baseDurationSec) && baseDurationSec > 0 ? baseDurationSec : 5;
  if (motionAudioMode !== 'external_dubbing' && motionAudioMode !== 'silent_render') {
    return { targetSec: safeBase, expandedFromSec: null, estimatedSpeechSec: null };
  }
  const speech = shot?.speechSpec;
  if (!speech || speech.speechMode === 'silent' || !cleanSingleLine(speech.spokenLineVi)) {
    return { targetSec: safeBase, expandedFromSec: null, estimatedSpeechSec: null };
  }
  const estimatedSec = speech.pacing?.estimatedSec ?? 0;
  if (!Number.isFinite(estimatedSec) || estimatedSec <= safeBase) {
    return { targetSec: safeBase, expandedFromSec: null, estimatedSpeechSec: null };
  }
  const targetSec = Math.max(safeBase, Math.ceil(estimatedSec + 0.5));
  return {
    targetSec,
    expandedFromSec: targetSec > safeBase ? safeBase : null,
    estimatedSpeechSec: estimatedSec
  };
}

/**
 * Sinh khối **`PHẦN 5: POST-PRODUCTION SPEC`** siêu gọn, máy đọc được để nhúng cuối `INPUT DATA`
 * trong chế độ Muse AI `agent_workflow` v2.2 (tự động dựng hậu kỳ Phase 5).
 */
export function buildMusePart5PostProductionSpec(params: {
  aspectRatio?: string | null;
  hookTitle?: string | null;
  coldOpenNote?: string | null;
  shots: MultiPlatformShotEntry[];
  backgroundMusic?: string | null;
  assemblyNotes?: string | null;
  targetDurationPolicy?: EffectiveVideoDurationPolicy | null;
  motionAudioMode?: MotionAudioExportMode;
  sfxCueByShotCode?: Record<string, string | null | undefined>;
}): string {
  const sceneShots = (params.shots || []).filter(isTimelineSceneShot);
  const analyzedRows = analyzeShotTrimAndTransition(params.shots || [], params.sfxCueByShotCode);
  const baseOutputSpec = resolveMuseOutputSpec(params.aspectRatio);
  const durPolicy = params.targetDurationPolicy;
  const targetPostTrimSuffix =
    durPolicy && durPolicy.isExplicit && durPolicy.minSec !== null && durPolicy.maxSec !== null
      ? ` | Target post-trim: ${durPolicy.minSec}–${durPolicy.maxSec}s${
          durPolicy.shouldRecommendMultiPart ? ' (split 2–3 parts)' : ''
        }`
      : '';
  const outputSpec = `${baseOutputSpec}${targetPostTrimSuffix}`;
  const compactedHook = compactHookTitleVi(params.hookTitle);
  const hookLine = compactedHook
    ? `"${escapeSubtitleQuotesVi(compactedHook)}"`
    : 'None (skip hook overlay)';
  const coldOpen = cleanSingleLine(params.coldOpenNote) || 'Off';

  const trimPlanLines =
    analyzedRows.length > 0
      ? analyzedRows.map((row, idx) => {
          if (row.renderMode === 'static_ken_burns') {
            return `  ${row.shotCode} | target 3.0–3.5s | static_ken_burns | next: ${formatMusePhase5NextCut(row)} (ffmpeg zoompan 3–5% zoom from Start Frame, 30fps CFR, no AI video render)`;
          }
          const matchingShot = sceneShots[idx] || sceneShots.find((s) => s.shotCode === row.shotCode);
          const resolvedDur = resolveEffectivePart5TargetDurationSec(
            matchingShot,
            row.durationSec,
            params.motionAudioMode
          );
          const hasStrongActionAndDialogue =
            (row.trimTag === 'action_tail' || row.hasOpeningImpactSfx) &&
            row.speechMode !== 'silent' &&
            Boolean(row.spokenLineVi);
          const effectiveTargetSec = hasStrongActionAndDialogue
            ? Math.max(3, resolvedDur.targetSec)
            : resolvedDur.targetSec;
          const expandNote =
            resolvedDur.expandedFromSec !== null && resolvedDur.estimatedSpeechSec !== null
              ? ` (hold/freeze tail to fit ~${resolvedDur.estimatedSpeechSec}s voiceover; clip gen ${resolvedDur.expandedFromSec}s)`
              : '';
          return `  ${row.shotCode} | target ${effectiveTargetSec}s | ${row.trimTag} | next: ${formatMusePhase5NextCut(row)}${expandNote}`;
        })
      : ['  None'];

  const subtitleLines = analyzedRows
    .filter((row) => row.speechMode !== 'silent' && Boolean(row.spokenLineVi))
    .map((row) => `  ${row.shotCode}: "${escapeSubtitleQuotesVi(row.spokenLineVi)}"`);
  const hasLongMergedSubtitles = analyzedRows.some(
    (row) =>
      row.speechMode !== 'silent' &&
      Boolean(row.spokenLineVi) &&
      row.spokenLineVi.split(/\s+/).filter(Boolean).length >= 20
  );
  const subtitleHeader = hasLongMergedSubtitles
    ? '- EXACT SUBTITLE LINES (USE VERBATIM · NO ASR · split 20–26 word lines by punctuation/clause, max 2 lines/cue, 5–8 words/line):'
    : '- EXACT SUBTITLE LINES (USE VERBATIM · NO ASR):';

  const bgm = cleanSingleLine(params.backgroundMusic) || 'Subtle dramatic underscore matching scene mood';
  const notes = cleanSingleLine(params.assemblyNotes);
  const audioMixLine = `Dialogue ~ -16 LUFS + 15-25ms edge fade | Master ~ -14 LUFS | BGM (-18dB..-22dB ducked): ${bgm}${
    notes ? ` | Notes: ${notes}` : ''
  }`;

  return [
    '### PHẦN 5: POST-PRODUCTION SPEC (MUSE AI PHASE 5)',
    `- OUTPUT SPEC: ${outputSpec}`,
    `- HOOK TITLE (0.0s–3.0s): ${hookLine}`,
    `- COLD OPEN: ${coldOpen}`,
    '- TRIM & TRANSITION PLAN (strict A/V lock, skip COVER):',
    ...trimPlanLines,
    subtitleHeader,
    ...(subtitleLines.length > 0
      ? subtitleLines
      : ['  None (silent/visual-only — skip subtitles & .srt)']),
    `- AUDIO MIX & BGM: ${audioMixLine}`
  ].join('\n');
}

/**
 * Xây dựng dữ liệu & văn bản **Phiếu Cắt Dựng Điện Ảnh (CapCut Cut-on-Action & SFX Sheet)**
 * để copy nhanh hoặc xem trước gọn trong Modal Export.
 */
export function buildCinematicCutSheetData(params: {
  topicTitle?: string;
  shots: MultiPlatformShotEntry[];
  backgroundMusicVi?: string | null;
  assemblyNotesVi?: string | null;
  sfxCueByShotCode?: Record<string, string | null | undefined>;
}): CinematicCutSheetData {
  const analyzedRows = analyzeShotTrimAndTransition(params.shots || [], params.sfxCueByShotCode);
  let spokenCueCount = 0;

  const rows: CutSheetTransitionRow[] = analyzedRows.map((row) => {
    if (row.spokenLineVi) spokenCueCount += 1;

    const trimAdviceVi = row.spokenLineVi
      ? 'Trim sát 0.1–0.2s trước từ đầu & sau từ cuối thoại để cắt bỏ khoảng đơ Muse AI.'
      : 'Trim gọn 0.2s đầu/cuối nếu clip có nhịp chững tĩnh trước khi hành động bắt đầu.';

    return {
      shotCode: row.shotCode,
      label: row.label,
      startSec: row.startSec,
      endSec: row.endSec,
      durationSec: row.durationSec,
      locationCode: row.locationCode,
      speakerLabelVi: row.speakerLabelVi,
      speechMode: row.speechMode,
      spokenLineVi: row.spokenLineVi,
      trimAdviceVi,
      transitionToNextVi: formatCapCutTransitionVi(row)
    };
  });

  const totalDurationSec =
    analyzedRows.length > 0 ? analyzedRows[analyzedRows.length - 1].endSec : 0;
  const bgmGuidanceVi =
    String(params.backgroundMusicVi || '').trim() ||
    'Nhạc nền điện ảnh tối giản (piano/cello trầm căng thẳng), đặt âm lượng -20 dB đến -18 dB dưới lớp thoại và bật Auto-Ducking (-4 dB khi có thoại).';
  const assemblyNotesVi =
    String(params.assemblyNotesVi || '').trim() ||
    'Giữ lớp room tone nội thất liền mạch xuyên suốt các cảnh cùng LOC để che mối cắt âm thanh giữa các clip Muse AI; tuyệt đối cắt gọn khoảng im lặng dư đầu/cuối mỗi clip.';

  const lines: string[] = [
    '====================================================================',
    `PHIẾU CẮT DỰNG ĐIỆN ẢNH CAPCUT (CUT-ON-ACTION · J/L-CUT · SFX)${params.topicTitle ? ` — ${params.topicTitle}` : ''}`,
    `Tổng thời lượng dự kiến: ${totalDurationSec}s | Số clip: ${rows.length} | Số câu thoại (.srt): ${spokenCueCount}`,
    '====================================================================',
    '',
    '### 1. QUY TẮC DỰNG NHANH CHỐNG KHOẢNG ĐƠ (MUSE AI → CAPCUT)',
    '- Trim sát 0.1–0.2s đầu/cuối mỗi clip ngay sát tiếng thoại đầu tiên và nhịp thở cuối câu.',
    '- Đặt 1 track Room Tone nội thất sạch (-32 dB) chạy xuyên suốt các cảnh cùng bối cảnh để xóa cảm giác "ngắt chân không" tại điểm cắt.',
    '- Dùng file `.srt` xuất kèm để nhập phụ đề hàng loạt (CapCut -> Text -> Auto/Import Captions) thay vì gõ tay.',
    '',
    '### 2. TIMELINE TỪNG CẢNH & GỢI Ý ĐIỂM CẮT NỐI'
  ];

  rows.forEach((row, idx) => {
    lines.push(
      `\n[${idx + 1}. ${row.shotCode} · ${formatCompactMmSs(row.startSec)}–${formatCompactMmSs(row.endSec)} (${row.durationSec}s) · ${row.locationCode} · ${row.speakerLabelVi}]`
    );
    if (row.spokenLineVi) {
      lines.push(`  • Thoại: "${row.spokenLineVi}"`);
    }
    lines.push(`  • Trim: ${row.trimAdviceVi}`);
    if (row.transitionToNextVi) {
      lines.push(`  • Nối sang cảnh sau: ${row.transitionToNextVi}`);
    }
  });

  lines.push(
    '',
    '### 3. NHẠC NỀN (BGM) & GHI CHÚ HẬU KỲ',
    `- BGM & Auto-Ducking: ${bgmGuidanceVi}`,
    `- Ghi chú ghép nối: ${assemblyNotesVi}`
  );

  return {
    totalDurationSec,
    spokenCueCount,
    rows,
    bgmGuidanceVi,
    assemblyNotesVi,
    formattedText: lines.join('\n').trim()
  };
}

export function buildCinematicCutSheetText(params: {
  topicTitle?: string;
  shots: MultiPlatformShotEntry[];
  backgroundMusicVi?: string | null;
  assemblyNotesVi?: string | null;
}): string {
  return buildCinematicCutSheetData(params).formattedText;
}
