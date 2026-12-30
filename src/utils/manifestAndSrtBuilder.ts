import { DriveMediaAsset } from '../types/domain';
import { ProductionModeId } from '../config/productionModes.config';

export interface WavHeaderMetrics {
  valid: boolean;
  sampleRate: number;
  numChannels: number;
  bitsPerSample: number;
  dataByteLength: number;
  durationSec: number;
}

/**
 * Đo chính xác thời lượng file WAV (16-bit PCM mono 24kHz chuẩn Gemini TTS hoặc WAV bất kỳ)
 * từ Uint8Array / ArrayBuffer mà không cần giải mã bằng AudioContext trên server.
 */
export function measureWavDurationFromBytes(bytes: Uint8Array): WavHeaderMetrics {
  if (!bytes || bytes.byteLength < 44) {
    return {
      valid: false,
      sampleRate: 24000,
      numChannels: 1,
      bitsPerSample: 16,
      dataByteLength: 0,
      durationSec: 0
    };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff =
    String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === 'RIFF' &&
    String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) === 'WAVE';

  if (!riff) {
    // Nếu là raw PCM 24kHz 16-bit mono không có header RIFF
    const fallbackBytes = bytes.byteLength;
    const durationSec = Number((fallbackBytes / (24000 * 2)).toFixed(3));
    return {
      valid: false,
      sampleRate: 24000,
      numChannels: 1,
      bitsPerSample: 16,
      dataByteLength: fallbackBytes,
      durationSec
    };
  }

  let sampleRate = 24000;
  let numChannels = 1;
  let bitsPerSample = 16;
  let dataByteLength = Math.max(0, bytes.byteLength - 44);

  const MAX_WAV_CHUNKS = 4096;
  let offset = 12;
  let chunksScanned = 0;
  while (offset + 8 <= bytes.byteLength && chunksScanned < MAX_WAV_CHUNKS) {
    chunksScanned += 1;
    const chunkId = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === 'fmt ' && offset + 24 <= bytes.byteLength) {
      numChannels = Math.max(1, view.getUint16(offset + 10, true));
      sampleRate = Math.max(8000, view.getUint32(offset + 12, true));
      bitsPerSample = Math.max(8, view.getUint16(offset + 22, true));
    } else if (chunkId === 'data') {
      dataByteLength = Math.min(chunkSize, Math.max(0, bytes.byteLength - (offset + 8)));
      break;
    }
    const nextOffset = offset + 8 + chunkSize + (chunkSize % 2);
    if (!Number.isFinite(nextOffset) || nextOffset <= offset) break;
    offset = nextOffset;
  }

  const bytesPerSec = sampleRate * numChannels * (bitsPerSample / 8);
  const durationSec = bytesPerSec > 0 ? Number((dataByteLength / bytesPerSec).toFixed(3)) : 0;

  return {
    valid: true,
    sampleRate,
    numChannels,
    bitsPerSample,
    dataByteLength,
    durationSec
  };
}

/**
 * Tạo RIFF WAV header chuẩn 44 bytes cho PCM 16-bit.
 */
export function buildWavHeader(params: {
  dataByteLength: number;
  sampleRate?: number;
  numChannels?: number;
  bitsPerSample?: number;
}): Uint8Array {
  const sampleRate = params.sampleRate || 24000;
  const numChannels = params.numChannels || 1;
  const bitsPerSample = params.bitsPerSample || 16;
  const blockAlign = numChannels * (bitsPerSample / 8);
  const byteRate = sampleRate * blockAlign;
  const dataLen = Math.max(0, params.dataByteLength);

  const header = new Uint8Array(44);
  const view = new DataView(header.buffer);

  // "RIFF"
  header.set([0x52, 0x49, 0x46, 0x46], 0);
  view.setUint32(4, 36 + dataLen, true);
  // "WAVE"
  header.set([0x57, 0x41, 0x56, 0x45], 8);
  // "fmt "
  header.set([0x66, 0x6d, 0x74, 0x20], 12);
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  // "data"
  header.set([0x64, 0x61, 0x74, 0x61], 36);
  view.setUint32(40, dataLen, true);

  return header;
}

/**
 * Tách phần dữ liệu PCM thô từ một buffer WAV (hoặc trả nguyên nếu là raw PCM).
 */
export function extractPcmDataFromWav(bytes: Uint8Array): {
  pcmData: Uint8Array;
  sampleRate: number;
  numChannels: number;
  bitsPerSample: number;
} {
  const meta = measureWavDurationFromBytes(bytes);
  if (!meta.valid) {
    return {
      pcmData: bytes,
      sampleRate: 24000,
      numChannels: 1,
      bitsPerSample: 16
    };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const MAX_WAV_CHUNKS = 4096;
  let offset = 12;
  let chunksScanned = 0;
  while (offset + 8 <= bytes.byteLength && chunksScanned < MAX_WAV_CHUNKS) {
    chunksScanned += 1;
    const chunkId = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === 'data') {
      const start = offset + 8;
      const end = Math.min(bytes.byteLength, start + chunkSize);
      return {
        pcmData: bytes.subarray(start, end),
        sampleRate: meta.sampleRate,
        numChannels: meta.numChannels,
        bitsPerSample: meta.bitsPerSample
      };
    }
    const nextOffset = offset + 8 + chunkSize + (chunkSize % 2);
    if (!Number.isFinite(nextOffset) || nextOffset <= offset) break;
    offset = nextOffset;
  }
  return {
    pcmData: bytes.subarray(44),
    sampleRate: meta.sampleRate,
    numChannels: meta.numChannels,
    bitsPerSample: meta.bitsPerSample
  };
}

/**
 * Nối nhiều đoạn WAV (hoặc raw PCM 24kHz 16-bit mono từ Gemini TTS) thành 1 file WAV duy nhất
 * có chèn khoảng lặng tự nhiên (mặc định 180ms) giữa các đoạn.
 */
