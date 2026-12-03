import { AgentOutput } from '../types/domain';
import {
  BGM_GROOVE_OPTIONS,
  BgmArrangementPlan,
  BgmGrooveOption,
  BgmGrooveSelection,
  BgmGrooveStyle,
  BgmSynthProfile,
  composeBgmArrangement,
  deriveBgmSynthProfileFromPayload,
  encodeStereoPcmToWavBytes,
  midiToFreq
} from './bgmSynthComposer';

export {
  BGM_GROOVE_OPTIONS,
  composeBgmArrangement,
  encodeStereoPcmToWavBytes
};
export type {
  BgmArrangementPlan,
  BgmGrooveOption,
  BgmGrooveSelection,
  BgmGrooveStyle,
  BgmSynthProfile
};

export type PhonicVoicePreset = 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr';
export type PhonicTtsMode = 'dialogue' | 'single' | 'dual';
export type PhonicVoiceEngine = 'edge-free' | 'gemini';
export type PhonicBgmEngine = 'browser-synth' | 'lyria-api';

export interface TtsScriptPayload {
  voice_preset: PhonicVoicePreset;
  speaking_style_prompt: string;
  clean_text_vi: string;
  estimated_duration_sec: number;
}

export interface BgmScriptPayload {
  lyria_prompt_en: string;
  bpm: number;
  mood: string;
  ducking_gain: number;
}

export interface DualSpeakerConfig {
  speakerA: {
    name: string;
    voicePreset: PhonicVoicePreset;
    style: string;
  };
  speakerB: {
    name: string;
    voicePreset: PhonicVoicePreset;
    style: string;
  };
  turns: Array<{
    id: string;
    speakerKey: 'A' | 'B';
    text: string;
  }>;
}

export interface TtsSingleRequest {
  mode: 'single';
  voicePreset: PhonicVoicePreset;
  speakingStylePrompt: string;
  text: string;
  estimatedDurationSec?: number;
  /** Tinh chỉnh tốc độ đọc riêng theo nhân vật/câu (-35 đến +50, đơn vị %) */
  rateDelta?: number;
  /** Tinh chỉnh cao độ riêng cho Edge Neural TTS (-20 đến +20, đơn vị Hz) */
  pitchHz?: number;
  /** Hạt giống giọng cố định (1..2147483646) cho Gemini TTS */
  voiceSeed?: number;
  /** Mã/tên nhân vật cố định để neo bản sắc giọng nói */
  speakerLabel?: string;
  /** Khi bật true: chặn tự động chuyển sang giọng dự phòng Google Translate khi Edge Neural lỗi để không bị đổi giọng nhân vật */
  strictVoiceConsistency?: boolean;
}

export interface TtsDualRequest {
  mode: 'dual';
  speakerA: {
    name: string;
    voicePreset: PhonicVoicePreset;
    style: string;
  };
  speakerB: {
    name: string;
    voicePreset: PhonicVoicePreset;
    style: string;
  };
  turns: Array<{
    speakerKey: 'A' | 'B';
    text: string;
  }>;
  voiceSeed?: number;
  strictVoiceConsistency?: boolean;
}

export type TtsRequestBody = TtsSingleRequest | TtsDualRequest;

export interface EdgeTtsSegmentAudio {
  audioBase64: string;
  mimeType: 'audio/mpeg';
  pauseAfterMs: number;
  rate: string;
  pitch?: string;
  edgeVoice: string;
  playbackMultiplier?: number;
}

export interface EdgeTtsResponseBody {
  segments: EdgeTtsSegmentAudio[];
  model: 'edge-neural-tts';
  provider?: 'edge-neural' | 'free-tts-fallback';
  fallbackUsed?: boolean;
  voiceLabel: string;
  appliedRatesSummary: string;
}

export interface PhonicAudioTake {
  id: string;
  kind: 'voiceover' | 'bgm';
  createdAt: string;
  mode: PhonicTtsMode;
  engineLabel: string;
  voiceLabel: string;
  styleSummary: string;
  scriptPreview: string;
  durationSec: number;
  estimatedDurationSec: number;
  audioUrl: string;
  blob: Blob;
  sizeBytes: number;
}

export interface VoiceCastOption {
  id: PhonicVoicePreset;
  name: string;
  register: string;
  character: string;
  edgeVoiceVi: string;
  bestFor: string;
}

export const VALID_PHONIC_VOICES: readonly PhonicVoicePreset[] = [
  'Puck',
  'Charon',
  'Kore',
  'Fenrir',
  'Zephyr'
];

export const PHONIC_VOICE_CAST: VoiceCastOption[] = [
  {
    id: 'Puck',
    name: 'Puck',
    register: 'Nam trẻ · Năng động',
    character: 'Nhịp nhanh, linh hoạt, thu hút người xem video ngắn',
    edgeVoiceVi: 'vi-VN-NamMinhNeural',
    bestFor: 'Mẹo nhanh, Reels/Shorts/TikTok'
  },
  {
    id: 'Charon',
    name: 'Charon',
    register: 'Nam trầm · Tin cậy',
    character: 'Điềm tĩnh, nội lực, chuẩn giọng kể chuyện/phân tích',
    edgeVoiceVi: 'vi-VN-NamMinhNeural (-4%)',
    bestFor: 'Phân tích chuyên sâu, kể chuyện, ra mắt sản phẩm'
  },
  {
    id: 'Kore',
    name: 'Kore',
    register: 'Nữ ấm · Rõ chữ',
    character: 'Tròn vành rõ chữ, ấm áp, dễ theo dõi từng bước',
    edgeVoiceVi: 'vi-VN-HoaiMyNeural',
    bestFor: 'Hướng dẫn tutorial, podcast, đào tạo'
  },
  {
    id: 'Fenrir',
    name: 'Fenrir',
    register: 'Nam sắc · Dứt khoát',
    character: 'Nhấn mạnh từ khóa, giàu năng lượng hook mở đầu',
    edgeVoiceVi: 'vi-VN-NamMinhNeural (+6%)',
    bestFor: 'Hook quảng cáo, trailer, review tốc độ cao'
  },
  {
    id: 'Zephyr',
    name: 'Zephyr',
    register: 'Nữ sáng · Thân thiện',
    character: 'Tự nhiên, tươi sáng, giàu biểu cảm trò chuyện',
    edgeVoiceVi: 'vi-VN-HoaiMyNeural (+5%)',
    bestFor: 'Lifestyle, review sản phẩm, vlog ngắn'
  }
];

export const PHONIC_VOCAL_CUES: Array<{
  token: string;
  label: string;
  description: string;
}> = [
  { token: '<breath>', label: '<breath>', description: 'Nhịp lấy hơi tự nhiên' },
  { token: '<laugh>', label: '<laugh>', description: 'Cười nhẹ tự nhiên' },
  { token: '<gasp>', label: '<gasp>', description: 'Ngạc nhiên nhẹ' },
  { token: '|yeah|', label: '|yeah|', description: 'Đệm đồng tình (đối thoại)' },
  { token: '|mhm|', label: '|mhm|', description: 'Đệm lắng nghe (đối thoại)' }
];

export const PHONIC_STYLE_QUICK_PROMPTS: Array<{ label: string; prompt: string }> = [
  {
    label: 'Creator Năng động',
    prompt:
      'Giọng nam trẻ trung, năng động, pha chút hối hả ở đoạn đầu và tự tin, chuyên nghiệp ở phần hướng dẫn.'
  },
  {
    label: 'Hướng dẫn Ấm áp',
    prompt:
      'Giọng đọc truyền cảm, ấm áp, phát âm rõ chữ, nhịp điệu vừa phải dễ theo dõi từng bước.'
  },
  {
    label: 'Phát thanh viên Chuẩn',
    prompt:
      'Giọng phát thanh viên chuyên nghiệp, dứt khoát, nhấn trọng tâm vào từ khóa quan trọng.'
  },
  {
    label: 'Kể chuyện Tự nhiên',
    prompt:
      'Giọng kể chuyện tự nhiên như trò chuyện cùng đồng nghiệp, lên xuống ngữ điệu linh hoạt.'
  }
];

