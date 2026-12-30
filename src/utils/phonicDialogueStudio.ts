import { AgentOutput, ChannelCharacter } from '../types/domain';
import {
  encodePcmToWavBytes,
  normalizeVoicePreset,
  PhonicVoiceEngine,
  PhonicVoicePreset,
  resampleMonoPcm,
  splitSentences,
  stitchMonoPcmSegments,
  stripVocalCues
} from './phonicStudioEngine';

export const NARRATOR_SPEAKER_ID = 'NARRATOR';

export interface PhonicSpeakerProfile {
  id: string;
  characterId?: string;
  code: string;
  name: string;
  roleVi: string;
  voicePreset: PhonicVoicePreset;
  voiceStyleVi: string;
  voiceAccentVi?: string;
  rateDelta: number;
  pitchHz: number;
  /** Hạt giống giọng cố định (1..2147483646) đảm bảo cùng 1 nhân vật giữ nguyên chất giọng khi render nhiều lần */
  voiceSeed: number;
  isLockedOnChannel: boolean;
  isNarrator: boolean;
}

export interface DialogueLineTake {
  blob: Blob | null;
  audioUrl: string;
  wavBytes: Uint8Array;
  durationSec: number;
  sizeBytes: number;
  engineLabel: string;
  voiceLabel: string;
  contentHash: string;
  renderedAt: string;
}

export interface DialogueLineItem {
  id: string;
  sceneNumber: number | null;
  speakerId: string;
  text: string;
  styleOverride: string;
  rateOffsetOverride: number;
  pauseAfterMs: number;
  renderState: 'idle' | 'rendering' | 'ready' | 'error';
  errorMessage: string | null;
  take: DialogueLineTake | null;
}

export interface DialogueTimelineEntry {
  lineId: string;
  index: number;
  sceneNumber: number | null;
  speakerId: string;
  speakerName: string;
  text: string;
  startSec: number;
  endSec: number;
  pauseAfterMs: number;
}

export interface StitchedDialogueMaster {
  wavBytes: Uint8Array;
  blob: Blob;
  audioUrl: string;
  sizeBytes: number;
  totalDurationSec: number;
  lineCount: number;
  timelineEntries: DialogueTimelineEntry[];
  srtWithSpeaker: string;
  srtClean: string;
  createdAt: string;
}

export interface SuggestedVoiceSpec {
  voicePreset: PhonicVoicePreset;
  voiceStyleVi: string;
  rateDelta: number;
  pitchHz: number;
}

export const DIALOGUE_EMOTION_PRESETS: Array<{ label: string; style: string }> = [
  { label: 'Mặc định nhân vật', style: '' },
  { label: 'Ấm áp · Chân thành', style: 'Giọng ấm áp, chân thành, nhấn nhẹ nhàng giàu tình cảm.' },
  { label: 'Căng thẳng · Nghiêm nghị', style: 'Giọng dứt khoát, hơi căng thẳng, ngắt nhịp rõ ràng.' },
  { label: 'Bất ngờ · Gấp gáp', style: 'Giọng bất ngờ, nhịp nói nhanh hơn bình thường, giàu cảm xúc.' },
  { label: 'Chậm rãi · Xúc động', style: 'Giọng chậm rãi, nghẹn nhẹ xúc động, hạ tông cuối câu.' },
  { label: 'Vui vẻ · Thân thiện', style: 'Giọng tươi sáng, vui vẻ, cười nhẹ tự nhiên khi nói.' }
];

function stripViAccentsLower(input?: string | null): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function slugifyFileSegment(input: string, fallback: string): string {
  const cleaned = stripViAccentsLower(input)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned ? cleaned.slice(0, 28) : fallback;
}

export const VOICE_SEED_MIN = 1;
export const VOICE_SEED_MAX = 2147483646;

/**
 * Chuẩn hóa hoặc tự sinh hạt giống giọng (voiceSeed) hoàn toàn xác định (FNV-1a 31-bit)
 * từ `(channelId, speakerCode, voicePreset)` để cùng 1 nhân vật luôn nhận cùng 1 mã giọng
 * qua mọi lần render và mọi tập video.
 */
export function computeCharacterVoiceSeed(params: {
  channelId?: string | null;
  speakerCode: string;
  voicePreset: PhonicVoicePreset;
  customSeed?: number | null;
}): number {
  if (
    typeof params.customSeed === 'number' &&
    Number.isFinite(params.customSeed) &&
    params.customSeed >= VOICE_SEED_MIN
  ) {
    return Math.min(VOICE_SEED_MAX, Math.floor(params.customSeed));
  }

  const key = [
    String(params.channelId || 'default_channel').trim().toLowerCase(),
    String(params.speakerCode || 'SPEAKER').trim().toUpperCase(),
    String(params.voicePreset || 'Kore').trim()
  ].join('|');

  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  const positive31 = hash & 0x7fffffff;
  return Math.max(VOICE_SEED_MIN, Math.min(VOICE_SEED_MAX, positive31 || 104729));
}

/**
 * Tạo hạt giống giọng mới (khác mã cũ) khi người dùng chủ động muốn đổi thử sắc thái timbre khác cho nhân vật.
 */
export function rollNextCharacterVoiceSeed(currentSeed: number): number {
  const safeCurr = Math.max(VOICE_SEED_MIN, Math.min(VOICE_SEED_MAX, Math.floor(currentSeed || 1)));
  // LCG bước nhảy lớn nhưng nằm gọn trong 31-bit dương, luôn khác giá trị cũ
  const next = ((safeCurr * 1664525 + 1013904223) >>> 0) & 0x7fffffff;
  const bounded = Math.max(VOICE_SEED_MIN, Math.min(VOICE_SEED_MAX, next || 135791));
  return bounded === safeCurr ? (bounded % (VOICE_SEED_MAX - 1)) + 1 : bounded;
}

/**
 * Ghép chỉ dẫn giọng nói nhất quán cho nhân vật:
 * - LUÔN giữ nguyên bản sắc giọng gốc (`baseVoiceStyleVi`, độ tuổi, giới tính, vùng miền, âm sắc).
 * - Chỉ bổ sung `lineStyleOverride` như sắc thái diễn xuất phụ cho câu đó, TUYỆT ĐỐI không ghi đè chất giọng gốc.
 * - Với Gemini TTS: ánh xạ thêm tốc độ (`rateDelta`) và cao độ (`pitchHz`) thành chỉ dẫn âm vực/nhịp nói cố định.
 */