export function concatenateGeminiWavBuffers(
  buffers: Uint8Array[],
  pauseMsBetweenChunks: number = 180
): {
  wavBytes: Uint8Array;
  durationSec: number;
  sampleRate: number;
} {
  if (!buffers || buffers.length === 0) {
    const emptyHeader = buildWavHeader({ dataByteLength: 0 });
    return { wavBytes: emptyHeader, durationSec: 0, sampleRate: 24000 };
  }

  const extracted = buffers.map((b) => extractPcmDataFromWav(b));
  const sampleRate = extracted[0]?.sampleRate || 24000;
  const numChannels = extracted[0]?.numChannels || 1;
  const bitsPerSample = extracted[0]?.bitsPerSample || 16;
  const bytesPerSampleFrame = numChannels * (bitsPerSample / 8);

  const pauseFrames = Math.max(0, Math.round((sampleRate * pauseMsBetweenChunks) / 1000));
  const pauseByteLen = pauseFrames * bytesPerSampleFrame;

  const totalPcmLen =
    extracted.reduce((acc, item) => acc + item.pcmData.byteLength, 0) +
    Math.max(0, extracted.length - 1) * pauseByteLen;

  const header = buildWavHeader({
    dataByteLength: totalPcmLen,
    sampleRate,
    numChannels,
    bitsPerSample
  });

  const combined = new Uint8Array(44 + totalPcmLen);
  combined.set(header, 0);

  let writeOffset = 44;
  extracted.forEach((item, idx) => {
    combined.set(item.pcmData, writeOffset);
    writeOffset += item.pcmData.byteLength;
    if (idx < extracted.length - 1 && pauseByteLen > 0) {
      // Uint8Array mặc định = 0 (silence PCM)
      writeOffset += pauseByteLen;
    }
  });

  const bytesPerSec = sampleRate * bytesPerSampleFrame;
  const durationSec = bytesPerSec > 0 ? Number((totalPcmLen / bytesPerSec).toFixed(3)) : 0;

  return {
    wavBytes: combined,
    durationSec,
    sampleRate
  };
}

export interface SceneTimingSegment {
  scene: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  captionVi: string;
  spokenLineVi?: string;
}

