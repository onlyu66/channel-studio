import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Code2,
  Download,
  Loader2,
  Music2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Users,
  Volume2,
  Wand2
} from 'lucide-react';
import {
  AgentOutput,
  CalendarItem,
  Channel,
  ChannelCharacter,
  DiscoveredGeminiModel,
  DriveMediaAsset,
  GeminiModelsDiscoveryResponse
} from '../types/domain';
import {
  buildChannelVoiceCast,
  composeConsistentVoiceStylePrompt,
  computeCharacterVoiceSeed,
  DialogueLineItem,
  DialogueLineTake,
  extractDialogueLinesFromOutputs,
  extractMonoPcmFromWavBytes,
  PhonicSpeakerProfile,
  StitchedDialogueMaster
} from '../utils/phonicDialogueStudio';
import {
  buildLineBlobKey,
  buildMasterBlobKey,
  buildPhonicSessionKey,
  isRealAgentVersionUpgrade,
  loadPhonicSession,
  mergeDialogueLinesPreservingTakes,
  PhonicSessionSnapshotInput,
  savePhonicSession,
  saveSinglePhonicAudioBlob
} from '../services/phonicSessionStore';
import { loadLocalBlobForAsset } from '../services/driveUploadQueue';
import {
  PhonicDialogueCueSheet,
  SynthesizedLineAudioResult
} from './PhonicDialogueCueSheet';
import {
  analyzeScript,
  BGM_GROOVE_OPTIONS,
  BgmGrooveSelection,
  BgmScriptPayload,
  buildPhonicPayloadsFromChannelOutputs,
  decodeAndStitchMp3SegmentsToWav,
  DEFAULT_DUAL_SPEAKER_CONFIG,
  deriveBgmSynthProfile,
  DualSpeakerConfig,
  EdgeTtsResponseBody,
  formatTimeClock,
  parseBgmJsonPayload,
  parseTtsJsonPayload,
  PHONIC_STYLE_QUICK_PROMPTS,
  PHONIC_VOCAL_CUES,
  PHONIC_VOICE_CAST,
  PhonicAudioTake,
  PhonicBgmEngine,
  PhonicTtsMode,
  PhonicVoiceEngine,
  PhonicVoicePreset,
  serializeBgmJsonPayload,
  serializeTtsJsonPayload,
  synthesizeBgmTrackWav,
  TtsScriptPayload,
  VALID_PHONIC_VOICES
} from '../utils/phonicStudioEngine';
import { fetchWithFirebaseAuth } from '../firebase';
import {
  DEFAULT_MUSIC_MODEL,
  DEFAULT_TTS_MODEL,
  MODEL_TTS_LITE,
  MODEL_TTS_PRO
} from '../config/models.config';
import { readResponseJsonSafe } from '../utils/safeHttpJson';

export interface PhonicStudioPanelProps {
  channel: Channel;
  item: CalendarItem;
  videoOutput: AgentOutput | null;
  scriptOutput: AgentOutput | null;
  imageOutput?: AgentOutput | null;
  channelCharacters?: ChannelCharacter[];
  onSaveCharacter?: (character: ChannelCharacter) => Promise<void>;
  assets: DriveMediaAsset[];
  allowVideoRender: boolean;
  allowGeminiVoiceApi: boolean;
  allowLyriaMusicApi: boolean;
  onRegisterAssetWithBlob: (params: {
    slotKey: string;
    sceneNumber: number | null;
    kind: DriveMediaAsset['kind'];
    source: DriveMediaAsset['source'];
    fileName: string;
    mimeType: string;
    blob: Blob;
    durationSec?: number;
    promptUsed?: string;
    modelUsed?: string;
    estimatedCostUsd?: number;
  }) => Promise<DriveMediaAsset>;
  onLedgerSpendUpdate?: (spentUsd: number) => void;
  onStatusBanner: (banner: { type: 'success' | 'error' | 'info'; text: string } | null) => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5];

interface MiniWaveformPlayerProps {
  title: string;
  subtitle: string;
  accent: 'indigo' | 'emerald';
  take: PhonicAudioTake | null;
  isGenerating: boolean;
  generateLabel: string;
  downloadFileName: string;
  errorMessage: string | null;
  onDismissError: () => void;
  onGenerate: () => void;
  testIdPrefix: string;
}

const MiniWaveformPlayer: React.FC<MiniWaveformPlayerProps> = ({
  title,
  subtitle,
  accent,
  take,
  isGenerating,
  generateLabel,
  downloadFileName,
  errorMessage,
  onDismissError,
  onGenerate,
  testIdPrefix
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(take?.durationSec || 0);
  const [playbackRate, setPlaybackRate] = useState(1);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(take?.durationSec || 0);
  }, [take?.id, take?.durationSec]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, take?.id]);

  // Vẽ waveform định hướng phát âm thanh trên Canvas (kể cả ngay sau khi isGenerating kết thúc)
  useEffect(() => {
    if (isGenerating) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(200, Math.floor(rect.width || 480));
    const height = 56;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const bars = Math.max(48, Math.floor(width / 5));
    const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;
    const playedColor = accent === 'emerald' ? '#059669' : '#4f46e5';
    const readyUnplayedColor = accent === 'emerald' ? '#6ee7b7' : '#a5b4fc';
    const emptyPlaceholderColor = '#cbd5e1';

    let seed = take ? take.id.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 17) : 42;
    for (let i = 0; i < bars; i++) {
      seed = (seed * 16807) % 2147483647;
      const ratio = i / bars;
      const amp = take
        ? 0.24 + ((seed % 1000) / 1000) * 0.7
        : 0.14 + Math.abs(Math.sin(i * 0.35)) * 0.2;
      const barH = Math.max(4, amp * (height - 10));
      const x = i * (width / bars);
      const y = (height - barH) / 2;
      if (!take) {
        ctx.fillStyle = emptyPlaceholderColor;
      } else {
        ctx.fillStyle = ratio <= progress && currentTime > 0 ? playedColor : readyUnplayedColor;
      }
      ctx.fillRect(x, y, Math.max(2, width / bars - 2), barH);
    }
  }, [accent, currentTime, duration, isGenerating, take]);

  const handleTogglePlay = async () => {
    const audio = audioRef.current;
    if (!audio || !take) return;
    if (audio.paused) {
      try {
        await audio.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    } else {
      audio.pause();
      setIsPlaying(false);
    }
  };

  const handleSeek = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const audio = audioRef.current;
    const canvas = canvasRef.current;
    if (!audio || !canvas || !take || duration <= 0) return;
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const nextTime = ratio * duration;
    audio.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  const primaryBtnClass =
    accent === 'emerald'
      ? 'bg-emerald-600 hover:bg-emerald-700'
      : 'bg-blue-600 hover:bg-blue-700';

  return (
    <div className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#1C222D]/70 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-bold text-slate-900 dark:text-slate-100">{title}</span>
        <span className="text-slate-500 dark:text-[#8B98AB] tabular-nums">
          {take
            ? `${take.engineLabel} · ${take.voiceLabel} · ${(take.sizeBytes / 1024).toFixed(0)} KB`
            : subtitle}
        </span>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-md border border-rose-200 dark:border-rose-500/35 bg-rose-50 dark:bg-rose-500/15 px-3 py-2 text-xs text-rose-900 dark:text-rose-200 flex items-start justify-between gap-2"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <span className="break-words">{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={onDismissError}
            className="text-rose-700 dark:text-rose-300 font-semibold underline shrink-0"
          >
            Đóng
          </button>
        </div>
      )}

      {take && (
        <audio
          ref={audioRef}
          preload="metadata"
          src={take.audioUrl}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => {
            if (Number.isFinite(e.currentTarget.duration)) {
              setDuration(e.currentTarget.duration);
            }
          }}
          onEnded={() => setIsPlaying(false)}
          onPause={() => setIsPlaying(false)}
          onPlay={() => setIsPlaying(true)}
        />
      )}

      <div className="relative rounded-md border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] px-3 py-2">
        {isGenerating ? (
          <div className="h-14 flex items-center justify-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
            <Loader2 className="w-4 h-4 animate-spin text-indigo-600 dark:text-indigo-400" />
            <span>Đang tổng hợp tệp âm thanh 24kHz WAV...</span>
          </div>
        ) : (
          <>
            <canvas
              ref={canvasRef}
              data-testid={`${testIdPrefix}-waveform`}
              onClick={handleSeek}
              className={`w-full h-14 block ${take ? 'cursor-pointer' : 'cursor-default'}`}
            />
            {!take && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <span className="text-[11px] font-medium text-slate-500 dark:text-[#8B98AB] bg-white/90 dark:bg-[#161B22]/90 px-2.5 py-0.5 rounded border border-slate-200 dark:border-[#2A3240]">
                  Bấm nút tạo bên dưới để tổng hợp và tự nạp vào Kênh
                </span>
              </div>
            )}
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {take && (
            <>
              <button
                type="button"
                data-testid={`${testIdPrefix}-play-btn`}
                onClick={() => void handleTogglePlay()}
                className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[34px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-2xs transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35"
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>{isPlaying ? 'Tạm dừng' : 'Nghe thử'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (audioRef.current) {
                    const next = Math.max(0, audioRef.current.currentTime - 5);
                    audioRef.current.currentTime = next;
                    setCurrentTime(next);
                  }
                }}
                className="inline-flex items-center gap-1 px-2 py-1.5 min-h-[34px] rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                <span>-5s</span>
              </button>
            </>
          )}

          <button
            type="button"
            disabled={isGenerating}
            data-testid={`${testIdPrefix}-generate-btn`}
            onClick={onGenerate}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[40px] sm:min-h-[34px] rounded-lg text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap shrink-0 ${primaryBtnClass}`}
          >
            {isGenerating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Wand2 className="w-3.5 h-3.5" />
            )}
            <span>{take ? `Tạo lại · ${generateLabel}` : generateLabel}</span>
          </button>

          <span className="font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums ml-1">
            {formatTimeClock(currentTime)} / {formatTimeClock(duration)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-md border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] p-0.5">
            {SPEED_OPTIONS.map((rate) => (
              <button
                key={rate}
                type="button"
                onClick={() => setPlaybackRate(rate)}
                className={`px-1.5 py-0.5 rounded font-mono text-[11px] tabular-nums whitespace-nowrap shrink-0 transition-colors ${
                  playbackRate === rate
                    ? 'bg-blue-600 text-white font-semibold shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                }`}
              >
                {rate}x
              </button>
            ))}
          </div>

          {take && (
            <a
              href={take.audioUrl}
              download={downloadFileName}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{downloadFileName.toLowerCase().endsWith('.mp3') ? 'Tải .MP3' : 'Tải .WAV'}</span>
            </a>
          )}
        </div>
      </div>
    </div>
  );
};