export const DEFAULT_PHONIC_SCRIPT: TtsScriptPayload = {
  voice_preset: 'Puck',
  speaking_style_prompt:
    'Giọng nam trẻ trung, năng động, pha chút hối hả ở đoạn đầu và tự tin, chuyên nghiệp ở phần hướng dẫn.',
  clean_text_vi: '',
  estimated_duration_sec: 30
};

export const DEFAULT_PHONIC_BGM: BgmScriptPayload = {
  lyria_prompt_en:
    'Upbeat lo-fi hip hop with a steady driving beat, light synthesizer melodies, corporate productivity vibe, energetic but not distracting, instrumental only.',
  bpm: 115,
  mood: 'Năng động, tích cực, hiệu quả',
  ducking_gain: 0.18
};

export const DEFAULT_DUAL_SPEAKER_CONFIG: DualSpeakerConfig = {
  speakerA: {
    name: 'Minh',
    voicePreset: 'Puck',
    style: 'Giọng nam trẻ trung, năng động, hơi gấp gáp khi nêu vấn đề.'
  },
  speakerB: {
    name: 'Linh',
    voicePreset: 'Kore',
    style: 'Giọng nữ tự tin, điềm tĩnh, hướng dẫn giải pháp rõ ràng và thân thiện.'
  },
  turns: [
    {
      id: 'turn-1',
      speakerKey: 'A',
      text: 'Chào cả nhà! Hôm nay tụi mình sẽ chia sẻ mẹo xử lý công việc nhanh gấp 3 lần chỉ với vài bước đơn giản.'
    },
    {
      id: 'turn-2',
      speakerKey: 'B',
      text: '|mhm| Đúng rồi đó, làm đúng quy trình ngay từ đầu sẽ tiết kiệm rất nhiều thời gian chỉnh sửa về sau.'
    }
  ]
};

export const MAX_SCRIPT_CHARS = 5000;
export const MAX_STYLE_CHARS = 600;
export const MAX_DUAL_TURNS = 24;

export interface ScriptMetrics {
  wordCount: number;
  characterCount: number;
  sentenceCount: number;
  estimatedDurationSec: number;
  targetDurationSec: number;
  targetWpm: number;
  pacingStatus: 'on-target' | 'slightly-fast' | 'slightly-slow' | 'too-dense';
  pacingLabel: string;
}

export function stripVocalCues(text: string): string {
  return text
    .replace(/<[a-z]+>/gi, ' ')
    .replace(/\|[a-z]+\|/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitSentences(text: string): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  return cleaned
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function analyzeScript(text: string, targetDurationSec: number): ScriptMetrics {
  const cleaned = stripVocalCues(text);
  const words = cleaned ? cleaned.split(/\s+/).filter(Boolean) : [];
  const wordCount = words.length;
  const characterCount = text.trim().length;
  const sentenceCount = splitSentences(cleaned).length;

  // Tốc độ đọc tiếng Việt ngắn/creator trung bình ~200 từ/phút (~3.33 từ/giây)
  const estimatedDurationSec = wordCount > 0 ? Math.max(1, Math.round(wordCount / 3.33)) : 0;
  const safeTarget = Math.max(1, Math.round(targetDurationSec || 30));
  const targetWpm = wordCount > 0 ? Math.round((wordCount / safeTarget) * 60) : 0;

  let pacingStatus: ScriptMetrics['pacingStatus'] = 'on-target';
  let pacingLabel = 'Khớp nhịp';

  if (wordCount === 0) {
    pacingStatus = 'slightly-slow';
    pacingLabel = 'Chưa có lời thoại';
  } else if (targetWpm > 245) {
    pacingStatus = 'too-dense';
    pacingLabel = 'Quá dày chữ';
  } else if (targetWpm > 215) {
    pacingStatus = 'slightly-fast';
    pacingLabel = 'Hơi nhanh';
  } else if (targetWpm < 140) {
    pacingStatus = 'slightly-slow';
    pacingLabel = 'Nhịp thư thả';
  }

  return {
    wordCount,
    characterCount,
    sentenceCount,
    estimatedDurationSec,
    targetDurationSec: safeTarget,
    targetWpm,
    pacingStatus,
    pacingLabel
  };
}

function isValidVoice(value: unknown): value is PhonicVoicePreset {
  return typeof value === 'string' && VALID_PHONIC_VOICES.includes(value as PhonicVoicePreset);
}

export function normalizeVoicePreset(raw: unknown, fallback: PhonicVoicePreset = 'Puck'): PhonicVoicePreset {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    const match = VALID_PHONIC_VOICES.find((v) => v.toLowerCase() === trimmed.toLowerCase());
    if (match) return match;
  }
  return fallback;
}

export function parseTtsJsonPayload(
  rawJson: string
): { ok: true; payload: TtsScriptPayload } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Lỗi cú pháp JSON: ${err.message}` : 'Lỗi cú pháp JSON.'
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'JSON lời thoại phải là đối tượng.' };
  }
  const root = parsed as Record<string, unknown>;
  // Hỗ trợ cả định dạng phẳng lẫn định dạng lồng trong platform.voiceover của Channel Studio
  const record =
    root.platform &&
    typeof root.platform === 'object' &&
    (root.platform as Record<string, unknown>).voiceover &&
    typeof (root.platform as Record<string, unknown>).voiceover === 'object'
      ? ((root.platform as Record<string, unknown>).voiceover as Record<string, unknown>)
      : root.voiceover && typeof root.voiceover === 'object'
        ? (root.voiceover as Record<string, unknown>)
        : root;

  const voiceRaw = record.voice_preset;
  if (!isValidVoice(voiceRaw)) {
    return {
      ok: false,
      error: `voice_preset phải thuộc danh sách: ${VALID_PHONIC_VOICES.join(', ')}.`
    };
  }
  const textRaw = record.clean_text_vi;
  if (typeof textRaw !== 'string' || !textRaw.trim()) {
    return { ok: false, error: 'Trường clean_text_vi không được để trống.' };
  }
  const styleRaw = record.speaking_style_prompt;
  const durRaw = record.estimated_duration_sec;
  const durationSec =
    typeof durRaw === 'number' && Number.isFinite(durRaw) && durRaw > 0
      ? Math.round(durRaw)
      : 30;

  return {
    ok: true,
    payload: {
      voice_preset: voiceRaw,
      speaking_style_prompt: typeof styleRaw === 'string' ? styleRaw.trim() : '',
      clean_text_vi: textRaw.trim(),
      estimated_duration_sec: durationSec
    }
  };
}

export function serializeTtsJsonPayload(payload: TtsScriptPayload): string {
  return JSON.stringify(
    {
      voice_preset: payload.voice_preset,
      speaking_style_prompt: payload.speaking_style_prompt,
      clean_text_vi: payload.clean_text_vi,
      estimated_duration_sec: payload.estimated_duration_sec
    },
    null,
    2
  );
}

export function parseBgmJsonPayload(
  rawJson: string
): { ok: true; payload: BgmScriptPayload } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Lỗi cú pháp JSON: ${err.message}` : 'Lỗi cú pháp JSON.'
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'JSON nhạc nền phải là đối tượng.' };
  }
  const root = parsed as Record<string, unknown>;
  const record =
    root.platform &&
    typeof root.platform === 'object' &&
    (root.platform as Record<string, unknown>).background_music &&
    typeof (root.platform as Record<string, unknown>).background_music === 'object'
      ? ((root.platform as Record<string, unknown>).background_music as Record<string, unknown>)
      : root.background_music && typeof root.background_music === 'object'
        ? (root.background_music as Record<string, unknown>)
        : root;

  const promptRaw = record.lyria_prompt_en;
  if (typeof promptRaw !== 'string' || !promptRaw.trim()) {
    return { ok: false, error: 'lyria_prompt_en không được để trống.' };
  }
  const bpmRaw = record.bpm;
  if (typeof bpmRaw !== 'number' || !Number.isFinite(bpmRaw) || bpmRaw < 40 || bpmRaw > 220) {
    return { ok: false, error: 'bpm phải là số từ 40 đến 220.' };
  }
  const moodRaw = typeof record.mood === 'string' ? record.mood.trim() : '';
  const duckRaw = record.ducking_gain;
  const duck =
    typeof duckRaw === 'number' && Number.isFinite(duckRaw) && duckRaw > 0 && duckRaw <= 1
      ? Math.round(duckRaw * 1000) / 1000
      : 0.18;

  return {
    ok: true,
    payload: {
      lyria_prompt_en: promptRaw.trim(),
      bpm: Math.round(bpmRaw),
      mood: moodRaw,
      ducking_gain: duck
    }
  };
}