export function formatSrtTimestamp(sec: number): string {
  const safe = Math.max(0, sec);
  const totalMs = Math.round(safe * 1000);
  const hours = Math.floor(totalMs / 3_600_000);
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000);
  const seconds = Math.floor((totalMs % 60_000) / 1000);
  const millis = totalMs % 1000;
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const pad3 = (n: number) => String(n).padStart(3, '0');
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)},${pad3(millis)}`;
}

/**
 * Co giãn thời lượng từng cảnh để khớp tổng thời lượng Voiceover thực tế (Voiceover-as-Master-Clock)
 * và xuất nội dung file phụ đề .srt chuẩn UTF-8.
 */
export function buildSrtFromSceneTimings(params: {
  scenes: Array<{
    scene: number;
    durationSec: number;
    captionVi: string;
    spokenLineVi?: string;
  }>;
  masterVoiceoverDurationSec?: number | null;
}): {
  segments: SceneTimingSegment[];
  srtContent: string;
  totalDurationSec: number;
} {
  const rawScenes =
    params.scenes && params.scenes.length > 0
      ? params.scenes
      : [{ scene: 1, durationSec: 6, captionVi: 'Nội dung chính', spokenLineVi: '' }];

  const plannedTotal = rawScenes.reduce((sum, s) => sum + Math.max(1, Number(s.durationSec) || 5), 0);
  const masterDur =
    typeof params.masterVoiceoverDurationSec === 'number' && params.masterVoiceoverDurationSec > 1
      ? params.masterVoiceoverDurationSec
      : plannedTotal;

  const scaleFactor = plannedTotal > 0 ? masterDur / plannedTotal : 1;

  let cursorSec = 0;
  const segments: SceneTimingSegment[] = rawScenes.map((s, idx) => {
    const rawDur = Math.max(1, Number(s.durationSec) || 5);
    const scaledDur =
      idx === rawScenes.length - 1
        ? Math.max(0.8, Number((masterDur - cursorSec).toFixed(2)))
        : Math.max(0.8, Number((rawDur * scaleFactor).toFixed(2)));
    const startSec = Number(cursorSec.toFixed(2));
    const endSec = Number((cursorSec + scaledDur).toFixed(2));
    cursorSec = endSec;
    return {
      scene: s.scene || idx + 1,
      startSec,
      endSec,
      durationSec: Number((endSec - startSec).toFixed(2)),
      captionVi: String(s.captionVi || s.spokenLineVi || `Cảnh ${idx + 1}`).trim(),
      spokenLineVi: s.spokenLineVi
    };
  });

  const srtBlocks = segments.map((seg, idx) => {
    const startStr = formatSrtTimestamp(seg.startSec);
    const endStr = formatSrtTimestamp(seg.endSec);
    return `${idx + 1}\n${startStr} --> ${endStr}\n${seg.captionVi}`;
  });

  return {
    segments,
    srtContent: srtBlocks.join('\n\n') + '\n',
    totalDurationSec: Number(cursorSec.toFixed(2))
  };
}

/**
 * Xác định phân cảnh đang hoạt động trên Multi-Track Timeline Previewer:
 * - Ưu tiên `selectedScene` nếu người dùng vừa click chọn trực tiếp một phân cảnh và con trỏ thời gian nằm trong phạm vi của cảnh đó.
 * - Sử dụng khoảng nửa mở `[startSec, endSec)` cho các cảnh từ 1..N-1 (và `[startSec, endSec]` cho cảnh cuối N)
 *   để tại điểm ranh giới `seg[i].endSec === seg[i+1].startSec` (ví dụ 6.0s), hệ thống luôn khớp chính xác sang `Cảnh i+1`
 *   thay vì bị dính lại ở `Cảnh i`.
 */
export function resolveActiveTimelineSegment(params: {
  segments: SceneTimingSegment[];
  cursorSec: number;
  selectedScene?: number | null;
}): SceneTimingSegment | undefined {
  const { segments, cursorSec, selectedScene } = params;
  if (!segments || segments.length === 0) return undefined;

  if (typeof selectedScene === 'number') {
    const explicitSeg = segments.find((seg) => seg.scene === selectedScene);
    if (
      explicitSeg &&
      cursorSec >= explicitSeg.startSec - 0.01 &&
      cursorSec <= explicitSeg.endSec + 0.01
    ) {
      return explicitSeg;
    }
  }

  const safeCursor = Math.max(0, cursorSec);
  for (let idx = 0; idx < segments.length; idx += 1) {
    const seg = segments[idx];
    const isLast = idx === segments.length - 1;
    if (isLast) {
      if (safeCursor >= seg.startSec && safeCursor <= seg.endSec + 0.01) {
        return seg;
      }
    } else if (safeCursor >= seg.startSec && safeCursor < seg.endSec) {
      return seg;
    }
  }

  if (safeCursor >= segments[segments.length - 1].endSec) {
    return segments[segments.length - 1];
  }
  return segments[0];
}

/**
 * Tìm tài sản hình ảnh/video thuộc đúng phân cảnh `sceneNumber` trên Timeline:
 * - Ưu tiên Video của đúng cảnh (`scene_${sc}_video` hoặc `sceneNumber === sc`), sau đó đến Ảnh của đúng cảnh (`scene_${sc}_image` hoặc `sceneNumber === sc`).
 * - Tuyệt đối không lấy nhầm Video/Ảnh của Cảnh 1 hiển thị cho Cảnh 2, Cảnh 3...
 * - Chỉ Cảnh 1 (`sceneNumber === 1`) mới được phép fallback về `cover_image` khi chưa có media riêng của Cảnh 1.
 */
export function resolveSceneMediaAssetForTimeline(params: {
  assets: DriveMediaAsset[];
  sceneNumber: number;
  fallbackCoverForScene1?: boolean;
}): DriveMediaAsset | null {
  const { assets, sceneNumber, fallbackCoverForScene1 = true } = params;
  if (!assets || assets.length === 0) return null;

  const sc = Math.max(1, Number(sceneNumber) || 1);
  const videoSlotKey = `scene_${sc}_video`;
  const imageSlotKey = `scene_${sc}_image`;

  const belongsToScene = (a: DriveMediaAsset): boolean => {
    if (a.slotKey === videoSlotKey || a.slotKey === imageSlotKey) return true;
    if (typeof a.sceneNumber === 'number' && a.sceneNumber === sc) return true;
    return false;
  };

  const matchedVideo = assets.find((a) => a.kind === 'video' && belongsToScene(a));
  if (matchedVideo) return matchedVideo;

  const matchedImage = assets.find((a) => a.kind === 'image' && belongsToScene(a));
  if (matchedImage) return matchedImage;

  if (sc === 1 && fallbackCoverForScene1) {
    const coverAsset = assets.find((a) => a.slotKey === 'cover_image' && a.kind === 'image');
    if (coverAsset) return coverAsset;
  }

  return null;
}

export type VideoEditorCameraEffect =
  | 'none'
  | 'zoom_in'
  | 'zoom_out'
  | 'pan_left'
  | 'pan_right';

export type VideoEditorTransitionKind =
  | 'cut'
  | 'crossfade'
  | 'dip_to_black'
  | 'whip_pan';

export type VideoEditorCaptionPosition = 'top_safe' | 'center' | 'bottom_safe';

export type VideoEditorSfxCue = 'whoosh_soft' | 'riser' | 'pop' | 'impact' | 'none';

export interface VideoEditCutConfig {
  scene: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  visualSourcePreference: 'video_first' | 'image_ken_burns';
  cameraEffect: VideoEditorCameraEffect;
  zoomIntensity: number;
  transitionIn: VideoEditorTransitionKind;
  transitionDurationSec: number;
  overlayCaptionVi: string;
  captionPosition: VideoEditorCaptionPosition;
  sfxCue: VideoEditorSfxCue;
}

export interface VideoEditCaptionStyling {
  fontFamily: string;
  fontWeight: string;
  textColor: string;
  strokeColor: string;
  backgroundScrimOpacity: number;
  highlightKeywordsVi: string[];
}

export interface VideoEditPlan {
  aspectRatio: '9:16' | '16:9' | '1:1' | '4:5';
  targetFps: number;
  resolutionPreset: string;
  silenceTrimMs: number;
  editStrategyVi: string;
  audioMasteringPlanVi: string;
  nleExportNotesVi: string;
  captionStyling: VideoEditCaptionStyling;
  cuts: VideoEditCutConfig[];
}

export interface WavSilenceTrimResult {
  wavBytes: Uint8Array;
  sampleRate: number;
  numChannels: number;
  bitsPerSample: number;
  originalDurationSec: number;
  trimmedDurationSec: number;
  removedSilenceSec: number;
  segmentsTrimmedCount: number;
  wasModified: boolean;
}

/**
 * Thuật toán thuần khiết phân tích biên độ PCM 16-bit của file WAV:
 * - Cắt khoảng lặng thừa ở đầu & cuối (giữ đệm an toàn `edgePaddingMs` để không mất âm đầu/âm cuối tiếng Việt).
 * - Nén các khoảng nghỉ quá dài giữa các câu vượt quá `maxPauseMs` (mặc định 220ms) xuống đúng `targetPauseMs` (mặc định 160ms).
 * - Trả về file WAV hợp lệ kèm số liệu đo lường chính xác.
 */
export function trimWavSilenceAndCompressPauses(
  bytes: Uint8Array,
  options?: {
    silenceThresholdDb?: number;
    maxPauseMs?: number;
    targetPauseMs?: number;
    edgePaddingMs?: number;
  }
): WavSilenceTrimResult {
  const meta = measureWavDurationFromBytes(bytes);
  const extracted = extractPcmDataFromWav(bytes);
  const sampleRate = extracted.sampleRate || 24000;
  const numChannels = Math.max(1, extracted.numChannels || 1);
  const bitsPerSample = extracted.bitsPerSample === 8 ? 8 : 16;
  const bytesPerSample = bitsPerSample / 8;
  const bytesPerFrame = numChannels * bytesPerSample;
  const totalFrames = Math.floor(extracted.pcmData.byteLength / bytesPerFrame);

  if (totalFrames === 0 || bitsPerSample !== 16) {
    return {
      wavBytes: bytes,
      sampleRate,
      numChannels,
      bitsPerSample,
      originalDurationSec: meta.durationSec,
      trimmedDurationSec: meta.durationSec,
      removedSilenceSec: 0,
      segmentsTrimmedCount: 0,
      wasModified: false
    };
  }

  const silenceThresholdDb =
    typeof options?.silenceThresholdDb === 'number' ? options.silenceThresholdDb : -38;
  const thresholdLinear = Math.pow(10, silenceThresholdDb / 20);
  const thresholdAmp = Math.max(1, Math.round(32767 * thresholdLinear));

  const maxPauseMs = Math.max(80, options?.maxPauseMs ?? 240);
  const targetPauseMs = Math.min(maxPauseMs, Math.max(40, options?.targetPauseMs ?? 160));
  const edgePaddingMs = Math.max(20, options?.edgePaddingMs ?? 60);

  // Chia thành các cửa sổ 10ms để tránh cắt đứt biên độ dao động qua 0 (zero-crossing) trong âm thoại
  const windowFrames = Math.max(1, Math.round(sampleRate * 0.01));
  const totalWindows = Math.ceil(totalFrames / windowFrames);
  const view = new DataView(
    extracted.pcmData.buffer,
    extracted.pcmData.byteOffset,
    extracted.pcmData.byteLength
  );

  const isVoiceWindow = new Uint8Array(totalWindows);
  for (let w = 0; w < totalWindows; w += 1) {
    const startF = w * windowFrames;
    const endF = Math.min(totalFrames, startF + windowFrames);
    let peak = 0;
    for (let f = startF; f < endF; f += 1) {
      for (let ch = 0; ch < numChannels; ch += 1) {
        const off = (f * numChannels + ch) * 2;
        if (off + 2 <= extracted.pcmData.byteLength) {
          const sample = Math.abs(view.getInt16(off, true));
          if (sample > peak) peak = sample;
        }
      }
      if (peak >= thresholdAmp) break;
    }
    if (peak >= thresholdAmp) {
      isVoiceWindow[w] = 1;
    }
  }

  let firstVoiceWin = -1;
  let lastVoiceWin = -1;
  for (let w = 0; w < totalWindows; w += 1) {
    if (isVoiceWindow[w] === 1) {
      if (firstVoiceWin === -1) firstVoiceWin = w;
      lastVoiceWin = w;
    }
  }

  // Nếu toàn bộ là im lặng, không phá hủy file gốc
  if (firstVoiceWin === -1 || lastVoiceWin === -1) {
    return {
      wavBytes: bytes,
      sampleRate,
      numChannels,
      bitsPerSample,
      originalDurationSec: meta.durationSec,
      trimmedDurationSec: meta.durationSec,
      removedSilenceSec: 0,
      segmentsTrimmedCount: 0,
      wasModified: false
    };
  }

  const edgePadWins = Math.max(1, Math.round(edgePaddingMs / 10));
  const maxPauseWins = Math.max(2, Math.round(maxPauseMs / 10));
  const targetPauseWins = Math.max(1, Math.round(targetPauseMs / 10));

  const effectiveStartWin = Math.max(0, firstVoiceWin - edgePadWins);
  const effectiveEndWin = Math.min(totalWindows - 1, lastVoiceWin + edgePadWins);

  const keptRanges: Array<{ startFrame: number; endFrame: number }> = [];
  let segmentsTrimmedCount = 0;
  if (effectiveStartWin > 0) segmentsTrimmedCount += 1;
  if (effectiveEndWin < totalWindows - 1) segmentsTrimmedCount += 1;

  let curStartWin = effectiveStartWin;
  let w = effectiveStartWin;
  while (w <= effectiveEndWin) {
    if (isVoiceWindow[w] === 0) {
      let runEnd = w;
      while (runEnd + 1 <= effectiveEndWin && isVoiceWindow[runEnd + 1] === 0) {
        runEnd += 1;
      }
      const runLen = runEnd - w + 1;
      if (runLen > maxPauseWins && w > effectiveStartWin && runEnd < effectiveEndWin) {
        // Giữ nửa đầu khoảng nghỉ (targetPauseWins / 2) ở đoạn trước và nửa sau ở đoạn sau
        const keepBefore = Math.floor(targetPauseWins / 2);
        const keepAfter = targetPauseWins - keepBefore;
        const cutStartWin = w + keepBefore;
        const cutEndWin = runEnd - keepAfter;
        if (cutEndWin >= cutStartWin) {
          keptRanges.push({
            startFrame: curStartWin * windowFrames,
            endFrame: Math.min(totalFrames, cutStartWin * windowFrames)
          });
          curStartWin = cutEndWin + 1;
          segmentsTrimmedCount += 1;
        }
      }
      w = runEnd + 1;
    } else {
      w += 1;
    }
  }

  keptRanges.push({
    startFrame: curStartWin * windowFrames,
    endFrame: Math.min(totalFrames, (effectiveEndWin + 1) * windowFrames)
  });

  const keptFrames = keptRanges.reduce(
    (sum, r) => sum + Math.max(0, r.endFrame - r.startFrame),
    0
  );
  const keptByteLen = keptFrames * bytesPerFrame;
  const originalDurationSec = Number((totalFrames / sampleRate).toFixed(3));
  const trimmedDurationSec = Number((keptFrames / sampleRate).toFixed(3));
  const removedSilenceSec = Math.max(
    0,
    Number((originalDurationSec - trimmedDurationSec).toFixed(3))
  );

  if (keptFrames >= totalFrames || removedSilenceSec < 0.02) {
    return {
      wavBytes: bytes,
      sampleRate,
      numChannels,
      bitsPerSample,
      originalDurationSec,
      trimmedDurationSec: originalDurationSec,
      removedSilenceSec: 0,
      segmentsTrimmedCount: 0,
      wasModified: false
    };
  }

  const header = buildWavHeader({
    dataByteLength: keptByteLen,
    sampleRate,
    numChannels,
    bitsPerSample
  });
  const out = new Uint8Array(44 + keptByteLen);
  out.set(header, 0);
  let writeOff = 44;
  for (const r of keptRanges) {
    const byteStart = r.startFrame * bytesPerFrame;
    const byteEnd = r.endFrame * bytesPerFrame;
    if (byteEnd > byteStart) {
      out.set(extracted.pcmData.subarray(byteStart, byteEnd), writeOff);
      writeOff += byteEnd - byteStart;
    }
  }

  return {
    wavBytes: out,
    sampleRate,
    numChannels,
    bitsPerSample,
    originalDurationSec,
    trimmedDurationSec,
    removedSilenceSec,
    segmentsTrimmedCount,
    wasModified: true
  };
}

function normalizeCameraEffect(raw: unknown, idx: number): VideoEditorCameraEffect {
  const v = String(raw || '').trim().toLowerCase();
  if (
    v === 'none' ||
    v === 'zoom_in' ||
    v === 'zoom_out' ||
    v === 'pan_left' ||
    v === 'pan_right'
  ) {
    return v;
  }
  const defaults: VideoEditorCameraEffect[] = ['zoom_in', 'pan_right', 'zoom_out', 'pan_left'];
  return defaults[idx % defaults.length];
}

function normalizeTransitionKind(raw: unknown, idx: number): VideoEditorTransitionKind {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'cut' || v === 'crossfade' || v === 'dip_to_black' || v === 'whip_pan') {
    return v;
  }
  return idx === 0 ? 'cut' : 'crossfade';
}

function normalizeCaptionPosition(raw: unknown): VideoEditorCaptionPosition {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'top_safe' || v === 'center' || v === 'bottom_safe') {
    return v;
  }
  return 'bottom_safe';
}

export function normalizeSfxCue(raw: unknown, idx: number): VideoEditorSfxCue {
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
  return idx === 0 ? 'pop' : 'whoosh_soft';
}

/**
 * Trích xuất Kế hoạch Dựng Video Hoàn chỉnh (VideoEditPlan / EDL) từ kết quả Agent 6c (`video_edit`)
 * hoặc tự tổng hợp bộ điểm cắt thông minh từ `segments` của Bước 6a/6b khi người dùng chưa chạy Agent 6c.
 */
export function extractVideoEditPlanFromOutputs(params: {
  videoEditResult?: { core?: Record<string, unknown>; platform?: Record<string, unknown> } | null;
  segments: SceneTimingSegment[];
  defaultAspectRatio?: '9:16' | '16:9' | '1:1' | '4:5';
  topic?: string;
}): VideoEditPlan {
  const core = (params.videoEditResult?.core || {}) as Record<string, unknown>;
  const platform = (params.videoEditResult?.platform || {}) as Record<string, unknown>;
  const specs = (platform.master_specs || {}) as Record<string, unknown>;
  const capStyle = (platform.caption_styling || {}) as Record<string, unknown>;

  const rawRatio = String(specs.aspect_ratio || params.defaultAspectRatio || '9:16');
  const aspectRatio: '9:16' | '16:9' | '1:1' | '4:5' =
    rawRatio === '16:9' || rawRatio === '1:1' || rawRatio === '4:5' ? rawRatio : '9:16';

  const defaultResMap: Record<'9:16' | '16:9' | '1:1' | '4:5', string> = {
    '9:16': '1080x1920',
    '16:9': '1920x1080',
    '1:1': '1080x1080',
    '4:5': '1080x1350'
  };

  const aiCuts = Array.isArray(platform.timeline_cuts)
    ? (platform.timeline_cuts as Array<Record<string, unknown>>)
    : [];

  const cuts: VideoEditCutConfig[] = params.segments.map((seg, idx) => {
    const matched =
      aiCuts.find((c) => Number(c.scene) === seg.scene) || aiCuts[idx] || null;
    const rawZoom = Number(matched?.zoom_intensity);
    const zoomIntensity =
      Number.isFinite(rawZoom) && rawZoom >= 1.0 && rawZoom <= 1.35 ? rawZoom : 1.08;
    const rawTransDur = Number(matched?.transition_duration_sec);
    const transitionIn = normalizeTransitionKind(matched?.transition_in, idx);
    const transitionDurationSec =
      transitionIn === 'cut'
        ? 0
        : Number.isFinite(rawTransDur) && rawTransDur >= 0.1 && rawTransDur <= 1.2
          ? rawTransDur
          : 0.35;

    return {
      scene: seg.scene,
      startSec: seg.startSec,
      endSec: seg.endSec,
      durationSec: seg.durationSec,
      visualSourcePreference:
        matched?.visual_source_preference === 'image_ken_burns'
          ? 'image_ken_burns'
          : 'video_first',
      cameraEffect: normalizeCameraEffect(matched?.camera_effect, idx),
      zoomIntensity,
      transitionIn,
      transitionDurationSec,
      overlayCaptionVi:
        String(matched?.overlay_caption_vi || '').trim() ||
        seg.captionVi ||
        params.topic ||
        `Cảnh ${seg.scene}`,
      captionPosition: normalizeCaptionPosition(matched?.caption_position),
      sfxCue: normalizeSfxCue(matched?.sfx_cue, idx)
    };
  });

  const rawFps = Number(specs.target_fps);
  const rawSilenceMs = Number(specs.silence_trim_ms);

  return {
    aspectRatio,
    targetFps: Number.isFinite(rawFps) && rawFps >= 24 && rawFps <= 60 ? Math.round(rawFps) : 30,
    resolutionPreset: String(specs.resolution_preset || defaultResMap[aspectRatio]),
    silenceTrimMs:
      Number.isFinite(rawSilenceMs) && rawSilenceMs >= 80 && rawSilenceMs <= 600
        ? Math.round(rawSilenceMs)
        : 220,
    editStrategyVi:
      String(core.edit_strategy || '').trim() ||
      'Nhịp dựng nhanh theo trục giọng đọc chính (Voiceover-as-Master-Clock), mở đầu bằng hiệu ứng Zoom In hút mắt và luân phiên Ken Burns giữa các cảnh.',
    audioMasteringPlanVi:
      String(core.audio_mastering_plan || '').trim() ||
      'Cắt khoảng lặng dưới -38dB vượt quá 220ms; hạ nhạc nền Auto-Ducking xuống 18% khi có giọng đọc.',
    nleExportNotesVi:
      String(platform.nle_export_notes || '').trim() ||
      'Mở tệp .fcpxml trong CapCut Desktop, Premiere Pro hoặc DaVinci Resolve cùng phụ đề .srt chuẩn UTF-8 để tinh chỉnh sâu nếu cần.',
    captionStyling: {
      fontFamily: String(capStyle.font_family || 'Be Vietnam Pro'),
      fontWeight: String(capStyle.font_weight || '700'),
      textColor: String(capStyle.text_color || '#FFFFFF'),
      strokeColor: String(capStyle.stroke_color || '#0F172A'),
      backgroundScrimOpacity:
        typeof capStyle.background_scrim_opacity === 'number'
          ? Math.max(0, Math.min(1, capStyle.background_scrim_opacity))
          : 0.65,
      highlightKeywordsVi: Array.isArray(capStyle.highlight_keywords_vi)
        ? (capStyle.highlight_keywords_vi as unknown[]).map((k) => String(k)).filter(Boolean)
        : []
    },
    cuts
  };
}

export interface KenBurnsFrameTransform {
  scale: number;
  offsetXFraction: number;
  offsetYFraction: number;
  opacity: number;
  dipBlackAlpha: number;
  whipShiftXFraction: number;
}

/**
 * Tính toán ma trận biến đổi khung hình thuần khiết cho hiệu ứng Ken Burns (Zoom/Pan)
 * và hiệu ứng chuyển cảnh đầu vào (`cut`, `crossfade`, `dip_to_black`, `whip_pan`)
 * tại tiến trình chuẩn hóa `progress` ∈ [0, 1] và thời gian cục bộ `localSec`.
 */
export function computeKenBurnsTransform(params: {
  effect: VideoEditorCameraEffect;
  zoomIntensity?: number;
  progress: number;
  localSec: number;
  transitionIn: VideoEditorTransitionKind;
  transitionDurationSec: number;
}): KenBurnsFrameTransform {
  const p = Math.max(0, Math.min(1, params.progress));
  const zoom = Math.max(1.0, Math.min(1.35, params.zoomIntensity ?? 1.08));
  const delta = zoom - 1;

  let scale = 1;
  let offsetXFraction = 0;
  let offsetYFraction = 0;

  switch (params.effect) {
    case 'zoom_in':
      scale = 1 + delta * p;
      break;
    case 'zoom_out':
      scale = zoom - delta * p;
      break;
    case 'pan_left':
      scale = Math.max(1.08, zoom);
      offsetXFraction = 0.04 - 0.08 * p;
      break;
    case 'pan_right':
      scale = Math.max(1.08, zoom);
      offsetXFraction = -0.04 + 0.08 * p;
      break;
    case 'none':
    default:
      scale = 1;
      break;
  }

  let opacity = 1;
  let dipBlackAlpha = 0;
  let whipShiftXFraction = 0;

  const tDur = Math.max(0, params.transitionDurationSec || 0);
  if (tDur > 0 && params.localSec >= 0 && params.localSec < tDur) {
    const tp = Math.max(0, Math.min(1, params.localSec / tDur));
    if (params.transitionIn === 'crossfade') {
      opacity = tp;
    } else if (params.transitionIn === 'dip_to_black') {
      dipBlackAlpha = 1 - tp;
    } else if (params.transitionIn === 'whip_pan') {
      const eased = 1 - Math.pow(1 - tp, 3);
      whipShiftXFraction = (1 - eased) * 0.35;
    }
  }

  return {
    scale: Number(scale.toFixed(4)),
    offsetXFraction: Number(offsetXFraction.toFixed(4)),
    offsetYFraction: Number(offsetYFraction.toFixed(4)),
    opacity: Number(opacity.toFixed(4)),
    dipBlackAlpha: Number(dipBlackAlpha.toFixed(4)),
    whipShiftXFraction: Number(whipShiftXFraction.toFixed(4))
  };
}

export type ShortClipHandlingMode = 'smart_slow_mo' | 'freeze_last_frame';

export interface SceneVideoPlaybackPlan {
  /** Luôn luôn false — tuyệt đối không lặp lại đoạn đầu clip gây nhảy cảnh */
  loop: false;
  /** Tốc độ phát mượt (0.55x .. 1.0x) khi clip ngắn hơn thời lượng cảnh */
  playbackRate: number;
  /** Mốc thời gian an toàn cuối cùng trước EOF để giữ khung hình cuối không bị giật/đen */
  maxSafeTimeSec: number;
  /** True nếu thời lượng thực của clip ngắn hơn thời lượng phân cảnh */
  isShortClip: boolean;
  /** True nếu cần giữ tĩnh khung cuối (+ Ken Burns) cho phần đuôi còn lại */
  willFreezeTail: boolean;
  mode: ShortClipHandlingMode;
  summaryVi: string;
}

/**
 * Tính toán chiến lược phát clip video trong một phân cảnh sao cho KHÔNG BAO GIỜ
 * lặp lại đoạn đầu video (loop) gây nhảy cảnh khi clip ngắn hơn thời lượng phân cảnh.
 * - `smart_slow_mo` (mặc định): Tự động giảm tốc mượt (tối thiểu 0.55x) để clip vừa khít cảnh;
 *   nếu clip quá ngắn (< 55% thời lượng cảnh) thì phát 0.55x rồi giữ mượt khung cuối kèm Ken Burns.
 * - `freeze_last_frame`: Phát nguyên tốc độ 1.0x tới khung cuối rồi giữ mượt khung cuối kèm Ken Burns.
 */
export function computeSceneVideoPlaybackPlan(params: {
  clipDurationSec: number;
  sceneDurationSec: number;
  mode?: ShortClipHandlingMode;
  minSlowMoRate?: number;
  endMarginSec?: number;
}): SceneVideoPlaybackPlan {
  const mode: ShortClipHandlingMode = params.mode || 'smart_slow_mo';
  const clipDur = Number(params.clipDurationSec);
  const sceneDur = Number(params.sceneDurationSec);
  const endMarginSec = Math.max(0.03, Math.min(0.15, params.endMarginSec ?? 0.08));

  if (!Number.isFinite(clipDur) || clipDur <= 0 || !Number.isFinite(sceneDur) || sceneDur <= 0) {
    return {
      loop: false,
      playbackRate: 1,
      maxSafeTimeSec: Number.isFinite(clipDur) && clipDur > 0 ? Math.max(0, Number((clipDur - endMarginSec).toFixed(3))) : 0,
      isShortClip: false,
      willFreezeTail: false,
      mode,
      summaryVi: 'Phát 1.00x (không lặp đầu)'
    };
  }

  const maxSafeTimeSec =
    clipDur > endMarginSec
      ? Number((clipDur - endMarginSec).toFixed(3))
      : Math.max(0, Number((clipDur * 0.92).toFixed(3)));

  if (maxSafeTimeSec >= sceneDur) {
    return {
      loop: false,
      playbackRate: 1,
      maxSafeTimeSec,
      isShortClip: false,
      willFreezeTail: false,
      mode,
      summaryVi: 'Đủ thời lượng · Phát 1.00x mượt'
    };
  }

  if (mode === 'freeze_last_frame') {
    return {
      loop: false,
      playbackRate: 1,
      maxSafeTimeSec,
      isShortClip: true,
      willFreezeTail: true,
      mode,
      summaryVi: 'Phát 1.00x · Giữ khung cuối + Ken Burns (không lặp đầu)'
    };
  }

  const minRate = Math.max(0.35, Math.min(0.95, params.minSlowMoRate ?? 0.55));
  const idealRate = maxSafeTimeSec / sceneDur;

  if (idealRate >= minRate) {
    const playbackRate = Number(Math.max(minRate, Math.min(1, idealRate)).toFixed(3));
    return {
      loop: false,
      playbackRate,
      maxSafeTimeSec,
      isShortClip: true,
      willFreezeTail: false,
      mode,
      summaryVi: `Giãn mượt ${playbackRate.toFixed(2)}x vừa khít cảnh (không lặp đầu)`
    };
  }

  return {
    loop: false,
    playbackRate: Number(minRate.toFixed(3)),
    maxSafeTimeSec,
    isShortClip: true,
    willFreezeTail: true,
    mode,
    summaryVi: `Giãn mượt ${minRate.toFixed(2)}x + giữ khung cuối mượt (không lặp đầu)`
  };
}

/**
 * Ánh xạ thời gian cục bộ trong cảnh (`localSec`) sang thời điểm đích trong clip gốc.
 * Đảm bảo đơn điệu tăng dần và giữ chắc tại `maxSafeTimeSec` khi hết clip — không bao giờ nhảy về 0.
 */
export function computeSceneVideoTargetTimeSec(params: {
  clipDurationSec: number;
  sceneDurationSec: number;
  localSec: number;
  mode?: ShortClipHandlingMode;
}): number {
  const plan = computeSceneVideoPlaybackPlan({
    clipDurationSec: params.clipDurationSec,
    sceneDurationSec: params.sceneDurationSec,
    mode: params.mode
  });
  const clampedLocal = Math.max(0, Number.isFinite(params.localSec) ? params.localSec : 0);
  if (plan.maxSafeTimeSec <= 0) return 0;
  return Number(Math.min(plan.maxSafeTimeSec, clampedLocal * plan.playbackRate).toFixed(3));
}

function escapeXmlAttr(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function secToRationalFcp(sec: number, fps: number): string {
  const safeFps = Math.max(1, Math.round(fps || 30));
  const frames = Math.max(0, Math.round(Math.max(0, sec) * safeFps));
  return `${frames * 100}/${safeFps * 100}s`;
}

/**
 * Sinh tệp trao đổi dự án dựng chuyên nghiệp chuẩn FCPXML 1.10 (`project_timeline.fcpxml`)
 * tương thích với CapCut Desktop, Final Cut Pro, Premiere Pro và DaVinci Resolve.
 */
export function buildFcpxmlFromEditPlan(params: {
  projectName: string;
  plan: VideoEditPlan;
  assets: DriveMediaAsset[];
  autoDuckingMusicGain?: number;
}): string {
  const { plan, assets } = params;
  const fps = plan.targetFps || 30;
  const [resW, resH] = (() => {
    const parts = plan.resolutionPreset.split('x').map((n) => Number(n));
    if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
      return [parts[0], parts[1]];
    }
    return plan.aspectRatio === '16:9'
      ? [1920, 1080]
      : plan.aspectRatio === '1:1'
        ? [1080, 1080]
        : plan.aspectRatio === '4:5'
          ? [1080, 1350]
          : [1080, 1920];
  })();

  const totalSec =
    plan.cuts.length > 0 ? plan.cuts[plan.cuts.length - 1].endSec : 6;
  const voiceAsset =
    assets.find((a) => a.kind === 'audio' && a.slotKey.includes('voice')) || null;
  const musicAsset =
    assets.find((a) => a.kind === 'audio' && a.slotKey.includes('music')) || null;

  const resourceLines: string[] = [];
  const spineLines: string[] = [];

  plan.cuts.forEach((cut, idx) => {
    const matched = resolveSceneMediaAssetForTimeline({
      assets,
      sceneNumber: cut.scene,
      fallbackCoverForScene1: true
    });
    const rId = `r_scene_${cut.scene}`;
    const fileName = matched?.driveFileName || matched?.fileName || `scene_${cut.scene}.mp4`;
    const isImg = matched?.kind === 'image';
    const durRat = secToRationalFcp(cut.durationSec, fps);
    const offRat = secToRationalFcp(cut.startSec, fps);

    resourceLines.push(
      `    <asset id="${rId}" name="${escapeXmlAttr(fileName)}" hasVideo="1" hasAudio="${isImg ? '0' : '1'}" format="r_fmt" duration="${durRat}">` +
        `<media-rep kind="original-media" src="file://./${escapeXmlAttr(fileName)}"/>` +
        `</asset>`
    );

    if (idx > 0 && cut.transitionIn !== 'cut' && cut.transitionDurationSec > 0) {
      spineLines.push(
        `          <transition name="${escapeXmlAttr(cut.transitionIn)}" offset="${offRat}" duration="${secToRationalFcp(cut.transitionDurationSec, fps)}"/>`
      );
    }

    const scaleNote = cut.cameraEffect !== 'none' ? ` scale="${cut.zoomIntensity}"` : '';
    spineLines.push(
      `          <asset-clip ref="${rId}" offset="${offRat}" name="${escapeXmlAttr(`Canh_${cut.scene}_${cut.cameraEffect}`)}" duration="${durRat}" start="0s">` +
        `\n            <adjust-transform${scaleNote}/>` +
        `\n            <title name="Caption_${cut.scene}" lane="1" offset="${offRat}" duration="${durRat}">` +
        `\n              <text><text-style ref="ts1">${escapeXmlAttr(cut.overlayCaptionVi)}</text-style></text>` +
        `\n            </title>` +
        `\n          </asset-clip>`
    );
  });

  if (voiceAsset) {
    const vFile = voiceAsset.driveFileName || voiceAsset.fileName;
    const vDur = secToRationalFcp(voiceAsset.durationSec || totalSec, fps);
    resourceLines.push(
      `    <asset id="r_voiceover" name="${escapeXmlAttr(vFile)}" hasAudio="1" duration="${vDur}">` +
        `<media-rep kind="original-media" src="file://./${escapeXmlAttr(vFile)}"/>` +
        `</asset>`
    );
    spineLines.push(
      `          <asset-clip ref="r_voiceover" lane="-1" offset="0s" name="Master_Voiceover" duration="${vDur}" audioRole="dialogue"/>`
    );
  }

  if (musicAsset) {
    const mFile = musicAsset.driveFileName || musicAsset.fileName;
    const mDur = secToRationalFcp(totalSec, fps);
    const duckGain = params.autoDuckingMusicGain ?? 0.18;
    const duckDb = Math.round(20 * Math.log10(Math.max(0.01, duckGain)));
    resourceLines.push(
      `    <asset id="r_bgm" name="${escapeXmlAttr(mFile)}" hasAudio="1" duration="${mDur}">` +
        `<media-rep kind="original-media" src="file://./${escapeXmlAttr(mFile)}"/>` +
        `</asset>`
    );
    spineLines.push(
      `          <asset-clip ref="r_bgm" lane="-2" offset="0s" name="Background_Music_Ducked" duration="${mDur}" audioRole="music">` +
        `\n            <adjust-volume amount="${duckDb}dB"/>` +
        `\n          </asset-clip>`
    );
  }

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!DOCTYPE fcpxml>`,
    `<fcpxml version="1.10">`,
    `  <resources>`,
    `    <format id="r_fmt" name="FFVideoFormat${resW}x${resH}p${fps}" frameDuration="100/${fps * 100}s" width="${resW}" height="${resH}"/>`,
    ...resourceLines,
    `  </resources>`,
    `  <library>`,
    `    <event name="${escapeXmlAttr(params.projectName)}">`,
    `      <project name="${escapeXmlAttr(params.projectName)}">`,
    `        <sequence format="r_fmt" duration="${secToRationalFcp(totalSec, fps)}" tcStart="0s" tcFormat="NDF">`,
    `          <spine>`,
    ...spineLines,
    `          </spine>`,
    `        </sequence>`,
    `      </project>`,
    `    </event>`,
    `  </library>`,
    `</fcpxml>`,
    ``
  ].join('\n');
}

