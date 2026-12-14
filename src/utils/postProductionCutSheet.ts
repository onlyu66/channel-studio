import type { MultiPlatformShotEntry } from './sceneConsistencyEngine';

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
  /\b(?:slaps?|slapping|strikes?|striking|hits?|hitting|swings?|shoves?|pushes?|drops?|smashes?|slams?|tears?\s+off|pulls?\s+off|unties?|removes?)\b/i;

function suggestTransitionBetweenShots(
  cur: MultiPlatformShotEntry,
  next: MultiPlatformShotEntry
): string {
  const curLoc = cur.matchedLocation?.id || '';
  const nextLoc = next.matchedLocation?.id || '';

  const curMotion = `${cur.motionPromptEn || ''} ${cur.continuityNote || ''}`;
  if (CUT_ON_ACTION_SPLASH_RE.test(curMotion)) {
    return `Cut on Action + SFX (cắt đúng đỉnh động tác hất nước cuối ${cur.shotCode} → vào thẳng ${next.shotCode}, chèn SFX nước tạt/văng 0dB ngay điểm cắt)`;
  }
  if (CUT_ON_ACTION_IMPACT_RE.test(curMotion)) {
    return `Cut on Action + SFX (cắt ngay đỉnh chuyển động của ${cur.shotCode} → nối ${next.shotCode}, chèn SFX tác động/đặt đồ ngay điểm cắt)`;
  }

  if (curLoc && nextLoc && curLoc !== nextLoc) {
    return `Hard Cut chuyển bối cảnh (${curLoc} → ${nextLoc}) · có thể kéo L-Cut âm phòng/BGM 0.3s để làm mềm nhịp chuyển`;
  }

  const curHasSpeech = Boolean(
    cur.speechSpec && cur.speechSpec.speechMode !== 'silent' && cur.speechSpec.spokenLineVi.trim()
  );
  const nextHasSpeech = Boolean(
    next.speechSpec &&
      next.speechSpec.speechMode !== 'silent' &&
      next.speechSpec.spokenLineVi.trim()
  );

  if (
    curHasSpeech &&
    nextHasSpeech &&
    cur.speechSpec?.speakerCode &&
    next.speechSpec?.speakerCode &&
    cur.speechSpec.speakerCode !== next.speechSpec.speakerCode
  ) {
    return `J-Cut 0.3s (kéo tiếng thoại đầu cảnh ${next.shotCode} chớm vào trước 0.3s trên mặt phản ứng cuối ${cur.shotCode} để xóa khoảng đơ đối thoại)`;
  }

  if (curHasSpeech && !nextHasSpeech) {
    return `L-Cut 0.3s (giữ đuôi âm thanh/hơi thở cuối câu thoại ${cur.shotCode} chảy sang 0.3s đầu khung hình phản ứng ${next.shotCode})`;
  }

  if (!curHasSpeech && nextHasSpeech) {
    return `J-Cut 0.25s (mớm âm thoại đầu ${next.shotCode} vào cuối nhịp tĩnh ${cur.shotCode} để giữ nhịp chặt)`;
  }

  return `Clean Straight Cut (trim sát 0.15s khung hình đơ cuối ${cur.shotCode} và đầu ${next.shotCode})`;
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
}): CinematicCutSheetData {
  const sceneShots = (params.shots || []).filter(isTimelineSceneShot);
  const rows: CutSheetTransitionRow[] = [];
  let cursorSec = 0;
  let spokenCueCount = 0;

  sceneShots.forEach((shot, idx) => {
    const dur = getShotDurationSec(shot);
    const startSec = Math.round(cursorSec * 10) / 10;
    const endSec = Math.round((cursorSec + dur) * 10) / 10;
    const speech = shot.speechSpec;
    const speechMode = speech?.speechMode || 'silent';
    const spokenLineVi =
      speech && speechMode !== 'silent'
        ? String(speech.spokenLineVi || '').replace(/\s+/g, ' ').trim()
        : '';

    if (spokenLineVi) spokenCueCount += 1;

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

    const trimAdviceVi = spokenLineVi
      ? 'Trim sát 0.1–0.2s trước từ đầu & sau từ cuối thoại để cắt bỏ khoảng đơ Muse AI.'
      : 'Trim gọn 0.2s đầu/cuối nếu clip có nhịp chững tĩnh trước khi hành động bắt đầu.';

    const nextShot = idx + 1 < sceneShots.length ? sceneShots[idx + 1] : null;
    const transitionToNextVi = nextShot ? suggestTransitionBetweenShots(shot, nextShot) : null;

    rows.push({
      shotCode: shot.shotCode,
      label: shot.label,
      startSec,
      endSec,
      durationSec: dur,
      locationCode: shot.matchedLocation?.id || 'LOC',
      speakerLabelVi,
      speechMode,
      spokenLineVi,
      trimAdviceVi,
      transitionToNextVi
    });

    cursorSec = endSec;
  });

  const totalDurationSec = Math.round(cursorSec * 10) / 10;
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
