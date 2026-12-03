import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  Layers,
  Loader2,
  Lock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Square,
  Trash2,
  Unlock,
  Volume2,
  Wand2
} from 'lucide-react';
import { ChannelCharacter } from '../types/domain';
import {
  formatTimeClock,
  PHONIC_VOCAL_CUES,
  PhonicVoiceEngine,
  PhonicVoicePreset,
  VALID_PHONIC_VOICES
} from '../utils/phonicStudioEngine';
import {
  buildDialogueLineFileName,
  buildUncompressedZipBytes,
  computeDialogueLineHash,
  DIALOGUE_EMOTION_PRESETS,
  DialogueLineItem,
  DialogueLineTake,
  generateSrtFromTimeline,
  isDialogueLineStale,
  NARRATOR_SPEAKER_ID,
  PhonicSpeakerProfile,
  rollNextCharacterVoiceSeed,
  StitchedDialogueMaster,
  stitchWavLinesToMaster
} from '../utils/phonicDialogueStudio';

export interface SynthesizedLineAudioResult {
  wavBytes: Uint8Array;
  blob: Blob;
  audioUrl: string;
  durationSec: number;
  sizeBytes: number;
  engineLabel: string;
  voiceLabel: string;
}

export interface PhonicDialogueCueSheetProps {
  day: number;
  voiceEngine: PhonicVoiceEngine;
  activeTtsModelLabel: string;
  sourceLabel: string;
  speakers: PhonicSpeakerProfile[];
  onUpdateSpeaker: (speakerId: string, patch: Partial<PhonicSpeakerProfile>) => void;
  onLockSpeakerVoice?: (speaker: PhonicSpeakerProfile) => Promise<void>;
  channelCharacters: ChannelCharacter[];
  lines: DialogueLineItem[];
  onChangeLines: React.Dispatch<React.SetStateAction<DialogueLineItem[]>>;
  onSynthesizeSingleLine: (params: {
    text: string;
    speaker: PhonicSpeakerProfile;
    styleOverride: string;
    rateOffsetOverride: number;
  }) => Promise<SynthesizedLineAudioResult>;
  onCommitMasterAndSrt: (params: {
    master: StitchedDialogueMaster;
    includeSpeakerInSrt: boolean;
  }) => Promise<void>;
  onLineAudioRendered?: (lineId: string, take: DialogueLineTake) => void;
  masterResult?: StitchedDialogueMaster | null;
  masterSnapshotKey?: string;
  includeSpeakerInSrt?: boolean;
  onChangeMasterState?: (next: {
    masterResult: StitchedDialogueMaster | null;
    masterSnapshotKey: string;
    includeSpeakerInSrt: boolean;
  }) => void;
  onTrackBlobUrl: (url: string) => void;
  onStatusBanner: (banner: { type: 'success' | 'error' | 'info'; text: string } | null) => void;
}

const RATE_DELTA_OPTIONS = [-20, -15, -10, -6, -3, 0, 3, 6, 10, 15, 20, 25];
const LINE_RATE_OFFSET_OPTIONS = [-15, -10, -5, 0, 5, 10, 15];
const PITCH_HZ_OPTIONS = [-12, -8, -6, -4, -2, 0, 2, 4, 6, 8, 12];
const PAUSE_MS_OPTIONS = [0, 150, 200, 350, 500, 800, 1200, 1500];
const SCENE_NUMBER_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

function formatSignedPercent(val: number): string {
  return val > 0 ? `+${val}%` : `${val}%`;
}

function formatSignedHz(val: number): string {
  return val > 0 ? `+${val}Hz` : `${val}Hz`;
}