export interface AssemblyManifestPayload {
  schemaVersion: 3;
  exportedAt: string;
  channelId: string;
  itemId: string;
  topic: string;
  productionMode: ProductionModeId;
  aspectRatio: '9:16' | '16:9' | '1:1' | '4:5';
  masterDurationSec: number;
  autoDuckingMusicGain: number;
  videoEditorPlan?: {
    targetFps: number;
    resolutionPreset: string;
    silenceTrimMs: number;
    captionStyling: VideoEditCaptionStyling;
  };
  tracks: {
    visualScenes: Array<{
      scene: number;
      startSec: number;
      endSec: number;
      durationSec: number;
      captionVi: string;
      assetId: string | null;
      driveFileId: string | null;
      fileName: string | null;
      kind: 'image' | 'video' | 'missing';
      fitMode: 'center_crop' | 'blurred_pad';
      cameraEffect?: VideoEditorCameraEffect;
      zoomIntensity?: number;
      transitionIn?: VideoEditorTransitionKind;
      transitionDurationSec?: number;
      captionPosition?: VideoEditorCaptionPosition;
    }>;
    voiceover: {
      assetId: string | null;
      driveFileId: string | null;
      fileName: string | null;
      durationSec: number | null;
    };
    backgroundMusic: {
      assetId: string | null;
      driveFileId: string | null;
      fileName: string | null;
      duckingGain: number;
    };
  };
}