export function composeConsistentVoiceStylePrompt(params: {
  speakerName?: string;
  speakerCode?: string;
  voicePreset: PhonicVoicePreset;
  baseVoiceStyleVi?: string;
  lineStyleOverride?: string;
  rateDelta?: number;
  pitchHz?: number;
  engine: PhonicVoiceEngine;
}): string {
  const baseStyle = String(params.baseVoiceStyleVi || '').trim();
  const override = String(params.lineStyleOverride || '').trim();
  const cleanName = String(params.speakerName || params.speakerCode || '').trim();

  if (params.engine === 'edge-free') {
    // Edge Neural dùng trực tiếp voicePreset + rateDelta + pitchHz cố định; giữ style gọn gàng không gây xung đột
    if (baseStyle && override && baseStyle !== override) {
      return `${baseStyle} ${override}`.slice(0, 600);
    }
    return (baseStyle || override).slice(0, 600);
  }

  const parts: string[] = [];
  const identityAnchor = cleanName
    ? `Nhân vật ${cleanName} (giọng chuẩn ${params.voicePreset})`
    : `Giọng chuẩn ${params.voicePreset}`;
  parts.push(
    baseStyle
      ? `${identityAnchor}: ${baseStyle}`
      : `${identityAnchor}: Giọng tiếng Việt tự nhiên, phát âm tròn vành rõ chữ.`
  );

  const pitchHz = typeof params.pitchHz === 'number' && Number.isFinite(params.pitchHz) ? params.pitchHz : 0;
  const rateDelta =
    typeof params.rateDelta === 'number' && Number.isFinite(params.rateDelta) ? params.rateDelta : 0;

  const acousticNotes: string[] = [];
  if (pitchHz <= -6) acousticNotes.push('âm vực trầm sâu, ổn định');
  else if (pitchHz <= -2) acousticNotes.push('âm vực hơi trầm ấm');
  else if (pitchHz >= 6) acousticNotes.push('âm vực cao sáng, trẻ trung');
  else if (pitchHz >= 2) acousticNotes.push('âm vực hơi sáng rõ');

  if (rateDelta <= -8) acousticNotes.push('nhịp nói chậm rãi, thong thả');
  else if (rateDelta <= -3) acousticNotes.push('nhịp nói hơi chậm, điềm tĩnh');
  else if (rateDelta >= 8) acousticNotes.push('nhịp nói nhanh gọn, dứt khoát');
  else if (rateDelta >= 3) acousticNotes.push('nhịp nói hơi nhanh, linh hoạt');

  if (acousticNotes.length > 0) {
    parts.push(`Đặc trưng cố định: ${acousticNotes.join(', ')}.`);
  }

  parts.push(
    'Khóa nhất quán giọng nói: giữ cố định 100% cùng một chất giọng, độ tuổi, vùng miền và âm sắc xuyên suốt mọi lần thu.'
  );

  if (override && override !== baseStyle) {
    parts.push(`Sắc thái diễn xuất riêng cho câu này (không thay đổi chất giọng gốc): ${override}`);
  }

  return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 600);
}

const FEMALE_ROLE_REGEX =
  /\b(me|ma|ba|co|chi|vo|con dau|nang dau|co dau|nu|gai|em gai|ban gai|lan|linh|mai|hoa|huong|thao|ngoc|trang|hanh|nhung|yen|vy|nhi|thu|quynh|woman|female|mother|wife|daughter|girl|lady)\b/i;

const MALE_ROLE_REGEX =
  /\b(bo|ba|cha|ong|anh|chu|chong|nam|trai|con trai|em trai|ban trai|minh|nam|hung|tuan|dung|huy|khanh|long|duc|quang|son|thanh|tri|hoang|man|male|father|husband|boy|gentleman)\b/i;

const ELDER_ROLE_REGEX =
  /\b(me chong|bo chong|ba chong|ong|ba|trung nien|lon tuoi|gia|senior|older|elderly|5[0-9]|6[0-9]|7[0-9])\b/i;

/**
 * Tự gợi ý giọng mẫu, tốc độ và cao độ phân biệt theo vai trò / giới tính / độ tuổi
 * để nhiều nhân vật trong cùng một cảnh (kể cả khi dùng Edge Neural $0) vẫn phân biệt rõ ràng.
 */
export function suggestDefaultVoiceForCharacter(
  character: Pick<ChannelCharacter, 'name' | 'roleVi' | 'visualDnaVi' | 'visualDnaEn' | 'code'>,
  slotIndex = 0
): SuggestedVoiceSpec {
  const rawLower = `${character.name || ''} ${character.roleVi || ''} ${character.visualDnaVi || ''} ${character.visualDnaEn || ''}`.toLowerCase();
  const haystack = stripViAccentsLower(rawLower);
  const isExplicitFemale =
    /\b(me chong|me vo|me de|me ruot|con dau|nang dau|co dau|em gai|ban gai|chi gai|phu nu|nu gioi|co gai)\b/.test(
      haystack
    ) || /(^|\s)(bà|mẹ|má|chị|vợ|nữ)(\s|$)/i.test(rawLower);
  const isExplicitMale =
    /\b(bo chong|cha chong|ba chong|bo vo|con trai|em trai|ban trai|anh trai|nam gioi|nguoi chong|dan ong)\b/.test(
      haystack
    ) ||
    (/(^|\s)(ông|bố|cha|anh|chồng|nam)(\s|$)/i.test(rawLower) && !isExplicitFemale);

  const isFemale = isExplicitFemale || (FEMALE_ROLE_REGEX.test(haystack) && !isExplicitMale && !/\bchong\b/.test(haystack));
  const isMale = !isFemale && (isExplicitMale || MALE_ROLE_REGEX.test(haystack));
  const isElder = ELDER_ROLE_REGEX.test(haystack);

  if (isFemale) {
    if (isElder) {
      return {
        voicePreset: 'Kore',
        voiceStyleVi: 'Giọng phụ nữ trung niên trầm ấm, rõ chữ, điềm đạm và có uy.',
        rateDelta: -6,
        pitchHz: -6
      };
    }
    const femaleVariants: SuggestedVoiceSpec[] = [
      {
        voicePreset: 'Zephyr',
        voiceStyleVi: 'Giọng nữ trẻ tự nhiên, sáng rõ, biểu cảm gần gũi và giàu cảm xúc.',
        rateDelta: 3,
        pitchHz: 4
      },
      {
        voicePreset: 'Kore',
        voiceStyleVi: 'Giọng nữ ấm áp, tròn vành rõ chữ, điềm tĩnh và đáng tin cậy.',
        rateDelta: 0,
        pitchHz: 2
      }
    ];
    return femaleVariants[slotIndex % femaleVariants.length];
  }

  if (isMale) {
    if (isElder) {
      return {
        voicePreset: 'Charon',
        voiceStyleVi: 'Giọng nam trung niên trầm ấm, chậm rãi, chững chạc và sâu sắc.',
        rateDelta: -6,
        pitchHz: -8
      };
    }
    const maleVariants: SuggestedVoiceSpec[] = [
      {
        voicePreset: 'Charon',
        voiceStyleVi: 'Giọng nam trầm ấm, điềm tĩnh, tự nhiên như trò chuyện đời thường.',
        rateDelta: -3,
        pitchHz: -4
      },
      {
        voicePreset: 'Puck',
        voiceStyleVi: 'Giọng nam trẻ năng động, linh hoạt, nhịp nói rõ ràng cuốn hút.',
        rateDelta: 6,
        pitchHz: 2
      },
      {
        voicePreset: 'Fenrir',
        voiceStyleVi: 'Giọng nam sắc nét, dứt khoát, nhấn mạnh cao trào tốt.',
        rateDelta: 6,
        pitchHz: -2
      }
    ];
    return maleVariants[slotIndex % maleVariants.length];
  }

  // Fallback luân phiên nếu chưa rõ giới tính
  const fallbackPool: SuggestedVoiceSpec[] = [
    {
      voicePreset: 'Kore',
      voiceStyleVi: 'Giọng đọc tự nhiên, ấm áp, phát âm rõ ràng.',
      rateDelta: 0,
      pitchHz: 0
    },
    {
      voicePreset: 'Puck',
      voiceStyleVi: 'Giọng nam trẻ trung, mạch lạc, nhịp điệu tự nhiên.',
      rateDelta: 3,
      pitchHz: 2
    },
    {
      voicePreset: 'Zephyr',
      voiceStyleVi: 'Giọng nữ sáng, thân thiện, truyền cảm.',
      rateDelta: 3,
      pitchHz: 4
    },
    {
      voicePreset: 'Charon',
      voiceStyleVi: 'Giọng trầm điềm tĩnh, nhấn nhá có chiều sâu.',
      rateDelta: -3,
      pitchHz: -4
    }
  ];
  return fallbackPool[slotIndex % fallbackPool.length];
}