export function serializeBgmJsonPayload(payload: BgmScriptPayload): string {
  return JSON.stringify(
    {
      lyria_prompt_en: payload.lyria_prompt_en,
      bpm: payload.bpm,
      mood: payload.mood,
      ducking_gain: payload.ducking_gain
    },
    null,
    2
  );
}

export function deriveBgmSynthProfile(
  payload: BgmScriptPayload,
  overrideGroove: BgmGrooveSelection = 'auto'
): BgmSynthProfile {
  return deriveBgmSynthProfileFromPayload(payload, overrideGroove);
}

export function formatTimeClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export interface ValidationSuccess {
  ok: true;
  data: TtsRequestBody;
}

export interface ValidationFailure {
  ok: false;
  error: string;
}

export function validateTtsRequest(body: unknown): ValidationSuccess | ValidationFailure {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Dữ liệu yêu cầu phải là đối tượng JSON.' };
  }
  const raw = body as Record<string, unknown>;

  if (raw.mode === 'single' || ('clean_text_vi' in raw && !('mode' in raw)) || ('textVi' in raw && !('mode' in raw))) {
    const voiceRaw =
      raw.mode === 'single'
        ? raw.voicePreset
        : raw.voice_preset ?? raw.voicePreset ?? 'Kore';
    const textRaw =
      raw.mode === 'single' ? raw.text : raw.clean_text_vi ?? raw.textVi;
    const styleRaw =
      raw.mode === 'single'
        ? raw.speakingStylePrompt
        : raw.speaking_style_prompt ?? raw.speakingStylePrompt;

    const normalizedVoice = normalizeVoicePreset(voiceRaw, 'Kore');
    if (raw.mode === 'single' && !isValidVoice(voiceRaw)) {
      return {
        ok: false,
        error: `voicePreset phải thuộc danh sách: ${VALID_PHONIC_VOICES.join(', ')}.`
      };
    }

    if (typeof textRaw !== 'string' || textRaw.trim().length === 0) {
      return { ok: false, error: 'Nội dung lời thoại (clean_text_vi) không được để trống.' };
    }
    if (textRaw.length > MAX_SCRIPT_CHARS) {
      return {
        ok: false,
        error: `Lời thoại vượt quá giới hạn ${MAX_SCRIPT_CHARS} ký tự.`
      };
    }

    const style = typeof styleRaw === 'string' ? styleRaw.trim() : '';
    if (style.length > MAX_STYLE_CHARS) {
      return {
        ok: false,
        error: `Mô tả phong cách đọc vượt quá giới hạn ${MAX_STYLE_CHARS} ký tự.`
      };
    }

    const rawDuration =
      raw.mode === 'single' ? raw.estimatedDurationSec : raw.estimated_duration_sec;
    const estimatedDurationSec =
      typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration > 0
        ? Math.round(rawDuration)
        : undefined;

    const rawRateDelta = raw.rateDelta;
    const rateDelta =
      typeof rawRateDelta === 'number' && Number.isFinite(rawRateDelta)
        ? Math.max(-35, Math.min(50, Math.round(rawRateDelta)))
        : undefined;

    const rawPitchHz = raw.pitchHz;
    const pitchHz =
      typeof rawPitchHz === 'number' && Number.isFinite(rawPitchHz)
        ? Math.max(-20, Math.min(20, Math.round(rawPitchHz)))
        : undefined;

    const rawVoiceSeed = raw.voiceSeed;
    const voiceSeed =
      typeof rawVoiceSeed === 'number' && Number.isFinite(rawVoiceSeed) && rawVoiceSeed >= 1
        ? Math.max(1, Math.min(2147483646, Math.floor(rawVoiceSeed)))
        : undefined;

    const speakerLabel =
      typeof raw.speakerLabel === 'string' && raw.speakerLabel.trim().length > 0
        ? raw.speakerLabel.trim().slice(0, 80)
        : undefined;

    const strictVoiceConsistency =
      typeof raw.strictVoiceConsistency === 'boolean' ? raw.strictVoiceConsistency : undefined;

    return {
      ok: true,
      data: {
        mode: 'single',
        voicePreset: normalizedVoice,
        speakingStylePrompt: style,
        text: textRaw.trim(),
        ...(estimatedDurationSec ? { estimatedDurationSec } : {}),
        ...(typeof rateDelta === 'number' ? { rateDelta } : {}),
        ...(typeof pitchHz === 'number' ? { pitchHz } : {}),
        ...(typeof voiceSeed === 'number' ? { voiceSeed } : {}),
        ...(speakerLabel ? { speakerLabel } : {}),
        ...(typeof strictVoiceConsistency === 'boolean' ? { strictVoiceConsistency } : {})
      }
    };
  }

  if (raw.mode === 'dual') {
    const speakerA = raw.speakerA as Record<string, unknown> | undefined;
    const speakerB = raw.speakerB as Record<string, unknown> | undefined;
    if (!speakerA || !speakerB) {
      return { ok: false, error: 'Chế độ đối thoại 2 người cần cấu hình cả speakerA và speakerB.' };
    }
    const nameA = typeof speakerA.name === 'string' ? speakerA.name.trim() : '';
    const nameB = typeof speakerB.name === 'string' ? speakerB.name.trim() : '';
    if (!nameA || !nameB) {
      return { ok: false, error: 'Tên 2 người nói không được để trống.' };
    }
    if (nameA.toLowerCase() === nameB.toLowerCase()) {
      return { ok: false, error: 'Tên Người nói A và Người nói B phải khác nhau.' };
    }
    if (!isValidVoice(speakerA.voicePreset) || !isValidVoice(speakerB.voicePreset)) {
      return {
        ok: false,
        error: `Giọng nói phải thuộc danh sách: ${VALID_PHONIC_VOICES.join(', ')}.`
      };
    }
    if (!Array.isArray(raw.turns) || raw.turns.length === 0) {
      return { ok: false, error: 'Chế độ đối thoại cần ít nhất 1 lượt thoại.' };
    }
    if (raw.turns.length > MAX_DUAL_TURNS) {
      return { ok: false, error: `Số lượt thoại không vượt quá ${MAX_DUAL_TURNS}.` };
    }

    const cleanedTurns: TtsDualRequest['turns'] = [];
    let totalChars = 0;
    for (const turn of raw.turns) {
      if (!turn || typeof turn !== 'object') {
        return { ok: false, error: 'Mỗi lượt thoại phải là một đối tượng hợp lệ.' };
      }
      const t = turn as Record<string, unknown>;
      if (t.speakerKey !== 'A' && t.speakerKey !== 'B') {
        return { ok: false, error: 'Mỗi lượt thoại cần chỉ rõ speakerKey là "A" hoặc "B".' };
      }
      if (typeof t.text !== 'string' || t.text.trim().length === 0) {
        return { ok: false, error: 'Lượt thoại không được để trống.' };
      }
      const trimmedText = t.text.trim();
      totalChars += trimmedText.length;
      cleanedTurns.push({ speakerKey: t.speakerKey, text: trimmedText });
    }
    if (totalChars > MAX_SCRIPT_CHARS) {
      return {
        ok: false,
        error: `Tổng độ dài hội thoại vượt quá ${MAX_SCRIPT_CHARS} ký tự.`
      };
    }

    const rawDualSeed = raw.voiceSeed;
    const voiceSeed =
      typeof rawDualSeed === 'number' && Number.isFinite(rawDualSeed) && rawDualSeed >= 1
        ? Math.max(1, Math.min(2147483646, Math.floor(rawDualSeed)))
        : undefined;
    const strictVoiceConsistency =
      typeof raw.strictVoiceConsistency === 'boolean' ? raw.strictVoiceConsistency : undefined;

    return {
      ok: true,
      data: {
        mode: 'dual',
        speakerA: {
          name: nameA,
          voicePreset: speakerA.voicePreset,
          style: typeof speakerA.style === 'string' ? speakerA.style.trim() : ''
        },
        speakerB: {
          name: nameB,
          voicePreset: speakerB.voicePreset,
          style: typeof speakerB.style === 'string' ? speakerB.style.trim() : ''
        },
        turns: cleanedTurns,
        ...(typeof voiceSeed === 'number' ? { voiceSeed } : {}),
        ...(typeof strictVoiceConsistency === 'boolean' ? { strictVoiceConsistency } : {})
      }
    };
  }

  return { ok: false, error: 'mode phải là "single" hoặc "dual".' };
}