export function buildAssemblyManifestJson(params: {
  channelId: string;
  itemId: string;
  topic: string;
  productionMode: ProductionModeId;
  aspectRatio: '9:16' | '16:9' | '1:1' | '4:5';
  segments: SceneTimingSegment[];
  assets: DriveMediaAsset[];
  autoDuckingMusicGain?: number;
  editPlan?: VideoEditPlan | null;
}): AssemblyManifestPayload {
  const voiceAsset =
    params.assets.find((a) => a.kind === 'audio' && a.slotKey.includes('voice')) || null;
  const musicAsset =
    params.assets.find((a) => a.kind === 'audio' && a.slotKey.includes('music')) || null;

  const visualScenes = params.segments.map((seg, idx) => {
    const chosen = resolveSceneMediaAssetForTimeline({
      assets: params.assets,
      sceneNumber: seg.scene,
      fallbackCoverForScene1: false
    });
    const cut =
      params.editPlan?.cuts.find((c) => c.scene === seg.scene) ||
      params.editPlan?.cuts[idx] ||
      null;
    return {
      scene: seg.scene,
      startSec: seg.startSec,
      endSec: seg.endSec,
      durationSec: seg.durationSec,
      captionVi: cut?.overlayCaptionVi || seg.captionVi,
      assetId: chosen?.id || null,
      driveFileId: chosen?.driveFileId || null,
      fileName: chosen?.fileName || null,
      kind: chosen ? (chosen.kind as 'image' | 'video') : ('missing' as const),
      fitMode: chosen?.fitMode || 'blurred_pad',
      ...(cut
        ? {
            cameraEffect: cut.cameraEffect,
            zoomIntensity: cut.zoomIntensity,
            transitionIn: cut.transitionIn,
            transitionDurationSec: cut.transitionDurationSec,
            captionPosition: cut.captionPosition
          }
        : {})
    };
  });

  const masterDurationSec =
    params.segments.length > 0
      ? params.segments[params.segments.length - 1].endSec
      : voiceAsset?.durationSec || 0;

  return {
    schemaVersion: 3,
    exportedAt: new Date().toISOString(),
    channelId: params.channelId,
    itemId: params.itemId,
    topic: params.topic,
    productionMode: params.productionMode,
    aspectRatio: params.aspectRatio,
    masterDurationSec,
    autoDuckingMusicGain: params.autoDuckingMusicGain ?? 0.18,
    ...(params.editPlan
      ? {
          videoEditorPlan: {
            targetFps: params.editPlan.targetFps,
            resolutionPreset: params.editPlan.resolutionPreset,
            silenceTrimMs: params.editPlan.silenceTrimMs,
            captionStyling: params.editPlan.captionStyling
          }
        }
      : {}),
    tracks: {
      visualScenes,
      voiceover: {
        assetId: voiceAsset?.id || null,
        driveFileId: voiceAsset?.driveFileId || null,
        fileName: voiceAsset?.fileName || null,
        durationSec: voiceAsset?.durationSec || null
      },
      backgroundMusic: {
        assetId: musicAsset?.id || null,
        driveFileId: musicAsset?.driveFileId || null,
        fileName: musicAsset?.fileName || null,
        duckingGain: params.autoDuckingMusicGain ?? 0.18
      }
    }
  };
}