export function buildDefaultNarratorProfile(
  preferredPreset: PhonicVoicePreset = 'Charon',
  preferredStyle?: string,
  channelId?: string
): PhonicSpeakerProfile {
  return {
    id: NARRATOR_SPEAKER_ID,
    code: NARRATOR_SPEAKER_ID,
    name: 'Người dẫn chuyện',
    roleVi: 'Lời dẫn / Voiceover ngoài khung hình',
    voicePreset: preferredPreset,
    voiceStyleVi:
      preferredStyle?.trim() ||
      'Giọng kể chuyện truyền cảm, điềm tĩnh, nhấn nhịp rõ ràng để dẫn dắt cảm xúc.',
    rateDelta: 0,
    pitchHz: 0,
    voiceSeed: computeCharacterVoiceSeed({
      channelId,
      speakerCode: NARRATOR_SPEAKER_ID,
      voicePreset: preferredPreset
    }),
    isLockedOnChannel: false,
    isNarrator: true
  };
}

/**
 * Xây dựng Bảng Dàn Giọng Kênh từ Character Bible (`ChannelCharacter[]`) + vai `NARRATOR`.
 * Ưu tiên tuyệt đối giọng đã khóa trên `ChannelCharacter`; nếu chưa khóa thì tự gợi ý giọng phân biệt.
 */
export function buildChannelVoiceCast(
  characters: ChannelCharacter[],
  narratorVoiceFallback?: { voicePreset?: PhonicVoicePreset; style?: string; channelId?: string }
): PhonicSpeakerProfile[] {
  const cast: PhonicSpeakerProfile[] = [];
  const usedCodeSet = new Set<string>();
  const usedPresetCounts = new Map<string, number>();

  characters.forEach((ch, idx) => {
    const code = String(ch.code || `CHAR_${String(idx + 1).padStart(2, '0')}`)
      .trim()
      .toUpperCase();
    if (usedCodeSet.has(code)) return;
    usedCodeSet.add(code);

    const firstPass = suggestDefaultVoiceForCharacter(ch, 0);
    const repeatCount = usedPresetCounts.get(firstPass.voicePreset) || 0;
    const suggested = repeatCount > 0 ? suggestDefaultVoiceForCharacter(ch, repeatCount) : firstPass;
    usedPresetCounts.set(suggested.voicePreset, (usedPresetCounts.get(suggested.voicePreset) || 0) + 1);
    const hasSavedPreset = Boolean(ch.voicePreset);
    const voicePreset = hasSavedPreset
      ? normalizeVoicePreset(ch.voicePreset, suggested.voicePreset)
      : suggested.voicePreset;
    const baseVoiceStyleVi =
      typeof ch.voiceStyleVi === 'string' && ch.voiceStyleVi.trim().length > 0
        ? ch.voiceStyleVi.trim()
        : suggested.voiceStyleVi;
    const voiceAccentVi =
      typeof ch.voiceAccentVi === 'string' && ch.voiceAccentVi.trim().length > 0
        ? ch.voiceAccentVi.trim()
        : undefined;
    const voiceStyleVi =
      voiceAccentVi && !baseVoiceStyleVi.toLowerCase().includes(voiceAccentVi.toLowerCase())
        ? `${voiceAccentVi}. ${baseVoiceStyleVi}`
        : baseVoiceStyleVi;
    const rateDelta =
      typeof ch.voiceRateDelta === 'number' && Number.isFinite(ch.voiceRateDelta)
        ? Math.max(-20, Math.min(25, Math.round(ch.voiceRateDelta)))
        : suggested.rateDelta;
    const pitchHz =
      typeof ch.voicePitchHz === 'number' && Number.isFinite(ch.voicePitchHz)
        ? Math.max(-12, Math.min(12, Math.round(ch.voicePitchHz)))
        : suggested.pitchHz;
    const voiceSeed = computeCharacterVoiceSeed({
      channelId: ch.channelId || narratorVoiceFallback?.channelId,
      speakerCode: code,
      voicePreset,
      customSeed: ch.voiceSeed
    });

    cast.push({
      id: code,
      characterId: ch.id,
      code,
      name: ch.name?.trim() || code,
      roleVi: ch.roleVi?.trim() || 'Nhân vật trong kênh',
      voicePreset,
      voiceStyleVi,
      ...(voiceAccentVi ? { voiceAccentVi } : {}),
      rateDelta,
      pitchHz,
      voiceSeed,
      isLockedOnChannel: hasSavedPreset,
      isNarrator: false
    });
  });

  cast.push(
    buildDefaultNarratorProfile(
      narratorVoiceFallback?.voicePreset || 'Charon',
      narratorVoiceFallback?.style,
      narratorVoiceFallback?.channelId || characters[0]?.channelId
    )
  );
  return cast;
}