export function estimateWavDurationSeconds(wavBytes: Uint8Array): number {
  if (wavBytes.byteLength <= 44) return 0;
  if (
    wavBytes[0] === 0x52 &&
    wavBytes[1] === 0x49 &&
    wavBytes[2] === 0x46 &&
    wavBytes[3] === 0x46
  ) {
    const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
    const byteRate = view.getUint32(28, true);
    if (byteRate > 0) {
      const pcmBytes = wavBytes.byteLength - 44;
      return Math.round((pcmBytes / byteRate) * 10) / 10;
    }
  }
  const pcmBytes = wavBytes.byteLength - 44;
  return Math.round((pcmBytes / 48000) * 10) / 10;
}

export interface EdgeVoiceMapping {
  edgeVoice: string;
  shortLabel: string;
  gender: 'Male' | 'Female';
  baseRateDelta: number;
}

export interface EdgeTtsSegmentPlan {
  text: string;
  rawText: string;
  edgeVoice: string;
  rate: string;
  pitch: string;
  playbackMultiplier: number;
  pauseAfterMs: number;
  segmentRole: 'opening' | 'body' | 'turn';
}

export function mapVoicePresetToEdgeVoice(preset: PhonicVoicePreset): EdgeVoiceMapping {
  switch (preset) {
    case 'Puck':
      return {
        edgeVoice: 'vi-VN-NamMinhNeural',
        shortLabel: 'vi-VN-NamMinhNeural (Puck)',
        gender: 'Male',
        baseRateDelta: 4
      };
    case 'Charon':
      return {
        edgeVoice: 'vi-VN-NamMinhNeural',
        shortLabel: 'vi-VN-NamMinhNeural (Charon)',
        gender: 'Male',
        baseRateDelta: -4
      };
    case 'Fenrir':
      return {
        edgeVoice: 'vi-VN-NamMinhNeural',
        shortLabel: 'vi-VN-NamMinhNeural (Fenrir)',
        gender: 'Male',
        baseRateDelta: 6
      };
    case 'Kore':
      return {
        edgeVoice: 'vi-VN-HoaiMyNeural',
        shortLabel: 'vi-VN-HoaiMyNeural (Kore)',
        gender: 'Female',
        baseRateDelta: -1
      };
    case 'Zephyr':
      return {
        edgeVoice: 'vi-VN-HoaiMyNeural',
        shortLabel: 'vi-VN-HoaiMyNeural (Zephyr)',
        gender: 'Female',
        baseRateDelta: 5
      };
  }
}

export function formatEdgeRatePercent(rateDelta: number): string {
  const clamped = Math.max(-35, Math.min(50, Math.round(rateDelta)));
  return clamped >= 0 ? `+${clamped}%` : `${clamped}%`;
}

export function formatEdgePitchHz(pitchHz: number): string {
  const clamped = Math.max(-20, Math.min(20, Math.round(pitchHz)));
  return clamped >= 0 ? `+${clamped}Hz` : `${clamped}Hz`;
}

export function rateDeltaToPlaybackMultiplier(rateDelta: number): number {
  const clamped = Math.max(-15, Math.min(24, rateDelta));
  return Math.round((1 + clamped / 100) * 100) / 100;
}