export const PhonicDialogueCueSheet: React.FC<PhonicDialogueCueSheetProps> = ({
  day,
  voiceEngine,
  activeTtsModelLabel,
  sourceLabel,
  speakers,
  onUpdateSpeaker,
  onLockSpeakerVoice,
  channelCharacters,
  lines,
  onChangeLines,
  onSynthesizeSingleLine,
  onCommitMasterAndSrt,
  onLineAudioRendered,
  masterResult: controlledMasterResult,
  masterSnapshotKey: controlledMasterSnapshotKey,
  includeSpeakerInSrt: controlledIncludeSpeakerInSrt,
  onChangeMasterState,
  onTrackBlobUrl,
  onStatusBanner
}) => {
  const [speakerFilter, setSpeakerFilter] = useState<string>('all');
  const [lockingSpeakerId, setLockingSpeakerId] = useState<string | null>(null);
  const [previewingSpeakerId, setPreviewingSpeakerId] = useState<string | null>(null);
  const [playingAudioKey, setPlayingAudioKey] = useState<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<{
    active: boolean;
    current: number;
    total: number;
    currentLabel: string;
  } | null>(null);
  const batchAbortRef = useRef<boolean>(false);

  const [isStitchingMaster, setIsStitchingMaster] = useState(false);
  const [masterError, setMasterError] = useState<string | null>(null);
  const [internalMasterResult, setInternalMasterResult] = useState<StitchedDialogueMaster | null>(null);
  const [internalMasterSnapshotKey, setInternalMasterSnapshotKey] = useState<string>('');
  const [internalIncludeSpeakerInSrt, setInternalIncludeSpeakerInSrt] = useState<boolean>(true);
  const [copiedSrt, setCopiedSrt] = useState<boolean>(false);

  const isMasterControlled = typeof onChangeMasterState === 'function';
  const masterResult = isMasterControlled ? (controlledMasterResult ?? null) : internalMasterResult;
  const masterSnapshotKey = isMasterControlled
    ? (controlledMasterSnapshotKey ?? '')
    : internalMasterSnapshotKey;
  const includeSpeakerInSrt = isMasterControlled
    ? (controlledIncludeSpeakerInSrt ?? true)
    : internalIncludeSpeakerInSrt;

  const updateMasterState = useCallback(
    (patch: {
      masterResult?: StitchedDialogueMaster | null;
      masterSnapshotKey?: string;
      includeSpeakerInSrt?: boolean;
    }) => {
      const nextMaster =
        patch.masterResult !== undefined ? patch.masterResult : masterResult;
      const nextSnapshotKey =
        patch.masterSnapshotKey !== undefined ? patch.masterSnapshotKey : masterSnapshotKey;
      const nextIncludeSpeaker =
        patch.includeSpeakerInSrt !== undefined ? patch.includeSpeakerInSrt : includeSpeakerInSrt;

      if (onChangeMasterState) {
        onChangeMasterState({
          masterResult: nextMaster,
          masterSnapshotKey: nextSnapshotKey,
          includeSpeakerInSrt: nextIncludeSpeaker
        });
      } else {
        setInternalMasterResult(nextMaster);
        setInternalMasterSnapshotKey(nextSnapshotKey);
        setInternalIncludeSpeakerInSrt(nextIncludeSpeaker);
      }
    },
    [masterResult, masterSnapshotKey, includeSpeakerInSrt, onChangeMasterState]
  );

  // Single shared audio element for line/sample playback
  const inlineAudioRef = useRef<HTMLAudioElement | null>(null);

  // Master player audio & waveform refs
  const masterAudioRef = useRef<HTMLAudioElement | null>(null);
  const masterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isMasterPlaying, setIsMasterPlaying] = useState(false);
  const [masterCurrentTime, setMasterCurrentTime] = useState(0);
  const [masterDuration, setMasterDuration] = useState(0);

  const speakerMap = useMemo(() => {
    const map = new Map<string, PhonicSpeakerProfile>();
    speakers.forEach((sp) => map.set(sp.id, sp));
    return map;
  }, [speakers]);

  const fallbackSpeaker = useMemo<PhonicSpeakerProfile>(
    () =>
      speakers[0] || {
        id: NARRATOR_SPEAKER_ID,
        code: NARRATOR_SPEAKER_ID,
        name: 'Người dẫn chuyện',
        roleVi: 'Lời dẫn',
        voicePreset: 'Charon',
        voiceStyleVi: 'Giọng kể chuyện truyền cảm.',
        rateDelta: 0,
        pitchHz: 0,
        voiceSeed: 104729,
        isLockedOnChannel: false,
        isNarrator: true
      },
    [speakers]
  );

  const getSpeakerForLine = useCallback(
    (speakerId: string): PhonicSpeakerProfile =>
      speakerMap.get(speakerId) || speakerMap.get(NARRATOR_SPEAKER_ID) || fallbackSpeaker,
    [speakerMap, fallbackSpeaker]
  );

  const lineHashes = useMemo(() => {
    const map = new Map<string, string>();
    lines.forEach((line) => {
      const sp = getSpeakerForLine(line.speakerId);
      map.set(
        line.id,
        computeDialogueLineHash({
          text: line.text,
          speaker: sp,
          styleOverride: line.styleOverride,
          rateOffsetOverride: line.rateOffsetOverride,
          engine: voiceEngine,
          model: activeTtsModelLabel
        })
      );
    });
    return map;
  }, [lines, getSpeakerForLine, voiceEngine, activeTtsModelLabel]);

  const lineStats = useMemo(() => {
    let readyCount = 0;
    let staleCount = 0;
    let pendingCount = 0;
    let errorCount = 0;
    let totalRenderedSec = 0;
    const activeSpeakerCounts = new Map<string, number>();

    lines.forEach((line) => {
      activeSpeakerCounts.set(line.speakerId, (activeSpeakerCounts.get(line.speakerId) || 0) + 1);
      const currentHash = lineHashes.get(line.id) || '';
      const hasText = line.text.trim().length > 0;
      if (line.renderState === 'error') {
        errorCount += 1;
      }
      if (line.take) {
        if (isDialogueLineStale(line, currentHash)) {
          staleCount += 1;
        } else {
          readyCount += 1;
        }
        totalRenderedSec += line.take.durationSec + line.pauseAfterMs / 1000;
      } else if (hasText) {
        pendingCount += 1;
      }
    });

    const needRenderCount = pendingCount + staleCount + errorCount;
    return {
      total: lines.length,
      readyCount,
      staleCount,
      pendingCount,
      errorCount,
      needRenderCount,
      renderedCount: readyCount + staleCount,
      totalRenderedSec: Math.round(totalRenderedSec * 10) / 10,
      activeSpeakerCounts
    };
  }, [lines, lineHashes]);

  const currentMasterSignature = useMemo(
    () =>
      lines
        .filter((l) => l.take && l.text.trim().length > 0)
        .map((l) => {
          const sp = getSpeakerForLine(l.speakerId);
          return `${l.id}:${l.take?.contentHash || ''}:${l.pauseAfterMs}:${l.speakerId}:${sp.name}`;
        })
        .join('|'),
    [lines, getSpeakerForLine]
  );

  const isMasterOutdated = Boolean(
    masterResult && masterSnapshotKey && currentMasterSignature !== masterSnapshotKey
  );

  const filteredLines = useMemo(() => {
    if (speakerFilter === 'all') return lines;
    if (speakerFilter === 'needs_render') {
      return lines.filter((line) => {
        const hash = lineHashes.get(line.id) || '';
        return (
          line.renderState === 'error' ||
          !line.take ||
          isDialogueLineStale(line, hash)
        );
      });
    }
    return lines.filter((line) => line.speakerId === speakerFilter);
  }, [lines, speakerFilter, lineHashes]);

  const stopInlineAudio = useCallback(() => {
    if (inlineAudioRef.current) {
      inlineAudioRef.current.pause();
      inlineAudioRef.current.currentTime = 0;
    }
    setPlayingAudioKey(null);
  }, []);

  const togglePlayInlineUrl = useCallback(
    async (audioKey: string, url: string) => {
      if (playingAudioKey === audioKey && inlineAudioRef.current && !inlineAudioRef.current.paused) {
        stopInlineAudio();
        return;
      }
      if (masterAudioRef.current && !masterAudioRef.current.paused) {
        masterAudioRef.current.pause();
        setIsMasterPlaying(false);
      }
      if (!inlineAudioRef.current) {
        inlineAudioRef.current = new Audio();
        inlineAudioRef.current.onended = () => setPlayingAudioKey(null);
        inlineAudioRef.current.onpause = () => setPlayingAudioKey((curr) => (curr === audioKey ? null : curr));
      }
      try {
        inlineAudioRef.current.pause();
        inlineAudioRef.current.src = url;
        inlineAudioRef.current.currentTime = 0;
        setPlayingAudioKey(audioKey);
        await inlineAudioRef.current.play();
      } catch {
        setPlayingAudioKey(null);
      }
    },
    [playingAudioKey, stopInlineAudio]
  );

  useEffect(() => {
    return () => {
      if (inlineAudioRef.current) {
        inlineAudioRef.current.pause();
        inlineAudioRef.current = null;
      }
    };
  }, []);

  // Draw waveform for stitched Master audio
  useEffect(() => {
    const canvas = masterCanvasRef.current;
    if (!canvas || !masterResult) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(220, Math.floor(rect.width || 540));
    const height = 52;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const bars = Math.max(56, Math.floor(width / 5));
    const totalDur = masterDuration || masterResult.totalDurationSec || 1;
    const progress = totalDur > 0 ? Math.min(1, masterCurrentTime / totalDur) : 0;

    let seed = masterResult.createdAt.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 29);
    for (let i = 0; i < bars; i++) {
      seed = (seed * 16807) % 2147483647;
      const ratio = i / bars;
      const amp = 0.22 + ((seed % 1000) / 1000) * 0.72;
      const barH = Math.max(4, amp * (height - 10));
      const x = i * (width / bars);
      const y = (height - barH) / 2;
      ctx.fillStyle = ratio <= progress && masterCurrentTime > 0 ? '#4f46e5' : '#a5b4fc';
      ctx.fillRect(x, y, Math.max(2, width / bars - 2), barH);
    }
  }, [masterResult, masterCurrentTime, masterDuration]);

  const handlePreviewSpeaker = async (speaker: PhonicSpeakerProfile) => {
    const audioKey = `preview_${speaker.id}`;
    if (playingAudioKey === audioKey) {
      stopInlineAudio();
      return;
    }
    if (previewingSpeakerId) return;
    setPreviewingSpeakerId(speaker.id);
    try {
      const sampleText = speaker.isNarrator
        ? 'Xin chào, đây là giọng người dẫn chuyện đã được cấu hình cho kênh của bạn.'
        : `Xin chào, tôi là ${speaker.name}. Đây là giọng đọc cố định của tôi trên kênh.`;
      const rendered = await onSynthesizeSingleLine({
        text: sampleText,
        speaker,
        styleOverride: '',
        rateOffsetOverride: 0
      });
      onTrackBlobUrl(rendered.audioUrl);
      await togglePlayInlineUrl(audioKey, rendered.audioUrl);
    } catch (err) {
      onStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : `Không thể nghe mẫu giọng ${speaker.name}.`
      });
    } finally {
      setPreviewingSpeakerId(null);
    }
  };

  const handleLockSpeaker = async (speaker: PhonicSpeakerProfile) => {
    if (!onLockSpeakerVoice || speaker.isNarrator || lockingSpeakerId) return;
    setLockingSpeakerId(speaker.id);
    try {
      await onLockSpeakerVoice(speaker);
    } finally {
      setLockingSpeakerId(null);
    }
  };

  const renderSingleLine = useCallback(
    async (lineId: string): Promise<DialogueLineTake | null> => {
      const target = lines.find((l) => l.id === lineId);
      if (!target) return null;
      const cleanText = target.text.trim();
      if (!cleanText) {
        onChangeLines((prev) =>
          prev.map((l) =>
            l.id === lineId
              ? { ...l, renderState: 'error', errorMessage: 'Câu thoại đang trống, hãy nhập nội dung trước khi thu.' }
              : l
          )
        );
        return null;
      }

      const speaker = getSpeakerForLine(target.speakerId);
      const expectedHash = computeDialogueLineHash({
        text: target.text,
        speaker,
        styleOverride: target.styleOverride,
        rateOffsetOverride: target.rateOffsetOverride,
        engine: voiceEngine,
        model: activeTtsModelLabel
      });

      onChangeLines((prev) =>
        prev.map((l) =>
          l.id === lineId ? { ...l, renderState: 'rendering', errorMessage: null } : l
        )
      );

      try {
        const rendered = await onSynthesizeSingleLine({
          text: cleanText,
          speaker,
          styleOverride: target.styleOverride,
          rateOffsetOverride: target.rateOffsetOverride
        });
        onTrackBlobUrl(rendered.audioUrl);

        const take: DialogueLineTake = {
          blob: rendered.blob,
          audioUrl: rendered.audioUrl,
          wavBytes: rendered.wavBytes,
          durationSec: rendered.durationSec,
          sizeBytes: rendered.sizeBytes,
          engineLabel: rendered.engineLabel,
          voiceLabel: rendered.voiceLabel,
          contentHash: expectedHash,
          renderedAt: new Date().toISOString()
        };

        onChangeLines((prev) =>
          prev.map((l) =>
            l.id === lineId
              ? { ...l, renderState: 'ready', errorMessage: null, take }
              : l
          )
        );
        if (onLineAudioRendered) {
          onLineAudioRendered(lineId, take);
        }
        return take;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Lỗi không xác định khi tạo câu thoại.';
        onChangeLines((prev) =>
          prev.map((l) =>
            l.id === lineId ? { ...l, renderState: 'error', errorMessage: msg } : l
          )
        );
        return null;
      }
    },
    [
      lines,
      getSpeakerForLine,
      voiceEngine,
      activeTtsModelLabel,
      onChangeLines,
      onSynthesizeSingleLine,
      onLineAudioRendered,
      onTrackBlobUrl
    ]
  );

  const handleRenderAllPending = async () => {
    if (batchProgress?.active) return;
    const queue = lines.filter((line) => {
      if (!line.text.trim()) return false;
      const currentHash = lineHashes.get(line.id) || '';
      return !line.take || line.renderState === 'error' || isDialogueLineStale(line, currentHash);
    });

    if (queue.length === 0) {
      onStatusBanner({
        type: 'info',
        text: 'Tất cả các câu thoại đều đã được thu mới nhất. Bạn có thể bấm "Ghép bản Master & Nạp Kênh".'
      });
      return;
    }

    batchAbortRef.current = false;
    let successCount = 0;
    let failedCount = 0;

    for (let i = 0; i < queue.length; i++) {
      if (batchAbortRef.current) break;
      const itemLine = queue[i];
      const sp = getSpeakerForLine(itemLine.speakerId);
      setBatchProgress({
        active: true,
        current: i + 1,
        total: queue.length,
        currentLabel: `${sp.code} (${sp.name}) — ${itemLine.text.slice(0, 42)}`
      });
      const result = await renderSingleLine(itemLine.id);
      if (result) {
        successCount += 1;
      } else {
        failedCount += 1;
      }
    }

    setBatchProgress(null);
    const wasAborted = batchAbortRef.current;
    batchAbortRef.current = false;

    onStatusBanner({
      type: failedCount > 0 ? 'error' : 'success',
      text: wasAborted
        ? `Đã dừng hàng đợi sau khi thu xong ${successCount}/${queue.length} câu thoại.`
        : failedCount > 0
          ? `Đã thu xong ${successCount}/${queue.length} câu, có ${failedCount} câu lỗi cần bấm "Tạo lại".`
          : `Đã thu hoàn tất ${successCount} câu thoại theo đúng giọng từng nhân vật. Bấm "Ghép bản Master & Nạp Kênh" để xuất bản hoàn chỉnh và phụ đề SRT.`
    });
  };

  const handleStitchMasterAndCommit = async () => {
    if (isStitchingMaster) return;
    setMasterError(null);

    const renderedRows = lines
      .filter((l) => l.take && l.text.trim().length > 0)
      .map((l) => {
        const sp = getSpeakerForLine(l.speakerId);
        return {
          lineId: l.id,
          sceneNumber: l.sceneNumber,
          speakerId: sp.id,
          speakerName: sp.name,
          text: l.text,
          pauseAfterMs: l.pauseAfterMs,
          wavBytes: l.take!.wavBytes
        };
      });

    if (renderedRows.length === 0) {
      setMasterError('Chưa có câu thoại nào được thu. Hãy thu ít nhất 1 câu trước khi ghép bản Master.');
      return;
    }

    setIsStitchingMaster(true);
    try {
      const stitched = stitchWavLinesToMaster({ renderedLines: renderedRows });
      const blob = new Blob([stitched.wavBytes.slice()], { type: 'audio/wav' });
      const audioUrl = URL.createObjectURL(blob);
      onTrackBlobUrl(audioUrl);

      const srtWithSpeaker = generateSrtFromTimeline(stitched.timelineEntries, {
        includeSpeakerLabel: true
      });
      const srtClean = generateSrtFromTimeline(stitched.timelineEntries, {
        includeSpeakerLabel: false
      });

      const nextMaster: StitchedDialogueMaster = {
        wavBytes: stitched.wavBytes,
        blob,
        audioUrl,
        sizeBytes: blob.size,
        totalDurationSec: stitched.totalDurationSec,
        lineCount: renderedRows.length,
        timelineEntries: stitched.timelineEntries,
        srtWithSpeaker,
        srtClean,
        createdAt: new Date().toISOString()
      };

      updateMasterState({
        masterResult: nextMaster,
        masterSnapshotKey: currentMasterSignature
      });
      setMasterCurrentTime(0);
      setMasterDuration(nextMaster.totalDurationSec);
      setIsMasterPlaying(false);

      await onCommitMasterAndSrt({
        master: nextMaster,
        includeSpeakerInSrt
      });
    } catch (err) {
      setMasterError(
        err instanceof Error ? err.message : 'Lỗi không xác định khi ghép bản Master & tạo SRT.'
      );
    } finally {
      setIsStitchingMaster(false);
    }
  };

  const handleDownloadZipPack = () => {
    const zipEntries: Array<{ name: string; bytes: Uint8Array }> = [];
    const dayTag = `Ngay${String(Math.max(1, Math.round(day || 1))).padStart(2, '0')}`;
    const encoder = new TextEncoder();

    if (masterResult) {
      zipEntries.push({
        name: `00_Master_Voiceover_${dayTag}.wav`,
        bytes: masterResult.wavBytes
      });
      const activeSrt = includeSpeakerInSrt ? masterResult.srtWithSpeaker : masterResult.srtClean;
      if (activeSrt.trim()) {
        zipEntries.push({
          name: `00_Phu_De_${dayTag}.srt`,
          bytes: encoder.encode(activeSrt)
        });
      }
    }

    lines.forEach((line, idx) => {
      if (!line.take?.wavBytes) return;
      const sp = getSpeakerForLine(line.speakerId);
      const fileName = buildDialogueLineFileName({
        day,
        sceneNumber: line.sceneNumber,
        lineIndex: idx,
        speaker: sp
      });
      zipEntries.push({
        name: `Cau_Le/${fileName}`,
        bytes: line.take.wavBytes
      });
    });

    if (zipEntries.length === 0) {
      onStatusBanner({
        type: 'error',
        text: 'Chưa có tệp âm thanh nào để đóng gói ZIP. Hãy thu ít nhất 1 câu thoại trước.'
      });
      return;
    }

    const zipBytes = buildUncompressedZipBytes(zipEntries);
    const zipBlob = new Blob([zipBytes.slice()], { type: 'application/zip' });
    const url = URL.createObjectURL(zipBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Phonic_Studio_${dayTag}_TronBo.zip`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);

    onStatusBanner({
      type: 'success',
      text: `Đã tải gói ZIP gồm ${zipEntries.length} tệp (Master WAV, phụ đề SRT và toàn bộ file câu thoại lẻ).`
    });
  };

  const handleDownloadSrt = () => {
    if (!masterResult) return;
    const activeSrt = includeSpeakerInSrt ? masterResult.srtWithSpeaker : masterResult.srtClean;
    const blob = new Blob([activeSrt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `subtitles_day_${day}_phonic.srt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const handleCopySrt = async () => {
    if (!masterResult) return;
    const activeSrt = includeSpeakerInSrt ? masterResult.srtWithSpeaker : masterResult.srtClean;
    try {
      await navigator.clipboard.writeText(activeSrt);
      setCopiedSrt(true);
      setTimeout(() => setCopiedSrt(false), 1800);
    } catch {
      onStatusBanner({ type: 'error', text: 'Trình duyệt không cho phép sao chép tự động.' });
    }
  };

  const handleAddLine = (afterLineId?: string) => {
    onChangeLines((prev) => {
      const insertIdx = afterLineId ? prev.findIndex((l) => l.id === afterLineId) : prev.length - 1;
      const refLine = insertIdx >= 0 ? prev[insertIdx] : prev[prev.length - 1];
      const nonNarrators = speakers.filter((s) => !s.isNarrator);
      let nextSpeakerId = refLine?.speakerId || nonNarrators[0]?.id || NARRATOR_SPEAKER_ID;
      if (nonNarrators.length >= 2 && refLine) {
        const currIdx = nonNarrators.findIndex((s) => s.id === refLine.speakerId);
        if (currIdx >= 0) {
          nextSpeakerId = nonNarrators[(currIdx + 1) % nonNarrators.length].id;
        }
      }
      const newLine: DialogueLineItem = {
        id: `dline_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sceneNumber: refLine?.sceneNumber ?? 1,
        speakerId: nextSpeakerId,
        text: '',
        styleOverride: '',
        rateOffsetOverride: 0,
        pauseAfterMs: 350,
        renderState: 'idle',
        errorMessage: null,
        take: null
      };
      if (afterLineId && insertIdx >= 0) {
        const copy = [...prev];
        copy.splice(insertIdx + 1, 0, newLine);
        return copy;
      }
      return [...prev, newLine];
    });
  };

  const handleMoveLine = (lineId: string, dir: -1 | 1) => {
    onChangeLines((prev) => {
      const idx = prev.findIndex((l) => l.id === lineId);
      const nextIdx = idx + dir;
      if (idx < 0 || nextIdx < 0 || nextIdx >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, moved);
      return copy;
    });
  };

  const handleDeleteLine = (lineId: string) => {
    onChangeLines((prev) => prev.filter((l) => l.id !== lineId));
  };

  const updateLine = (lineId: string, patch: Partial<DialogueLineItem>) => {
    onChangeLines((prev) =>
      prev.map((l) => (l.id === lineId ? { ...l, ...patch } : l))
    );
  };

  const activeSrtText = masterResult
    ? includeSpeakerInSrt
      ? masterResult.srtWithSpeaker
      : masterResult.srtClean
    : '';

  const toggleMasterPlay = async () => {
    const audio = masterAudioRef.current;
    if (!audio || !masterResult) return;
    if (audio.paused) {
      stopInlineAudio();
      try {
        await audio.play();
        setIsMasterPlaying(true);
      } catch {
        setIsMasterPlaying(false);
      }
    } else {
      audio.pause();
      setIsMasterPlaying(false);
    }
  };

  const handleMasterSeek = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const audio = masterAudioRef.current;
    const canvas = masterCanvasRef.current;
    const totalDur = masterDuration || masterResult?.totalDurationSec || 0;
    if (!audio || !canvas || !masterResult || totalDur <= 0) return;
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const nextTime = ratio * totalDur;
    audio.currentTime = nextTime;
    setMasterCurrentTime(nextTime);
  };

  return (
    <div data-testid="phonic-dialogue-studio" className="space-y-4">
      {/* 1. CHANNEL VOICE CAST STRIP (ĐỒNG BỘ & KHÓA GIỌNG THEO KÊNH) */}
      <div
        data-testid="phonic-voice-cast-strip"
        className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-50/60 dark:bg-[#1C222D]/60 overflow-hidden"
      >
        <div className="px-3 py-2 border-b border-slate-200 dark:border-[#2A3240] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            <span className="font-bold text-slate-900 dark:text-slate-100">
              Dàn giọng theo Nhân vật Kênh
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
            <span className="text-slate-500 dark:text-[#8B98AB] tabular-nums">
              {channelCharacters.length} nhân vật + Người dẫn chuyện
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
            <span className="text-slate-500 dark:text-[#8B98AB]">
              {voiceEngine === 'edge-free'
                ? 'Khóa chặt giọng Edge Neural + Tốc độ (%) & Cao độ (Hz) qua mọi lần thu'
                : 'Khóa cố định Mã giọng (Seed) + Chất giọng gốc xuyên suốt mọi câu thoại'}
            </span>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-[#8B98AB]">{sourceLabel}</span>
        </div>

        <div className="divide-y divide-slate-200/80 dark:divide-[#2A3240]">
          {speakers.map((sp) => {
            const isPreviewing = previewingSpeakerId === sp.id;
            const isPlayingPreview = playingAudioKey === `preview_${sp.id}`;
            const isLocking = lockingSpeakerId === sp.id;
            const canLockOnChannel = !sp.isNarrator && Boolean(sp.characterId) && Boolean(onLockSpeakerVoice);
            const rateOptions = RATE_DELTA_OPTIONS.includes(sp.rateDelta)
              ? RATE_DELTA_OPTIONS
              : [...RATE_DELTA_OPTIONS, sp.rateDelta].sort((a, b) => a - b);
            const pitchOptions = PITCH_HZ_OPTIONS.includes(sp.pitchHz)
              ? PITCH_HZ_OPTIONS
              : [...PITCH_HZ_OPTIONS, sp.pitchHz].sort((a, b) => a - b);

            return (
              <div
                key={sp.id}
                data-testid={`phonic-cast-row-${sp.id}`}
                className="px-3 py-2.5 bg-white dark:bg-[#161B22] space-y-2"
              >
                {/* Row Top: Speaker identity + actions */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                    <span className="font-mono text-[11px] font-bold text-indigo-700 dark:text-indigo-300 shrink-0">
                      {sp.code}
                    </span>
                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      {sp.name}
                    </span>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                    <span className="text-[11px] text-slate-500 dark:text-[#8B98AB]">
                      {sp.roleVi}
                    </span>
                    {!sp.isNarrator && (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                        <span
                          className={
                            sp.isLockedOnChannel
                              ? 'text-[11px] text-emerald-700 dark:text-emerald-300 font-semibold shrink-0'
                              : 'text-[11px] text-slate-500 dark:text-[#8B98AB] shrink-0'
                          }
                        >
                          {sp.isLockedOnChannel ? 'Đã khóa kênh' : 'Gợi ý tự động'}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                    <span
                      data-testid={`phonic-cast-seed-${sp.id}`}
                      className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300 shrink-0"
                      title="Mã hạt giống giọng cố định giúp cùng 1 nhân vật giữ nguyên chất giọng khi thu nhiều lần"
                    >
                      Mã giọng #{sp.voiceSeed}
                    </span>
                    <button
                      type="button"
                      data-testid={`phonic-cast-roll-seed-${sp.id}`}
                      aria-label={`Đổi mã giọng cho ${sp.name}`}
                      title="Đổi sang mã giọng khác nếu muốn thử sắc thái âm sắc mới (sau đó bấm Khóa giọng kênh để lưu)"
                      onClick={() =>
                        onUpdateSpeaker(sp.id, {
                          voiceSeed: rollNextCharacterVoiceSeed(sp.voiceSeed)
                        })
                      }
                      className="inline-flex items-center p-1 rounded text-slate-400 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-300 hover:bg-slate-100 dark:hover:bg-[#252E3D] transition-colors shrink-0"
                    >
                      <RefreshCw className="w-3 h-3" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={Boolean(previewingSpeakerId && previewingSpeakerId !== sp.id)}
                      data-testid={`phonic-cast-preview-${sp.id}`}
                      onClick={() => void handlePreviewSpeaker(sp)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[30px] rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#1C222D] hover:bg-slate-50 dark:hover:bg-[#252E3D] text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      {isPreviewing ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : isPlayingPreview ? (
                        <Pause className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />
                      ) : (
                        <Volume2 className="w-3 h-3" />
                      )}
                      <span>{isPlayingPreview ? 'Dừng mẫu' : 'Nghe mẫu'}</span>
                    </button>

                    {canLockOnChannel && (
                      <button
                        type="button"
                        disabled={isLocking}
                        data-testid={`phonic-cast-lock-${sp.id}`}
                        onClick={() => void handleLockSpeaker(sp)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 min-h-[30px] rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 ${
                          sp.isLockedOnChannel
                            ? 'border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-500/25'
                            : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white'
                        }`}
                      >
                        {isLocking ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : sp.isLockedOnChannel ? (
                          <Lock className="w-3 h-3" />
                        ) : (
                          <Unlock className="w-3 h-3" />
                        )}
                        <span>{sp.isLockedOnChannel ? 'Cập nhật khóa' : 'Khóa giọng kênh'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Row Controls: Voice Preset + Rate + Pitch + Style Direction */}
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
                  <select
                    aria-label={`Giọng mẫu của ${sp.name}`}
                    data-testid={`phonic-cast-voice-${sp.id}`}
                    value={sp.voicePreset}
                    onChange={(e) =>
                      onUpdateSpeaker(sp.id, {
                        voicePreset: e.target.value as PhonicVoicePreset
                      })
                    }
                    className="w-[104px] px-2 py-1 min-h-[30px] rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#1C222D] text-xs font-medium text-slate-900 dark:text-slate-100 shrink-0"
                  >
                    {VALID_PHONIC_VOICES.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label={`Tốc độ đọc của ${sp.name}`}
                    data-testid={`phonic-cast-rate-${sp.id}`}
                    value={sp.rateDelta}
                    onChange={(e) =>
                      onUpdateSpeaker(sp.id, {
                        rateDelta: Number(e.target.value)
                      })
                    }
                    className="w-[118px] px-2 py-1 min-h-[30px] rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#1C222D] font-mono text-[11px] tabular-nums text-slate-800 dark:text-slate-200 shrink-0"
                    title="Tốc độ đọc cơ bản của nhân vật"
                  >
                    {rateOptions.map((r) => (
                      <option key={r} value={r}>
                        Tốc độ {formatSignedPercent(r)}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label={`Cao độ giọng của ${sp.name}`}
                    data-testid={`phonic-cast-pitch-${sp.id}`}
                    value={sp.pitchHz}
                    onChange={(e) =>
                      onUpdateSpeaker(sp.id, {
                        pitchHz: Number(e.target.value)
                      })
                    }
                    className="w-[122px] px-2 py-1 min-h-[30px] rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#1C222D] font-mono text-[11px] tabular-nums text-slate-800 dark:text-slate-200 shrink-0"
                    title="Cao độ giọng (áp dụng trực tiếp trên Edge Neural VI)"
                  >
                    {pitchOptions.map((p) => (
                      <option key={p} value={p}>
                        Cao độ {formatSignedHz(p)}
                      </option>
                    ))}
                  </select>

                  <input
                    type="text"
                    aria-label={`Phong cách giọng của ${sp.name}`}
                    data-testid={`phonic-cast-style-${sp.id}`}
                    value={sp.voiceStyleVi}
                    onChange={(e) => onUpdateSpeaker(sp.id, { voiceStyleVi: e.target.value })}
                    placeholder="Phong cách diễn xuất cố định..."
                    className="flex-1 min-w-0 w-full px-2.5 py-1 min-h-[30px] rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#1C222D] text-xs text-slate-800 dark:text-slate-200"
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 2. CUE SHEET FILTER & BATCH ACTION BAR */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            data-testid="phonic-filter-all"
            onClick={() => setSpeakerFilter('all')}
            className={`px-2.5 py-1 min-h-[30px] rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
              speakerFilter === 'all'
                ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                : 'border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1F2631]'
            }`}
          >
            Tất cả ({lineStats.total})
          </button>
          <button
            type="button"
            data-testid="phonic-filter-needs-render"
            onClick={() => setSpeakerFilter('needs_render')}
            className={`px-2.5 py-1 min-h-[30px] rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
              speakerFilter === 'needs_render'
                ? 'bg-amber-600 text-white'
                : 'border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1F2631]'
            }`}
          >
            Chưa thu / Cần tạo lại ({lineStats.needRenderCount})
          </button>
          {speakers
            .filter((sp) => (lineStats.activeSpeakerCounts.get(sp.id) || 0) > 0)
            .map((sp) => (
              <button
                key={sp.id}
                type="button"
                data-testid={`phonic-filter-${sp.id}`}
                onClick={() => setSpeakerFilter(sp.id)}
                className={`px-2.5 py-1 min-h-[30px] rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  speakerFilter === sp.id
                    ? 'bg-blue-600 text-white'
                    : 'border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1F2631]'
                }`}
              >
                {sp.name} ({lineStats.activeSpeakerCounts.get(sp.id) || 0})
              </button>
            ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="phonic-add-dialogue-line-btn"
            onClick={() => handleAddLine()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-50 dark:hover:bg-[#1F2631] text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Thêm câu thoại</span>
          </button>

          {batchProgress?.active ? (
            <button
              type="button"
              data-testid="phonic-stop-batch-btn"
              onClick={() => {
                batchAbortRef.current = true;
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <Square className="w-3.5 h-3.5" />
              <span>
                Dừng ({batchProgress.current}/{batchProgress.total})
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={lines.length === 0 || lineStats.needRenderCount === 0}
              data-testid="phonic-render-all-btn"
              onClick={() => void handleRenderAllPending()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>
                Tạo tất cả chưa thu / đã sửa ({lineStats.needRenderCount})
              </span>
            </button>
          )}

          <button
            type="button"
            disabled={isStitchingMaster || lineStats.renderedCount === 0 || Boolean(batchProgress?.active)}
            data-testid="phonic-stitch-master-btn"
            onClick={() => void handleStitchMasterAndCommit()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {isStitchingMaster ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Layers className="w-3.5 h-3.5" />
            )}
            <span>
              Ghép bản Master &amp; Nạp Kênh ({lineStats.renderedCount}/{lineStats.total})
            </span>
          </button>
        </div>
      </div>

      {batchProgress?.active && (
        <div
          role="status"
          className="rounded-lg border border-blue-200 dark:border-blue-500/35 bg-blue-50 dark:bg-blue-500/15 px-3 py-2 flex items-center justify-between gap-2 text-xs text-blue-900 dark:text-blue-200"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span className="font-mono tabular-nums shrink-0">
              {batchProgress.current}/{batchProgress.total}
            </span>
            <span className="truncate">Đang thu: {batchProgress.currentLabel}</span>
          </div>
        </div>
      )}

      {/* 3. PER-LINE DIALOGUE CUE LIST */}
      {lines.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 dark:border-[#394457] bg-slate-50/70 dark:bg-[#1C222D]/60 p-5 text-center space-y-2">
          <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
            Chưa có câu thoại nào được tách theo nhân vật.
          </p>
          <p className="text-[11px] text-slate-500 dark:text-[#8B98AB]">
            Bấm &ldquo;Đồng bộ từ 6b&rdquo; ở góc trên hoặc thêm từng câu thoại thủ công bên dưới.
          </p>
          <button
            type="button"
            onClick={() => handleAddLine()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Thêm câu thoại đầu tiên</span>
          </button>
        </div>
      ) : (
        <div
          data-testid="phonic-dialogue-list"
          className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] divide-y divide-slate-200 dark:divide-[#2A3240]"
        >
          {filteredLines.map((line) => {
            const globalIdx = lines.findIndex((l) => l.id === line.id);
            const sp = getSpeakerForLine(line.speakerId);
            const currentHash = lineHashes.get(line.id) || '';
            const stale = isDialogueLineStale(line, currentHash);
            const isRendering = line.renderState === 'rendering';
            const isPlayingThis = playingAudioKey === `line_${line.id}`;
            const lineFileName = buildDialogueLineFileName({
              day,
              sceneNumber: line.sceneNumber,
              lineIndex: globalIdx >= 0 ? globalIdx : 0,
              speaker: sp
            });

            let statusText = 'Chưa thu';
            let statusClass = 'text-slate-500 dark:text-[#8B98AB]';
            if (isRendering) {
              statusText = 'Đang thu...';
              statusClass = 'text-blue-700 dark:text-blue-300 font-semibold';
            } else if (line.renderState === 'error') {
              statusText = 'Lỗi thu âm';
              statusClass = 'text-rose-700 dark:text-rose-300 font-semibold';
            } else if (line.take && stale) {
              statusText = `Đã sửa · Cần tạo lại (bản cũ ${line.take.durationSec.toFixed(1)}s)`;
              statusClass = 'text-amber-700 dark:text-amber-300 font-semibold';
            } else if (line.take) {
              statusText = `Đã thu · ${line.take.durationSec.toFixed(1)}s`;
              statusClass = 'text-emerald-700 dark:text-emerald-300 font-semibold';
            }

            return (
              <div
                key={line.id}
                data-testid={`phonic-dialogue-row-${globalIdx + 1}`}
                className="p-3 space-y-2"
              >
                {/* Row Header */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-mono text-xs font-bold text-slate-500 dark:text-[#8B98AB] tabular-nums">
                      #{String(globalIdx + 1).padStart(2, '0')}
                    </span>

                    <select
                      aria-label={`Chọn cảnh cho câu ${globalIdx + 1}`}
                      data-testid={`phonic-line-scene-${globalIdx + 1}`}
                      value={line.sceneNumber ?? ''}
                      onChange={(e) =>
                        updateLine(line.id, {
                          sceneNumber: e.target.value ? Number(e.target.value) : null
                        })
                      }
                      className="px-2 py-1 min-h-[28px] rounded-md border border-slate-300 dark:border-[#394457] bg-slate-50 dark:bg-[#1C222D] text-[11px] font-semibold text-slate-800 dark:text-slate-200"
                    >
                      <option value="">Không gắn cảnh</option>
                      {SCENE_NUMBER_OPTIONS.map((num) => (
                        <option key={num} value={num}>
                          Cảnh {num}
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label={`Chọn nhân vật cho câu ${globalIdx + 1}`}
                      data-testid={`phonic-line-speaker-${globalIdx + 1}`}
                      value={line.speakerId}
                      onChange={(e) => updateLine(line.id, { speakerId: e.target.value })}
                      className="px-2 py-1 min-h-[28px] rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#1C222D] text-xs font-bold text-slate-900 dark:text-slate-100"
                    >
                      {speakers.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.code} · {s.name} ({s.voicePreset})
                        </option>
                      ))}
                    </select>

                    <span
                      data-testid={`phonic-line-status-${globalIdx + 1}`}
                      className={`text-[11px] font-mono tabular-nums ${statusClass}`}
                    >
                      {statusText}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={globalIdx <= 0}
                      aria-label={`Đưa câu ${globalIdx + 1} lên trên`}
                      onClick={() => handleMoveLine(line.id, -1)}
                      className="p-1 rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#252E3D] disabled:opacity-30"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={globalIdx >= lines.length - 1}
                      aria-label={`Đưa câu ${globalIdx + 1} xuống dưới`}
                      onClick={() => handleMoveLine(line.id, 1)}
                      className="p-1 rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#252E3D] disabled:opacity-30"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Chèn câu mới ngay sau câu ${globalIdx + 1}`}
                      onClick={() => handleAddLine(line.id)}
                      className="p-1 rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#252E3D]"
                      title="Chèn thêm câu ngay bên dưới"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                    {lines.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Xóa câu ${globalIdx + 1}`}
                        onClick={() => handleDeleteLine(line.id)}
                        className="p-1 rounded-md text-slate-400 dark:text-slate-500 hover:text-rose-600 dark:hover:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/15"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Spoken Dialogue Textarea */}
                <div className="space-y-1">
                  <textarea
                    rows={2}
                    aria-label={`Lời thoại câu ${globalIdx + 1}`}
                    data-testid={`phonic-line-text-${globalIdx + 1}`}
                    value={line.text}
                    onChange={(e) => updateLine(line.id, { text: e.target.value })}
                    placeholder={`Nhập lời thoại tiếng Việt của ${sp.name}...`}
                    className="w-full rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#1C222D] px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500/35"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <select
                        aria-label={`Cảm xúc nhanh cho câu ${globalIdx + 1}`}
                        value={
                          DIALOGUE_EMOTION_PRESETS.some((p) => p.style === line.styleOverride)
                            ? line.styleOverride
                            : '__custom__'
                        }
                        onChange={(e) => {
                          if (e.target.value !== '__custom__') {
                            updateLine(line.id, { styleOverride: e.target.value });
                          }
                        }}
                        className="px-2 py-1 min-h-[28px] rounded-md border border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] text-[11px] text-slate-700 dark:text-slate-300"
                      >
                        {DIALOGUE_EMOTION_PRESETS.map((preset) => (
                          <option key={preset.label} value={preset.style}>
                            {preset.label}
                          </option>
                        ))}
                        {!DIALOGUE_EMOTION_PRESETS.some((p) => p.style === line.styleOverride) && (
                          <option value="__custom__">Tùy chỉnh riêng</option>
                        )}
                      </select>

                      <input
                        type="text"
                        aria-label={`Ghi chú cảm xúc riêng cho câu ${globalIdx + 1}`}
                        value={line.styleOverride}
                        onChange={(e) => updateLine(line.id, { styleOverride: e.target.value })}
                        placeholder="Ghi chú diễn xuất riêng (để trống = dùng mặc định nhân vật)"
                        className="w-48 sm:w-64 px-2 py-1 min-h-[28px] rounded-md border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#1C222D] text-[11px] text-slate-700 dark:text-slate-300"
                      />

                      <select
                        aria-label={`Chỉnh tốc độ riêng câu ${globalIdx + 1}`}
                        data-testid={`phonic-line-rate-${globalIdx + 1}`}
                        value={line.rateOffsetOverride}
                        onChange={(e) =>
                          updateLine(line.id, { rateOffsetOverride: Number(e.target.value) })
                        }
                        className="px-1.5 py-1 min-h-[28px] rounded-md border border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] font-mono text-[11px] tabular-nums text-slate-700 dark:text-slate-300"
                      >
                        {LINE_RATE_OFFSET_OPTIONS.map((r) => (
                          <option key={r} value={r}>
                            Nhịp {formatSignedPercent(r)}
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label={`Khoảng nghỉ sau câu ${globalIdx + 1}`}
                        data-testid={`phonic-line-pause-${globalIdx + 1}`}
                        value={line.pauseAfterMs}
                        onChange={(e) =>
                          updateLine(line.id, { pauseAfterMs: Number(e.target.value) })
                        }
                        className="px-1.5 py-1 min-h-[28px] rounded-md border border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] font-mono text-[11px] tabular-nums text-slate-700 dark:text-slate-300"
                      >
                        {PAUSE_MS_OPTIONS.map((ms) => (
                          <option key={ms} value={ms}>
                            Nghỉ sau {ms}ms
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center gap-1">
                      {PHONIC_VOCAL_CUES.slice(0, 3).map((cue) => (
                        <button
                          key={cue.token}
                          type="button"
                          title={cue.description}
                          onClick={() =>
                            updateLine(line.id, {
                              text: `${line.text} ${cue.token}`.trim()
                            })
                          }
                          className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] hover:bg-slate-100 dark:hover:bg-[#252E3D] font-mono text-[10px] text-slate-600 dark:text-slate-300"
                        >
                          {cue.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Inline Error */}
                {line.errorMessage && (
                  <div
                    role="alert"
                    className="rounded-md border border-rose-200 dark:border-rose-500/35 bg-rose-50 dark:bg-rose-500/15 px-2.5 py-1.5 text-[11px] text-rose-900 dark:text-rose-200 flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <AlertCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                      <span className="truncate">{line.errorMessage}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void renderSingleLine(line.id)}
                      className="font-semibold underline shrink-0"
                    >
                      Thử lại
                    </button>
                  </div>
                )}

                {/* Per-Line Action Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isRendering || Boolean(batchProgress?.active)}
                      data-testid={`phonic-line-render-${globalIdx + 1}`}
                      onClick={() => void renderSingleLine(line.id)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 min-h-[30px] rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 ${
                        !line.take || stale || line.renderState === 'error'
                          ? 'bg-blue-600 hover:bg-blue-700 text-white'
                          : 'border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#1C222D] hover:bg-slate-50 dark:hover:bg-[#252E3D] text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {isRendering ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : line.take ? (
                        <RefreshCw className="w-3 h-3" />
                      ) : (
                        <Wand2 className="w-3 h-3" />
                      )}
                      <span>
                        {isRendering
                          ? 'Đang thu...'
                          : line.take
                            ? stale
                              ? 'Tạo lại (đã sửa)'
                              : 'Tạo lại câu này'
                            : 'Tạo câu này'}
                      </span>
                    </button>

                    {line.take && (
                      <>
                        <button
                          type="button"
                          data-testid={`phonic-line-play-${globalIdx + 1}`}
                          onClick={() => void togglePlayInlineUrl(`line_${line.id}`, line.take!.audioUrl)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[30px] rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#1C222D] hover:bg-slate-50 dark:hover:bg-[#252E3D] text-[11px] font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                        >
                          {isPlayingThis ? (
                            <Pause className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                          ) : (
                            <Play className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                          )}
                          <span>{isPlayingThis ? 'Tạm dừng' : 'Nghe thử'}</span>
                        </button>

                        <a
                          href={line.take.audioUrl}
                          download={lineFileName}
                          data-testid={`phonic-line-download-${globalIdx + 1}`}
                          className="inline-flex items-center gap-1 px-2 py-1 min-h-[30px] rounded-md border border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] hover:bg-slate-100 dark:hover:bg-[#252E3D] text-[11px] font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0"
                        >
                          <Download className="w-3 h-3" />
                          <span>Tải .WAV</span>
                        </a>
                      </>
                    )}
                  </div>

                  {line.take && (
                    <span className="font-mono text-[11px] text-slate-500 dark:text-[#8B98AB] tabular-nums truncate">
                      {lineFileName} · {(line.take.sizeBytes / 1024).toFixed(0)} KB
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 4. MASTER STITCHED VOICEOVER + ZIP PACK + EXACT MILLISECOND SRT */}
      <div
        data-testid="phonic-master-srt-panel"
        className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#1C222D]/70 p-3 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold text-slate-900 dark:text-slate-100">
                Bản ghép Master Voiceover, Gói ZIP &amp; Phụ đề .SRT chuẩn khớp
              </span>
              {masterResult && !isMasterOutdated && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Đã nạp sang Video Editor &amp; Drive
                </span>
              )}
              {isMasterOutdated && (
                <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                  Có câu mới chỉnh sửa — hãy bấm Ghép lại bản Master
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-[#8B98AB] tabular-nums">
              {masterResult
                ? `${masterResult.lineCount} câu thoại · Tổng ${masterResult.totalDurationSec.toFixed(1)}s · ${(masterResult.sizeBytes / 1024).toFixed(0)} KB · 24kHz WAV`
                : `Đã thu ${lineStats.renderedCount}/${lineStats.total} câu (ước tổng ${lineStats.totalRenderedSec.toFixed(1)}s). Bấm "Ghép bản Master & Nạp Kênh" để tạo file WAV hoàn chỉnh + phụ đề SRT.`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {lineStats.renderedCount > 0 && (
              <button
                type="button"
                data-testid="phonic-download-zip-btn"
                onClick={handleDownloadZipPack}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-50 dark:hover:bg-[#1F2631] text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>Tải gói ZIP trọn bộ</span>
              </button>
            )}
          </div>
        </div>

        {masterError && (
          <div
            role="alert"
            className="rounded-md border border-rose-200 dark:border-rose-500/35 bg-rose-50 dark:bg-rose-500/15 px-3 py-2 text-xs text-rose-900 dark:text-rose-200 flex items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              <span>{masterError}</span>
            </div>
            <button
              type="button"
              onClick={() => setMasterError(null)}
              className="font-semibold underline shrink-0"
            >
              Đóng
            </button>
          </div>
        )}

        {masterResult && (
          <div className="space-y-3">
            <audio
              ref={masterAudioRef}
              preload="metadata"
              src={masterResult.audioUrl}
              onTimeUpdate={(e) => setMasterCurrentTime(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => {
                if (Number.isFinite(e.currentTarget.duration)) {
                  setMasterDuration(e.currentTarget.duration);
                }
              }}
              onEnded={() => setIsMasterPlaying(false)}
              onPause={() => setIsMasterPlaying(false)}
              onPlay={() => setIsMasterPlaying(true)}
            />

            <div className="rounded-md border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] p-2.5 space-y-2">
              <canvas
                ref={masterCanvasRef}
                data-testid="phonic-dialogue-master-waveform"
                onClick={handleMasterSeek}
                className="w-full h-[52px] block cursor-pointer"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="phonic-dialogue-master-play-btn"
                    onClick={() => void toggleMasterPlay()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[32px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                  >
                    {isMasterPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    <span>{isMasterPlaying ? 'Tạm dừng Master' : 'Nghe bản Master'}</span>
                  </button>
                  <span className="font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                    {formatTimeClock(masterCurrentTime)} /{' '}
                    {formatTimeClock(masterDuration || masterResult.totalDurationSec)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <a
                    href={masterResult.audioUrl}
                    download={`voiceover_day_${day}_phonic_master.wav`}
                    data-testid="phonic-download-master-wav-btn"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[32px] rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#1C222D] hover:bg-slate-50 dark:hover:bg-[#252E3D] text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Tải Master .WAV</span>
                  </a>
                  <button
                    type="button"
                    data-testid="phonic-repush-master-srt-btn"
                    onClick={() =>
                      void onCommitMasterAndSrt({
                        master: masterResult,
                        includeSpeakerInSrt
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[32px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Nạp Master + SRT vào Kênh</span>
                  </button>
                </div>
              </div>

              {/* Compact Timeline Legend */}
              <div className="pt-1.5 border-t border-slate-100 dark:border-[#212836] flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
                {masterResult.timelineEntries.map((entry) => (
                  <span key={entry.lineId}>
                    #{entry.index} {entry.speakerName} {entry.startSec.toFixed(1)}s–{entry.endSec.toFixed(1)}s
                  </span>
                ))}
              </div>
            </div>

            {/* Exact SRT Subtitle Panel */}
            <div
              data-testid="phonic-srt-preview-section"
              className="rounded-md border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] p-2.5 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <FileText className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span className="font-bold text-slate-900 dark:text-slate-100">
                    Phụ đề .SRT khớp từng mili-giây ({masterResult.timelineEntries.length} dòng)
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer ml-1">
                    <input
                      type="checkbox"
                      data-testid="phonic-srt-speaker-toggle"
                      checked={includeSpeakerInSrt}
                      onChange={(e) => updateMasterState({ includeSpeakerInSrt: e.target.checked })}
                    />
                    <span>Hiện tên nhân vật đầu dòng</span>
                  </label>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="phonic-copy-srt-btn"
                    onClick={() => void handleCopySrt()}
                    className="inline-flex items-center gap-1 px-2 py-1 min-h-[28px] rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#1C222D] hover:bg-slate-50 dark:hover:bg-[#252E3D] text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
                  >
                    {copiedSrt ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedSrt ? 'Đã sao chép' : 'Sao chép SRT'}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="phonic-download-srt-btn"
                    onClick={handleDownloadSrt}
                    className="inline-flex items-center gap-1 px-2 py-1 min-h-[28px] rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#1C222D] hover:bg-slate-50 dark:hover:bg-[#252E3D] text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3 h-3" />
                    <span>Tải .SRT</span>
                  </button>
                </div>
              </div>

              <pre
                data-testid="phonic-srt-preview-text"
                className="max-h-40 overflow-y-auto rounded border border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] p-2 font-mono text-[11px] leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap tabular-nums"
              >
                {activeSrtText}
              </pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