export const PhonicStudioPanel: React.FC<PhonicStudioPanelProps> = ({
  channel,
  item,
  videoOutput,
  scriptOutput,
  imageOutput = null,
  channelCharacters = [],
  onSaveCharacter,
  assets,
  allowGeminiVoiceApi,
  allowLyriaMusicApi,
  onRegisterAssetWithBlob,
  onLedgerSpendUpdate,
  onStatusBanner
}) => {
  const autoSynced = useMemo(
    () => buildPhonicPayloadsFromChannelOutputs(videoOutput, scriptOutput),
    [videoOutput, scriptOutput]
  );

  const channelCastBase = useMemo(
    () =>
      buildChannelVoiceCast(channelCharacters, {
        channelId: channel.id,
        voicePreset: autoSynced.voicePayload.voice_preset,
        style: autoSynced.voicePayload.speaking_style_prompt
      }),
    [
      channel.id,
      channelCharacters,
      autoSynced.voicePayload.voice_preset,
      autoSynced.voicePayload.speaking_style_prompt
    ]
  );

  const autoExtractedDialogue = useMemo(
    () =>
      extractDialogueLinesFromOutputs({
        videoOutput,
        scriptOutput,
        imageOutput,
        cast: channelCastBase
      }),
    [videoOutput, scriptOutput, imageOutput, channelCastBase]
  );

  const [voiceEngine, setVoiceEngine] = useState<PhonicVoiceEngine>('edge-free');
  const [bgmEngine, setBgmEngine] = useState<PhonicBgmEngine>('browser-synth');
  const [ttsMode, setTtsMode] = useState<PhonicTtsMode>(() =>
    channelCharacters.length > 0 || autoExtractedDialogue.lines.length > 0 ? 'dialogue' : 'single'
  );
  const [showJsonEditor, setShowJsonEditor] = useState(false);

  const [speakers, setSpeakers] = useState<PhonicSpeakerProfile[]>(channelCastBase);
  const [dialogueLines, setDialogueLines] = useState<DialogueLineItem[]>(
    autoExtractedDialogue.lines
  );
  const [dialogueSourceLabel, setDialogueSourceLabel] = useState<string>(
    autoExtractedDialogue.sourceLabel
  );

  const [voicePayload, setVoicePayload] = useState<TtsScriptPayload>(autoSynced.voicePayload);
  const [bgmPayload, setBgmPayload] = useState<BgmScriptPayload>(autoSynced.bgmPayload);
  const [dualConfig, setDualConfig] = useState<DualSpeakerConfig>(DEFAULT_DUAL_SPEAKER_CONFIG);
  const [rawVoiceJson, setRawVoiceJson] = useState<string>(
    serializeTtsJsonPayload(autoSynced.voicePayload)
  );
  const [rawBgmJson, setRawBgmJson] = useState<string>(
    serializeBgmJsonPayload(autoSynced.bgmPayload)
  );
  const [voiceJsonError, setVoiceJsonError] = useState<string | null>(null);
  const [bgmJsonError, setBgmJsonError] = useState<string | null>(null);
  const [applyDuckingToBgm, setApplyDuckingToBgm] = useState<boolean>(false);

  const [isGeneratingVoice, setIsGeneratingVoice] = useState(false);
  const [isGeneratingBgm, setIsGeneratingBgm] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [bgmError, setBgmError] = useState<string | null>(null);

  const [takes, setTakes] = useState<PhonicAudioTake[]>([]);
  const [activeVoiceTakeId, setActiveVoiceTakeId] = useState<string | null>(null);
  const [activeBgmTakeId, setActiveBgmTakeId] = useState<string | null>(null);
  const [dialogueMasterResult, setDialogueMasterResult] = useState<StitchedDialogueMaster | null>(
    null
  );
  const [dialogueMasterSnapshotKey, setDialogueMasterSnapshotKey] = useState<string>('');
  const [includeSpeakerInSrt, setIncludeSpeakerInSrt] = useState<boolean>(true);
  const [hydratedSessionVersion, setHydratedSessionVersion] = useState<number>(0);
  const [immediatePersistTick, setImmediatePersistTick] = useState<number>(0);

  const [discoveredTtsModels, setDiscoveredTtsModels] = useState<DiscoveredGeminiModel[]>([]);
  const [discoveredMusicModels, setDiscoveredMusicModels] = useState<DiscoveredGeminiModel[]>([]);
  const [serverTtsModel, setServerTtsModel] = useState<string>(DEFAULT_TTS_MODEL);
  const [serverMusicModel, setServerMusicModel] = useState<string>(DEFAULT_MUSIC_MODEL);
  const [selectedTtsModel, setSelectedTtsModel] = useState<string>('');
  const [selectedMusicModel, setSelectedMusicModel] = useState<string>('');
  const [selectedBgmGroove, setSelectedBgmGroove] = useState<BgmGrooveSelection>('auto');
  const bgmVariationCounterRef = useRef<number>(0);

  const createdBlobUrlsRef = useRef<Set<string>>(new Set());
  const currentSessionKey = useMemo(
    () => buildPhonicSessionKey(channel.id, item.id),
    [channel.id, item.id]
  );
  const hydratedSessionKeyRef = useRef<string | null>(null);
  const latestSnapshotRef = useRef<PhonicSessionSnapshotInput | null>(null);
  const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastImmediateTickRef = useRef<number>(0);
  const lastDiscreteControlsSigRef = useRef<string | null>(null);
  const latestAutoSyncedRef = useRef(autoSynced);
  latestAutoSyncedRef.current = autoSynced;
  const latestAutoExtractedRef = useRef(autoExtractedDialogue);
  latestAutoExtractedRef.current = autoExtractedDialogue;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchWithFirebaseAuth('/api/gemini/models', { method: 'GET' });
        if (!res.ok) return;
        const body = (await res.json().catch(() => null)) as GeminiModelsDiscoveryResponse | null;
        if (cancelled || !body?.ok) return;
        const ttsList = (body.models || []).filter((m) => Boolean(m.isTtsModel) && !m.deprecated);
        const musicList = (body.models || []).filter((m) => Boolean(m.isMusicModel) && !m.deprecated);
        setDiscoveredTtsModels(ttsList);
        setDiscoveredMusicModels(musicList);
        if (body.currentConfig?.modelTts) {
          setServerTtsModel(body.currentConfig.modelTts);
        }
        if (body.currentConfig?.modelMusic) {
          setServerMusicModel(body.currentConfig.modelMusic);
        }
      } catch {
        // Bỏ qua lỗi mạng nền; vẫn dùng cấu hình mặc định của server
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const ttsModelOptions = useMemo(() => {
    const discoveredIds = new Set(discoveredTtsModels.map((m) => m.id));
    const opts: Array<{ id: string; label: string }> = discoveredTtsModels.map((m) => ({
      id: m.id,
      label: `${m.id} (${m.displayName} · Khả dụng trên key)`
    }));
    const standardCatalog = [
      { id: MODEL_TTS_PRO, label: `${MODEL_TTS_PRO} (Gemini 3.8 Flash TTS · Đối thoại & cảm xúc)` },
      { id: MODEL_TTS_LITE, label: `${MODEL_TTS_LITE} (Gemini 3.8 Flash-Lite TTS · Tốc độ & tiết kiệm)` }
    ];
    for (const itemOpt of standardCatalog) {
      if (!discoveredIds.has(itemOpt.id)) {
        opts.push({
          id: itemOpt.id,
          label: `${itemOpt.label} · Chưa thấy trên key`
        });
      }
    }
    return opts;
  }, [discoveredTtsModels]);

  const musicModelOptions = useMemo(() => {
    const discoveredIds = new Set(discoveredMusicModels.map((m) => m.id));
    const opts: Array<{ id: string; label: string }> = discoveredMusicModels.map((m) => ({
      id: m.id,
      label: `${m.id} (${m.displayName} · Khả dụng trên key)`
    }));
    const standardCatalog = [
      { id: 'lyria-3-clip-preview', label: 'lyria-3-clip-preview (Lyria 3 Clip · 30 giây)' },
      { id: 'lyria-3-pro-preview', label: 'lyria-3-pro-preview (Lyria 3 Pro · Bản đầy đủ)' }
    ];
    for (const itemOpt of standardCatalog) {
      if (!discoveredIds.has(itemOpt.id)) {
        opts.push({
          id: itemOpt.id,
          label: `${itemOpt.label} · Chưa thấy trên key`
        });
      }
    }
    return opts;
  }, [discoveredMusicModels]);

  const activeTtsModelLabel = selectedTtsModel || serverTtsModel;
  const activeMusicModelLabel = selectedMusicModel || serverMusicModel;

  useEffect(() => {
    const urls = createdBlobUrlsRef.current;
    return () => {
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  const prevSpeakersRef = useRef<PhonicSpeakerProfile[]>(channelCastBase);

  // Đồng bộ danh sách nhân vật kênh vào Dàn giọng (ưu tiên khớp theo characterId để đổi mã/tên/vai trò không bị mất giọng & liên kết câu thoại)
  useEffect(() => {
    const prevList = prevSpeakersRef.current;
    const prevById = new Map<string, PhonicSpeakerProfile>();
    const prevByCharId = new Map<string, PhonicSpeakerProfile>();
    prevList.forEach((p) => {
      prevById.set(p.id, p);
      if (p.characterId) prevByCharId.set(p.characterId, p);
    });

    const codeRemap = new Map<string, string>();
    const nextSpeakers = channelCastBase.map((base) => {
      const existing =
        (base.characterId ? prevByCharId.get(base.characterId) : undefined) ||
        prevById.get(base.id);
      if (!existing) return base;
      if (existing.id !== base.id) {
        codeRemap.set(existing.id, base.id);
      }
      if (base.isLockedOnChannel) return base;
      return {
        ...base,
        voicePreset: existing.voicePreset,
        voiceStyleVi: existing.voiceStyleVi,
        rateDelta: existing.rateDelta,
        pitchHz: existing.pitchHz,
        voiceSeed: existing.voiceSeed
      };
    });

    prevSpeakersRef.current = nextSpeakers;
    setSpeakers(nextSpeakers);

    if (codeRemap.size > 0) {
      setDialogueLines((prev) =>
        prev.map((line) => {
          const remapped = codeRemap.get(line.speakerId);
          return remapped ? { ...line, speakerId: remapped } : line;
        })
      );
    }
  }, [channelCastBase]);

  const phonicSourceSyncKey = [
    item.id,
    scriptOutput?.id || 'none',
    scriptOutput?.version ?? 0,
    videoOutput?.id || 'none',
    videoOutput?.version ?? 0,
    imageOutput?.id || 'none',
    imageOutput?.version ?? 0
  ].join('|');
  const prevPhonicSourceSyncKeyRef = useRef<string>(phonicSourceSyncKey);
  const latestSourceSyncKeyRef = useRef<string>(phonicSourceSyncKey);
  latestSourceSyncKeyRef.current = phonicSourceSyncKey;

  // Khôi phục toàn bộ phiên Phonic Studio (câu thoại đã thu, bản Master + SRT, giọng đơn/đôi, nhạc nền)
  // từ IndexedDB / RAM cache ngay khi mở lại tab hoặc tải lại ứng dụng (F5).
  useEffect(() => {
    let cancelled = false;
    if (persistTimerRef.current) {
      clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
      if (latestSnapshotRef.current) {
        void savePhonicSession(latestSnapshotRef.current);
      }
    }
    hydratedSessionKeyRef.current = null;

    (async () => {
      const restored = await loadPhonicSession(channel.id, item.id);
      if (cancelled) return;

      const freshAutoSynced = latestAutoSyncedRef.current;
      const freshAutoDialogue = latestAutoExtractedRef.current;
      const currentSyncKey = latestSourceSyncKeyRef.current;

      if (restored) {
        restored.createdUrls.forEach((u) => createdBlobUrlsRef.current.add(u));
        setTtsMode(restored.ttsMode);
        setVoiceEngine(restored.voiceEngine);
        setBgmEngine(restored.bgmEngine);
        setSelectedTtsModel(restored.selectedTtsModel);
        setSelectedMusicModel(restored.selectedMusicModel);
        setSelectedBgmGroove(restored.selectedBgmGroove);

        if (restored.dialogueLines.length > 0) {
          setDialogueLines(restored.dialogueLines);
          setDialogueSourceLabel(
            restored.dialogueSourceLabel || freshAutoDialogue.sourceLabel
          );
        } else {
          setDialogueLines(freshAutoDialogue.lines);
          setDialogueSourceLabel(freshAutoDialogue.sourceLabel);
        }

        setDialogueMasterResult(restored.masterResult);
        setDialogueMasterSnapshotKey(restored.masterSnapshotKey);
        setIncludeSpeakerInSrt(restored.includeSpeakerInSrt);
        setApplyDuckingToBgm(restored.applyDuckingToBgm);
        setShowJsonEditor(restored.showJsonEditor);
        setTakes(restored.takes);
        setActiveVoiceTakeId(restored.activeVoiceTakeId);
        setActiveBgmTakeId(restored.activeBgmTakeId);

        if (restored.voicePayload && restored.voicePayload.clean_text_vi !== undefined) {
          setVoicePayload(restored.voicePayload);
          setRawVoiceJson(serializeTtsJsonPayload(restored.voicePayload));
        } else {
          setVoicePayload(freshAutoSynced.voicePayload);
          setRawVoiceJson(serializeTtsJsonPayload(freshAutoSynced.voicePayload));
        }
        if (restored.bgmPayload && restored.bgmPayload.lyria_prompt_en !== undefined) {
          setBgmPayload(restored.bgmPayload);
          setRawBgmJson(serializeBgmJsonPayload(restored.bgmPayload));
        } else {
          setBgmPayload(freshAutoSynced.bgmPayload);
          setRawBgmJson(serializeBgmJsonPayload(freshAutoSynced.bgmPayload));
        }
        if (restored.dualConfig) {
          setDualConfig(restored.dualConfig);
        }

        prevPhonicSourceSyncKeyRef.current = restored.sourceSyncKey || currentSyncKey;
      } else {
        setVoicePayload(freshAutoSynced.voicePayload);
        setBgmPayload(freshAutoSynced.bgmPayload);
        setRawVoiceJson(serializeTtsJsonPayload(freshAutoSynced.voicePayload));
        setRawBgmJson(serializeBgmJsonPayload(freshAutoSynced.bgmPayload));
        setDialogueLines(freshAutoDialogue.lines);
        setDialogueSourceLabel(freshAutoDialogue.sourceLabel);
        setDialogueMasterResult(null);
        setDialogueMasterSnapshotKey('');
        setIncludeSpeakerInSrt(true);
        setApplyDuckingToBgm(false);
        setShowJsonEditor(false);
        setTakes([]);
        setActiveVoiceTakeId(null);
        setActiveBgmTakeId(null);
        prevPhonicSourceSyncKeyRef.current = currentSyncKey;
      }

      setVoiceJsonError(null);
      setBgmJsonError(null);
      setVoiceError(null);
      setBgmError(null);
      hydratedSessionKeyRef.current = currentSessionKey;
      setHydratedSessionVersion((v) => v + 1);
    })();

    return () => {
      cancelled = true;
    };
  }, [channel.id, item.id, currentSessionKey]);

  // Chỉ cập nhật lại lời thoại khi Agent 4/6a/6b thực sự có phiên bản mới trong phiên làm việc
  // (tuyệt đối không xóa dữ liệu đã khôi phục từ IndexedDB khi Firestore trả dữ liệu chậm sau reload).
  useEffect(() => {
    if (hydratedSessionKeyRef.current !== currentSessionKey) return;
    const prevKey = prevPhonicSourceSyncKeyRef.current;
    if (prevKey === phonicSourceSyncKey) return;

    const upgraded = isRealAgentVersionUpgrade(prevKey, phonicSourceSyncKey);
    prevPhonicSourceSyncKeyRef.current = phonicSourceSyncKey;

    if (upgraded) {
      setVoicePayload(autoSynced.voicePayload);
      setBgmPayload(autoSynced.bgmPayload);
      setRawVoiceJson(serializeTtsJsonPayload(autoSynced.voicePayload));
      setRawBgmJson(serializeBgmJsonPayload(autoSynced.bgmPayload));
      setDialogueLines((prev) =>
        mergeDialogueLinesPreservingTakes(autoExtractedDialogue.lines, prev)
      );
      setDialogueSourceLabel(autoExtractedDialogue.sourceLabel);
      setVoiceJsonError(null);
      setBgmJsonError(null);
      setVoiceError(null);
      setBgmError(null);
      return;
    }

    // Trường hợp mục lịch chưa có câu thoại nào lưu cục bộ và dữ liệu Agent vừa tải xong
    if (autoExtractedDialogue.lines.length > 0) {
      setDialogueLines((prev) => (prev.length === 0 ? autoExtractedDialogue.lines : prev));
      setDialogueSourceLabel((prev) => prev || autoExtractedDialogue.sourceLabel);
    }
    if (autoSynced.voicePayload.clean_text_vi.trim()) {
      setVoicePayload((prev) =>
        prev.clean_text_vi.trim() ? prev : autoSynced.voicePayload
      );
    }
  }, [
    currentSessionKey,
    hydratedSessionVersion,
    phonicSourceSyncKey,
    autoSynced.voicePayload,
    autoSynced.bgmPayload,
    autoExtractedDialogue.lines,
    autoExtractedDialogue.sourceLabel
  ]);

  const metrics = useMemo(
    () => analyzeScript(voicePayload.clean_text_vi, voicePayload.estimated_duration_sec),
    [voicePayload.clean_text_vi, voicePayload.estimated_duration_sec]
  );

  const bgmProfile = useMemo(
    () => deriveBgmSynthProfile(bgmPayload, selectedBgmGroove),
    [bgmPayload, selectedBgmGroove]
  );

  const activeVoiceTake = useMemo(
    () => takes.find((t) => t.id === activeVoiceTakeId && t.kind === 'voiceover') || null,
    [takes, activeVoiceTakeId]
  );
  const activeBgmTake = useMemo(
    () => takes.find((t) => t.id === activeBgmTakeId && t.kind === 'bgm') || null,
    [takes, activeBgmTakeId]
  );

  const channelVoiceAsset = useMemo(
    () => assets.find((a) => a.slotKey === 'master_voiceover' && a.kind === 'audio') || null,
    [assets]
  );
  const channelBgmAsset = useMemo(
    () => assets.find((a) => a.slotKey === 'background_music' && a.kind === 'audio') || null,
    [assets]
  );
  const channelSrtAsset = useMemo(
    () => assets.find((a) => a.slotKey === 'subtitles_srt') || null,
    [assets]
  );

  // Khôi phục dự phòng trình phát Voiceover / BGM từ tài sản đã lưu trong driveUploadQueue (IndexedDB)
  // nếu chưa có take tương ứng trong phiên Phonic Studio hiện tại.
  useEffect(() => {
    if (hydratedSessionKeyRef.current !== currentSessionKey) return;
    let cancelled = false;

    const hydrateAssetIfMissing = async (
      asset: DriveMediaAsset | null,
      kind: 'voiceover' | 'bgm'
    ) => {
      if (!asset) return;
      const alreadyHasKind = takes.some((t) => t.kind === kind);
      if (alreadyHasKind) return;
      const blob = await loadLocalBlobForAsset(asset);
      if (cancelled || !blob || blob.size === 0) return;
      const audioUrl = URL.createObjectURL(blob);
      createdBlobUrlsRef.current.add(audioUrl);
      const restoredId = `restored_${kind}_${asset.id}`;
      const restoredTake: PhonicAudioTake = {
        id: restoredId,
        kind,
        createdAt: asset.updatedAt || asset.createdAt || new Date().toISOString(),
        mode: kind === 'voiceover' ? ttsMode : 'single',
        engineLabel: asset.modelUsed || (kind === 'voiceover' ? 'Bản thu đã lưu' : 'Nhạc nền đã lưu'),
        voiceLabel: asset.fileName,
        styleSummary: asset.promptUsed || '',
        scriptPreview: asset.fileName,
        durationSec: asset.durationSec || 0,
        estimatedDurationSec: asset.durationSec || 0,
        audioUrl,
        blob,
        sizeBytes: blob.size
      };
      setTakes((prev) => {
        if (prev.some((t) => t.kind === kind)) return prev;
        return [restoredTake, ...prev];
      });
      if (kind === 'voiceover') {
        setActiveVoiceTakeId((prev) => prev || restoredId);
      } else {
        setActiveBgmTakeId((prev) => prev || restoredId);
      }
    };

    void hydrateAssetIfMissing(channelVoiceAsset, 'voiceover');
    void hydrateAssetIfMissing(channelBgmAsset, 'bgm');

    return () => {
      cancelled = true;
    };
  }, [currentSessionKey, hydratedSessionVersion, channelVoiceAsset, channelBgmAsset, takes, ttsMode]);

  // Tự động lưu bền vững toàn bộ trạng thái & tệp âm thanh Phonic Studio vào IndexedDB
  // (lưu tức thì khi vừa render xong hoặc bấm chuyển button/checkbox/select; debounce 220ms khi gõ chỉnh sửa).
  useEffect(() => {
    if (hydratedSessionKeyRef.current !== currentSessionKey) return;
    const snapshot: PhonicSessionSnapshotInput = {
      channelId: channel.id,
      itemId: item.id,
      sourceSyncKey: phonicSourceSyncKey,
      ttsMode,
      voiceEngine,
      bgmEngine,
      selectedTtsModel,
      selectedMusicModel,
      selectedBgmGroove,
      dialogueSourceLabel,
      dialogueLines,
      masterResult: dialogueMasterResult,
      masterSnapshotKey: dialogueMasterSnapshotKey,
      includeSpeakerInSrt,
      applyDuckingToBgm,
      showJsonEditor,
      takes,
      activeVoiceTakeId,
      activeBgmTakeId,
      voicePayload,
      bgmPayload,
      dualConfig
    };
    latestSnapshotRef.current = snapshot;

    const discreteControlsSig = [
      currentSessionKey,
      ttsMode,
      voiceEngine,
      bgmEngine,
      selectedTtsModel,
      selectedMusicModel,
      selectedBgmGroove,
      includeSpeakerInSrt ? '1' : '0',
      applyDuckingToBgm ? '1' : '0',
      showJsonEditor ? '1' : '0'
    ].join('|');
    const discreteChanged =
      lastDiscreteControlsSigRef.current !== null &&
      lastDiscreteControlsSigRef.current !== discreteControlsSig;
    lastDiscreteControlsSigRef.current = discreteControlsSig;

    const isImmediate = immediatePersistTick !== lastImmediateTickRef.current || discreteChanged;
    if (isImmediate) {
      lastImmediateTickRef.current = immediatePersistTick;
      if (persistTimerRef.current) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      void savePhonicSession(snapshot);
      return;
    }

    if (persistTimerRef.current) {
      clearTimeout(persistTimerRef.current);
    }
    persistTimerRef.current = setTimeout(() => {
      persistTimerRef.current = null;
      if (latestSnapshotRef.current) {
        void savePhonicSession(latestSnapshotRef.current);
      }
    }, 220);
  }, [
    currentSessionKey,
    hydratedSessionVersion,
    immediatePersistTick,
    channel.id,
    item.id,
    phonicSourceSyncKey,
    ttsMode,
    voiceEngine,
    bgmEngine,
    selectedTtsModel,
    selectedMusicModel,
    selectedBgmGroove,
    dialogueSourceLabel,
    dialogueLines,
    dialogueMasterResult,
    dialogueMasterSnapshotKey,
    includeSpeakerInSrt,
    applyDuckingToBgm,
    showJsonEditor,
    takes,
    activeVoiceTakeId,
    activeBgmTakeId,
    voicePayload,
    bgmPayload,
    dualConfig
  ]);

  // Đẩy nốt bản lưu đang chờ xuống IndexedDB nếu người dùng vừa chỉnh xong đã chuyển tab hoặc tải lại trang ngay
  useEffect(() => {
    const flushPending = () => {
      if (persistTimerRef.current) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
        if (latestSnapshotRef.current) {
          void savePhonicSession(latestSnapshotRef.current);
        }
      }
    };
    window.addEventListener('beforeunload', flushPending);
    return () => {
      window.removeEventListener('beforeunload', flushPending);
      flushPending();
    };
  }, []);

  const updateVoiceField = (patch: Partial<TtsScriptPayload>) => {
    setVoicePayload((prev) => {
      const next = { ...prev, ...patch };
      setRawVoiceJson(serializeTtsJsonPayload(next));
      setVoiceJsonError(null);
      return next;
    });
  };

  const updateBgmField = (patch: Partial<BgmScriptPayload>) => {
    setBgmPayload((prev) => {
      const next = { ...prev, ...patch };
      setRawBgmJson(serializeBgmJsonPayload(next));
      setBgmJsonError(null);
      return next;
    });
  };

  const handleResyncFromAgents = () => {
    setVoicePayload(autoSynced.voicePayload);
    setBgmPayload(autoSynced.bgmPayload);
    setRawVoiceJson(serializeTtsJsonPayload(autoSynced.voicePayload));
    setRawBgmJson(serializeBgmJsonPayload(autoSynced.bgmPayload));
    setDialogueLines((prev) =>
      mergeDialogueLinesPreservingTakes(autoExtractedDialogue.lines, prev)
    );
    setDialogueSourceLabel(autoExtractedDialogue.sourceLabel);
    setVoiceJsonError(null);
    setBgmJsonError(null);
    setImmediatePersistTick((n) => n + 1);
    onStatusBanner({
      type: 'info',
      text: `Đã nạp lại ${autoExtractedDialogue.lines.length} câu thoại theo nhân vật (giữ nguyên các câu đã thu không đổi nội dung) và Nhạc nền mới nhất từ Agent 6b / Kịch bản.`
    });
  };

  const handleUpdateSpeaker = useCallback(
    (speakerId: string, patch: Partial<PhonicSpeakerProfile>) => {
      setSpeakers((prev) =>
        prev.map((sp) => (sp.id === speakerId ? { ...sp, ...patch } : sp))
      );
    },
    []
  );

  const handleLockSpeakerVoice = useCallback(
    async (speaker: PhonicSpeakerProfile) => {
      if (!onSaveCharacter) {
        onStatusBanner({
          type: 'error',
          text: 'Chức năng lưu hồ sơ nhân vật kênh hiện chưa khả dụng.'
        });
        return;
      }
      const targetChar = channelCharacters.find(
        (c) =>
          (speaker.characterId && c.id === speaker.characterId) ||
          c.code.toUpperCase() === speaker.code.toUpperCase()
      );
      if (!targetChar) {
        onStatusBanner({
          type: 'error',
          text: `Không tìm thấy nhân vật ${speaker.code} trong Dàn nhân vật của kênh.`
        });
        return;
      }

      const updated: ChannelCharacter = {
        ...targetChar,
        voicePreset: speaker.voicePreset,
        voiceStyleVi: speaker.voiceStyleVi.trim(),
        voiceRateDelta: speaker.rateDelta,
        voicePitchHz: speaker.pitchHz,
        voiceSeed: speaker.voiceSeed,
        updatedAt: new Date().toISOString()
      };

      await onSaveCharacter(updated);
      setSpeakers((prev) =>
        prev.map((sp) => (sp.id === speaker.id ? { ...sp, isLockedOnChannel: true } : sp))
      );
      onStatusBanner({
        type: 'success',
        text: `Đã khóa giọng cố định cho ${speaker.code} (${speaker.name}): ${speaker.voicePreset} · mã giọng #${speaker.voiceSeed} · tốc độ ${
          speaker.rateDelta > 0 ? `+${speaker.rateDelta}%` : `${speaker.rateDelta}%`
        } · cao độ ${speaker.pitchHz > 0 ? `+${speaker.pitchHz}Hz` : `${speaker.pitchHz}Hz`}.`
      });
    },
    [channelCharacters, onSaveCharacter, onStatusBanner]
  );

  const synthesizeSingleLineWav = useCallback(
    async (params: {
      text: string;
      speaker: PhonicSpeakerProfile;
      styleOverride: string;
      rateOffsetOverride: number;
    }): Promise<SynthesizedLineAudioResult> => {
      const effectiveRate = Math.max(
        -35,
        Math.min(50, Math.round(params.speaker.rateDelta + (params.rateOffsetOverride || 0)))
      );
      const effectivePitch = Math.max(-12, Math.min(12, Math.round(params.speaker.pitchHz || 0)));
      const effectiveSeed = computeCharacterVoiceSeed({
        channelId: channel.id,
        speakerCode: params.speaker.code,
        voicePreset: params.speaker.voicePreset,
        customSeed: params.speaker.voiceSeed
      });
      const speakerLabel = `${params.speaker.code}_${params.speaker.name}`.slice(0, 80);
      const effectiveStyle = composeConsistentVoiceStylePrompt({
        speakerName: params.speaker.name,
        speakerCode: params.speaker.code,
        voicePreset: params.speaker.voicePreset,
        baseVoiceStyleVi: params.speaker.voiceStyleVi,
        lineStyleOverride: params.styleOverride,
        rateDelta: effectiveRate,
        pitchHz: effectivePitch,
        engine: voiceEngine
      });

      if (voiceEngine === 'edge-free') {
        const reqBody = {
          mode: 'single',
          voicePreset: params.speaker.voicePreset,
          speakingStylePrompt: effectiveStyle,
          text: params.text,
          rateDelta: effectiveRate,
          pitchHz: effectivePitch,
          voiceSeed: effectiveSeed,
          speakerLabel,
          strictVoiceConsistency: true
        };

        let res = await fetchWithFirebaseAuth('/api/media/tts-free', {
          method: 'POST',
          body: JSON.stringify(reqBody)
        });
        let parsed = await readResponseJsonSafe<EdgeTtsResponseBody & { error?: string }>(
          res,
          'Edge Neural TTS ($0)'
        );
        if (!parsed.ok && (parsed.isTransient || parsed.isHtml)) {
          await new Promise((r) => setTimeout(r, 900));
          res = await fetchWithFirebaseAuth('/api/media/tts-free', {
            method: 'POST',
            body: JSON.stringify(reqBody)
          });
          parsed = await readResponseJsonSafe<EdgeTtsResponseBody & { error?: string }>(
            res,
            'Edge Neural TTS ($0)'
          );
        }
        if (!parsed.ok) {
          throw new Error(parsed.error);
        }
        const data = parsed.data;
        if (!res.ok || !Array.isArray(data.segments) || data.segments.length === 0) {
          throw new Error(data.error || `Edge Neural TTS trả về lỗi HTTP ${res.status}.`);
        }

        const stitched = await decodeAndStitchMp3SegmentsToWav(data.segments);
        const wavBytes = new Uint8Array(await stitched.blob.arrayBuffer());
        return {
          wavBytes,
          blob: stitched.blob,
          audioUrl: stitched.blobUrl,
          durationSec: stitched.durationSec,
          sizeBytes: stitched.blob.size,
          engineLabel:
            data.provider === 'free-tts-fallback'
              ? 'Free Vietnamese TTS ($0)'
              : `Edge Neural VI ($0 · ${data.appliedRatesSummary})`,
          voiceLabel: `${params.speaker.name} (${params.speaker.voicePreset})`
        };
      }

      const reqBody = {
        channelId: channel.id,
        itemId: item.id,
        source: 'phonic_studio',
        directPhonicTts: true,
        textVi: params.text,
        voicePreset: params.speaker.voicePreset,
        speakingStylePrompt: effectiveStyle,
        voiceSeed: effectiveSeed,
        speakerLabel,
        ...(selectedTtsModel ? { model: selectedTtsModel } : {})
      };

      type GeminiTtsRes = {
        error?: string;
        dataUrl?: string;
        durationSec?: number;
        voicePreset?: string;
        modelUsed?: string;
        channelLedger?: { spentUsd?: number };
      };

      let res = await fetchWithFirebaseAuth('/api/media/tts', {
        method: 'POST',
        body: JSON.stringify(reqBody)
      });
      let parsed = await readResponseJsonSafe<GeminiTtsRes>(res, 'Gemini TTS API');
      if (!parsed.ok && (parsed.isTransient || parsed.isHtml)) {
        await new Promise((r) => setTimeout(r, 900));
        res = await fetchWithFirebaseAuth('/api/media/tts', {
          method: 'POST',
          body: JSON.stringify(reqBody)
        });
        parsed = await readResponseJsonSafe<GeminiTtsRes>(res, 'Gemini TTS API');
      }
      if (!parsed.ok) {
        throw new Error(parsed.error);
      }
      const data = parsed.data;
      if (!res.ok || !data.dataUrl) {
        throw new Error(data.error || `Gemini TTS trả về lỗi HTTP ${res.status}.`);
      }

      const wavBlob = await (await fetch(data.dataUrl)).blob();
      const wavBytes = new Uint8Array(await wavBlob.arrayBuffer());
      let exactDurationSec = data.durationSec || 2;
      try {
        exactDurationSec = extractMonoPcmFromWavBytes(wavBytes).durationSec;
      } catch {
        // Fallback sang durationSec server trả về nếu header đặc biệt
      }
      const audioUrl = URL.createObjectURL(wavBlob);

      if (typeof data.channelLedger?.spentUsd === 'number' && onLedgerSpendUpdate) {
        onLedgerSpendUpdate(data.channelLedger.spentUsd);
      }

      return {
        wavBytes,
        blob: wavBlob,
        audioUrl,
        durationSec: exactDurationSec,
        sizeBytes: wavBlob.size,
        engineLabel: data.modelUsed || activeTtsModelLabel,
        voiceLabel: `${params.speaker.name} (${data.voicePreset || params.speaker.voicePreset})`
      };
    },
    [
      voiceEngine,
      channel.id,
      item.id,
      selectedTtsModel,
      activeTtsModelLabel,
      onLedgerSpendUpdate
    ]
  );

  const handleCommitMasterAndSrt = useCallback(
    async (params: { master: StitchedDialogueMaster; includeSpeakerInSrt: boolean }) => {
      const { master, includeSpeakerInSrt } = params;
      const masterFileName = `voiceover_day_${item.day}_phonic_master.wav`;
      const srtFileName = `subtitles_day_${item.day}_phonic.srt`;
      const srtText = includeSpeakerInSrt ? master.srtWithSpeaker : master.srtClean;
      const srtBlob = new Blob([srtText], { type: 'text/plain;charset=utf-8' });

      await onRegisterAssetWithBlob({
        slotKey: 'master_voiceover',
        sceneNumber: null,
        kind: 'audio',
        source: 'api_generated',
        fileName: masterFileName,
        mimeType: 'audio/wav',
        blob: master.blob,
        durationSec: master.totalDurationSec,
        promptUsed: `Ghép ${master.lineCount} câu thoại theo nhân vật`,
        modelUsed:
          voiceEngine === 'edge-free'
            ? 'Phonic Dialogue Stitch · Edge Neural VI ($0)'
            : `Phonic Dialogue Stitch · ${activeTtsModelLabel}`,
        estimatedCostUsd: voiceEngine === 'edge-free' ? 0 : undefined
      });

      await onRegisterAssetWithBlob({
        slotKey: 'subtitles_srt',
        sceneNumber: null,
        kind: 'subtitle',
        source: 'api_generated',
        fileName: srtFileName,
        mimeType: 'text/plain;charset=utf-8',
        blob: srtBlob,
        durationSec: master.totalDurationSec,
        promptUsed: `Phụ đề SRT khớp chính xác ${master.timelineEntries.length} câu thoại`,
        modelUsed: 'Phonic Exact Timeline SRT',
        estimatedCostUsd: 0
      });

      const newMasterTake: PhonicAudioTake = {
        id: `voice_master_${Date.now()}`,
        kind: 'voiceover',
        createdAt: master.createdAt,
        mode: 'dialogue',
        engineLabel:
          voiceEngine === 'edge-free'
            ? 'Edge Neural VI ($0 · Đa nhân vật)'
            : `${activeTtsModelLabel} · Đa nhân vật`,
        voiceLabel: `${master.lineCount} câu theo nhân vật`,
        styleSummary: 'Bản ghép Master từ kịch bản thoại từng nhân vật',
        scriptPreview: master.timelineEntries
          .map((e) => `${e.speakerName}: ${e.text}`)
          .join(' ')
          .slice(0, 90),
        durationSec: master.totalDurationSec,
        estimatedDurationSec: master.totalDurationSec,
        audioUrl: master.audioUrl,
        blob: master.blob,
        sizeBytes: master.sizeBytes
      };

      setTakes((prev) => [newMasterTake, ...prev]);
      setActiveVoiceTakeId(newMasterTake.id);

      // Lưu tức thì bản Master WAV vào IndexedDB để không bao giờ mất khi tải lại trang
      void saveSinglePhonicAudioBlob({
        channelId: channel.id,
        itemId: item.id,
        blobKey: buildMasterBlobKey(currentSessionKey),
        bytes: master.wavBytes,
        mimeType: master.blob.type || 'audio/wav',
        signature: `${master.createdAt}:${master.wavBytes.byteLength}`
      });
      setImmediatePersistTick((n) => n + 1);

      onStatusBanner({
        type: 'success',
        text: `Đã ghép "${masterFileName}" (${master.totalDurationSec.toFixed(
          1
        )}s) + phụ đề "${srtFileName}" và tự nạp sang Video Editor (6c) & hàng đợi Google Drive.`
      });
    },
    [
      channel.id,
      item.id,
      item.day,
      currentSessionKey,
      onRegisterAssetWithBlob,
      voiceEngine,
      activeTtsModelLabel,
      onStatusBanner
    ]
  );

  const handleLineAudioRendered = useCallback(
    (lineId: string, take: DialogueLineTake) => {
      if (take.wavBytes && take.wavBytes.byteLength > 0) {
        void saveSinglePhonicAudioBlob({
          channelId: channel.id,
          itemId: item.id,
          blobKey: buildLineBlobKey(currentSessionKey, lineId),
          bytes: take.wavBytes,
          mimeType: take.blob?.type || 'audio/wav',
          signature: `${take.contentHash}:${take.renderedAt}:${take.wavBytes.byteLength}`
        });
      }
      setImmediatePersistTick((n) => n + 1);
    },
    [channel.id, item.id, currentSessionKey]
  );

  const handleChangeMasterState = useCallback(
    (next: {
      masterResult: StitchedDialogueMaster | null;
      masterSnapshotKey: string;
      includeSpeakerInSrt: boolean;
    }) => {
      setDialogueMasterResult(next.masterResult);
      setDialogueMasterSnapshotKey(next.masterSnapshotKey);
      setIncludeSpeakerInSrt(next.includeSpeakerInSrt);
    },
    []
  );

  const handleTrackBlobUrl = useCallback((url: string) => {
    createdBlobUrlsRef.current.add(url);
  }, []);

  const commitTakeToChannel = useCallback(
    async (take: PhonicAudioTake) => {
      const slotKey = take.kind === 'voiceover' ? 'master_voiceover' : 'background_music';
      const resolvedMime = take.blob.type || 'audio/wav';
      const ext = /mpeg|mp3/i.test(resolvedMime) ? 'mp3' : 'wav';
      const fileName =
        take.kind === 'voiceover'
          ? `voiceover_day_${item.day}_phonic.${ext}`
          : `bgm_day_${item.day}_phonic.${ext}`;
      await onRegisterAssetWithBlob({
        slotKey,
        sceneNumber: null,
        kind: 'audio',
        source: 'api_generated',
        fileName,
        mimeType: resolvedMime,
        blob: take.blob,
        durationSec: take.durationSec,
        promptUsed: take.styleSummary,
        modelUsed: take.engineLabel,
        estimatedCostUsd: take.engineLabel.includes('$0') ? 0 : undefined
      });
      onStatusBanner({
        type: 'success',
        text: `Đã nạp "${fileName}" (${take.durationSec}s) vào ô ${
          take.kind === 'voiceover' ? 'Giọng đọc chính (master_voiceover)' : 'Nhạc nền (background_music)'
        } & đưa vào hàng đợi Google Drive (03_Am_Thanh).`
      });
    },
    [item.day, onRegisterAssetWithBlob, onStatusBanner]
  );

  const handleGenerateVoiceover = async () => {
    if (isGeneratingVoice) return;
    setVoiceError(null);

    if (ttsMode === 'single' && !voicePayload.clean_text_vi.trim()) {
      setVoiceError('Chưa có văn bản lời thoại tiếng Việt. Hãy nhập nội dung hoặc chạy Agent 6b trước.');
      return;
    }

    const nonEmptyTurns = dualConfig.turns.filter((t) => t.text.trim().length > 0);
    if (ttsMode === 'dual' && nonEmptyTurns.length === 0) {
      setVoiceError('Chế độ đối thoại cần ít nhất 1 lượt thoại không rỗng.');
      return;
    }

    setIsGeneratingVoice(true);
    try {
      let wavBlob: Blob;
      let blobUrl: string;
      let durationSec = 0;
      let voiceLabel: string = voicePayload.voice_preset;
      let engineLabel = '';

      const singleDeterministicSeed = computeCharacterVoiceSeed({
        channelId: channel.id,
        speakerCode: 'SINGLE_VOICEOVER',
        voicePreset: voicePayload.voice_preset
      });
      const dualDeterministicSeed = computeCharacterVoiceSeed({
        channelId: channel.id,
        speakerCode: `DUAL_${dualConfig.speakerA.name}_${dualConfig.speakerB.name}`,
        voicePreset: dualConfig.speakerA.voicePreset
      });

      if (voiceEngine === 'edge-free') {
        const reqBody =
          ttsMode === 'single'
            ? {
                mode: 'single',
                voicePreset: voicePayload.voice_preset,
                speakingStylePrompt: voicePayload.speaking_style_prompt,
                text: voicePayload.clean_text_vi,
                estimatedDurationSec: voicePayload.estimated_duration_sec,
                voiceSeed: singleDeterministicSeed,
                strictVoiceConsistency: true
              }
            : {
                mode: 'dual',
                speakerA: dualConfig.speakerA,
                speakerB: dualConfig.speakerB,
                turns: nonEmptyTurns.map((t) => ({ speakerKey: t.speakerKey, text: t.text })),
                voiceSeed: dualDeterministicSeed,
                strictVoiceConsistency: true
              };

        let res = await fetchWithFirebaseAuth('/api/media/tts-free', {
          method: 'POST',
          body: JSON.stringify(reqBody)
        });
        let parsed = await readResponseJsonSafe<EdgeTtsResponseBody & { error?: string }>(
          res,
          'Edge Neural TTS ($0)'
        );
        if (!parsed.ok && (parsed.isTransient || parsed.isHtml)) {
          await new Promise((r) => setTimeout(r, 900));
          res = await fetchWithFirebaseAuth('/api/media/tts-free', {
            method: 'POST',
            body: JSON.stringify(reqBody)
          });
          parsed = await readResponseJsonSafe<EdgeTtsResponseBody & { error?: string }>(
            res,
            'Edge Neural TTS ($0)'
          );
        }
        if (!parsed.ok) {
          throw new Error(parsed.error);
        }
        const data = parsed.data;
        if (!res.ok || !Array.isArray(data.segments) || data.segments.length === 0) {
          throw new Error(data.error || `Edge Neural TTS trả về lỗi HTTP ${res.status}.`);
        }

        const stitched = await decodeAndStitchMp3SegmentsToWav(data.segments);
        wavBlob = stitched.blob;
        blobUrl = stitched.blobUrl;
        durationSec = stitched.durationSec;
        voiceLabel = data.voiceLabel || voicePayload.voice_preset;
        engineLabel =
          data.provider === 'free-tts-fallback'
            ? 'Free Vietnamese TTS ($0)'
            : `Edge Neural VI ($0 · ${data.appliedRatesSummary})`;
      } else {
        const composedSingleStyle = composeConsistentVoiceStylePrompt({
          speakerName: 'Người đọc chính',
          voicePreset: voicePayload.voice_preset,
          baseVoiceStyleVi: voicePayload.speaking_style_prompt,
          engine: 'gemini'
        });
        const reqBody =
          ttsMode === 'single'
            ? {
                channelId: channel.id,
                itemId: item.id,
                source: 'phonic_studio',
                directPhonicTts: true,
                textVi: voicePayload.clean_text_vi,
                voicePreset: voicePayload.voice_preset,
                speakingStylePrompt: composedSingleStyle,
                voiceSeed: singleDeterministicSeed,
                speakerLabel: `SINGLE_${voicePayload.voice_preset}`,
                ...(selectedTtsModel ? { model: selectedTtsModel } : {})
              }
            : {
                channelId: channel.id,
                itemId: item.id,
                source: 'phonic_studio',
                directPhonicTts: true,
                mode: 'dual',
                speakerA: dualConfig.speakerA,
                speakerB: dualConfig.speakerB,
                turns: nonEmptyTurns.map((t) => ({ speakerKey: t.speakerKey, text: t.text })),
                voiceSeed: dualDeterministicSeed,
                ...(selectedTtsModel ? { model: selectedTtsModel } : {})
              };

        type GeminiTtsRes = {
          error?: string;
          dataUrl?: string;
          durationSec?: number;
          voicePreset?: string;
          modelUsed?: string;
          channelLedger?: { spentUsd?: number };
        };

        let res = await fetchWithFirebaseAuth('/api/media/tts', {
          method: 'POST',
          body: JSON.stringify(reqBody)
        });
        let parsed = await readResponseJsonSafe<GeminiTtsRes>(res, 'Gemini TTS API');
        if (!parsed.ok && (parsed.isTransient || parsed.isHtml)) {
          await new Promise((r) => setTimeout(r, 900));
          res = await fetchWithFirebaseAuth('/api/media/tts', {
            method: 'POST',
            body: JSON.stringify(reqBody)
          });
          parsed = await readResponseJsonSafe<GeminiTtsRes>(res, 'Gemini TTS API');
        }
        if (!parsed.ok) {
          throw new Error(parsed.error);
        }
        const data = parsed.data;
        if (!res.ok || !data.dataUrl) {
          throw new Error(data.error || `Gemini TTS trả về lỗi HTTP ${res.status}.`);
        }
        wavBlob = await (await fetch(data.dataUrl)).blob();
        blobUrl = URL.createObjectURL(wavBlob);
        durationSec = data.durationSec || metrics.estimatedDurationSec;
        voiceLabel = data.voicePreset || voicePayload.voice_preset;
        engineLabel = data.modelUsed || activeTtsModelLabel;

        if (typeof data.channelLedger?.spentUsd === 'number' && onLedgerSpendUpdate) {
          onLedgerSpendUpdate(data.channelLedger.spentUsd);
        }
      }

      createdBlobUrlsRef.current.add(blobUrl);
      const newTake: PhonicAudioTake = {
        id: `voice_${Date.now()}`,
        kind: 'voiceover',
        createdAt: new Date().toISOString(),
        mode: ttsMode,
        engineLabel,
        voiceLabel,
        styleSummary:
          ttsMode === 'single'
            ? voicePayload.speaking_style_prompt
            : `${dualConfig.speakerA.name} & ${dualConfig.speakerB.name}`,
        scriptPreview:
          ttsMode === 'single'
            ? voicePayload.clean_text_vi.slice(0, 90)
            : nonEmptyTurns.map((t) => t.text).join(' ').slice(0, 90),
        durationSec,
        estimatedDurationSec: voicePayload.estimated_duration_sec,
        audioUrl: blobUrl,
        blob: wavBlob,
        sizeBytes: wavBlob.size
      };

      setTakes((prev) => [newTake, ...prev]);
      setActiveVoiceTakeId(newTake.id);
      setImmediatePersistTick((n) => n + 1);
      await commitTakeToChannel(newTake);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Lỗi không xác định khi tạo giọng đọc.');
    } finally {
      setIsGeneratingVoice(false);
    }
  };

  const handleGenerateBgm = async () => {
    if (isGeneratingBgm) return;
    setBgmError(null);
    setIsGeneratingBgm(true);
    try {
      const targetDur = Math.max(
        10,
        Math.min(90, Math.round(activeVoiceTake?.durationSec || voicePayload.estimated_duration_sec || 30))
      );

      let wavBlob: Blob;
      let blobUrl: string;
      let durationSec = targetDur;
      let label = `${bgmProfile.label} · ${bgmPayload.bpm} BPM`;
      let engineLabel = 'Browser Offline Synth ($0)';

      if (bgmEngine === 'browser-synth') {
        const nextVariation = bgmVariationCounterRef.current + 1;
        bgmVariationCounterRef.current = nextVariation;
        const freshSeed = ((Date.now() ^ Math.floor(Math.random() * 0x7fffffff) ^ (nextVariation * 2654435761)) >>> 0);
        const rendered = await synthesizeBgmTrackWav(bgmPayload, targetDur, applyDuckingToBgm, {
          overrideGroove: selectedBgmGroove,
          variationSeed: freshSeed,
          variationNumber: nextVariation
        });
        wavBlob = rendered.blob;
        blobUrl = rendered.blobUrl;
        durationSec = rendered.durationSec;
        label = rendered.styleLabel;
      } else {
        const res = await fetchWithFirebaseAuth('/api/media/music', {
          method: 'POST',
          body: JSON.stringify({
            channelId: channel.id,
            itemId: item.id,
            source: 'phonic_studio',
            directPhonicMusic: true,
            promptEn: `${bgmPayload.lyria_prompt_en}. ${bgmPayload.bpm} BPM. Mood: ${bgmPayload.mood}.`,
            ...(selectedMusicModel ? { model: selectedMusicModel } : {})
          })
        });
        const parsed = await readResponseJsonSafe<{
          error?: string;
          dataUrl?: string;
          modelUsed?: string;
          channelLedger?: { spentUsd?: number };
        }>(res, 'Lyria Music API');
        if (!parsed.ok) {
          throw new Error(parsed.error);
        }
        const data = parsed.data;
        if (!res.ok || !data.dataUrl) {
          throw new Error(data.error || `Lyria Music API trả về lỗi HTTP ${res.status}.`);
        }
        wavBlob = await (await fetch(data.dataUrl)).blob();
        blobUrl = URL.createObjectURL(wavBlob);
        engineLabel = data.modelUsed || activeMusicModelLabel;
        if (typeof data.channelLedger?.spentUsd === 'number' && onLedgerSpendUpdate) {
          onLedgerSpendUpdate(data.channelLedger.spentUsd);
        }
      }

      createdBlobUrlsRef.current.add(blobUrl);
      const newTake: PhonicAudioTake = {
        id: `bgm_${Date.now()}`,
        kind: 'bgm',
        createdAt: new Date().toISOString(),
        mode: 'single',
        engineLabel,
        voiceLabel: label,
        styleSummary: bgmPayload.lyria_prompt_en,
        scriptPreview: `${bgmPayload.mood} · ${bgmPayload.bpm} BPM`,
        durationSec,
        estimatedDurationSec: targetDur,
        audioUrl: blobUrl,
        blob: wavBlob,
        sizeBytes: wavBlob.size
      };

      setTakes((prev) => [newTake, ...prev]);
      setActiveBgmTakeId(newTake.id);
      setImmediatePersistTick((n) => n + 1);
      await commitTakeToChannel(newTake);
    } catch (err) {
      setBgmError(err instanceof Error ? err.message : 'Lỗi không xác định khi tạo nhạc nền.');
    } finally {
      setIsGeneratingBgm(false);
    }
  };

  return (
    <section
      data-testid="phonic-studio-panel"
      aria-label="Phonic Studio - Tạo Giọng đọc TTS & Nhạc nền BGM"
      className="rounded-xl border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] p-3.5 sm:p-4 space-y-4"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 dark:border-[#212836] pb-3">
        <div className="space-y-1 min-w-0">
          <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 tracking-tight">
            Phonic Studio — Phòng thu Giọng đọc TTS &amp; Nhạc nền BGM
          </h4>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-[#8B98AB] tabular-nums">
            <span>{metrics.wordCount} từ</span>
            <span aria-hidden="true">·</span>
            <span>Ước tính {metrics.estimatedDurationSec}s / mục tiêu {metrics.targetDurationSec}s</span>
            <span aria-hidden="true">·</span>
            <span
              className={
                metrics.pacingStatus === 'too-dense'
                  ? 'text-rose-700 dark:text-rose-300 font-semibold'
                  : metrics.pacingStatus === 'on-target'
                    ? 'text-emerald-700 dark:text-emerald-300 font-semibold'
                    : 'text-amber-700 dark:text-amber-300 font-semibold'
              }
            >
              {metrics.pacingLabel} ({metrics.targetWpm} WPM)
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Kênh:{' '}
              {channelVoiceAsset ? 'Đã có Voiceover' : 'Chưa có Voiceover'} /{' '}
              {channelBgmAsset ? 'Đã có BGM' : 'Chưa có BGM'} /{' '}
              {channelSrtAsset ? 'Đã có SRT' : 'Chưa có SRT'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            data-testid="phonic-toggle-json-btn"
            onClick={() => setShowJsonEditor((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-50 dark:hover:bg-[#1F2631] text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0"
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>{showJsonEditor ? 'Ẩn JSON' : 'JSON TTS & BGM'}</span>
          </button>
          <button
            type="button"
            data-testid="phonic-resync-btn"
            onClick={handleResyncFromAgents}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-50 dark:hover:bg-[#1F2631] text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Đồng bộ từ 6b</span>
          </button>
        </div>
      </div>

      {/* Collapsible Raw JSON Editor (Voiceover + BGM) */}
      {showJsonEditor && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] p-3">
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
              JSON Giọng đọc (voiceover)
            </label>
            <textarea
              rows={6}
              spellCheck={false}
              value={rawVoiceJson}
              onChange={(e) => {
                setRawVoiceJson(e.target.value);
                const parsed = parseTtsJsonPayload(e.target.value);
                if (parsed.ok) {
                  setVoicePayload(parsed.payload);
                  setVoiceJsonError(null);
                } else {
                  setVoiceJsonError(parsed.error);
                }
              }}
              className="w-full rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] p-2 font-mono text-[11px] text-slate-800 dark:text-slate-200"
            />
            {voiceJsonError && <p className="text-[11px] text-rose-700 dark:text-rose-300">{voiceJsonError}</p>}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
              JSON Nhạc nền (background_music)
            </label>
            <textarea
              rows={6}
              spellCheck={false}
              value={rawBgmJson}
              onChange={(e) => {
                setRawBgmJson(e.target.value);
                const parsed = parseBgmJsonPayload(e.target.value);
                if (parsed.ok) {
                  setBgmPayload(parsed.payload);
                  setBgmJsonError(null);
                } else {
                  setBgmJsonError(parsed.error);
                }
              }}
              className="w-full rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] p-2 font-mono text-[11px] text-slate-800 dark:text-slate-200"
            />
            {bgmJsonError && <p className="text-[11px] text-rose-700 dark:text-rose-300">{bgmJsonError}</p>}
          </div>
        </div>
      )}

      {/* SECTION 1: VOICEOVER TTS STUDIO */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Volume2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <h5 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100">
              1. Giọng đọc tiếng Việt (Voiceover TTS)
            </h5>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-slate-100 dark:bg-[#1F2631] border border-slate-200 dark:border-[#2A3240] p-0.5">
              <button
                type="button"
                data-testid="phonic-voice-engine-free"
                onClick={() => setVoiceEngine('edge-free')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                  voiceEngine === 'edge-free'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-[#1F2631]'
                }`}
              >
                Miễn phí Edge Neural VI ($0)
              </button>
              <button
                type="button"
                data-testid="phonic-voice-engine-gemini"
                onClick={() => setVoiceEngine('gemini')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  voiceEngine === 'gemini'
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-[#1F2631]'
                }`}
              >
                Gemini TTS API
              </button>
            </div>

            {voiceEngine === 'gemini' && (
              <div className="inline-flex items-center gap-1.5">
                <label
                  htmlFor="phonic-tts-model-select"
                  className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap"
                >
                  Model TTS:
                </label>
                <select
                  id="phonic-tts-model-select"
                  data-testid="phonic-tts-model-select"
                  value={selectedTtsModel}
                  onChange={(e) => setSelectedTtsModel(e.target.value)}
                  className="max-w-[230px] px-2 py-1 rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] text-[11px] font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/35"
                >
                  <option value="">Mặc định ({serverTtsModel})</option>
                  {ttsModelOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="inline-flex rounded-lg bg-slate-100 dark:bg-[#1F2631] border border-slate-200 dark:border-[#2A3240] p-0.5">
              <button
                type="button"
                data-testid="phonic-mode-dialogue"
                onClick={() => setTtsMode('dialogue')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                  ttsMode === 'dialogue'
                    ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Users className="w-3 h-3" />
                <span>Thoại theo Nhân vật</span>
              </button>
              <button
                type="button"
                data-testid="phonic-mode-single"
                onClick={() => setTtsMode('single')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                  ttsMode === 'single'
                    ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Đơn thoại
              </button>
              <button
                type="button"
                data-testid="phonic-mode-dual"
                onClick={() => setTtsMode('dual')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                  ttsMode === 'dual'
                    ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <span>Đối thoại 2 người</span>
              </button>
            </div>
          </div>
        </div>

        {ttsMode === 'dialogue' ? (
          <PhonicDialogueCueSheet
            day={item.day}
            voiceEngine={voiceEngine}
            activeTtsModelLabel={activeTtsModelLabel}
            sourceLabel={dialogueSourceLabel}
            speakers={speakers}
            onUpdateSpeaker={handleUpdateSpeaker}
            onLockSpeakerVoice={onSaveCharacter ? handleLockSpeakerVoice : undefined}
            channelCharacters={channelCharacters}
            lines={dialogueLines}
            onChangeLines={setDialogueLines}
            onSynthesizeSingleLine={synthesizeSingleLineWav}
            onCommitMasterAndSrt={handleCommitMasterAndSrt}
            onLineAudioRendered={handleLineAudioRendered}
            masterResult={dialogueMasterResult}
            masterSnapshotKey={dialogueMasterSnapshotKey}
            includeSpeakerInSrt={includeSpeakerInSrt}
            onChangeMasterState={handleChangeMasterState}
            onTrackBlobUrl={handleTrackBlobUrl}
            onStatusBanner={onStatusBanner}
          />
        ) : ttsMode === 'single' ? (
          <div className="space-y-3">
            {/* Voice Cast Picker */}
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-2">
              {PHONIC_VOICE_CAST.map((voice) => {
                const selected = voicePayload.voice_preset === voice.id;
                return (
                  <button
                    key={voice.id}
                    type="button"
                    data-testid={`phonic-voice-${voice.id}`}
                    onClick={() => updateVoiceField({ voice_preset: voice.id })}
                    className={`text-left rounded-lg border p-2 transition-colors ${
                      selected
                        ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-500/15 text-slate-900 dark:text-slate-100'
                        : 'border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] hover:border-slate-300 dark:hover:border-[#475569] text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold">{voice.name}</span>
                      {selected && <CheckCircle2 className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />}
                    </div>
                    <p className="text-[10px] font-medium text-slate-600 dark:text-slate-400 mt-0.5">{voice.register}</p>
                    <p className="text-[10px] text-slate-500 dark:text-[#8B98AB] line-clamp-1 mt-0.5">{voice.bestFor}</p>
                  </button>
                );
              })}
            </div>

            {/* Speaking Style + Target Duration */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5">
              <div className="lg:col-span-9 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <label htmlFor="phonic-style-input" className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    Phong cách &amp; nhịp điệu đọc:
                  </label>
                  <div className="flex flex-wrap items-center gap-1">
                    {PHONIC_STYLE_QUICK_PROMPTS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => updateVoiceField({ speaking_style_prompt: preset.prompt })}
                        className="px-2 py-0.5 rounded border border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] hover:bg-slate-100 dark:hover:bg-[#252E3D] text-[10px] font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  id="phonic-style-input"
                  type="text"
                  value={voicePayload.speaking_style_prompt}
                  onChange={(e) => updateVoiceField({ speaking_style_prompt: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="lg:col-span-3 space-y-1.5">
                <label htmlFor="phonic-duration-input" className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 block">
                  Thời lượng mục tiêu (giây):
                </label>
                <input
                  id="phonic-duration-input"
                  type="number"
                  min={5}
                  max={300}
                  value={voicePayload.estimated_duration_sec}
                  onChange={(e) =>
                    updateVoiceField({
                      estimated_duration_sec: Math.max(5, Math.min(300, Number(e.target.value) || 30))
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            {/* Clean Script Textarea + Vocal Cues */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <label htmlFor="phonic-script-textarea" className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  Lời thoại sạch (clean_text_vi):
                </label>
                <div className="flex flex-wrap items-center gap-1">
                  {PHONIC_VOCAL_CUES.map((cue) => (
                    <button
                      key={cue.token}
                      type="button"
                      title={cue.description}
                      onClick={() =>
                        updateVoiceField({
                          clean_text_vi: `${voicePayload.clean_text_vi} ${cue.token}`.trim()
                        })
                      }
                      className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] hover:bg-indigo-50 dark:hover:bg-indigo-500/15 font-mono text-[10px] text-slate-700 dark:text-slate-300"
                    >
                      {cue.label}
                    </button>
                  ))}
                </div>
              </div>
              <textarea
                id="phonic-script-textarea"
                data-testid="phonic-script-textarea"
                rows={4}
                value={voicePayload.clean_text_vi}
                onChange={(e) => updateVoiceField({ clean_text_vi: e.target.value })}
                placeholder="Lời thoại tiếng Việt sẽ tự động đồng bộ từ Agent 6b hoặc bạn có thể nhập trực tiếp..."
                className="w-full rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] p-2.5 text-xs text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>
        ) : (
          /* Dual-Speaker Podcast / Dialogue Editor */
          <div className="space-y-2.5 rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#1C222D]/70 p-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {(['speakerA', 'speakerB'] as const).map((key) => {
                const sp = dualConfig[key];
                return (
                  <div key={key} className="rounded-md border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] p-2.5 space-y-2">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={sp.name}
                        onChange={(e) =>
                          setDualConfig((prev) => ({
                            ...prev,
                            [key]: { ...prev[key], name: e.target.value }
                          }))
                        }
                        className="flex-1 px-2 py-1 rounded border border-slate-300 dark:border-[#394457] text-xs font-semibold"
                        placeholder={key === 'speakerA' ? 'Tên người A' : 'Tên người B'}
                      />
                      <select
                        value={sp.voicePreset}
                        onChange={(e) =>
                          setDualConfig((prev) => ({
                            ...prev,
                            [key]: {
                              ...prev[key],
                              voicePreset: e.target.value as PhonicVoicePreset
                            }
                          }))
                        }
                        className="px-2 py-1 rounded border border-slate-300 dark:border-[#394457] text-xs bg-slate-50 dark:bg-[#1C222D]"
                      >
                        {VALID_PHONIC_VOICES.map((v) => (
                          <option key={v} value={v}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </div>
                    <input
                      type="text"
                      value={sp.style}
                      onChange={(e) =>
                        setDualConfig((prev) => ({
                          ...prev,
                          [key]: { ...prev[key], style: e.target.value }
                        }))
                      }
                      className="w-full px-2 py-1 rounded border border-slate-200 dark:border-[#2A3240] text-[11px] text-slate-700 dark:text-slate-300"
                      placeholder="Phong cách giọng đọc..."
                    />
                  </div>
                );
              })}
            </div>

            <div className="space-y-1.5">
              {dualConfig.turns.map((turn, idx) => (
                <div key={turn.id} className="flex items-start gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setDualConfig((prev) => ({
                        ...prev,
                        turns: prev.turns.map((t) =>
                          t.id === turn.id
                            ? { ...t, speakerKey: t.speakerKey === 'A' ? 'B' : 'A' }
                            : t
                        )
                      }))
                    }
                    className={`px-2 py-1.5 rounded-md text-[11px] font-bold shrink-0 min-w-[68px] ${
                      turn.speakerKey === 'A'
                        ? 'bg-indigo-600 text-white'
                        : 'bg-emerald-600 text-white'
                    }`}
                  >
                    {turn.speakerKey === 'A' ? dualConfig.speakerA.name : dualConfig.speakerB.name}
                  </button>
                  <input
                    type="text"
                    value={turn.text}
                    onChange={(e) =>
                      setDualConfig((prev) => ({
                        ...prev,
                        turns: prev.turns.map((t) =>
                          t.id === turn.id ? { ...t, text: e.target.value } : t
                        )
                      }))
                    }
                    placeholder={`Lượt thoại #${idx + 1}...`}
                    className="flex-1 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] text-xs text-slate-900 dark:text-slate-100"
                  />
                  {dualConfig.turns.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Xóa lượt thoại ${idx + 1}`}
                      onClick={() =>
                        setDualConfig((prev) => ({
                          ...prev,
                          turns: prev.turns.filter((t) => t.id !== turn.id)
                        }))
                      }
                      className="p-1.5 rounded-md text-slate-400 dark:text-slate-500 hover:text-rose-600 dark:hover:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/15"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
              <button
                type="button"
                onClick={() =>
                  setDualConfig((prev) => ({
                    ...prev,
                    turns: [
                      ...prev.turns,
                      {
                        id: `turn_${Date.now()}`,
                        speakerKey:
                          prev.turns[prev.turns.length - 1]?.speakerKey === 'A' ? 'B' : 'A',
                        text: ''
                      }
                    ]
                  }))
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Thêm lượt thoại</span>
              </button>
            </div>
          </div>
        )}

        {ttsMode !== 'dialogue' && (
          <MiniWaveformPlayer
            title="Bản thu Giọng đọc (Master Voiceover)"
            subtitle={
              voiceEngine === 'edge-free'
                ? 'Edge Neural VI ($0 · Tự động nạp vào Kênh)'
                : `${activeTtsModelLabel} (Tự động nạp vào Kênh)`
            }
            accent="indigo"
            take={activeVoiceTake}
            isGenerating={isGeneratingVoice}
            generateLabel={
              voiceEngine === 'edge-free' ? 'Tạo Giọng đọc ($0)' : 'Tạo bằng Gemini TTS'
            }
            downloadFileName={`voiceover_day_${item.day}_phonic.wav`}
            errorMessage={voiceError}
            onDismissError={() => setVoiceError(null)}
            onGenerate={() => void handleGenerateVoiceover()}
            testIdPrefix="phonic-voice"
          />
        )}
      </div>

      {/* SECTION 2: BACKGROUND MUSIC (BGM) SYNTHESIZER & LYRIA */}
      <div className="pt-3 border-t border-slate-200 dark:border-[#2A3240] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Music2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <h5 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100">
              2. Nhạc nền không lời (Background Music)
            </h5>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-slate-100 dark:bg-[#1F2631] border border-slate-200 dark:border-[#2A3240] p-0.5">
              <button
                type="button"
                data-testid="phonic-bgm-engine-free"
                onClick={() => setBgmEngine('browser-synth')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                  bgmEngine === 'browser-synth'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-[#1F2631]'
                }`}
              >
                Tổng hợp trình duyệt ($0 WAV)
              </button>
              <button
                type="button"
                data-testid="phonic-bgm-engine-lyria"
                onClick={() => setBgmEngine('lyria-api')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  bgmEngine === 'lyria-api'
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-[#1F2631]'
                }`}
              >
                Gemini Lyria API
              </button>
            </div>

            {bgmEngine === 'browser-synth' && (
              <div className="inline-flex items-center gap-1.5">
                <label
                  htmlFor="phonic-bgm-groove-select"
                  className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap"
                >
                  Phong cách:
                </label>
                <select
                  id="phonic-bgm-groove-select"
                  data-testid="phonic-bgm-groove-select"
                  value={selectedBgmGroove}
                  onChange={(e) => setSelectedBgmGroove(e.target.value as BgmGrooveSelection)}
                  className="max-w-[220px] px-2 py-1 rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] text-[11px] font-medium text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/35"
                >
                  {BGM_GROOVE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {bgmEngine === 'lyria-api' && (
              <div className="inline-flex items-center gap-1.5">
                <label
                  htmlFor="phonic-music-model-select"
                  className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap"
                >
                  Model nhạc:
                </label>
                <select
                  id="phonic-music-model-select"
                  data-testid="phonic-music-model-select"
                  value={selectedMusicModel}
                  onChange={(e) => setSelectedMusicModel(e.target.value)}
                  className="max-w-[230px] px-2 py-1 rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] text-[11px] font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/35"
                >
                  <option value="">Mặc định ({serverMusicModel})</option>
                  {musicModelOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5">
          <div className="lg:col-span-6 space-y-1">
            <label htmlFor="phonic-bgm-prompt" className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 block">
              Prompt Nhạc nền (lyria_prompt_en):
            </label>
            <textarea
              id="phonic-bgm-prompt"
              rows={2}
              value={bgmPayload.lyria_prompt_en}
              onChange={(e) => updateBgmField({ lyria_prompt_en: e.target.value })}
              className="w-full rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] p-2 text-xs text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="lg:col-span-2 space-y-1">
            <label htmlFor="phonic-bgm-bpm" className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 block">
              Nhịp (BPM):
            </label>
            <input
              id="phonic-bgm-bpm"
              type="number"
              min={40}
              max={220}
              value={bgmPayload.bpm}
              onChange={(e) =>
                updateBgmField({
                  bpm: Math.max(40, Math.min(220, Number(e.target.value) || 115))
                })
              }
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100"
            />
            <span className="text-[10px] text-slate-500 dark:text-[#8B98AB] block">{bgmProfile.label}</span>
          </div>

          <div className="lg:col-span-2 space-y-1">
            <label htmlFor="phonic-bgm-mood" className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 block">
              Cảm xúc (Mood):
            </label>
            <input
              id="phonic-bgm-mood"
              type="text"
              value={bgmPayload.mood}
              onChange={(e) => updateBgmField({ mood: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] text-xs text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="lg:col-span-2 space-y-1">
            <label htmlFor="phonic-bgm-duck" className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 block">
              Ducking ({Math.round(bgmPayload.ducking_gain * 100)}%):
            </label>
            <input
              id="phonic-bgm-duck"
              type="range"
              min={0.05}
              max={0.8}
              step={0.01}
              value={bgmPayload.ducking_gain}
              onChange={(e) => updateBgmField({ ducking_gain: Number(e.target.value) })}
              className="w-full"
            />
            <label className="inline-flex items-center gap-1 text-[10px] text-slate-600 dark:text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={applyDuckingToBgm}
                onChange={(e) => setApplyDuckingToBgm(e.target.checked)}
              />
              <span>Nén sẵn âm lượng</span>
            </label>
          </div>
        </div>

        <MiniWaveformPlayer
          title="Bản nhạc nền (Background Music)"
          subtitle={
            bgmEngine === 'browser-synth'
              ? activeBgmTake?.engineLabel === 'Browser Offline Synth ($0)'
                ? `${activeBgmTake.voiceLabel} · Stereo WAV ($0 · Mỗi lần bấm tạo biến thể mới)`
                : `${bgmProfile.label} · ${bgmPayload.bpm} BPM · Stereo WAV ($0 · Tự đổi biến thể mỗi lần tạo)`
              : `${activeMusicModelLabel} (Tự động nạp vào Kênh)`
          }
          accent="emerald"
          take={activeBgmTake}
          isGenerating={isGeneratingBgm}
          generateLabel={
            bgmEngine === 'browser-synth'
              ? activeBgmTake
                ? 'Biến thể mới ($0)'
                : 'Tạo Nhạc nền ($0)'
              : 'Tạo bằng Lyria API'
          }
          downloadFileName={`bgm_day_${item.day}_phonic.${
            activeBgmTake?.blob?.type && /mpeg|mp3/i.test(activeBgmTake.blob.type) ? 'mp3' : 'wav'
          }`}
          errorMessage={bgmError}
          onDismissError={() => setBgmError(null)}
          onGenerate={() => void handleGenerateBgm()}
          testIdPrefix="phonic-bgm"
        />
      </div>

      {/* SECTION 3: RENDERED TAKES HISTORY */}
      {takes.length > 0 && (
        <div className="pt-3 border-t border-slate-200 dark:border-[#2A3240] space-y-2">
          <h5 className="text-xs font-bold text-slate-800 dark:text-slate-200">
            Lịch sử bản thu trong phiên ({takes.length})
          </h5>
          <div className="divide-y divide-slate-100 dark:divide-[#212836] rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22]">
            {takes.map((tk) => {
              const isSelected = tk.id === activeVoiceTakeId || tk.id === activeBgmTakeId;
              return (
                <div
                  key={tk.id}
                  className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {tk.kind === 'voiceover' ? 'Giọng đọc' : 'Nhạc nền'}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="text-slate-600 dark:text-slate-400">{tk.voiceLabel}</span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="font-mono text-slate-500 dark:text-[#8B98AB] tabular-nums">
                        {tk.durationSec}s · {(tk.sizeBytes / 1024).toFixed(0)} KB
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-[#8B98AB] truncate">{tk.engineLabel}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        if (tk.kind === 'voiceover') {
                          setActiveVoiceTakeId(tk.id);
                        } else {
                          setActiveBgmTakeId(tk.id);
                        }
                      }}
                      className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                        isSelected
                          ? 'bg-blue-600 text-white shadow-2xs'
                          : 'border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1F2631]'
                      }`}
                    >
                      {isSelected ? 'Đang chọn' : 'Nghe bản này'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void commitTakeToChannel(tk)}
                      className="px-2 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold"
                    >
                      Nạp vào Kênh
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};