export function escapeXmlForSsml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function splitTextForFreeTts(text: string, maxChars = 175): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxChars) return [cleaned];

  const sentences = splitSentences(cleaned);
  const chunks: string[] = [];

  const pushLongClause = (clause: string) => {
    const words = clause.split(/\s+/).filter(Boolean);
    let line = '';
    for (const w of words) {
      if (line && line.length + 1 + w.length > maxChars) {
        chunks.push(line);
        line = w;
      } else {
        line = line ? `${line} ${w}` : w;
      }
    }
    if (line) chunks.push(line);
  };

  let current = '';
  for (const s of sentences) {
    if (s.length > maxChars) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      const subClauses = s.split(/(?<=[,;:])\s+/);
      for (const sc of subClauses) {
        if (sc.length > maxChars) {
          pushLongClause(sc);
        } else if (current && current.length + 1 + sc.length > maxChars) {
          chunks.push(current);
          current = sc;
        } else {
          current = current ? `${current} ${sc}` : sc;
        }
      }
      continue;
    }

    if (current && current.length + 1 + s.length > maxChars) {
      chunks.push(current);
      current = s;
    } else {
      current = current ? `${current} ${s}` : s;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function analyzeStylePromptRates(stylePrompt: string): {
  hasDynamicSplit: boolean;
  openingDelta: number;
  bodyDelta: number;
} {
  const lower = stylePrompt.toLowerCase();
  const wantsUrgentOpening =
    lower.includes('hối hả') ||
    lower.includes('gấp') ||
    lower.includes('đoạn đầu') ||
    lower.includes('urgent') ||
    lower.includes('hook');
  const wantsConfidentBody =
    lower.includes('tự tin') ||
    lower.includes('chuyên nghiệp') ||
    lower.includes('hướng dẫn') ||
    lower.includes('rõ') ||
    lower.includes('confident');
  const wantsEnergetic =
    lower.includes('năng động') ||
    lower.includes('trẻ trung') ||
    lower.includes('nhanh') ||
    lower.includes('energetic') ||
    lower.includes('upbeat') ||
    lower.includes('punchy');
  const wantsCalmSlow =
    lower.includes('chậm') ||
    lower.includes('điềm tĩnh') ||
    lower.includes('ấm áp') ||
    lower.includes('nhẹ nhàng') ||
    lower.includes('calm') ||
    lower.includes('slow');

  if (wantsUrgentOpening && wantsConfidentBody) {
    return { hasDynamicSplit: true, openingDelta: 12, bodyDelta: 2 };
  }
  if (wantsUrgentOpening || wantsEnergetic) {
    return { hasDynamicSplit: false, openingDelta: 8, bodyDelta: 8 };
  }
  if (wantsCalmSlow) {
    return { hasDynamicSplit: false, openingDelta: -6, bodyDelta: -6 };
  }
  return { hasDynamicSplit: false, openingDelta: 0, bodyDelta: 0 };
}

export function planEdgeTtsSegments(req: TtsRequestBody): {
  voiceLabel: string;
  appliedRatesSummary: string;
  segments: EdgeTtsSegmentPlan[];
} {
  if (req.mode === 'dual') {
    const mapA = mapVoicePresetToEdgeVoice(req.speakerA.voicePreset);
    const mapB = mapVoicePresetToEdgeVoice(req.speakerB.voicePreset);
    const segments: EdgeTtsSegmentPlan[] = [];
    for (let i = 0; i < req.turns.length; i++) {
      const turn = req.turns[i];
      const speaker = turn.speakerKey === 'A' ? req.speakerA : req.speakerB;
      const mapping = turn.speakerKey === 'A' ? mapA : mapB;
      const styleRates = analyzeStylePromptRates(speaker.style);
      const cleaned = stripVocalCues(turn.text);
      if (!cleaned) continue;
      const delta = mapping.baseRateDelta + styleRates.openingDelta;
      const subChunks = splitTextForFreeTts(cleaned, 175);
      subChunks.forEach((chunkText, chunkIdx) => {
        const isLastTurnChunk = chunkIdx === subChunks.length - 1;
        segments.push({
          text: escapeXmlForSsml(chunkText),
          rawText: chunkText,
          edgeVoice: mapping.edgeVoice,
          rate: formatEdgeRatePercent(delta),
          pitch: '+0Hz',
          playbackMultiplier: rateDeltaToPlaybackMultiplier(delta),
          pauseAfterMs: isLastTurnChunk ? (i < req.turns.length - 1 ? 200 : 0) : 60,
          segmentRole: 'turn'
        });
      });
    }
    return {
      voiceLabel: `${req.speakerA.name} (${mapA.edgeVoice}) & ${req.speakerB.name} (${mapB.edgeVoice})`,
      appliedRatesSummary: 'Đối thoại tiếng Việt đa giọng',
      segments
    };
  }

  const mapping = mapVoicePresetToEdgeVoice(req.voicePreset);
  const cleanedText = stripVocalCues(req.text);
  const styleRates = analyzeStylePromptRates(req.speakingStylePrompt);
  const explicitRateDelta = typeof req.rateDelta === 'number' ? req.rateDelta : 0;
  const pitchStr = formatEdgePitchHz(typeof req.pitchHz === 'number' ? req.pitchHz : 0);

  let durationNudge = 0;
  if (req.estimatedDurationSec && req.estimatedDurationSec > 0 && typeof req.rateDelta !== 'number') {
    const metrics = analyzeScript(cleanedText, req.estimatedDurationSec);
    if (metrics.estimatedDurationSec > 0) {
      const ratio = metrics.estimatedDurationSec / req.estimatedDurationSec;
      if (ratio > 1.08) {
        durationNudge = Math.min(10, Math.round((ratio - 1) * 40));
      } else if (ratio < 0.92) {
        durationNudge = Math.max(-10, Math.round((ratio - 1) * 40));
      }
    }
  }

  const sentences = splitSentences(cleanedText);
  if (styleRates.hasDynamicSplit && sentences.length >= 3 && typeof req.rateDelta !== 'number') {
    const splitIndex = Math.max(1, Math.min(2, Math.floor(sentences.length * 0.35)));
    const openingText = sentences.slice(0, splitIndex).join(' ');
    const bodyText = sentences.slice(splitIndex).join(' ');

    const openingDelta = mapping.baseRateDelta + styleRates.openingDelta + durationNudge;
    const bodyDelta = mapping.baseRateDelta + styleRates.bodyDelta + durationNudge;
    const openingRate = formatEdgeRatePercent(openingDelta);
    const bodyRate = formatEdgeRatePercent(bodyDelta);

    const segments: EdgeTtsSegmentPlan[] = [];
    const openingChunks = splitTextForFreeTts(openingText, 175);
    const bodyChunks = splitTextForFreeTts(bodyText, 175);

    openingChunks.forEach((chunkText, idx) => {
      const isLast = idx === openingChunks.length - 1;
      segments.push({
        text: escapeXmlForSsml(chunkText),
        rawText: chunkText,
        edgeVoice: mapping.edgeVoice,
        rate: openingRate,
        pitch: pitchStr,
        playbackMultiplier: rateDeltaToPlaybackMultiplier(openingDelta),
        pauseAfterMs: isLast ? 140 : 50,
        segmentRole: 'opening'
      });
    });

    bodyChunks.forEach((chunkText, idx) => {
      const isLast = idx === bodyChunks.length - 1;
      segments.push({
        text: escapeXmlForSsml(chunkText),
        rawText: chunkText,
        edgeVoice: mapping.edgeVoice,
        rate: bodyRate,
        pitch: pitchStr,
        playbackMultiplier: rateDeltaToPlaybackMultiplier(bodyDelta),
        pauseAfterMs: isLast ? 0 : 60,
        segmentRole: 'body'
      });
    });

    return {
      voiceLabel: mapping.shortLabel,
      appliedRatesSummary: `Mở đầu ${openingRate} → Nội dung ${bodyRate}${pitchStr !== '+0Hz' ? ` · Cao độ ${pitchStr}` : ''}`,
      segments
    };
  }

  const singleDelta =
    typeof req.rateDelta === 'number'
      ? explicitRateDelta
      : mapping.baseRateDelta + styleRates.bodyDelta + durationNudge;
  const singleRate = formatEdgeRatePercent(singleDelta);
  const chunks = splitTextForFreeTts(cleanedText, 175);

  return {
    voiceLabel: mapping.shortLabel,
    appliedRatesSummary: `Tốc độ ${singleRate}${pitchStr !== '+0Hz' ? ` · Cao độ ${pitchStr}` : ''}`,
    segments: chunks.map((chunkText, idx) => ({
      text: escapeXmlForSsml(chunkText),
      rawText: chunkText,
      edgeVoice: mapping.edgeVoice,
      rate: singleRate,
      pitch: pitchStr,
      playbackMultiplier: rateDeltaToPlaybackMultiplier(singleDelta),
      pauseAfterMs: idx === chunks.length - 1 ? 0 : 60,
      segmentRole: 'body'
    }))
  };
}

export function encodePcmToWavBytes(samples: Float32Array, sampleRate = 24000): Uint8Array {
  const numChannels = 1;
  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
  view.setUint16(32, numChannels * bytesPerSample, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

export function resampleMonoPcm(
  samples: Float32Array,
  fromRate: number,
  toRate: number
): Float32Array {
  if (fromRate === toRate || samples.length === 0) {
    return samples;
  }
  const ratio = fromRate / toRate;
  const targetLength = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(targetLength);
  for (let i = 0; i < targetLength; i++) {
    const srcIdx = i * ratio;
    const low = Math.floor(srcIdx);
    const high = Math.min(samples.length - 1, low + 1);
    const frac = srcIdx - low;
    out[i] = samples[low] * (1 - frac) + samples[high] * frac;
  }
  return out;
}

export function stitchMonoPcmSegments(
  segments: Array<{ samples: Float32Array; pauseAfterMs: number }>,
  sampleRate: number
): Float32Array {
  const totalSamples = segments.reduce((sum, seg) => {
    const pauseSamples = Math.max(0, Math.round((seg.pauseAfterMs / 1000) * sampleRate));
    return sum + seg.samples.length + pauseSamples;
  }, 0);
  const combined = new Float32Array(totalSamples);
  let offset = 0;
  for (const seg of segments) {
    combined.set(seg.samples, offset);
    offset += seg.samples.length;
    const pauseSamples = Math.max(0, Math.round((seg.pauseAfterMs / 1000) * sampleRate));
    offset += pauseSamples;
  }
  return combined;
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function decodeAndStitchMp3SegmentsToWav(
  segments: EdgeTtsSegmentAudio[]
): Promise<{
  blob: Blob;
  blobUrl: string;
  sizeBytes: number;
  durationSec: number;
}> {
  if (segments.length === 0) {
    throw new Error('Không nhận được đoạn âm thanh nào từ máy chủ Edge Neural TTS.');
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Trình duyệt không hỗ trợ Web Audio API.');
  }
  const targetSampleRate = 24000;
  const ctx = new AudioCtx();
  try {
    const decodedSegments: Array<{ samples: Float32Array; pauseAfterMs: number }> = [];
    for (const seg of segments) {
      const mp3Buffer = base64ToArrayBuffer(seg.audioBase64);
      const audioBuf = await ctx.decodeAudioData(mp3Buffer);
      let mono: Float32Array;
      if (audioBuf.numberOfChannels === 1) {
        mono = audioBuf.getChannelData(0);
      } else {
        mono = new Float32Array(audioBuf.length);
        for (let ch = 0; ch < audioBuf.numberOfChannels; ch++) {
          const chData = audioBuf.getChannelData(ch);
          for (let i = 0; i < audioBuf.length; i++) {
            mono[i] += chData[i] / audioBuf.numberOfChannels;
          }
        }
      }
      const speedMultiplier =
        seg.playbackMultiplier && seg.playbackMultiplier > 0.5 && seg.playbackMultiplier < 1.8
          ? seg.playbackMultiplier
          : 1;
      const resampled = resampleMonoPcm(
        mono,
        audioBuf.sampleRate * speedMultiplier,
        targetSampleRate
      );
      decodedSegments.push({
        samples: resampled,
        pauseAfterMs: seg.pauseAfterMs
      });
    }
    const combinedPcm = stitchMonoPcmSegments(decodedSegments, targetSampleRate);
    const wavBytes = encodePcmToWavBytes(combinedPcm, targetSampleRate);
    const durationSec = Math.round((combinedPcm.length / targetSampleRate) * 10) / 10;
    const blob = new Blob([wavBytes.buffer as ArrayBuffer], { type: 'audio/wav' });
    const blobUrl = URL.createObjectURL(blob);
    return {
      blob,
      blobUrl,
      sizeBytes: wavBytes.byteLength,
      durationSec
    };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

/**
 * Tổng hợp bản nhạc nền Instrumental Stereo WAV 24kHz hoàn toàn miễn phí ngay trên trình duyệt
 * bằng Web Audio OfflineAudioContext — hỗ trợ 8 phong cách beat, đa tông/hợp âm, bassline,
 * drum fills, cấu trúc Intro-Groove-Hook-Outro và biến thể mới mỗi lần tạo.
 */
export async function synthesizeBgmTrackWav(
  payload: BgmScriptPayload,
  durationSec = 30,
  applyDuckingGain = false,
  options?: {
    overrideGroove?: BgmGrooveSelection;
    variationSeed?: number;
    variationNumber?: number;
  }
): Promise<{
  blob: Blob;
  blobUrl: string;
  sizeBytes: number;
  durationSec: number;
  styleLabel: string;
  arrangement: BgmArrangementPlan;
}> {
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  if (!OfflineCtx) {
    throw new Error('Trình duyệt không hỗ trợ OfflineAudioContext để tổng hợp nhạc nền.');
  }

  const sampleRate = 24000;
  const safeDuration = Math.max(5, Math.min(90, Math.round(durationSec || 30)));
  const totalFrames = sampleRate * safeDuration;
  const ctx = new OfflineCtx(2, totalFrames, sampleRate);

  const plan = composeBgmArrangement({
    payload,
    durationSec: safeDuration,
    overrideGroove: options?.overrideGroove ?? 'auto',
    variationSeed: options?.variationSeed,
    variationNumber: options?.variationNumber ?? 1
  });

  // Master bus with gentle dynamics compressor to keep mix cohesive and punchy
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.setValueAtTime(-14, 0);
  compressor.knee.setValueAtTime(18, 0);
  compressor.ratio.setValueAtTime(3.2, 0);
  compressor.attack.setValueAtTime(0.008, 0);
  compressor.release.setValueAtTime(0.18, 0);

  const masterGain = ctx.createGain();
  const baseLevel = applyDuckingGain ? Math.max(0.08, Math.min(1, payload.ducking_gain)) : 0.78;
  masterGain.gain.setValueAtTime(0.001, 0);
  masterGain.gain.linearRampToValueAtTime(baseLevel, 0.35);
  masterGain.gain.setValueAtTime(baseLevel, Math.max(0.5, safeDuration - 1.4));
  masterGain.gain.linearRampToValueAtTime(0.001, safeDuration);

  compressor.connect(masterGain);
  masterGain.connect(ctx.destination);

  const masterFilter = ctx.createBiquadFilter();
  masterFilter.type = 'lowpass';
  masterFilter.frequency.setValueAtTime(plan.filterCutoffHz, 0);
  masterFilter.Q.setValueAtTime(0.7, 0);
  masterFilter.connect(compressor);

  // Subtle stereo delay send for spacious synth/lead/pad depth
  const delaySend = ctx.createGain();
  delaySend.gain.setValueAtTime(
    plan.groove === 'ambient-pad' || plan.groove === 'cinematic-epic' ? 0.34 : 0.2,
    0
  );
  const step16Sec = 60 / plan.bpm / 4;
  const delayL = ctx.createDelay(1.0);
  const delayR = ctx.createDelay(1.0);
  delayL.delayTime.setValueAtTime(Math.min(0.6, step16Sec * 3), 0); // dotted-8th feel
  delayR.delayTime.setValueAtTime(Math.min(0.75, step16Sec * 4.5), 0);
  const delayFbL = ctx.createGain();
  const delayFbR = ctx.createGain();
  delayFbL.gain.setValueAtTime(0.28, 0);
  delayFbR.gain.setValueAtTime(0.24, 0);
  const delayTone = ctx.createBiquadFilter();
  delayTone.type = 'lowpass';
  delayTone.frequency.setValueAtTime(2200, 0);
  const panDelayL = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  const panDelayR = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  if (panDelayL) panDelayL.pan.setValueAtTime(-0.55, 0);
  if (panDelayR) panDelayR.pan.setValueAtTime(0.55, 0);

  delaySend.connect(delayTone);
  delayTone.connect(delayL);
  delayTone.connect(delayR);
  delayL.connect(delayFbL);
  delayFbL.connect(delayR);
  delayR.connect(delayFbR);
  delayFbR.connect(delayL);
  if (panDelayL && panDelayR) {
    delayL.connect(panDelayL);
    delayR.connect(panDelayR);
    panDelayL.connect(compressor);
    panDelayR.connect(compressor);
  } else {
    delayL.connect(compressor);
    delayR.connect(compressor);
  }

  // Helper to route a node through optional stereo panner
  const connectPanned = (srcNode: AudioNode, panVal: number, dest: AudioNode) => {
    if (ctx.createStereoPanner && Math.abs(panVal) > 0.01) {
      const p = ctx.createStereoPanner();
      p.pan.setValueAtTime(Math.max(-1, Math.min(1, panVal)), 0);
      srcNode.connect(p);
      p.connect(dest);
    } else {
      srcNode.connect(dest);
    }
  };

  // Seeded noise buffer for drums/shaker/clap
  const noiseBuf = ctx.createBuffer(1, sampleRate, sampleRate);
  const noiseData = noiseBuf.getChannelData(0);
  let noiseSeed = (plan.seed ^ 0x9e3779b9) >>> 0 || 4219;
  for (let i = 0; i < noiseData.length; i++) {
    noiseSeed = (Math.imul(noiseSeed, 1664525) + 1013904223) >>> 0;
    noiseData[i] = (noiseSeed / 4294967296) * 2 - 1;
  }

  // --- INSTRUMENTS ---
  const triggerKick = (time: number, vel: number) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    const isTrap = plan.groove === 'trap-modern';
    const isEpic = plan.groove === 'cinematic-epic';
    const startHz = isTrap ? 150 : isEpic ? 110 : plan.groove === 'house-upbeat' ? 148 : 128;
    const endHz = isTrap ? 36 : isEpic ? 34 : 44;
    const decay = isTrap ? 0.36 : isEpic ? 0.42 : plan.groove === 'acoustic-folk' ? 0.16 : 0.22;
    osc.frequency.setValueAtTime(startHz, time);
    osc.frequency.exponentialRampToValueAtTime(endHz, time + (isTrap ? 0.12 : 0.09));
    g.gain.setValueAtTime(Math.min(0.95, 0.85 * vel), time);
    g.gain.exponentialRampToValueAtTime(0.001, time + decay);
    osc.connect(g);
    g.connect(masterFilter);
    osc.start(time);
    osc.stop(time + decay + 0.02);
  };

  const triggerSnare = (time: number, vel: number) => {
    const isLofi = plan.groove === 'lofi-corporate';
    const isTrapOrHouse = plan.groove === 'trap-modern' || plan.groove === 'house-upbeat' || plan.groove === 'funk-pop';
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isLofi ? 1450 : isTrapOrHouse ? 2200 : 1850, time);
    bp.Q.setValueAtTime(isTrapOrHouse ? 1.1 : 0.8, time);
    const g = ctx.createGain();
    const decay = isLofi ? 0.13 : plan.groove === 'driving-synth' ? 0.22 : 0.16;
    g.gain.setValueAtTime(0.36 * vel, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + decay);
    src.connect(bp);
    bp.connect(g);
    connectPanned(g, -0.06, masterFilter);
    src.start(time);
    src.stop(time + decay + 0.02);

    // Tonal body punch
    const body = ctx.createOscillator();
    const bg = ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(isLofi ? 165 : 210, time);
    body.frequency.exponentialRampToValueAtTime(95, time + 0.06);
    bg.gain.setValueAtTime(0.24 * vel, time);
    bg.gain.exponentialRampToValueAtTime(0.001, time + 0.08);
    body.connect(bg);
    bg.connect(masterFilter);
    body.start(time);
    body.stop(time + 0.09);
  };

  const triggerHat = (time: number, vel: number, open: boolean) => {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(plan.groove === 'lofi-corporate' ? 5200 : 6800, time);
    const g = ctx.createGain();
    const dur = open ? 0.17 : 0.042;
    g.gain.setValueAtTime(Math.min(0.22, (open ? 0.16 : 0.14) * vel), time);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);
    src.connect(hp);
    hp.connect(g);
    connectPanned(g, 0.22, masterFilter);
    src.start(time);
    src.stop(time + dur + 0.015);
  };

  const triggerPerc = (time: number, vel: number, pitchBoost = 1) => {
    const isTom = plan.groove === 'cinematic-epic' || plan.groove === 'driving-synth';
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = isTom ? 'sine' : 'triangle';
    const baseHz = isTom ? 135 * pitchBoost : 520 * pitchBoost;
    const dur = isTom ? 0.24 : 0.055;
    osc.frequency.setValueAtTime(baseHz, time);
    osc.frequency.exponentialRampToValueAtTime(baseHz * 0.48, time + dur);
    g.gain.setValueAtTime(0.22 * vel, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);
    osc.connect(g);
    connectPanned(g, -0.26, masterFilter);
    osc.start(time);
    osc.stop(time + dur + 0.015);
  };

  const triggerBass = (time: number, midi: number, durSec: number, vel = 0.8) => {
    const freq = midiToFreq(midi);
    const osc = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const g = ctx.createGain();

    const isSawBass =
      plan.groove === 'driving-synth' ||
      plan.groove === 'house-upbeat' ||
      plan.groove === 'funk-pop';
    osc.type = isSawBass ? 'sawtooth' : plan.groove === 'trap-modern' ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(freq, time);
    if (plan.groove === 'trap-modern') {
      // Subtle 808 punch attack
      osc.frequency.setValueAtTime(freq * 1.6, time);
      osc.frequency.exponentialRampToValueAtTime(freq, time + 0.045);
    }

    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(isSawBass ? 680 : 320, time);
    lp.frequency.exponentialRampToValueAtTime(isSawBass ? 240 : 180, time + Math.min(durSec, 0.28));

    const peak = (plan.groove === 'trap-modern' ? 0.44 : 0.32) * vel;
    g.gain.setValueAtTime(0.001, time);
    g.gain.linearRampToValueAtTime(peak, time + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, time + durSec);

    osc.connect(lp);
    lp.connect(g);
    g.connect(masterFilter);
    osc.start(time);
    osc.stop(time + durSec + 0.02);
  };

  const triggerChordVoice = (
    time: number,
    midis: number[],
    lengthSec: number,
    style: 'pad' | 'rhodes' | 'strum' | 'stab',
    intensity: number
  ) => {
    midis.forEach((midi, idx) => {
      const freq = midiToFreq(midi);
      const startAt = style === 'strum' ? time + idx * 0.018 : time;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();

      if (style === 'pad') {
        osc.type = 'sawtooth';
        const osc2 = ctx.createOscillator();
        osc2.type = 'triangle';
        osc2.frequency.setValueAtTime(freq * 1.004, startAt);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1250 + intensity * 700, startAt);
        osc.frequency.setValueAtTime(freq * 0.996, startAt);
        g.gain.setValueAtTime(0.001, startAt);
        g.gain.linearRampToValueAtTime(0.042 * intensity, startAt + Math.min(0.45, lengthSec * 0.3));
        g.gain.exponentialRampToValueAtTime(0.006, startAt + lengthSec);
        osc.connect(lp);
        osc2.connect(lp);
        lp.connect(g);
        const pan = ((idx % 2 === 0 ? -1 : 1) * 0.32);
        connectPanned(g, pan, masterFilter);
        g.connect(delaySend);
        osc.start(startAt);
        osc2.start(startAt);
        osc.stop(startAt + lengthSec + 0.04);
        osc2.stop(startAt + lengthSec + 0.04);
        return;
      }

      osc.type = style === 'stab' ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freq, startAt);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(style === 'rhodes' ? 1650 : style === 'strum' ? 2400 : 2100, startAt);
      lp.frequency.exponentialRampToValueAtTime(680, startAt + Math.min(lengthSec, 0.9));

      const atk = style === 'strum' ? 0.008 : style === 'stab' ? 0.012 : 0.035;
      const peak = (style === 'stab' ? 0.068 : style === 'strum' ? 0.075 : 0.062) * intensity;
      g.gain.setValueAtTime(0.001, startAt);
      g.gain.linearRampToValueAtTime(peak, startAt + atk);
      g.gain.exponentialRampToValueAtTime(0.002, startAt + lengthSec);

      osc.connect(lp);
      lp.connect(g);
      const pan = -0.3 + (idx / Math.max(1, midis.length - 1)) * 0.6;
      connectPanned(g, pan, masterFilter);
      if (style === 'rhodes' || style === 'strum') {
        g.connect(delaySend);
      }
      osc.start(startAt);
      osc.stop(startAt + lengthSec + 0.03);
    });
  };

  const triggerLeadNote = (time: number, midi: number, durSec: number, vel: number, pan: number) => {
    const freq = midiToFreq(midi);
    const osc = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const g = ctx.createGain();

    osc.type =
      plan.groove === 'driving-synth' || plan.groove === 'house-upbeat'
        ? 'sawtooth'
        : plan.groove === 'ambient-pad' || plan.groove === 'cinematic-epic'
          ? 'sine'
          : 'triangle';
    osc.frequency.setValueAtTime(freq, time);

    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(3200, time);
    lp.frequency.exponentialRampToValueAtTime(950, time + Math.min(durSec, 0.45));

    const peak = (plan.groove === 'ambient-pad' ? 0.075 : 0.095) * vel;
    g.gain.setValueAtTime(0.001, time);
    g.gain.linearRampToValueAtTime(peak, time + 0.014);
    g.gain.exponentialRampToValueAtTime(0.001, time + durSec);

    osc.connect(lp);
    lp.connect(g);
    connectPanned(g, pan, masterFilter);
    g.connect(delaySend);
    osc.start(time);
    osc.stop(time + durSec + 0.03);
  };

  // --- RENDER ARRANGEMENT BAR BY BAR (16-STEP RESOLUTION) ---
  const chordStyle: 'pad' | 'rhodes' | 'strum' | 'stab' =
    plan.groove === 'ambient-pad' || plan.groove === 'cinematic-epic'
      ? 'pad'
      : plan.groove === 'acoustic-folk'
        ? 'strum'
        : plan.groove === 'house-upbeat' || plan.groove === 'funk-pop'
          ? 'stab'
          : 'rhodes';

  const melodyMap = new Map(plan.melodySteps.map((m) => [m.step, m]));
  const arpMap = new Map(plan.arpSteps.map((a) => [a.step, a]));
  const hatRollSet = new Set(plan.drumPattern.hatRollSteps || []);

  for (const bar of plan.bars) {
    const barStart = bar.barIndex * 16 * step16Sec;
    if (barStart >= safeDuration - 0.08) break;

    const isIntro = bar.section === 'intro';
    const isHook = bar.section === 'hook';
    const isOutro = bar.section === 'outro';

    // Gently lift filter brightness during hook section
    const sectionCutoff = isHook
      ? Math.min(6800, plan.filterCutoffHz * 1.25)
      : isIntro || isOutro
        ? plan.filterCutoffHz * 0.78
        : plan.filterCutoffHz;
    masterFilter.frequency.setTargetAtTime(sectionCutoff, barStart, 0.25);

    const chordIntensity = isHook ? 1.1 : isIntro || isOutro ? 0.78 : 0.95;

    // Trigger bar chords according to genre style
    if (chordStyle === 'stab') {
      const stabSteps = plan.groove === 'funk-pop' ? [0, 3, 6, 10, 14] : [0, 6, 12];
      for (const s of stabSteps) {
        const t = barStart + s * step16Sec;
        if (t >= safeDuration - 0.08) break;
        triggerChordVoice(t, bar.chordMidis, step16Sec * 2.2, 'stab', chordIntensity);
      }
    } else if (chordStyle === 'strum') {
      const strumSteps = [0, 6, 10, 14];
      for (const s of strumSteps) {
        const t = barStart + s * step16Sec;
        if (t >= safeDuration - 0.08) break;
        triggerChordVoice(t, bar.chordMidis, step16Sec * 4.5, 'strum', chordIntensity);
      }
    } else {
      triggerChordVoice(barStart, bar.chordMidis, step16Sec * 15.6, chordStyle, chordIntensity);
    }

    // Step through 16 sixteenth-notes in this bar
    for (let s = 0; s < 16; s++) {
      const swingOffset = s % 2 === 1 ? step16Sec * plan.swingRatio : 0;
      const t = barStart + s * step16Sec + swingOffset;
      if (t >= safeDuration - 0.06) break;

      // 1. Drums (reduced in intro/outro; fill on steps 12-15 of bar 4/8)
      const drumsActive = !isOutro && plan.groove !== 'ambient-pad';
      if (drumsActive) {
        const kickVel = plan.drumPattern.kick[s];
        const snareVel = plan.drumPattern.snare[s];
        const hatVel = plan.drumPattern.hat[s];
        const percVel = plan.drumPattern.perc[s];

        if (kickVel > 0 && (!isIntro || s === 0 || s === 8)) {
          triggerKick(t, isIntro ? kickVel * 0.7 : kickVel);
        }
        if (snareVel > 0 && !isIntro) {
          triggerSnare(t, snareVel);
        }
        if (hatVel > 0) {
          const isOpen = hatVel >= 0.75;
          triggerHat(t, isIntro ? hatVel * 0.65 : hatVel, isOpen);
          // 32nd-note Trap hi-hat roll
          if (isHook && hatRollSet.has(s) && t + step16Sec * 0.5 < safeDuration - 0.05) {
            triggerHat(t + step16Sec * 0.33, hatVel * 0.82, false);
            triggerHat(t + step16Sec * 0.66, hatVel * 0.95, false);
          }
        }
        if (percVel > 0 && !isIntro) {
          triggerPerc(t, percVel, 1);
        }
        // Subtle 4-bar rhythmic turnaround fill
        if (bar.hasFill && s >= 12) {
          const fillPitch = 1.35 - (s - 12) * 0.14;
          triggerPerc(t, 0.55 + (s - 12) * 0.08, fillPitch);
        }
      } else if (plan.groove === 'ambient-pad' && plan.drumPattern.perc[s] > 0 && isHook) {
        triggerPerc(t, plan.drumPattern.perc[s], 0.8);
      }

      // 2. Bassline
      const bassOffset = plan.bassSteps[s];
      if (typeof bassOffset === 'number' && bassOffset >= 0 && (!isIntro || s === 0)) {
        const bassDur =
          plan.groove === 'driving-synth' || plan.groove === 'house-upbeat'
            ? step16Sec * 1.4
            : step16Sec * 3.2;
        triggerBass(t, bar.bassMidi + bassOffset, bassDur, isHook ? 0.92 : 0.78);
      }

      // 3. Arpeggio shimmer (active on driving-synth, ambient-pad, acoustic-folk, and hook lifts)
      const arp = arpMap.get(s);
      if (
        arp &&
        (isHook ||
          plan.groove === 'driving-synth' ||
          plan.groove === 'ambient-pad' ||
          plan.groove === 'cinematic-epic')
      ) {
        const toneMidi = bar.chordMidis[arp.chordToneIdx % bar.chordMidis.length] + arp.octaveShift;
        triggerLeadNote(
          t,
          toneMidi,
          step16Sec * 1.6,
          arp.velocity * (isHook ? 0.85 : 0.55),
          s % 4 < 2 ? -0.3 : 0.3
        );
      }

      // 4. Melodic motif (steps up slightly in hook bars for momentum)
      const mel = melodyMap.get(s);
      if (mel && !isIntro) {
        const octaveLift = isHook && bar.barIndex % 2 === 1 ? 12 : 0;
        const barColorShift = bar.barIndex % 4 === 3 && s >= 10 ? 2 : 0;
        triggerLeadNote(
          t,
          mel.midi + octaveLift + barColorShift,
          step16Sec * (mel.durationSteps + 0.6),
          mel.velocity * (isOutro ? 0.65 : isHook ? 1.0 : 0.82),
          -0.18
        );
      }
    }
  }

  const rendered = await ctx.startRendering();
  const leftPcm = rendered.getChannelData(0);
  const rightPcm = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : leftPcm;
  const wavBytes = encodeStereoPcmToWavBytes(leftPcm, rightPcm, sampleRate);
  const blob = new Blob([wavBytes.buffer as ArrayBuffer], { type: 'audio/wav' });
  const blobUrl = URL.createObjectURL(blob);

  return {
    blob,
    blobUrl,
    sizeBytes: wavBytes.byteLength,
    durationSec: safeDuration,
    styleLabel: plan.signatureSummary,
    arrangement: plan
  };
}

/**
 * Tự động nạp cấu hình Voiceover & BGM trực tiếp từ Agent 6b (`video_gen`) hoặc Agent 4 (`script`)
 * của Channel Studio vào Phonic Studio mà không cần copy-paste tay.
 */
export function buildPhonicPayloadsFromChannelOutputs(
  videoOutput?: Pick<AgentOutput, 'result'> | null,
  scriptOutput?: Pick<AgentOutput, 'result'> | null
): {
  voicePayload: TtsScriptPayload;
  bgmPayload: BgmScriptPayload;
  hasLiveVoiceScript: boolean;
  hasLiveBgmPrompt: boolean;
} {
  const videoPlatform = (videoOutput?.result?.platform || {}) as Record<string, unknown>;
  const voiceRaw = (videoPlatform.voiceover || {}) as Record<string, unknown>;
  const bgmRaw = (videoPlatform.background_music || {}) as Record<string, unknown>;

  let fallbackText = '';
  if (Array.isArray(videoPlatform.scene_clips)) {
    fallbackText = (videoPlatform.scene_clips as Array<Record<string, unknown>>)
      .map((c) => String(c.spoken_line_vi || '').trim())
      .filter(Boolean)
      .join(' ');
  }
  if (!fallbackText && scriptOutput?.result) {
    const scriptPlatform = (scriptOutput.result.platform || {}) as Record<string, unknown>;
    const scriptCore = (scriptOutput.result.core || {}) as Record<string, unknown>;
    const directScript =
      (typeof scriptPlatform.voiceover_clean === 'string' && scriptPlatform.voiceover_clean) ||
      (typeof scriptPlatform.script === 'string' && scriptPlatform.script) ||
      (typeof scriptCore.script === 'string' && scriptCore.script) ||
      '';
    fallbackText = directScript.trim();
  }

  const cleanTextVi = String(voiceRaw.clean_text_vi || fallbackText || '').trim();
  const estDur =
    typeof voiceRaw.estimated_duration_sec === 'number' && voiceRaw.estimated_duration_sec > 0
      ? Math.round(voiceRaw.estimated_duration_sec)
      : cleanTextVi
        ? Math.max(10, Math.round(cleanTextVi.split(/\s+/).length / 3.33))
        : DEFAULT_PHONIC_SCRIPT.estimated_duration_sec;

  const voicePayload: TtsScriptPayload = {
    voice_preset: normalizeVoicePreset(voiceRaw.voice_preset, DEFAULT_PHONIC_SCRIPT.voice_preset),
    speaking_style_prompt:
      String(voiceRaw.speaking_style_prompt || '').trim() ||
      DEFAULT_PHONIC_SCRIPT.speaking_style_prompt,
    clean_text_vi: cleanTextVi,
    estimated_duration_sec: estDur
  };

  const lyriaPrompt = String(bgmRaw.lyria_prompt_en || '').trim();
  const bpm =
    typeof bgmRaw.bpm === 'number' && Number.isFinite(bgmRaw.bpm) && bgmRaw.bpm >= 40 && bgmRaw.bpm <= 220
      ? Math.round(bgmRaw.bpm)
      : DEFAULT_PHONIC_BGM.bpm;
  const duckingGain =
    typeof bgmRaw.ducking_gain === 'number' && bgmRaw.ducking_gain > 0 && bgmRaw.ducking_gain <= 1
      ? Math.round(bgmRaw.ducking_gain * 1000) / 1000
      : DEFAULT_PHONIC_BGM.ducking_gain;

  const bgmPayload: BgmScriptPayload = {
    lyria_prompt_en: lyriaPrompt || DEFAULT_PHONIC_BGM.lyria_prompt_en,
    bpm,
    mood: String(bgmRaw.mood || '').trim() || DEFAULT_PHONIC_BGM.mood,
    ducking_gain: duckingGain
  };

  return {
    voicePayload,
    bgmPayload,
    hasLiveVoiceScript: Boolean(cleanTextVi),
    hasLiveBgmPrompt: Boolean(lyriaPrompt)
  };
}
