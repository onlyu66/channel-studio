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

  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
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
    offset += 8 + chunkSize + (chunkSize % 2);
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
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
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
    offset += 8 + chunkSize + (chunkSize % 2);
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
}): AssemblyManifestPayload {
  const voiceAsset =
    params.assets.find((a) => a.kind === 'audio' && a.slotKey.includes('voice')) || null;
  const musicAsset =
    params.assets.find((a) => a.kind === 'audio' && a.slotKey.includes('music')) || null;

  const visualScenes = params.segments.map((seg) => {
    const chosen = resolveSceneMediaAssetForTimeline({
      assets: params.assets,
      sceneNumber: seg.scene,
      fallbackCoverForScene1: false
    });
    return {
      scene: seg.scene,
      startSec: seg.startSec,
      endSec: seg.endSec,
      durationSec: seg.durationSec,
      captionVi: seg.captionVi,
      assetId: chosen?.id || null,
      driveFileId: chosen?.driveFileId || null,
      fileName: chosen?.fileName || null,
      kind: chosen ? (chosen.kind as 'image' | 'video') : ('missing' as const),
      fitMode: chosen?.fitMode || 'blurred_pad'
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