function matchSpeakerIdByLabel(
  rawLabel: string,
  cast: PhonicSpeakerProfile[]
): string | null {
  const cleaned = rawLabel
    .replace(/^[*_[\]()\s-]+|[*_[\]()\s:-]+$/g, '')
    .trim();
  if (!cleaned) return null;

  const upper = cleaned.toUpperCase();
  const norm = stripViAccentsLower(cleaned);

  if (
    /^(narrator|voiceover|vo|dan chuyen|nguoi dan chuyen|nguoi ke|mc|thuyet minh|loi dan)$/i.test(
      norm
    ) ||
    norm.includes('nguoi dan chuyen') ||
    norm.includes('voiceover')
  ) {
    return NARRATOR_SPEAKER_ID;
  }

  // 1. Exact or unpadded code match (e.g. CHAR_01, CHAR_2, or "CHAR_01 Minh")
  const codeMatch = upper.match(/\bCHAR[\s_-]*(\d{1,3})\b/);
  if (codeMatch) {
    const paddedCode = `CHAR_${String(Number.parseInt(codeMatch[1], 10)).padStart(2, '0')}`;
    const foundByCode = cast.find((s) => s.code.toUpperCase() === paddedCode);
    if (foundByCode) return foundByCode.id;
  }

  // 2. Exact name or role match
  for (const speaker of cast) {
    if (speaker.isNarrator) continue;
    const sName = stripViAccentsLower(speaker.name);
    const sRole = stripViAccentsLower(speaker.roleVi);
    if (sName && (norm === sName || norm.includes(sName) || sName.includes(norm))) {
      return speaker.id;
    }
    if (sRole && sRole.length >= 3 && (norm === sRole || norm.includes(sRole))) {
      return speaker.id;
    }
  }

  return null;
}

function parsePrefixedDialogueLine(
  rawLine: string,
  cast: PhonicSpeakerProfile[]
): { speakerId: string | null; text: string } {
  const trimmed = rawLine
    .replace(/^[-•*]\s*/, '')
    .trim();
  if (!trimmed) return { speakerId: null, text: '' };

  // Pattern: "**CHAR_01 Minh**: Xin chào" or "[Mẹ chồng]: Con ngồi xuống đi" or "Lan: Vâng ạ"
  const prefixMatch = trimmed.match(
    /^(?:\*\*|\[)?([A-Za-zÀ-ỹ0-9_()\s-]{2,42})(?:\*\*|\])?\s*[:：]\s*(.+)$/
  );
  if (prefixMatch) {
    const labelPart = prefixMatch[1].trim();
    const spokenPart = prefixMatch[2]
      .trim()
      .replace(/^["“”'«]+|["“”'»]+$/g, '')
      .trim();
    const matched = matchSpeakerIdByLabel(labelPart, cast);
    if (matched && spokenPart) {
      return { speakerId: matched, text: spokenPart };
    }
  }

  return {
    speakerId: null,
    text: trimmed.replace(/^["“”'«]+|["“”'»]+$/g, '').trim()
  };
}

function resolveDefaultSpeakerForScene(
  clip: Record<string, unknown>,
  cast: PhonicSpeakerProfile[],
  sceneIndex: number
): string {
  const explicitSpeaker = String(
    clip.speaker_code || clip.speaker_id || clip.speaker || clip.speaker_name || ''
  ).trim();
  if (explicitSpeaker) {
    const matched = matchSpeakerIdByLabel(explicitSpeaker, cast);
    if (matched) return matched;
  }

  const charsPresent = Array.isArray(clip.characters_present)
    ? (clip.characters_present as unknown[]).map((c) => String(c || '').trim())
    : [];
  for (const cp of charsPresent) {
    const matched = matchSpeakerIdByLabel(cp, cast);
    if (matched) return matched;
  }

  const nonNarrators = cast.filter((s) => !s.isNarrator);
  if (nonNarrators.length === 1) {
    return nonNarrators[0].id;
  }
  if (nonNarrators.length > 1) {
    // Check if clip prompt/description mentions a character name/code
    const clipHint = `${String(clip.motion_prompt_en || '')} ${String(clip.visual_note_vi || '')} ${String(clip.description || '')}`;
    for (const sp of nonNarrators) {
      if (
        clipHint.toUpperCase().includes(sp.code.toUpperCase()) ||
        (sp.name.length >= 2 && stripViAccentsLower(clipHint).includes(stripViAccentsLower(sp.name)))
      ) {
        return sp.id;
      }
    }
    return nonNarrators[sceneIndex % nonNarrators.length].id;
  }
  return NARRATOR_SPEAKER_ID;
}

function computeSmartPauseMs(
  prev: { sceneNumber: number | null; speakerId: string } | null,
  curr: { sceneNumber: number | null; speakerId: string }
): number {
  if (!prev) return 300;
  if (prev.sceneNumber !== null && curr.sceneNumber !== null && prev.sceneNumber !== curr.sceneNumber) {
    return 450;
  }
  if (prev.speakerId !== curr.speakerId) {
    return 350;
  }
  return 200;
}

/**
 * Tự động trích xuất danh sách từng câu thoại theo Cảnh & Nhân vật từ kết quả
 * Agent 6b (`videoOutput`), Agent 4 (`scriptOutput`), Agent 6a (`imageOutput`) và Dàn nhân vật kênh.
 */
export function extractDialogueLinesFromOutputs(params: {
  videoOutput?: Pick<AgentOutput, 'result'> | null;
  scriptOutput?: Pick<AgentOutput, 'result'> | null;
  imageOutput?: Pick<AgentOutput, 'result'> | null;
  cast: PhonicSpeakerProfile[];
}): {
  lines: DialogueLineItem[];
  sourceLabel: string;
} {
  const { videoOutput, scriptOutput, imageOutput, cast } = params;
  const safeCast = cast.length > 0 ? cast : [buildDefaultNarratorProfile()];
  const videoPlatform = (videoOutput?.result?.platform || {}) as Record<string, unknown>;
  const imagePlatform = (imageOutput?.result?.platform || {}) as Record<string, unknown>;
  const scriptPlatformRoot = (scriptOutput?.result?.platform || {}) as Record<string, unknown>;
  const scriptCoreRoot = (scriptOutput?.result?.core || {}) as Record<string, unknown>;
  const rawLines: Array<{ sceneNumber: number | null; speakerId: string; text: string }> = [];

  const parseNumericScene = (rawVal: unknown, fallback: number): number => {
    if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 0) return rawVal;
    const parsed = Number.parseInt(String(rawVal ?? '').replace(/\D+/g, ''), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };

  // Trích xuất cấu trúc `dialogue_lines` chuẩn từ Agent 4 (Script) để làm nguồn đối chiếu người nói chính xác
  const rawScriptDialogueList = Array.isArray(scriptPlatformRoot.dialogue_lines)
    ? (scriptPlatformRoot.dialogue_lines as Array<Record<string, unknown>>)
    : Array.isArray(scriptCoreRoot.dialogue_lines)
      ? (scriptCoreRoot.dialogue_lines as Array<Record<string, unknown>>)
      : [];

  interface NormalizedScriptLine {
    sceneNo: number | null;
    speakerId: string;
    text: string;
    normText: string;
  }

  const resolveScriptSpeakerId = (dl: Record<string, unknown>): string => {
    const rawCode = String(dl.speaker_code || dl.speakerCode || '').trim();
    const rawName = String(dl.speaker_name || dl.speakerName || dl.speaker || dl.character || '').trim();
    // Ưu tiên đối chiếu theo tên nhân vật khi có cả mã & tên (tránh lệch mã giữa Bước 4 và Thư viện kênh)
    const byName = rawName ? matchSpeakerIdByLabel(rawName, safeCast) : null;
    const byCode = rawCode ? matchSpeakerIdByLabel(rawCode, safeCast) : null;
    if (byName && byCode && byName !== byCode) {
      return byName;
    }
    return byName || byCode || NARRATOR_SPEAKER_ID;
  };

  const scriptDialogueEntries: NormalizedScriptLine[] = [];
  for (const dl of rawScriptDialogueList) {
    if (!dl || typeof dl !== 'object') continue;
    const rawSpeakerCode = String(dl.speaker_code || dl.speakerCode || '').trim().toUpperCase();
    if (rawSpeakerCode === 'SILENT') continue;
    const text = String(dl.line_vi || dl.lineVi || dl.spoken_line_vi || dl.text || '').trim();
    if (!text) continue;
    const rawScene = dl.scene_no ?? dl.sceneNo ?? dl.scene ?? dl.scene_number;
    const parsedScene =
      typeof rawScene === 'number' && Number.isFinite(rawScene) && rawScene > 0
        ? rawScene
        : Number.parseInt(String(rawScene ?? '').replace(/\D+/g, ''), 10);
    const sceneNo = Number.isFinite(parsedScene) && parsedScene > 0 ? parsedScene : null;
    scriptDialogueEntries.push({
      sceneNo,
      speakerId: resolveScriptSpeakerId(dl),
      text,
      normText: stripViAccentsLower(text).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()
    });
  }

  const findScriptSpeakerForClip = (sceneNum: number, spokenText: string): string | null => {
    if (scriptDialogueEntries.length === 0) return null;
    const normSpoken = stripViAccentsLower(spokenText)
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (normSpoken) {
      let best: { speakerId: string; score: number } | null = null;
      const tokensA = new Set(normSpoken.split(' ').filter((t) => t.length >= 2));
      for (const entry of scriptDialogueEntries) {
        if (!entry.normText) continue;
        let sim = 0;
        if (entry.normText === normSpoken) {
          sim = 1;
        } else if (
          normSpoken.length >= 10 &&
          entry.normText.length >= 10 &&
          (entry.normText.includes(normSpoken) || normSpoken.includes(entry.normText))
        ) {
          sim = 0.8;
        } else if (tokensA.size > 0) {
          const tokensB = new Set(entry.normText.split(' ').filter((t) => t.length >= 2));
          let overlap = 0;
          for (const t of tokensA) {
            if (tokensB.has(t)) overlap += 1;
          }
          const union = tokensA.size + tokensB.size - overlap;
          sim = union > 0 ? overlap / union : 0;
        }
        if (sim < 0.45) continue;
        const score = sim + (entry.sceneNo === sceneNum ? 0.15 : 0);
        if (!best || score > best.score) {
          best = { speakerId: entry.speakerId, score };
        }
      }
      if (best) return best.speakerId;
    }
    const inScene = scriptDialogueEntries.filter((e) => e.sceneNo === sceneNum);
    if (inScene.length === 1) return inScene[0].speakerId;
    return null;
  };

  // Map shot_code & scene -> characters_present từ 6a (dùng đúng trường `scene` và `shot_code`!)
  const scene6aCharactersByShot = new Map<string, string[]>();
  const scene6aCharacters = new Map<number, string[]>();
  if (Array.isArray(imagePlatform.scene_images)) {
    (imagePlatform.scene_images as Array<Record<string, unknown>>).forEach((sc, idx) => {
      const scNum = parseNumericScene(sc.scene ?? sc.scene_number, idx + 1);
      const shotCode = String(sc.shot_code ?? sc.shotCode ?? '').trim().toUpperCase();
      if (Array.isArray(sc.characters_present)) {
        const chars = (sc.characters_present as unknown[])
          .map((c) => String(c || '').trim())
          .filter(Boolean);
        if (shotCode) scene6aCharactersByShot.set(shotCode, chars);
        if (!scene6aCharacters.has(scNum)) {
          scene6aCharacters.set(scNum, chars);
        }
      }
    });
  }

  // Nguồn 1: Agent 6b platform.scene_clips[].spoken_line_vi (hoặc dialogue_lines[])
  if (Array.isArray(videoPlatform.scene_clips)) {
    (videoPlatform.scene_clips as Array<Record<string, unknown>>).forEach((clip, idx) => {
      const speechModeRaw = String(clip.speech_mode ?? clip.speechMode ?? '')
        .trim()
        .toLowerCase();
      if (speechModeRaw === 'silent' || speechModeRaw === 'none' || speechModeRaw === 'mute') {
        return;
      }

      const sceneNum = parseNumericScene(clip.scene ?? clip.scene_number, idx + 1);
      const shotCode = String(clip.shot_code ?? clip.shotCode ?? '').trim().toUpperCase();
      const inheritedChars =
        (shotCode && scene6aCharactersByShot.get(shotCode)) ||
        scene6aCharacters.get(sceneNum) ||
        [];
      const mergedClip: Record<string, unknown> = {
        ...clip,
        characters_present:
          Array.isArray(clip.characters_present) && clip.characters_present.length > 0
            ? clip.characters_present
            : inheritedChars
      };

      const isExplicitVoiceover =
        speechModeRaw === 'off_camera_voiceover' ||
        speechModeRaw === 'voiceover' ||
        speechModeRaw === 'narration' ||
        speechModeRaw === 'narrator';
      const explicitSpeakerRaw = String(
        clip.speaker_code || clip.speaker_id || clip.speaker || clip.speaker_name || ''
      ).trim();

      const resolveSpeakerForText = (text: string): string => {
        if (isExplicitVoiceover) return NARRATOR_SPEAKER_ID;
        if (explicitSpeakerRaw) {
          const matched = matchSpeakerIdByLabel(explicitSpeakerRaw, safeCast);
          if (matched) return matched;
        }
        const fromScript = findScriptSpeakerForClip(sceneNum, text);
        if (fromScript) return fromScript;
        return resolveDefaultSpeakerForScene(mergedClip, safeCast, idx);
      };

      if (Array.isArray(clip.dialogue_lines) && clip.dialogue_lines.length > 0) {
        (clip.dialogue_lines as Array<Record<string, unknown>>).forEach((dl) => {
          const spHint = String(dl.speaker_code || dl.speaker || dl.character || '').trim();
          if (spHint.toUpperCase() === 'SILENT') return;
          const text = String(dl.text || dl.spoken_line_vi || dl.line || '').trim();
          if (!text) return;
          const spId =
            (spHint && matchSpeakerIdByLabel(spHint, safeCast)) || resolveSpeakerForText(text);
          rawLines.push({ sceneNumber: sceneNum, speakerId: spId, text });
        });
        return;
      }

      const spokenRaw = String(clip.spoken_line_vi || '').trim();
      if (!spokenRaw) return;
      const subLines = spokenRaw
        .split(/\n+/)
        .map((l) => l.trim())
        .filter(Boolean);
      for (const sub of subLines) {
        const parsed = parsePrefixedDialogueLine(sub, safeCast);
        if (!parsed.text) continue;
        rawLines.push({
          sceneNumber: sceneNum,
          speakerId: parsed.speakerId || resolveSpeakerForText(parsed.text),
          text: parsed.text
        });
      }
    });
  }

  if (rawLines.length > 0) {
    return {
      lines: finalizeDialogueLineItems(rawLines),
      sourceLabel: 'Đồng bộ từ Agent 6b (scene_clips)'
    };
  }

  // Nguồn 2a: Cấu trúc `platform.dialogue_lines` từ Agent 4 (Script) — chính xác 100% nhân vật & số cảnh
  if (scriptDialogueEntries.length > 0) {
    for (const entry of scriptDialogueEntries) {
      rawLines.push({
        sceneNumber: entry.sceneNo,
        speakerId: entry.speakerId,
        text: entry.text
      });
    }
    return {
      lines: finalizeDialogueLineItems(rawLines),
      sourceLabel: 'Đồng bộ từ Agent 4 (Kịch bản phân vai dialogue_lines)'
    };
  }

  // Nguồn 2b: Kịch bản dạng văn bản từ Agent 4 (có phân cảnh / tên nhân vật)
  if (scriptOutput?.result) {
    const scriptPlatform = scriptPlatformRoot;
    const scriptCore = scriptCoreRoot;
    const scriptResultRecord = scriptOutput.result as unknown as Record<string, unknown>;
    const flattenedScriptObj =
      scriptPlatform.script && typeof scriptPlatform.script === 'object'
        ? Object.values(scriptPlatform.script as Record<string, unknown>)
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
            .join('\n')
        : '';
    const scriptText = String(
      (typeof scriptPlatform.script === 'string' && scriptPlatform.script) ||
        flattenedScriptObj ||
        (typeof scriptCore.script === 'string' && scriptCore.script) ||
        (typeof scriptPlatform.voiceover_clean === 'string' && scriptPlatform.voiceover_clean) ||
        (typeof scriptResultRecord.markdown === 'string' && scriptResultRecord.markdown) ||
        ''
    ).trim();

    if (scriptText) {
      let currentScene: number | null = 1;
      const textLines = scriptText.split(/\n+/).map((l) => l.trim()).filter(Boolean);
      for (const line of textLines) {
        const sceneHeaderMatch = line.match(/^(?:#{1,4}\s*)?(?:\*\*)?(?:cảnh|canh|scene)\s*(\d+)/i);
        if (sceneHeaderMatch) {
          currentScene = Number.parseInt(sceneHeaderMatch[1], 10);
          // Nếu sau tiêu đề cảnh có luôn câu thoại cùng dòng ("Cảnh 1 - Minh: ...")
          const afterDash = line.replace(
            /^(?:#{1,4}\s*)?(?:\*\*)?(?:cảnh|canh|scene)\s*\d+\s*[-–:|.]*\s*/i,
            ''
          );
          const inlineParsed = parsePrefixedDialogueLine(afterDash, safeCast);
          if (inlineParsed.speakerId && inlineParsed.text) {
            rawLines.push({
              sceneNumber: currentScene,
              speakerId: inlineParsed.speakerId,
              text: inlineParsed.text
            });
          }
          continue;
        }
        const parsed = parsePrefixedDialogueLine(line, safeCast);
        if (parsed.speakerId && parsed.text) {
          rawLines.push({
            sceneNumber: currentScene,
            speakerId: parsed.speakerId,
            text: parsed.text
          });
        }
      }
    }
  }

  if (rawLines.length > 0) {
    return {
      lines: finalizeDialogueLineItems(rawLines),
      sourceLabel: 'Tự tách theo nhân vật từ Kịch bản (Bước 4)'
    };
  }

  // Nguồn 3: Fallback từ voiceover.clean_text_vi (tách thành từng câu gọn để render & chỉnh từng câu)
  const voiceRaw = (videoPlatform.voiceover || {}) as Record<string, unknown>;
  const voiceText = String(voiceRaw.clean_text_vi || '').trim();
  if (voiceText) {
    const sentences = splitSentences(voiceText);
    const defaultSpeaker =
      safeCast.find((s) => !s.isNarrator)?.id || NARRATOR_SPEAKER_ID;
    sentences.forEach((sentence, idx) => {
      const parsed = parsePrefixedDialogueLine(sentence, safeCast);
      if (!parsed.text) return;
      rawLines.push({
        sceneNumber: idx + 1,
        speakerId: parsed.speakerId || defaultSpeaker,
        text: parsed.text
      });
    });
    if (rawLines.length > 0) {
      return {
        lines: finalizeDialogueLineItems(rawLines),
        sourceLabel: 'Tách từng câu từ lời thoại Voiceover (6b)'
      };
    }
  }

  return {
    lines: [],
    sourceLabel: 'Chưa có lời thoại từ Kịch bản / 6b'
  };
}

function finalizeDialogueLineItems(
  rawLines: Array<{ sceneNumber: number | null; speakerId: string; text: string }>
): DialogueLineItem[] {
  return rawLines.map((row, idx) => {
    const nextRow = idx < rawLines.length - 1 ? rawLines[idx + 1] : null;
    const pauseAfterMs = nextRow
      ? computeSmartPauseMs(row, nextRow)
      : 0;
    return {
      id: `dline_${idx + 1}_${row.speakerId.toLowerCase()}`,
      sceneNumber: row.sceneNumber,
      speakerId: row.speakerId,
      text: row.text,
      styleOverride: '',
      rateOffsetOverride: 0,
      pauseAfterMs,
      renderState: 'idle',
      errorMessage: null,
      take: null
    };
  });
}

/**
 * Tạo mã băm (FNV-1a 32-bit hex) từ toàn bộ cấu hình ảnh hưởng đến âm thanh của một câu thoại.
 * Nếu người dùng đổi chữ, đổi nhân vật, đổi giọng/tốc độ/cao độ/cảm xúc hoặc đổi engine,
 * mã băm thay đổi ngay để đánh dấu câu đó là "Cần tạo lại".
 */
export function computeDialogueLineHash(params: {
  text: string;
  speaker: Pick<
    PhonicSpeakerProfile,
    'id' | 'voicePreset' | 'voiceStyleVi' | 'rateDelta' | 'pitchHz'
  > & { voiceSeed?: number };
  styleOverride: string;
  rateOffsetOverride: number;
  engine: PhonicVoiceEngine;
  model: string;
}): string {
  const effectiveRate = Math.max(
    -35,
    Math.min(50, Math.round(params.speaker.rateDelta + (params.rateOffsetOverride || 0)))
  );
  const payload = JSON.stringify({
    t: params.text.trim(),
    sp: params.speaker.id,
    v: params.speaker.voicePreset,
    bs: (params.speaker.voiceStyleVi || '').trim(),
    so: (params.styleOverride || '').trim(),
    sd: params.speaker.voiceSeed ?? 0,
    r: effectiveRate,
    p: params.speaker.pitchHz,
    e: params.engine,
    m: params.engine === 'gemini' ? params.model : 'edge'
  });

  let hash = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function isDialogueLineStale(
  line: DialogueLineItem,
  currentHash: string
): boolean {
  if (!line.take) return false;
  return line.take.contentHash !== currentHash;
}

export function buildDialogueLineFileName(params: {
  day: number;
  sceneNumber: number | null;
  lineIndex: number;
  speaker: Pick<PhonicSpeakerProfile, 'code' | 'name'>;
}): string {
  const dayTag = `Ngay${String(Math.max(1, Math.round(params.day || 1))).padStart(2, '0')}`;
  const sceneTag =
    params.sceneNumber && params.sceneNumber > 0
      ? `Canh${String(Math.round(params.sceneNumber)).padStart(2, '0')}`
      : 'Canh00';
  const lineTag = `Cau${String(params.lineIndex + 1).padStart(2, '0')}`;
  const codeTag = slugifyFileSegment(params.speaker.code, 'SPEAKER').toUpperCase();
  const nameTag = slugifyFileSegment(params.speaker.name, 'Voice');
  return `${dayTag}_${sceneTag}_${lineTag}_${codeTag}_${nameTag}.wav`;
}

/**
 * Đọc trực tiếp dữ liệu mẫu PCM (Float32 mono) và sampleRate từ mảng byte tệp RIFF/WAVE chuẩn 16-bit.
 * Hỗ trợ đọc chính xác dù header WAV có thêm các chunk phụ (LIST, JUNK, fact...).
 */
export function extractMonoPcmFromWavBytes(
  wavBytes: Uint8Array
): { samples: Float32Array; sampleRate: number; durationSec: number } {
  if (wavBytes.byteLength < 44) {
    throw new Error('Tệp WAV quá nhỏ hoặc bị hỏng.');
  }
  const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
  const readFourCC = (offset: number) =>
    String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3)
    );

  if (readFourCC(0) !== 'RIFF' || readFourCC(8) !== 'WAVE') {
    throw new Error('Định dạng âm thanh không phải RIFF/WAVE chuẩn.');
  }

  let sampleRate = 24000;
  let numChannels = 1;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  const MAX_WAV_CHUNKS = 4096;
  let offset = 12;
  let chunksScanned = 0;
  while (offset + 8 <= wavBytes.byteLength && chunksScanned < MAX_WAV_CHUNKS) {
    chunksScanned += 1;
    const chunkId = readFourCC(offset);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkBody = offset + 8;

    if (chunkId === 'fmt ' && chunkSize >= 16 && chunkBody + 16 <= wavBytes.byteLength) {
      numChannels = Math.max(1, view.getUint16(chunkBody + 2, true));
      sampleRate = Math.max(8000, view.getUint32(chunkBody + 4, true));
      bitsPerSample = view.getUint16(chunkBody + 14, true);
    } else if (chunkId === 'data') {
      dataOffset = chunkBody;
      dataSize = Math.min(chunkSize, wavBytes.byteLength - chunkBody);
      break;
    }

    const nextOffset = chunkBody + chunkSize + (chunkSize % 2);
    if (!Number.isFinite(nextOffset) || nextOffset <= offset) break;
    offset = nextOffset;
  }

  if (dataOffset < 0 || dataSize <= 0) {
    throw new Error('Không tìm thấy vùng dữ liệu âm thanh (data chunk) trong tệp WAV.');
  }
  if (bitsPerSample !== 16) {
    throw new Error(`Chỉ hỗ trợ tệp WAV 16-bit PCM (nhận ${bitsPerSample}-bit).`);
  }

  const bytesPerFrame = numChannels * 2;
  const frameCount = Math.floor(dataSize / bytesPerFrame);
  const mono = new Float32Array(frameCount);

  for (let i = 0; i < frameCount; i++) {
    let sum = 0;
    const frameStart = dataOffset + i * bytesPerFrame;
    for (let ch = 0; ch < numChannels; ch++) {
      const sampleInt16 = view.getInt16(frameStart + ch * 2, true);
      sum += sampleInt16 / 32768;
    }
    mono[i] = sum / numChannels;
  }

  const durationSec = Math.round((frameCount / sampleRate) * 1000) / 1000;
  return { samples: mono, sampleRate, durationSec };
}

/**
 * Ghép thuần túy danh sách các câu đã thu thành 1 tệp WAV 24kHz mono duy nhất,
 * giữ chính xác khoảng nghỉ `pauseAfterMs` của từng câu và trả về timeline thực từng mili-giây.
 */
export function stitchWavLinesToMaster(params: {
  renderedLines: Array<{
    lineId: string;
    sceneNumber: number | null;
    speakerId: string;
    speakerName: string;
    text: string;
    pauseAfterMs: number;
    wavBytes: Uint8Array;
  }>;
  targetSampleRate?: number;
}): {
  wavBytes: Uint8Array;
  totalDurationSec: number;
  timelineEntries: DialogueTimelineEntry[];
} {
  const targetSampleRate = params.targetSampleRate ?? 24000;
  if (params.renderedLines.length === 0) {
    throw new Error('Cần ít nhất 1 câu thoại đã thu để ghép bản Master.');
  }

  const pcmSegments: Array<{ samples: Float32Array; pauseAfterMs: number }> = [];
  const timelineEntries: DialogueTimelineEntry[] = [];
  let cursorSamples = 0;

  params.renderedLines.forEach((line, idx) => {
    const decoded = extractMonoPcmFromWavBytes(line.wavBytes);
    const resampled = resampleMonoPcm(decoded.samples, decoded.sampleRate, targetSampleRate);
    const isLast = idx === params.renderedLines.length - 1;
    const pauseAfterMs = isLast ? 0 : Math.max(0, Math.min(3000, Math.round(line.pauseAfterMs || 0)));

    const startSec = cursorSamples / targetSampleRate;
    const endSec = (cursorSamples + resampled.length) / targetSampleRate;

    timelineEntries.push({
      lineId: line.lineId,
      index: idx + 1,
      sceneNumber: line.sceneNumber,
      speakerId: line.speakerId,
      speakerName: line.speakerName,
      text: line.text,
      startSec: Math.round(startSec * 1000) / 1000,
      endSec: Math.round(endSec * 1000) / 1000,
      pauseAfterMs
    });

    pcmSegments.push({
      samples: resampled,
      pauseAfterMs
    });

    const pauseSamples = Math.max(0, Math.round((pauseAfterMs / 1000) * targetSampleRate));
    cursorSamples += resampled.length + pauseSamples;
  });

  const combinedPcm = stitchMonoPcmSegments(pcmSegments, targetSampleRate);
  const wavBytes = encodePcmToWavBytes(combinedPcm, targetSampleRate);
  const totalDurationSec = Math.round((combinedPcm.length / targetSampleRate) * 10) / 10;

  return {
    wavBytes,
    totalDurationSec,
    timelineEntries
  };
}

/**
 * Định dạng số giây sang mốc thời gian SRT chuẩn `HH:MM:SS,mmm`.
 */
export function formatSrtTimestamp(seconds: number): string {
  const safeMs = Math.max(0, Math.round((Number.isFinite(seconds) ? seconds : 0) * 1000));
  const hours = Math.floor(safeMs / 3600000);
  const mins = Math.floor((safeMs % 3600000) / 60000);
  const secs = Math.floor((safeMs % 60000) / 1000);
  const ms = safeMs % 1000;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(
    2,
    '0'
  )},${String(ms).padStart(3, '0')}`;
}

/**
 * Sinh nội dung tệp phụ đề `.SRT` chuẩn UTF-8 từ mốc thời gian thu âm thực tế của từng câu.
 * Tự động loại bỏ ký hiệu phòng thu (`<breath>`, `<laugh>`, `|mhm|`) khỏi chữ phụ đề hiển thị.
 */
export function generateSrtFromTimeline(
  entries: DialogueTimelineEntry[],
  options?: { includeSpeakerLabel?: boolean }
): string {
  const includeSpeaker = Boolean(options?.includeSpeakerLabel);
  const blocks: string[] = [];

  entries.forEach((entry, idx) => {
    const cleanText = stripVocalCues(entry.text);
    if (!cleanText) return;
    const startTs = formatSrtTimestamp(entry.startSec);
    const endTs = formatSrtTimestamp(Math.max(entry.startSec + 0.1, entry.endSec));
    const displayLine =
      includeSpeaker && entry.speakerName && entry.speakerId !== NARRATOR_SPEAKER_ID
        ? `${entry.speakerName}: ${cleanText}`
        : cleanText;
    blocks.push(`${idx + 1}\n${startTs} --> ${endTs}\n${displayLine}`);
  });

  return blocks.join('\n\n') + (blocks.length > 0 ? '\n' : '');
}

// ============================================================================
// BỘ ĐÓNG GÓI ZIP THUẦN TYPESCRIPT (PKZIP STORE + CRC32 + UTF-8) — 0 DEPENDENCY
// ============================================================================

const CRC32_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Đóng gói mảng tệp (`.wav`, `.srt`, `.txt`) thành tệp `.ZIP` chuẩn PKZIP STORE
 * hoàn toàn phía client, mở trực tiếp trên Windows / macOS / Linux / điện thoại.
 */
export function buildUncompressedZipBytes(
  files: Array<{ name: string; bytes: Uint8Array }>
): Uint8Array {
  const encoder = new TextEncoder();
  const prepared = files.map((file) => {
    const safeName = file.name.replace(/^\/+/, '').replace(/\\/g, '/');
    const nameBytes = encoder.encode(safeName);
    const crc = computeCrc32(file.bytes);
    return {
      nameBytes,
      data: file.bytes,
      crc,
      size: file.bytes.byteLength
    };
  });

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;

  // DOS timestamp cố định hợp lệ (2026-01-01 00:00:00)
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;
  const utf8Flag = 0x0800;

  for (const item of prepared) {
    // Local File Header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + item.nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed to extract (2.0)
    lv.setUint16(6, utf8Flag, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression method 0 = STORE
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, item.crc, true);
    lv.setUint32(18, item.size, true);
    lv.setUint32(22, item.size, true);
    lv.setUint16(26, item.nameBytes.length, true);
    lv.setUint16(28, 0, true); // Extra field length
    localHeader.set(item.nameBytes, 30);

    localParts.push(localHeader, item.data);

    // Central Directory Header (46 bytes + filename)
    const centralHeader = new Uint8Array(46 + item.nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory signature
    cv.setUint16(4, 20, true); // Version made by
    cv.setUint16(6, 20, true); // Version needed
    cv.setUint16(8, utf8Flag, true);
    cv.setUint16(10, 0, true); // STORE
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, item.crc, true);
    cv.setUint32(20, item.size, true);
    cv.setUint32(24, item.size, true);
    cv.setUint16(28, item.nameBytes.length, true);
    cv.setUint16(30, 0, true); // Extra length
    cv.setUint16(32, 0, true); // Comment length
    cv.setUint16(34, 0, true); // Disk number start
    cv.setUint16(36, 0, true); // Internal attrs
    cv.setUint32(38, 0, true); // External attrs
    cv.setUint32(42, localOffset, true); // Relative offset of local header
    centralHeader.set(item.nameBytes, 46);

    centralParts.push(centralHeader);
    localOffset += localHeader.byteLength + item.data.byteLength;
  }

  const centralDirSize = centralParts.reduce((sum, p) => sum + p.byteLength, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); // End of central directory signature
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, prepared.length, true);
  ev.setUint16(10, prepared.length, true);
  ev.setUint32(12, centralDirSize, true);
  ev.setUint32(16, localOffset, true);
  ev.setUint16(20, 0, true);

  const totalSize = localOffset + centralDirSize + eocd.byteLength;
  const output = new Uint8Array(totalSize);
  let cursor = 0;
  for (const part of localParts) {
    output.set(part, cursor);
    cursor += part.byteLength;
  }
  for (const part of centralParts) {
    output.set(part, cursor);
    cursor += part.byteLength;
  }
  output.set(eocd, cursor);
  return output;
}
