import type {
  AgentOutput,
  AgentResultPayload,
  ChannelCharacter,
  ChannelLocation,
  ContentGenreId
} from '../types/domain';
import {
  detectDialectRegionKey,
  detectLexicalDialectMismatch,
  inferAccentEnFromVoiceVi
} from './sceneConsistencyEngine';
import { synthesizeVoiceoverCleanFromDraft } from './scriptManualEditor';

export const RAW_SCREENPLAY_SCHEMA_VERSION = 1;
export const SILENT_SPEAKER_CODE = 'SILENT';

export interface RawScreenplayInput {
  rawText: string;
  existingCharacters: ChannelCharacter[];
  existingLocations: ChannelLocation[];
  channelId: string;
  ownerId: string;
  itemId: string;
  platformId?: string;
  defaultGenreId?: ContentGenreId;
  defaultFormatId?: string;
  nowIso?: string;
  /** Cho phép truyền ID cố định trong kiểm thử; mặc định tự sinh ID ổn định 1 lần khi parse. */
  draftScriptOutputId?: string;
  nextVersion?: number;
  basedOn?: Record<string, number>;
}

export interface RawScreenplayAutoFix {
  id: string;
  kind:
    | 'duplicate_speaker_prefix'
    | 'duplicate_word'
    | 'duplicate_phrase'
    | 'scene_renumber'
    | 'sub_location_dedup'
    | 'merge_broken_line'
    | 'whitespace_cleanup';
  labelVi: string;
  before: string;
  after: string;
  sceneNo?: number;
}

export type RawScreenplayWarningKind =
  | 'outfit_drift'
  | 'scene_gap'
  | 'duplicate_speaker'
  | 'long_line'
  | 'dialect_drift'
  | 'unknown_speaker'
  | 'silent_beat'
  | 'missing_dna_en';

export interface RawScreenplayWarning {
  id: string;
  severity: 'info' | 'warning' | 'error';
  kind: RawScreenplayWarningKind;
  messageVi: string;
  sceneNo?: number;
  lineIndex?: number;
  speakerCode?: string;
}

export type CharacterUpdatableField =
  | 'roleVi'
  | 'visualDnaVi'
  | 'visualDnaEn'
  | 'defaultOutfitEn'
  | 'signaturePropsEn'
  | 'voiceAccentVi'
  | 'voiceAccentEn'
  | 'voiceStyleVi';

export type LocationUpdatableField =
  | 'settingDnaVi'
  | 'settingDnaEn'
  | 'lightingTimeEn'
  | 'keyPropsEn'
  | 'colorPaletteEn';

export interface ParsedCharacterDraft {
  draftKey: string;
  /** Document ID ổn định được cấp sẵn khi parse để đảm bảo idempotent retry. */
  draftId: string;
  code: string;
  name: string;
  aliases: string[];
  roleVi: string;
  rawDescriptionVi: string;
  outfitSummaryVi: string;
  propsSummaryVi: string;
  visualDnaVi: string;
  visualDnaEn: string;
  defaultOutfitEn: string;
  signaturePropsEn: string;
  /** Optional tách riêng áo trên (màu + kiểu áo) phục vụ khóa Visible Collar & Upper Outfit Phần A. */
  upperOutfitEn?: string;
  /** Optional kiểu tóc tách riêng (tương thích ngược: vẫn gộp trong visualDnaEn). */
  hairEn?: string;
  /** Optional giày/dép tách riêng (tương thích ngược: vẫn gộp trong defaultOutfitEn). */
  footwearEn?: string;
  voiceAccentVi: string;
  voiceAccentEn: string;
  voiceStyleVi: string;
  detectedGender?: 'female' | 'male' | null;
  detectedAge?: number | null;
  matchedCharacterId: string | null;
  matchReasonVi: string;
  includeInSync: boolean;
  /** Chỉ áp dụng khi `matchedCharacterId` khác null. Mặc định rỗng để bảo vệ dữ liệu cũ. */
  updateFields: CharacterUpdatableField[];
}

export interface ParsedLocationDraft {
  draftKey: string;
  /** Document ID ổn định được cấp sẵn khi parse để đảm bảo idempotent retry. */
  draftId: string;
  code: string;
  nameVi: string;
  normalizedKey: string;
  settingDnaVi: string;
  settingDnaEn: string;
  lightingTimeEn: string;
  keyPropsEn: string;
  colorPaletteEn: string;
  isGeneralSetting: boolean;
  sceneNumbers: number[];
  matchedLocationId: string | null;
  matchReasonVi: string;
  includeInSync: boolean;
  /** Chỉ áp dụng khi `matchedLocationId` khác null. Mặc định rỗng để bảo vệ dữ liệu cũ. */
  updateFields: LocationUpdatableField[];
}

export interface ParsedSceneDraft {
  originalSceneNo: number;
  sceneNo: number;
  rawHeading: string;
  locationName: string;
  locationCode: string;
  timeLabel: string;
  isDirectToCamera: boolean;
  hasDialogue: boolean;
}

export interface ParsedDialogueLineDraft {
  index: number;
  scene_no: number;
  speaker_code: string;
  speaker_name: string;
  emotion_tone: string;
  stage_direction: string;
  line_vi: string;
  isSilent: boolean;
  isDirectToCamera: boolean;
  wordCount: number;
}

export interface ParsedGeneralSetting {
  place: string;
  space: string;
  time: string;
  lighting: string;
  atmosphere: string;
  rawLines: string[];
}

export interface ParsedRawScreenplay {
  draftScriptOutputId: string;
  title: string;
  generalSetting: ParsedGeneralSetting;
  characters: ParsedCharacterDraft[];
  locations: ParsedLocationDraft[];
  scenes: ParsedSceneDraft[];
  dialogueLines: ParsedDialogueLineDraft[];
  ctaText: string;
  keyMessage: string;
  hooks: string[];
  storyBeats: string[];
  onScreenCaptions: string[];
  autoFixes: RawScreenplayAutoFix[];
  warnings: RawScreenplayWarning[];
  enrichedByAi: boolean;
  enrichedModel?: string;
}

export interface RawScreenplayEnrichResponse {
  characterEnrichments?: Array<{
    code: string;
    visualDnaEn?: string;
    defaultOutfitEn?: string;
    signaturePropsEn?: string;
  }>;
  locationEnrichments?: Array<{
    code: string;
    settingDnaEn?: string;
    lightingTimeEn?: string;
    keyPropsEn?: string;
    colorPaletteEn?: string;
  }>;
  hooks?: string[];
  storyBeats?: string[];
  onScreenCaptions?: string[];
  /** Map chỉ số dòng thoại ("0", "1", ...) -> emotion_tone. Tuyệt đối KHÔNG trả lại line_vi. */
  emotionToneByIndex?: Record<string, string>;
  modelUsed?: string;
}

export type ScreenplaySyncBatchOp =
  | {
      op: 'set';
      collection: 'characters';
      docId: string;
      path: string;
      data: ChannelCharacter;
    }
  | {
      op: 'update';
      collection: 'characters';
      docId: string;
      path: string;
      data: Partial<ChannelCharacter> & { updatedAt: string };
      updatedFields: CharacterUpdatableField[];
    }
  | {
      op: 'set';
      collection: 'locations';
      docId: string;
      path: string;
      data: ChannelLocation;
    }
  | {
      op: 'update';
      collection: 'locations';
      docId: string;
      path: string;
      data: Partial<ChannelLocation> & { updatedAt: string };
      updatedFields: LocationUpdatableField[];
    }
  | {
      op: 'set';
      collection: 'outputs';
      docId: string;
      path: string;
      data: AgentOutput;
    };

export interface ScreenplaySyncPlan {
  ops: ScreenplaySyncBatchOp[];
  newCharacters: ChannelCharacter[];
  updatedCharacterPatches: Array<{
    id: string;
    code: string;
    patch: Partial<ChannelCharacter> & { updatedAt: string };
    updatedFields: CharacterUpdatableField[];
  }>;
  newLocations: ChannelLocation[];
  updatedLocationPatches: Array<{
    id: string;
    code: string;
    patch: Partial<ChannelLocation> & { updatedAt: string };
    updatedFields: LocationUpdatableField[];
  }>;
  scriptOutput: AgentOutput;
  summary: {
    newCharactersCount: number;
    updatedCharactersCount: number;
    skippedCharactersCount: number;
    newLocationsCount: number;
    updatedLocationsCount: number;
    skippedLocationsCount: number;
    totalWriteOps: number;
  };
}

// ============================================================
// HELPERS: chuẩn hóa khóa, cấp mã tiếp nối, làm sạch lỗi lặp
// ============================================================

export function normalizeMatchKey(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function clampString(value: string | undefined | null, maxLen: number): string {
  const clean = String(value ?? '').trim();
  return clean.length > maxLen ? clean.slice(0, maxLen).trim() : clean;
}

function makeStableId(prefix: string, seed: string): string {
  const rand = Math.random().toString(36).slice(2, 6);
  const ts = Date.now().toString(36);
  const safeSeed = seed
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .toLowerCase()
    .slice(0, 18);
  return `${prefix}_${safeSeed || 'item'}_${ts}_${rand}`.slice(0, 96);
}

function extractNumericSuffix(code: string, prefix: 'CHAR' | 'LOC'): number {
  const re = new RegExp(`^${prefix}[_\\s-]*0*(\\d+)$`, 'i');
  const m = String(code || '').trim().match(re);
  if (!m) return 0;
  const n = Number.parseInt(m[1], 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function normalizeEntityCode(raw: string, prefix: 'CHAR' | 'LOC'): string {
  const trimmed = String(raw || '').trim().toUpperCase();
  if (!trimmed) return '';
  if (prefix === 'CHAR' && (trimmed === SILENT_SPEAKER_CODE || trimmed === 'NARRATOR')) {
    return trimmed;
  }
  const num = extractNumericSuffix(trimmed, prefix);
  if (num > 0) {
    return `${prefix}_${String(num).padStart(2, '0')}`;
  }
  return trimmed.replace(/[^A-Z0-9_]/g, '_').replace(/_+/g, '_').slice(0, 32);
}

export function allocateNextCharCode(existingCodes: Iterable<string>): string {
  let maxIdx = 0;
  for (const code of existingCodes) {
    const n = extractNumericSuffix(code, 'CHAR');
    if (n > maxIdx) maxIdx = n;
  }
  return `CHAR_${String(maxIdx + 1).padStart(2, '0')}`;
}

export function allocateNextLocCode(existingCodes: Iterable<string>): string {
  let maxIdx = 0;
  for (const code of existingCodes) {
    const n = extractNumericSuffix(code, 'LOC');
    if (n > maxIdx) maxIdx = n;
  }
  return `LOC_${String(maxIdx + 1).padStart(2, '0')}`;
}

export function countVietnameseWords(text: string): number {
  const clean = String(text || '').trim();
  if (!clean) return 0;
  return clean.split(/\s+/).filter(Boolean).length;
}

const VIETNAMESE_DIALOGUE_REPEAT_WHITELIST = new Set([
  'con',
  'mẹ',
  'bố',
  'cha',
  'anh',
  'em',
  'chị',
  'ông',
  'bà',
  'nhà',
  'người',
  'ngày',
  'đêm',
  'từ',
  'lâu',
  'nhỏ',
  'to',
  'nhanh',
  'chậm',
  'sao',
  'rõ',
  'sát',
  'gần',
  'xa',
  'đi',
  'lại',
  'đời',
  'năm',
  'tháng',
  'lúc',
  'mãi',
  'thật',
  'khẽ',
  'nhẹ',
  'vừa',
  'mới',
  'càng',
  'nào',
  'ai',
  'đâu',
  'gì',
  // Các từ láy an toàn bổ sung
  'dần',
  'đỏ',
  'xanh',
  'vàng',
  'đen',
  'trắng',
  'chờm',
  'run',
  'lặp',
  'nói',
  'mỗi',
  'giờ',
  'về',
  'nhè'
]);

const DESCRIPTION_ALLOWED_REDUPLICATIVES = new Set([
  'từ',
  'dần',
  'nhẹ',
  'xa',
  'lâu',
  'nhỏ',
  'to',
  'đỏ',
  'xanh',
  'vàng',
  'đen',
  'trắng',
  'run',
  'mỗi',
  'ai',
  'người',
  'nhà',
  'ngày',
  'đêm',
  'giờ',
  'đi',
  'về'
]);

/**
 * Tự làm sạch các lỗi lặp chữ đơn ("áo áo phông") và lặp cụm mô tả ngắn ("cotton gân màu xám xanh ... màu xám xanh").
 * Khi `options.isDialogue === true`, bảo toàn tuyệt đối các đại từ / danh từ / từ láy tiếng Việt hợp lệ trong whitelist
 * (so khớp giữ nguyên dấu tiếng Việt để phân biệt "đời đời" với lỗi gõ "đợi đợi", "con con" với từ khác).
 */
export function cleanDoubledWordsAndPhrases(
  input: string,
  options?: { isDialogue?: boolean }
): {
  text: string;
  wordFixes: Array<{ before: string; after: string }>;
  phraseFixes: Array<{ before: string; after: string }>;
} {
  const isDialogue = Boolean(options?.isDialogue);
  let text = String(input || '').replace(/\s+/g, ' ').trim();
  const wordFixes: Array<{ before: string; after: string }> = [];
  const phraseFixes: Array<{ before: string; after: string }> = [];

  // 1) Lặp từ liền kề: "áo áo phông" -> "áo phông", nhưng giữ nguyên "con con", "mẹ mẹ", "từ từ", "đời đời"... trong lời thoại
  const doubledWordRe = /(\p{L}+)\s+\1(?=\s|[,.;:!?)]|$)/giu;
  text = text.replace(doubledWordRe, (match, word: string) => {
    const exactKey = word.toLocaleLowerCase('vi-VN');
    if (isDialogue && VIETNAMESE_DIALOGUE_REPEAT_WHITELIST.has(exactKey)) {
      return match;
    }
    if (!isDialogue && DESCRIPTION_ALLOWED_REDUPLICATIVES.has(exactKey)) {
      return match;
    }
    wordFixes.push({ before: match, after: word });
    return word;
  });

  // 2) Lặp cụm mô tả vải/màu liền kề dạng "cotton cộc tay màu xám xanh cotton gân màu xám xanh"
  // hoặc lặp y hệt cụm 2-5 từ liên tiếp (chỉ áp dụng cho mô tả, tránh cắt nhầm câu nhấn nhá trong thoại)
  if (!isDialogue) {
    const repeatedPhraseRe = /(\b(?:\p{L}+\s+){1,4}\p{L}+)\s+\1\b/giu;
    text = text.replace(repeatedPhraseRe, (match, phrase: string) => {
      phraseFixes.push({ before: match, after: phrase });
      return phrase;
    });

    // 3) Lặp lại cụm "màu X ... màu X" gần nhau trong mô tả trang phục (vd: "màu xám xanh cotton gân màu xám xanh")
    const colorRepeatRe =
      /(màu\s+(?:\p{L}+\s+){0,2}\p{L}+)(\s+[^,;()]{2,24}?)\s+\1(?=\s|[,.;:!?)]|$)/giu;
    text = text.replace(colorRepeatRe, (match, colorClause: string, mid: string) => {
      const cleaned = `${colorClause}${mid}`.replace(/\s+/g, ' ').trim();
      phraseFixes.push({ before: match, after: cleaned });
      return cleaned;
    });
  }

  text = text.replace(/\s+,/g, ',').replace(/,\s*,+/g, ',').replace(/\s+/g, ' ').trim();
  return { text, wordFixes, phraseFixes };
}

const HONORIFIC_PREFIXES = new Set([
  'ba',
  'ong',
  'anh',
  'chi',
  'em',
  'co',
  'chu',
  'bac',
  'me',
  'bo',
  'cha',
  'thay',
  'di',
  'cau',
  'mo'
]);

/**
 * Sinh danh sách `aliases` cho nhân vật:
 * VD: "Bà Tuyết (Mẹ chồng)" -> ["Bà Tuyết", "Tuyết", "Mẹ chồng"]
 */
export function extractCharacterAliases(rawNameHeader: string): {
  displayName: string;
  aliases: string[];
  headerRoleVi: string;
} {
  const raw = String(rawNameHeader || '').trim().replace(/\s+/g, ' ');
  const aliasSet = new Map<string, string>();

  const addAlias = (candidate: string) => {
    const cleaned = candidate.trim().replace(/\s+/g, ' ');
    if (!cleaned) return;
    const key = normalizeMatchKey(cleaned);
    if (!key) return;
    if (!aliasSet.has(key)) aliasSet.set(key, cleaned);
  };

  // Tách nội dung trong ngoặc đơn: phân biệt tên gọi phụ ("Mẹ chồng / Tuyết") với metadata tuổi/vai trò ("28 tuổi, vợ")
  const parenMatches = Array.from(raw.matchAll(/\(([^)]+)\)/g));
  const displayName = raw.replace(/\([^)]*\)/g, '').trim().replace(/\s+/g, ' ') || raw;
  const roleParts: string[] = [];

  const ROLE_OR_AGE_META_RE =
    /(?<![\p{L}\p{N}])(?:\d{1,3}\s*(?:tuổi|tuoi|yo)|nam|nữ|vợ|chồng|mẹ|bố|cha|má|con\s*dâu|mẹ\s*chồng|bố\s*chồng|em\s*trai|em\s*gái|anh\s*trai|chị\s*gái|cháu|bác|chú|cô|bà|ông|trưởng|dâu|rể|chủ\s*nhà|hàng\s*xóm)(?![\p{L}\p{N}])/iu;
  const PURE_AGE_META_RE = /^\d{1,3}\s*(?:tuổi|tuoi|yo)$/i;

  addAlias(displayName);
  for (const m of parenMatches) {
    const inner = (m[1] || '').trim();
    if (!inner) continue;
    const parts = inner.split(/[,;/|]/).map((p) => p.trim()).filter(Boolean);
    for (const part of parts) {
      if (ROLE_OR_AGE_META_RE.test(part)) {
        roleParts.push(part);
      }
      if (!PURE_AGE_META_RE.test(part)) {
        addAlias(part);
      }
    }
  }

  // Thêm tên riêng bỏ kính ngữ ("Bà Tuyết" -> "Tuyết", "Cô Lan" -> "Lan")
  const tokens = displayName.split(/\s+/).filter(Boolean);
  if (tokens.length >= 2) {
    const firstKey = normalizeMatchKey(tokens[0]);
    if (HONORIFIC_PREFIXES.has(firstKey)) {
      const rest = tokens.slice(1).join(' ');
      if (normalizeMatchKey(rest).length >= 2) {
        addAlias(rest);
      }
    }
  }

  return {
    displayName,
    aliases: Array.from(aliasSet.values()),
    headerRoleVi: roleParts.join(', ')
  };
}

function extractLabeledSegment(description: string, labelRegex: RegExp): string {
  const m = description.match(labelRegex);
  return m?.[1] ? m[1].trim().replace(/[.,;\s]+$/, '') : '';
}

function extractCharacterTraits(rawDescription: string): {
  roleVi: string;
  outfitSummaryVi: string;
  propsSummaryVi: string;
  voiceAccentVi: string;
  voiceAccentEn: string;
  voiceStyleVi: string;
} {
  const personality = extractLabeledSegment(
    rawDescription,
    /tính\s*cách\s*:\s*([^;]+?)(?=,?\s*giọng\s*miền|$)/i
  );
  const outfit = extractLabeledSegment(
    rawDescription,
    /mặc\s+([^;]+?)(?=,\s*(?:phụ\s*kiện\s*:|tính\s*cách\s*:|giọng\s*miền)|$)/i
  );
  const props = extractLabeledSegment(
    rawDescription,
    /phụ\s*kiện\s*:\s*([^;]+?)(?=,\s*(?:tính\s*cách\s*:|giọng\s*miền)|$)/i
  );

  // Tìm khóa giọng vùng miền
  const voiceMatch = rawDescription.match(
    /(giọng\s*(?:miền\s*)?(?:bắc|nam|trung|hà\s*nội|sài\s*gòn|huế))/i
  );
  let voiceAccentVi = '';
  if (voiceMatch?.[1]) {
    const rawVoice = voiceMatch[1].trim();
    const region = detectDialectRegionKey(rawVoice);
    if (region === 'northern') voiceAccentVi = 'Giọng miền Bắc';
    else if (region === 'southern') voiceAccentVi = 'Giọng miền Nam';
    else if (region === 'central') voiceAccentVi = 'Giọng miền Trung';
    else voiceAccentVi = rawVoice;
  }
  const voiceAccentEn = voiceAccentVi ? inferAccentEnFromVoiceVi(voiceAccentVi) : '';

  const ageGenderMatch = rawDescription.match(
    /^((?:nam|nữ)[^,]*,\s*\d{1,3}\s*tuổi)/i
  );
  const roleParts = [ageGenderMatch?.[1]?.trim(), personality].filter(Boolean);
  const roleVi = clampString(roleParts.join(' — '), 240);
  const voiceStyleVi = clampString(
    [voiceAccentVi, personality].filter(Boolean).join('. '),
    600
  );

  return {
    roleVi,
    outfitSummaryVi: outfit,
    propsSummaryVi: props,
    voiceAccentVi,
    voiceAccentEn,
    voiceStyleVi
  };
}

function isDirectToCameraMarker(text: string): boolean {
  const key = normalizeMatchKey(text);
  return (
    key.includes('noi voi khan gia') ||
    key.includes('chia se voi khan gia') ||
    key.includes('nhan nhu khan gia') ||
    key.includes('direct to camera') ||
    key.includes('outro cta') ||
    key === 'cta'
  );
}

const KNOWN_SUB_LOCATION_KEYWORDS = [
  'phong khach',
  'phong ngu',
  'phong bep',
  'nha bep',
  'gian bep',
  'bep',
  'san nha',
  'san truoc',
  'san sau',
  'san',
  'hien truoc',
  'hien nha',
  'mai hien',
  'hien',
  'bac them',
  'hanh lang',
  'cau thang',
  'ban cong',
  'nha tam',
  'nha ve sinh',
  'vuon',
  'ngo',
  'duong pho',
  'benh vien',
  'phong kham',
  'phong sinh',
  'cong vien',
  'quan ca phe',
  'quan an',
  'van phong',
  'cong ty',
  'cua hang',
  'cho',
  'lop hoc',
  'truong hoc',
  'o to',
  'xe may',
  'xe hoi',
  'cua chinh'
];

const SCENE_NOTE_ANNOTATION_RE =
  /\s*(?:\(\s*(?:cảnh|phân\s*cảnh|scene)\s*\d+[^)]*\)|\[\s*(?:cảnh|phân\s*cảnh|scene)\s*\d+[^\]]*\])\s*/giu;

/**
 * Loại bỏ ghi chú chuyển cảnh dạng `(Cảnh 5: Hiên trước cửa chính)` hoặc `[Cảnh 5 - ...]`
 * khỏi tên bối cảnh và `settingDnaVi` / `evidence` trước khi dedup và dịch EN,
 * giữ nguyên các mô tả vật lý trong ngoặc (như `(chân đồng)`, `(nữ, 27 tuổi)`).
 */
export function stripSceneAnnotationsVi(rawText: string): string {
  return String(rawText || '')
    .normalize('NFC')
    .replace(SCENE_NOTE_ANNOTATION_RE, ' ')
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,;.\-\s]+|[,;.\-\s]+$/g, '')
    .trim();
}

function extractSubLocationLabel(segment: string): string {
  const clean = segment.trim().replace(/\s+/g, ' ');
  if (!clean) return '';
  if (isDirectToCameraMarker(clean)) return '';
  // Loại bỏ mốc thời gian thuần túy
  const key = normalizeMatchKey(clean);
  if (
    /^(dem|sang|trua|chieu|toi|khuya|hoang hon|binh minh|ngay|hom sau|vai phut sau|giao thua|ngay tet|cuoi nam|dau nam)/.test(
      key
    ) &&
    !KNOWN_SUB_LOCATION_KEYWORDS.some((kw) => key.includes(kw))
  ) {
    return '';
  }
  return clean;
}

function titleCaseFirst(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  // Nếu toàn bộ IN HOA -> chuyển về chữ thường rồi viết hoa chữ cái đầu
  const letters = trimmed.replace(/[^a-zA-ZÀ-ỹ]/g, '');
  if (letters.length > 3 && letters === letters.toUpperCase()) {
    const lower = trimmed.toLocaleLowerCase('vi-VN');
    return lower.charAt(0).toLocaleUpperCase('vi-VN') + lower.slice(1);
  }
  return trimmed.charAt(0).toLocaleUpperCase('vi-VN') + trimmed.slice(1);
}

/**
 * Tách và nhận diện bối cảnh con từ tiêu đề `CẢNH X - <location> - <time/mode>`.
 * Nếu nhiều cảnh cùng ghi "PHÒNG KHÁCH", `normalizeMatchKey` sẽ gom về cùng 1 mã `LOC_XX`.
 */
function parseSceneHeading(
  rawLine: string,
  generalLocationName: string
): {
  originalSceneNo: number;
  locationName: string;
  locationKey: string;
  timeLabel: string;
  isDirectToCamera: boolean;
} | null {
  const m = rawLine.match(/^\s*CẢNH\s+(\d+)\s*(?:[-–—:]\s*(.*))?$/iu);
  if (!m) return null;
  const originalSceneNo = Number.parseInt(m[1], 10);
  if (!Number.isFinite(originalSceneNo) || originalSceneNo < 1) return null;

  const rest = String(m[2] || '').trim();
  const isDirectToCamera = isDirectToCameraMarker(rest);
  const parts = rest
    .split(/\s+[-–—]\s+/)
    .map((p) => p.trim())
    .filter(Boolean);

  let locationName = '';
  let timeLabel = '';

  if (parts.length > 0) {
    const first = extractSubLocationLabel(parts[0]);
    if (first) {
      locationName = titleCaseFirst(first);
      timeLabel = parts.slice(1).filter((p) => !isDirectToCameraMarker(p)).join(' - ');
    } else {
      timeLabel = parts.filter((p) => !isDirectToCameraMarker(p)).join(' - ');
    }
  }

  if (!locationName) {
    locationName = generalLocationName || 'Bối cảnh chung';
  }
  locationName = stripSceneAnnotationsVi(locationName) || locationName;

  return {
    originalSceneNo,
    locationName,
    locationKey: normalizeMatchKey(locationName),
    timeLabel,
    isDirectToCamera
  };
}

/**
 * So sánh bối cảnh con với bối cảnh chung để gom trùng thông minh:
 * - "Phòng khách" == "PHÒNG KHÁCH" (trùng tuyệt đối sau bỏ dấu)
 * - Nếu generalSetting là "Phòng khách nhà cấp 4 nông thôn" và scene là "Phòng khách"
 *   thì vẫn giữ liên kết cùng `LOC_01` (không tạo 2 bản ghi trùng cho cùng phòng khách).
 */
function resolveCanonicalLocation(
  sceneLocName: string,
  generalLocName: string,
  existingDrafts: ParsedLocationDraft[]
): { matchedDraft: ParsedLocationDraft | null; dedupedFrom?: string } {
  const sceneKey = normalizeMatchKey(sceneLocName);
  if (!sceneKey) {
    return { matchedDraft: existingDrafts[0] || null };
  }

  // 1) Khớp chính xác theo normalizedKey
  const exact = existingDrafts.find((loc) => loc.normalizedKey === sceneKey);
  if (exact) {
    return {
      matchedDraft: exact,
      dedupedFrom: exact.nameVi !== sceneLocName ? sceneLocName : undefined
    };
  }

  // 2) Nếu sceneLocName là tiền tố của bối cảnh chung (vd: "Phòng khách" vs "Phòng khách nhà cấp 4 nông thôn")
  const generalDraft = existingDrafts.find((loc) => loc.isGeneralSetting);
  if (generalDraft && generalDraft.normalizedKey) {
    const genKey = generalDraft.normalizedKey;
    if (genKey.startsWith(sceneKey + ' ') || sceneKey.startsWith(genKey + ' ')) {
      return { matchedDraft: generalDraft, dedupedFrom: sceneLocName };
    }
  }

  // 3) Không khớp với location nào -> sẽ tạo bối cảnh con mới (sub-location)
  return { matchedDraft: null };
}

const HONORIFIC_KEY_LIST = ['ba', 'ong', 'chu', 'co', 'bac', 'cu', 'di', 'mo', 'cau'];

function extractLeadingHonorificDiacriticSafe(rawName: string): string {
  const lower = String(rawName || '').trim().toLocaleLowerCase('vi-VN');
  const firstToken = lower.split(/\s+/)[0] || '';
  if (firstToken === 'bà') return 'ba';
  if (firstToken === 'ông') return 'ong';
  if (firstToken === 'chú') return 'chu';
  if (firstToken === 'cô') return 'co';
  if (firstToken === 'bác') return 'bac';
  if (firstToken === 'cụ') return 'cu';
  if (firstToken === 'dì') return 'di';
  if (firstToken === 'mợ') return 'mo';
  if (firstToken === 'cậu') return 'cau';
  return HONORIFIC_KEY_LIST.includes(normalizeMatchKey(firstToken)) && firstToken.length <= 3
    ? '' // Không coi chữ "ba" không dấu/tên riêng là kính ngữ "bà"
    : '';
}

function extractAgeFromCharacterText(...texts: Array<string | undefined | null>): number | null {
  const joined = texts.filter(Boolean).join(' ');
  const viMatch = joined.match(/\b(\d{1,3})\s*(?:tuổi|tuoi|yo|y\/o|-?year-?old)\b/i);
  if (viMatch?.[1]) {
    const age = Number.parseInt(viMatch[1], 10);
    if (age >= 1 && age <= 120) return age;
  }
  const decadeMatch = joined.match(/\bin\s+(?:his|her|their)\s+(?:early|mid|late\s+)?(\d{2})s\b/i);
  if (decadeMatch?.[1]) {
    return Number.parseInt(decadeMatch[1], 10) + 5;
  }
  return null;
}

function extractGenderFromCharacterText(params: {
  name?: string | null;
  roleVi?: string | null;
  visualDnaVi?: string | null;
  visualDnaEn?: string | null;
}): 'female' | 'male' | null {
  const rawName = String(params.name || '').trim().toLocaleLowerCase('vi-VN');
  const rawText = [params.roleVi, params.visualDnaVi].filter(Boolean).join(' ').toLocaleLowerCase('vi-VN');
  const rawEn = String(params.visualDnaEn || '').toLocaleLowerCase('en-US');

  // Loại bỏ "việt nam", "miền nam", "phía nam" và các cụm vai nữ chứa chữ "chồng" để tránh nhận nhầm sang nam
  const sanitizedVi = rawText
    .replace(/việt\s*nam|viet\s*nam/g, ' ')
    .replace(/giọng\s*(?:miền\s*)?nam|miền\s*nam|phía\s*nam/g, ' ')
    .replace(/(?:mẹ|chị|em|nhà|cô|bà)\s*chồng/g, ' ');

  const explicitFemaleVi = /(?:^|[\s,(;/:-])(nữ|phụ\s*nữ|vợ|con\s*dâu|mẹ\s*chồng|bầu|mang\s*thai|thai\s*phụ|cô\s*gái|chị\s*gái|em\s*gái|con\s*gái)(?=$|[\s,);/:-])/u.test(rawText);
  const explicitMaleVi = /(?:^|[\s,(;/:-])(nam|đàn\s*ông|bố\s*chồng|cha\s*chồng|chồng|con\s*trai|anh\s*trai|em\s*trai)(?=$|[\s,);/:-])/u.test(sanitizedVi);

  if (explicitFemaleVi && !explicitMaleVi) return 'female';
  if (explicitMaleVi && !explicitFemaleVi) return 'male';

  const firstToken = rawName.split(/\s+/)[0] || '';
  if (['bà', 'cô', 'chị', 'mẹ', 'má', 'dì', 'mợ'].includes(firstToken)) return 'female';
  if (['ông', 'chú', 'anh', 'bố', 'cha', 'cậu'].includes(firstToken)) return 'male';

  if (/\b(woman|female|lady|mother|daughter|pregnant|girl)\b/.test(rawEn)) return 'female';
  if (/\b(man|male|gentleman|father|husband|boy)\b/.test(rawEn)) return 'male';

  return null;
}

export function extractCharacterGenderAgeSummary(params: {
  name?: string | null;
  roleVi?: string | null;
  visualDnaVi?: string | null;
  visualDnaEn?: string | null;
}): {
  gender: 'female' | 'male' | null;
  genderLabelVi: string;
  age: number | null;
  badgeVi: string;
} {
  const gender = extractGenderFromCharacterText(params);
  const age = extractAgeFromCharacterText(params.roleVi, params.visualDnaVi, params.visualDnaEn);
  const genderLabelVi = gender === 'female' ? 'Nữ' : gender === 'male' ? 'Nam' : '';
  const parts = [genderLabelVi, age !== null ? `${age} tuổi` : ''].filter(Boolean);
  return {
    gender,
    genderLabelVi,
    age,
    badgeVi: parts.join(', ')
  };
}

const OFFLINE_COLOR_TERMS_VI_EN: Array<[string, string]> = [
  ['xanh\\s*than', 'navy-blue'],
  ['xanh\\s*dương\\s*nhạt', 'light blue'],
  ['xanh\\s*dương\\s*đậm|xanh\\s*navy', 'navy-blue'],
  ['xanh\\s*dương', 'blue'],
  ['xám\\s*xanh|xanh\\s*xám', 'slate blue-gray'],
  ['xanh\\s*lá\\s*nhạt', 'light green'],
  ['xanh\\s*lá', 'green'],
  ['xanh\\s*rêu', 'olive green'],
  ['nâu\\s*nhạt', 'light brown'],
  ['nâu\\s*đậm', 'dark brown'],
  ['nâu', 'brown'],
  ['màu\\s*cát|sand', 'sand'],
  ['be\\s*nhạt', 'pale-beige'],
  ['màu\\s*be|be', 'beige'],
  ['trắng\\s*ngà', 'off-white'],
  ['trắng', 'white'],
  ['đen', 'black'],
  ['xám\\s*nhạt', 'light gray'],
  ['xám', 'gray'],
  ['hồng\\s*đất', 'dusty-pink'],
  ['hồng\\s*nhạt', 'soft pink'],
  ['hồng', 'pink'],
  ['đỏ\\s*đô', 'burgundy'],
  ['đỏ', 'red'],
  ['vàng', 'yellow'],
  ['tím', 'purple'],
  ['cam', 'orange'],
  ['kaki', 'khaki'],
  ['hoa\\s*nhí', 'small floral']
];

const VI_BOUNDARY_PREFIX = '(?:^|[\\s,.;:!?()\\-/])';
const VI_BOUNDARY_SUFFIX = '(?=$|[\\s,.;:!?()\\-/])';

function extractColorEnFromSegment(segVi: string): string {
  const lower = segVi.toLocaleLowerCase('vi-VN');
  for (const [pattern, en] of OFFLINE_COLOR_TERMS_VI_EN) {
    const re = new RegExp(`${VI_BOUNDARY_PREFIX}(?:${pattern})${VI_BOUNDARY_SUFFIX}`, 'u');
    if (re.test(lower)) return en;
  }
  return '';
}

function synthesizeOfflineCharacterEnProfile(params: {
  name: string;
  roleVi: string;
  rawDescriptionVi: string;
  outfitSummaryVi: string;
  propsSummaryVi: string;
}): {
  visualDnaEn: string;
  defaultOutfitEn: string;
  signaturePropsEn: string;
  upperOutfitEn?: string;
  hairEn?: string;
  footwearEn?: string;
  detectedGender: 'female' | 'male' | null;
  detectedAge: number | null;
} {
  const { name, roleVi, rawDescriptionVi, outfitSummaryVi, propsSummaryVi } = params;
  const gender = extractGenderFromCharacterText({
    name,
    roleVi,
    visualDnaVi: rawDescriptionVi
  });
  const parsedAge = extractAgeFromCharacterText(roleVi, rawDescriptionVi);
  const honorific = extractLeadingHonorificDiacriticSafe(name);

  const ageNum =
    parsedAge !== null
      ? parsedAge
      : honorific === 'cu'
        ? 75
        : honorific === 'ba' || honorific === 'ong'
          ? 58
          : honorific === 'bac' || honorific === 'chu' || honorific === 'co' || honorific === 'di' || honorific === 'mo'
            ? 45
            : gender === 'female'
              ? 28
              : 30;

  // Mặc định an toàn theo kính ngữ/giới tính — tuyệt đối không ép nữ thành "man"
  const nounEn = gender === 'male' ? 'man' : gender === 'female' ? 'woman' : 'person';
  const descLower = `${roleVi} ${rawDescriptionVi}`.toLocaleLowerCase('vi-VN');
  const dnaTraits: string[] = [`${ageNum}-year-old Vietnamese ${nounEn}`];

  if (/(?:^|[\s,.;:!?()\-/])(?:bầu|mang\s*thai|thai\s*phụ)(?=$|[\s,.;:!?()\-/])/u.test(descLower) && gender !== 'male') {
    dnaTraits.push('visibly pregnant');
  }

  // Giải xung đột tính từ khuôn mặt: không ghép "gentle kind face" với "stern sharp facial features"
  // và tách riêng "khắc khổ" -> "weathered humble features" (không map nhầm thành "stern sharp").
  const hasGentle = /hiền\s*dịu|hiền\s*lành|nhân\s*từ|chất\s*phác/.test(descLower);
  const hasStern = /sắc\s*nghiêm|nghiêm\s*nghị|lạnh\s*lùng|cay\s*nghiệt|gia\s*trưởng/.test(descLower);
  const hasWeathered = /khắc\s*khổ|lam\s*lũ|tần\s*tảo|chịu\s*thương\s*chịu\s*khó/.test(descLower);
  if (hasGentle && !hasStern) {
    dnaTraits.push('gentle kind face');
  } else if (hasStern && !hasGentle) {
    dnaTraits.push('stern sharp facial features');
  }
  if (hasWeathered) {
    dnaTraits.push('weathered humble features');
  }

  if (/dáng\s*cao/.test(descLower)) dnaTraits.push('tall build');
  if (/rắn\s*chắc|vạm\s*vỡ|khỏe\s*khoắn/.test(descLower)) dnaTraits.push('sturdy athletic build');
  if (/dáng\s*gầy|mảnh\s*mai|thanh\s*mảnh/.test(descLower)) dnaTraits.push('slender build');
  if (/mũm\s*mĩm|hơi\s*đầy\s*đặn/.test(descLower)) dnaTraits.push('soft fuller build');

  let hairEn = '';
  const lowTiedMatch = descLower.match(/tóc(?:\s+\p{L}+){0,3}\s*buộc\s*thấp/iu);
  if (lowTiedMatch) {
    hairEn = /đen/i.test(lowTiedMatch[0]) ? 'low tied black hair' : 'low tied hair';
  } else if (/tóc\s*đuôi\s*ngựa\s*thấp/.test(descLower)) hairEn = 'low ponytail hair';
  else if (/tóc\s*đuôi\s*ngựa/.test(descLower)) hairEn = 'ponytail hair';
  else if (/búi\s*tóc|tóc\s*búi/.test(descLower)) hairEn = 'hair tied back in a neat bun';
  else if (/tóc\s*bạc|điểm\s*bạc/.test(descLower)) hairEn = 'graying dark hair';
  else if (/tóc\s*ngắn/.test(descLower)) hairEn = 'short black hair';
  else if (/tóc\s*dài/.test(descLower)) hairEn = 'long dark hair';
  if (hairEn) dnaTraits.push(hairEn);

  if (/da\s*ngăm/.test(descLower)) dnaTraits.push('warm tanned skin');
  else if (/da\s*sáng/.test(descLower)) dnaTraits.push('fair natural skin');
  else if (ageNum >= 50) dnaTraits.push('natural mature skin');
  else dnaTraits.push('natural Vietnamese features');

  const outfitSource = (outfitSummaryVi || rawDescriptionVi).toLocaleLowerCase('vi-VN');
  const outfitParts: string[] = [];
  const upperParts: string[] = [];
  const footwearParts: string[] = [];

  const parseOutfitClauses = (sourceText: string, onlyFootwear = false) => {
    // Tách mệnh đề để ghép đúng màu/kiểu/chất liệu cho từng món đồ — không dùng \b vì ký tự có dấu tiếng Việt
    const clauses = sourceText
      .split(/[,;]+|\s+(?:và|cùng)\s+/iu)
      .map((s) => s.replace(/^(?:đang\s+)?(?:mặc|đi|mang|xỏ)\s+/iu, '').trim())
      .filter(Boolean);

    for (const clause of clauses) {
      const colorEn = extractColorEnFromSegment(clause);
      const prefix = colorEn ? `${colorEn} ` : '';
      const worn = /(?:^|[\s,.;:!?()\-/])(?:cũ|bạc\s*màu|sờn)(?=$|[\s,.;:!?()\-/])/u.test(clause)
        ? 'worn '
        : '';
      const fabric = /cotton/.test(clause)
        ? 'cotton '
        : /lụa/.test(clause)
          ? 'silk '
          : /linen|đũi/.test(clause)
            ? 'linen '
            : /kaki/.test(clause)
              ? 'khaki '
              : /jean|bò/.test(clause)
                ? 'denim '
                : '';
      const puffSleeve = /tay\s*bồng/.test(clause) ? 'puff-sleeve ' : '';
      const shortSleeve = /cộc\s*tay|ngắn\s*tay/.test(clause) ? 'short-sleeve ' : '';
      const longSleeve = /dài\s*tay/.test(clause) ? 'long-sleeve ' : '';
      const pushTop = (item: string) => {
        const clean = item.replace(/\s{2,}/g, ' ').trim();
        outfitParts.push(clean);
        upperParts.push(clean);
      };

      // Footwear
      if (/dép\s*(?:bông|đi\s*trong\s*nhà)/.test(clause)) {
        footwearParts.push(`${worn}${prefix}indoor slippers`.replace(/\s{2,}/g, ' ').trim());
        continue;
      }
      if (/dép(?:\s*(?:lê|nhựa|quai\s*hậu|tông|kẹp))?/.test(clause)) {
        footwearParts.push(`${worn}${prefix}sandals`.replace(/\s{2,}/g, ' ').trim());
        continue;
      }
      if (/giày\s*thể\s*thao/.test(clause)) {
        footwearParts.push(`${worn}${prefix}sneakers`.replace(/\s{2,}/g, ' ').trim());
        continue;
      }
      if (/giày\s*da/.test(clause)) {
        footwearParts.push(`${worn}${prefix}leather shoes`.replace(/\s{2,}/g, ' ').trim());
        continue;
      }
      if (/giày\s*cao\s*gót/.test(clause)) {
        footwearParts.push(`${worn}${prefix}low heels`.replace(/\s{2,}/g, ' ').trim());
        continue;
      }
      if (/giày\s*búp\s*bê/.test(clause)) {
        footwearParts.push(`${worn}${prefix}flat shoes`.replace(/\s{2,}/g, ' ').trim());
        continue;
      }
      if (/giày/.test(clause)) {
        footwearParts.push(`${worn}${prefix}shoes`.replace(/\s{2,}/g, ' ').trim());
        continue;
      }

      if (onlyFootwear) continue;

      if (/váy\s*bầu|đầm\s*bầu/.test(clause)) {
        const cut = /suông/.test(clause) ? 'loose ' : '';
        const len = /qua\s*gối/.test(clause) ? 'knee-length ' : '';
        pushTop(`${worn}${prefix}${cut}${len}${fabric}maternity dress`);
      } else if (/áo\s*kiểu/.test(clause)) {
        pushTop(`${worn}${prefix}${puffSleeve || shortSleeve || longSleeve}${fabric}blouse`);
      } else if (/áo\s*dài\s*tay/.test(clause)) {
        pushTop(`${worn}${prefix}long-sleeve ${fabric}${gender === 'male' ? 'shirt' : 'blouse'}`);
      } else if (/áo\s*ba\s*lỗ|áo\s*sát\s*nách/.test(clause)) {
        pushTop(`${worn}${prefix}sleeveless ${fabric}tank top`);
      } else if (/áo\s*(?:phông|thun)/.test(clause)) {
        const fit = /dáng\s*rộng|form\s*rộng|rộng\s*rãi/.test(clause) ? 'loose ' : '';
        pushTop(`${worn}${fit}${prefix}${shortSleeve || longSleeve}${fabric}t-shirt`);
      } else if (/áo\s*sơ\s*mi/.test(clause)) {
        pushTop(`${worn}${prefix}${shortSleeve || longSleeve}${fabric}collared button-up shirt`);
      } else if (/áo\s*khoác/.test(clause)) {
        pushTop(`${worn}${prefix}${fabric}jacket`);
      } else if (/áo\s*bà\s*ba/.test(clause)) {
        pushTop(`${worn}${prefix}${fabric}traditional Vietnamese house blouse`);
      } else if (/đồ\s*bộ/.test(clause)) {
        pushTop(`${worn}${prefix}${fabric}matching home wear set`);
      } else if (/áo\s*(?:len|nỉ)/.test(clause)) {
        pushTop(`${worn}${prefix}${puffSleeve || shortSleeve || longSleeve}knit sweater`);
      } else if (/quần\s*(?:đùi|short)/.test(clause)) {
        outfitParts.push(`${worn}${prefix}${fabric}shorts`.replace(/\s{2,}/g, ' ').trim());
      } else if (/quần\s*vải/.test(clause)) {
        const fit = /ống\s*rộng/.test(clause) ? 'wide-leg ' : '';
        outfitParts.push(`${worn}${prefix}${fit}fabric trousers`.replace(/\s{2,}/g, ' ').trim());
      } else if (/quần\s*(?:jean|bò)/.test(clause)) {
        outfitParts.push(`${worn}${prefix}denim jeans`.replace(/\s{2,}/g, ' ').trim());
      } else if (/quần\s*(?:tây|âu|dài)/.test(clause)) {
        outfitParts.push(`${worn}${prefix}casual long trousers`.replace(/\s{2,}/g, ' ').trim());
      } else if (/chân\s*váy|váy\s*(?:dài|ngắn|chữ\s*a)/.test(clause)) {
        outfitParts.push(`${worn}${prefix}${fabric}skirt`.replace(/\s{2,}/g, ' ').trim());
      }
    }
  };

  parseOutfitClauses(outfitSource, false);
  // Quét thêm rawDescriptionVi nếu outfitSummaryVi không chứa phần dép/giày hoặc phần áo trên
  if (footwearParts.length === 0 && outfitSource !== rawDescriptionVi.toLocaleLowerCase('vi-VN')) {
    parseOutfitClauses(rawDescriptionVi.toLocaleLowerCase('vi-VN'), true);
  }
  if (upperParts.length === 0 && outfitSource !== rawDescriptionVi.toLocaleLowerCase('vi-VN')) {
    const savedOutfit = [...outfitParts];
    const savedFootwear = [...footwearParts];
    parseOutfitClauses(rawDescriptionVi.toLocaleLowerCase('vi-VN'), false);
    if (upperParts.length === 0) {
      outfitParts.length = 0;
      outfitParts.push(...savedOutfit);
      footwearParts.length = 0;
      footwearParts.push(...savedFootwear);
    }
  }

  const dedupedOutfit = Array.from(new Set([...outfitParts, ...footwearParts]));
  const fallbackUpperEn =
    gender === 'female'
      ? ageNum >= 50
        ? 'modest floral house blouse'
        : 'simple cotton blouse'
      : 'simple short-sleeve cotton shirt';
  const defaultOutfitEn =
    dedupedOutfit.length > 0
      ? dedupedOutfit.join(', ')
      : gender === 'female'
        ? `${fallbackUpperEn}, modest dark trousers`
        : `${fallbackUpperEn}, casual dark trousers`;
  const upperOutfitEn = Array.from(new Set(upperParts)).join(', ') || fallbackUpperEn;
  const footwearEn = Array.from(new Set(footwearParts)).join(', ') || undefined;

  const propsLower = (propsSummaryVi || rawDescriptionVi).toLocaleLowerCase('vi-VN');
  const propParts: string[] = [];
  if (/khuyên\s*tai/.test(propsLower)) propParts.push(/tròn\s*nhỏ/.test(propsLower) ? 'small hoop earrings' : 'small earrings');
  if (/vòng\s*ngọc/.test(propsLower)) propParts.push('jade bracelet');
  else if (/vòng\s*tay/.test(propsLower)) propParts.push('simple bracelet');
  if (/đồng\s*hồ/.test(propsLower)) propParts.push('wristwatch');
  if (/mắt\s*kính|đeo\s*kính/.test(propsLower)) propParts.push('simple eyeglasses');
  if (/dây\s*chuyền/.test(propsLower)) propParts.push('thin necklace');
  if (/túi\s*xách/.test(propsLower)) propParts.push('small handbag');

  return {
    visualDnaEn: dnaTraits.join(', '),
    defaultOutfitEn,
    signaturePropsEn: Array.from(new Set(propParts)).join(', '),
    upperOutfitEn,
    ...(hairEn ? { hairEn } : {}),
    ...(footwearEn ? { footwearEn } : {}),
    detectedGender: gender,
    detectedAge: parsedAge
  };
}

const SIGNATURE_CONTEXT_CONFLICT_GROUPS: Array<{
  key: string;
  re: RegExp;
}> = [
  {
    key: 'pregnancy',
    re: /(?:^|[\s,.;:!?()\-/])(?:bầu|mang\s*bầu|mang\s*thai|thai\s*phụ|váy\s*bầu|đầm\s*bầu|áo\s*bầu|pregnant|pregnancy|maternity)(?=$|[\s,.;:!?()\-/])/iu
  },
  {
    key: 'mourning',
    re: /(?:^|[\s,.;:!?()\-/])(?:đồ\s*tang|khăn\s*tang|áo\s*tang|băng\s*tang|tang\s*phục|đám\s*tang|mặc\s*tang|tang|mourning|funeral)(?=$|[\s,.;:!?()\-/])/iu
  },
  {
    key: 'ao_dai',
    re: /(?:^|[\s,.;:!?()\-/])(?:áo\s*dài(?!\s*tay)|ao\s*dai)(?=$|[\s,.;:!?()\-/])/iu
  },
  {
    key: 'wedding',
    re: /(?:^|[\s,.;:!?()\-/])(?:váy\s*cưới|áo\s*cưới|cô\s*dâu|chú\s*rể|wedding\s*dress|bridal|bride|groom)(?=$|[\s,.;:!?()\-/])/iu
  },
  {
    key: 'uniform',
    re: /(?:^|[\s,.;:!?()\-/])(?:đồng\s*phục|áo\s*bác\s*sĩ|áo\s*công\s*an|bộ\s*vest|áo\s*vest|công\s*sở|uniform|lab\s*coat|police\s*uniform|business\s*suit|corporate\s*suit|blazer)(?=$|[\s,.;:!?()\-/])/iu
  }
];

function hasSignatureContextConflict(draftText: string, existingText: string): boolean {
  const dNorm = String(draftText || '').normalize('NFC').toLocaleLowerCase('vi-VN');
  const eNorm = String(existingText || '').normalize('NFC').toLocaleLowerCase('vi-VN');
  if (!dNorm.trim() || !eNorm.trim()) return false;
  for (const group of SIGNATURE_CONTEXT_CONFLICT_GROUPS) {
    const draftHas = group.re.test(dNorm);
    const existingHas = group.re.test(eNorm);
    if (draftHas !== existingHas) {
      return true;
    }
  }
  return false;
}

export function formatCharacterOutfitSummaryVi(ch: {
  defaultOutfitEn?: string;
  signaturePropsEn?: string;
  visualDnaVi?: string;
  roleVi?: string;
}): string {
  const parts: string[] = [];
  const rawDna = String(ch.visualDnaVi || '').trim();
  if (rawDna) {
    // Ưu tiên trích đoạn ngắn có từ khóa trang phục/đặc điểm nổi bật
    const clauses = rawDna
      .split(/[,.;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const salient = clauses.filter((c) =>
      /(?:mặc|đội|đeo|bầu|mang\s*thai|tang|khăn|váy|đầm|áo|quần|vest|đồng\s*phục|công\s*sở|tóc|phụ\s*kiện|vòng|khuyên)/iu.test(c)
    );
    const picked = (salient.length > 0 ? salient : clauses).slice(0, 2).join(', ');
    if (picked) parts.push(picked);
  }
  if (parts.length === 0) {
    const fallbackEn = [ch.defaultOutfitEn, ch.signaturePropsEn]
      .map((s) => String(s || '').trim())
      .filter(Boolean)
      .join(', ');
    if (fallbackEn) parts.push(fallbackEn);
  }
  const summary = parts.join(' · ').trim();
  return summary.length > 78 ? `${summary.slice(0, 75).trim()}…` : summary;
}

function isHonorificOrAgeConflict(
  draft: {
    name: string;
    roleVi?: string;
    rawDescriptionVi?: string;
    outfitSummaryVi?: string;
    propsSummaryVi?: string;
  },
  existing: ChannelCharacter
): boolean {
  const draftHonorific = extractLeadingHonorificDiacriticSafe(draft.name);
  const existingNameWithoutParen = String(existing.name || '').replace(/\([^)]*\)/g, '').trim();
  const existingHonorific = extractLeadingHonorificDiacriticSafe(existingNameWithoutParen);
  // Tuyệt đối KHÔNG auto-match giữa có danh xưng thế hệ ("Bà Hạnh") với không có ("Hạnh") hoặc khác danh xưng
  if (draftHonorific !== existingHonorific) {
    return true;
  }

  // Chặn auto-match nếu khác giới tính tường minh (nữ vs nam)
  const draftGender = extractGenderFromCharacterText({
    name: draft.name,
    roleVi: draft.roleVi,
    visualDnaVi: draft.rawDescriptionVi
  });
  const existingGender = extractGenderFromCharacterText({
    name: existing.name,
    roleVi: existing.roleVi,
    visualDnaVi: existing.visualDnaVi,
    visualDnaEn: existing.visualDnaEn
  });
  if (draftGender && existingGender && draftGender !== existingGender) {
    return true;
  }

  // Chặn auto-match nếu chênh lệch tuổi > 12 tuổi
  const draftAge = extractAgeFromCharacterText(draft.roleVi, draft.rawDescriptionVi);
  const existingAge = extractAgeFromCharacterText(existing.roleVi, existing.visualDnaVi, existing.visualDnaEn);
  if (draftAge !== null && existingAge !== null && Math.abs(draftAge - existingAge) > 12) {
    return true;
  }

  // Chặn auto-match nếu xung đột trạng thái/trang phục đặc thù giữa tập mới và hồ sơ cũ (vd: mang bầu vs khăn tang/áo dài/đồng phục)
  const draftContextText = [
    draft.name,
    draft.roleVi,
    draft.rawDescriptionVi,
    draft.outfitSummaryVi,
    draft.propsSummaryVi
  ]
    .filter(Boolean)
    .join(' ');
  const existingContextText = [
    existing.name,
    existing.roleVi,
    existing.visualDnaVi,
    existing.visualDnaEn,
    existing.defaultOutfitEn,
    existing.signaturePropsEn
  ]
    .filter(Boolean)
    .join(' ');
  if (hasSignatureContextConflict(draftContextText, existingContextText)) {
    return true;
  }

  return false;
}

function findMatchingExistingCharacter(
  draft: {
    code: string;
    name: string;
    aliases: string[];
    roleVi?: string;
    rawDescriptionVi?: string;
    outfitSummaryVi?: string;
    propsSummaryVi?: string;
  },
  existingCharacters: ChannelCharacter[]
): { char: ChannelCharacter; reasonVi: string } | null {
  const aliasKeys = new Set(
    [draft.name, ...draft.aliases].map(normalizeMatchKey).filter((k) => k.length >= 2)
  );
  for (const ch of existingCharacters) {
    const chCodeKey = normalizeMatchKey(ch.code);
    const chNameKey = normalizeMatchKey(ch.name);
    if (draft.code && normalizeMatchKey(draft.code) === chCodeKey && chCodeKey.length >= 4) {
      return { char: ch, reasonVi: `Khớp mã ${ch.code}` };
    }
    if (chNameKey && aliasKeys.has(chNameKey)) {
      if (isHonorificOrAgeConflict(draft, ch)) continue;
      return { char: ch, reasonVi: `Khớp tên "${ch.name}"` };
    }
    // Hỗ trợ trường hợp thư viện ghi "Bà Tuyết (Mẹ chồng)" còn kịch bản ghi "Bà Tuyết"
    // Tuyệt đối chặn khớp tên ngắn nếu khác danh xưng, khác giới tính, lệch tuổi > 12 tuổi hoặc xung đột trang phục đặc thù
    const chParsed = extractCharacterAliases(ch.name);
    if (chParsed.aliases.some((a) => aliasKeys.has(normalizeMatchKey(a)))) {
      if (isHonorificOrAgeConflict(draft, ch)) continue;
      return { char: ch, reasonVi: `Khớp tên/bí danh "${ch.name}"` };
    }
  }
  return null;
}

export function resetAllCharactersToNew(
  parsed: ParsedRawScreenplay,
  existingCharacters: ChannelCharacter[]
): ParsedRawScreenplay {
  const usedCodes = new Set(existingCharacters.map((c) => c.code.toUpperCase()));
  let next = parsed;
  for (const ch of parsed.characters) {
    const freshCode = allocateNextCharCode(usedCodes);
    usedCodes.add(freshCode.toUpperCase());
    next = reconcileCharacterCodeChange(next, ch.draftKey, {
      code: freshCode,
      speakerName: ch.name,
      matchedCharacterId: null,
      matchReasonVi: 'Tạo mới riêng cho tập này',
      updateFields: []
    });
  }
  return next;
}

function findMatchingExistingLocation(
  nameVi: string,
  existingLocations: ChannelLocation[]
): { loc: ChannelLocation; reasonVi: string } | null {
  const key = normalizeMatchKey(nameVi);
  if (!key) return null;
  for (const loc of existingLocations) {
    const locKey = normalizeMatchKey(loc.nameVi);
    if (!locKey) continue;
    if (locKey === key) {
      return { loc, reasonVi: `Khớp tên "${loc.nameVi}"` };
    }
  }
  return null;
}

const GARMENT_TERMS = [
  'áo ba lỗ',
  'áo phông',
  'áo thun',
  'áo sơ mi',
  'áo khoác',
  'áo len',
  'áo dài',
  'áo dài tay',
  'váy bầu',
  'váy ngủ',
  'váy dạ hội',
  'đầm bầu',
  'đồ bộ',
  'quần đùi',
  'quần short',
  'quần dài',
  'quần vải',
  'quần jean',
  'quần bò',
  'vest',
  'bộ pijama',
  'pijama'
];

function detectOutfitDriftForLine(
  outfitSummaryVi: string,
  stageDirection: string
): string | null {
  if (!outfitSummaryVi || !stageDirection) return null;
  const outfitLower = outfitSummaryVi.toLocaleLowerCase('vi-VN');
  const stageLower = stageDirection.toLocaleLowerCase('vi-VN');

  const stageGarments = GARMENT_TERMS.filter((term) => stageLower.includes(term));
  if (stageGarments.length === 0) return null;

  for (const garment of stageGarments) {
    if (!outfitLower.includes(garment)) {
      // Nếu stage ghi "áo ba lỗ" nhưng outfit ghi "áo phông", hoặc ghi "váy ngủ" nhưng outfit là "váy bầu"
      const category = garment.startsWith('áo')
        ? 'áo'
        : garment.startsWith('quần')
          ? 'quần'
          : garment.startsWith('váy') || garment.startsWith('đầm')
            ? 'váy'
            : garment;
      const outfitHasSameCategory = outfitLower.includes(category);
      if (outfitHasSameCategory || garment === 'áo ba lỗ' || garment === 'vest') {
        return `Chỉ dẫn cảnh nhắc "${garment}" nhưng mô tả nhân vật là "${outfitSummaryVi}".`;
      }
    }
  }
  return null;
}

// ============================================================
// MAIN OFFLINE PARSER
// ============================================================

export function parseRawScreenplay(input: RawScreenplayInput): ParsedRawScreenplay {
  const rawLines = String(input.rawText || '')
    .replace(/\r\n?/g, '\n')
    .split('\n');

  const autoFixes: RawScreenplayAutoFix[] = [];
  const warnings: RawScreenplayWarning[] = [];

  let fixCounter = 0;
  let warnCounter = 0;
  const nextFixId = () => `fix_${++fixCounter}`;
  const nextWarnId = () => `warn_${++warnCounter}`;

  let title = '';
  const generalSetting: ParsedGeneralSetting = {
    place: '',
    space: '',
    time: '',
    lighting: '',
    atmosphere: '',
    rawLines: []
  };

  interface RawCharEntry {
    rawNameHeader: string;
    rawDescription: string;
  }
  const rawCharEntries: RawCharEntry[] = [];

  interface RawSceneBlock {
    originalSceneNo: number;
    rawHeading: string;
    locationName: string;
    locationKey: string;
    timeLabel: string;
    isDirectToCamera: boolean;
    bodyLines: string[];
  }
  const rawScenes: RawSceneBlock[] = [];

  type Section = 'preamble' | 'setting' | 'characters' | 'scene';
  let section: Section = 'preamble';
  let currentScene: RawSceneBlock | null = null;

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Header TIÊU ĐỀ
    const titleMatch = trimmed.match(/^TIÊU\s*ĐỀ\s*:\s*(.*)$/iu);
    if (titleMatch) {
      title = titleMatch[1].trim();
      section = 'preamble';
      continue;
    }

    // Header BỐI CẢNH CHUNG
    if (/^BỐI\s*CẢNH(?:\s*CHUNG)?\s*:?$/iu.test(trimmed)) {
      section = 'setting';
      continue;
    }
    const inlineSettingMatch = trimmed.match(/^BỐI\s*CẢNH(?:\s*CHUNG)?\s*:\s*(.+)$/iu);
    if (inlineSettingMatch) {
      section = 'setting';
      generalSetting.rawLines.push(inlineSettingMatch[1].trim());
      if (!generalSetting.place) generalSetting.place = inlineSettingMatch[1].trim();
      continue;
    }

    // Header NHÂN VẬT
    if (/^NHÂN\s*VẬT(?:\s*CHÍNH)?\s*:?$/iu.test(trimmed)) {
      section = 'characters';
      continue;
    }

    // Header CẢNH X ...
    const sceneHeading = parseSceneHeading(trimmed, generalSetting.place);
    if (sceneHeading) {
      section = 'scene';
      currentScene = {
        originalSceneNo: sceneHeading.originalSceneNo,
        rawHeading: trimmed,
        locationName: sceneHeading.locationName,
        locationKey: sceneHeading.locationKey,
        timeLabel: sceneHeading.timeLabel,
        isDirectToCamera: sceneHeading.isDirectToCamera,
        bodyLines: []
      };
      rawScenes.push(currentScene);
      continue;
    }

    if (section === 'setting') {
      const lineNoBullet = trimmed.replace(/^[-•*]\s*/, '').trim();
      generalSetting.rawLines.push(lineNoBullet);
      const kv = lineNoBullet.match(/^([^:]+)\s*:\s*(.+)$/);
      if (kv) {
        const k = normalizeMatchKey(kv[1]);
        const v = kv[2].trim();
        if (k.includes('dia diem') || k === 'noi chon' || k === 'boi canh') {
          generalSetting.place = v;
        } else if (k.includes('khong gian') || k.includes('mo ta')) {
          generalSetting.space = generalSetting.space ? `${generalSetting.space}. ${v}` : v;
        } else if (k.includes('thoi gian') || k.includes('thoi diem')) {
          generalSetting.time = v;
        } else if (k.includes('anh sang')) {
          generalSetting.lighting = v;
        } else if (k.includes('khong khi') || k.includes('cam xuc') || k.includes('mood')) {
          generalSetting.atmosphere = v;
        }
      } else if (!generalSetting.place) {
        generalSetting.place = lineNoBullet;
      }
      continue;
    }

    if (section === 'characters') {
      const lineNoBullet = trimmed.replace(/^[-•*]\s*/, '').trim();
      const charMatch = lineNoBullet.match(/^([^:]{1,80})\s*:\s*(.+)$/);
      if (charMatch) {
        rawCharEntries.push({
          rawNameHeader: charMatch[1].trim(),
          rawDescription: charMatch[2].trim()
        });
      }
      continue;
    }

    if (section === 'scene' && currentScene) {
      currentScene.bodyLines.push(trimmed);
      continue;
    }

    // Fallback: nếu chưa có tiêu đề thì lấy dòng đầu không phải label
    if (section === 'preamble' && !title) {
      title = trimmed;
    }
  }

  // 1) Xây dựng Character Drafts + cấp mã CHAR_XX tiếp nối theo maxIndex của kênh
  const usedCharCodes = new Set<string>(input.existingCharacters.map((c) => c.code.toUpperCase()));
  const characters: ParsedCharacterDraft[] = [];
  const aliasToCharDraft = new Map<string, ParsedCharacterDraft>();

  rawCharEntries.forEach((entry, idx) => {
    const cleanedDesc = cleanDoubledWordsAndPhrases(entry.rawDescription);
    for (const wf of cleanedDesc.wordFixes) {
      autoFixes.push({
        id: nextFixId(),
        kind: 'duplicate_word',
        labelVi: `Xóa lặp từ "${wf.before}"`,
        before: wf.before,
        after: wf.after
      });
    }
    for (const pf of cleanedDesc.phraseFixes) {
      autoFixes.push({
        id: nextFixId(),
        kind: 'duplicate_phrase',
        labelVi: `Gộp lặp cụm mô tả "${pf.before}"`,
        before: pf.before,
        after: pf.after
      });
    }

    const { displayName, aliases, headerRoleVi } = extractCharacterAliases(entry.rawNameHeader);
    const traits = extractCharacterTraits(cleanedDesc.text);
    const mergedRoleVi = clampString(
      [headerRoleVi, traits.roleVi].filter(Boolean).join(' — '),
      240
    );
    const matched = findMatchingExistingCharacter(
      {
        code: '',
        name: displayName,
        aliases,
        roleVi: mergedRoleVi,
        rawDescriptionVi: cleanedDesc.text,
        outfitSummaryVi: traits.outfitSummaryVi,
        propsSummaryVi: traits.propsSummaryVi
      },
      input.existingCharacters
    );

    const code = matched ? matched.char.code : allocateNextCharCode(usedCharCodes);
    usedCharCodes.add(code.toUpperCase());

    const offlineEn = synthesizeOfflineCharacterEnProfile({
      name: displayName,
      roleVi: mergedRoleVi,
      rawDescriptionVi: cleanedDesc.text,
      outfitSummaryVi: traits.outfitSummaryVi,
      propsSummaryVi: traits.propsSummaryVi
    });

    const draft: ParsedCharacterDraft = {
      draftKey: `ck_${idx + 1}_${normalizeMatchKey(displayName) || idx + 1}`,
      draftId: makeStableId('char', `${displayName}_${code}`),
      code,
      name: clampString(displayName, 160),
      aliases,
      roleVi: mergedRoleVi,
      rawDescriptionVi: cleanedDesc.text,
      outfitSummaryVi: traits.outfitSummaryVi,
      propsSummaryVi: traits.propsSummaryVi,
      visualDnaVi: clampString(cleanedDesc.text, 2500),
      visualDnaEn: clampString(offlineEn.visualDnaEn, 2500),
      defaultOutfitEn: clampString(offlineEn.defaultOutfitEn, 1200),
      signaturePropsEn: clampString(offlineEn.signaturePropsEn, 800),
      ...(offlineEn.upperOutfitEn ? { upperOutfitEn: clampString(offlineEn.upperOutfitEn, 500) } : {}),
      ...(offlineEn.hairEn ? { hairEn: clampString(offlineEn.hairEn, 200) } : {}),
      ...(offlineEn.footwearEn ? { footwearEn: clampString(offlineEn.footwearEn, 200) } : {}),
      voiceAccentVi: clampString(traits.voiceAccentVi, 200),
      voiceAccentEn: clampString(traits.voiceAccentEn, 300),
      voiceStyleVi: traits.voiceStyleVi,
      detectedGender: offlineEn.detectedGender,
      detectedAge: offlineEn.detectedAge,
      matchedCharacterId: matched ? matched.char.id : null,
      matchReasonVi: matched ? matched.reasonVi : 'Tạo mới trong thư viện kênh',
      includeInSync: true,
      updateFields: [] // Bảo toàn nhân vật cũ mặc định — người dùng chủ động tích nếu muốn cập nhật
    };

    characters.push(draft);
    for (const alias of aliases) {
      const k = normalizeMatchKey(alias);
      if (k && !aliasToCharDraft.has(k)) {
        aliasToCharDraft.set(k, draft);
      }
    }
  });

  // 2) Xây dựng Location Drafts (gồm bối cảnh chung + tách bối cảnh con + deduplication chuẩn hóa)
  const usedLocCodes = new Set<string>(input.existingLocations.map((l) => l.code.toUpperCase()));
  const locations: ParsedLocationDraft[] = [];

  const registerLocation = (params: {
    nameVi: string;
    settingDnaVi: string;
    isGeneralSetting: boolean;
    sceneNo?: number;
  }): ParsedLocationDraft => {
    const cleanName = clampString(stripSceneAnnotationsVi(params.nameVi || 'Bối cảnh chung') || 'Bối cảnh chung', 180);
    const cleanSettingDnaVi = clampString(stripSceneAnnotationsVi(params.settingDnaVi || cleanName) || cleanName, 2500);
    const normKey = normalizeMatchKey(cleanName);
    const { matchedDraft, dedupedFrom } = resolveCanonicalLocation(
      cleanName,
      stripSceneAnnotationsVi(generalSetting.place),
      locations
    );
    if (matchedDraft) {
      if (params.sceneNo && !matchedDraft.sceneNumbers.includes(params.sceneNo)) {
        matchedDraft.sceneNumbers.push(params.sceneNo);
      }
      if (dedupedFrom && normalizeMatchKey(dedupedFrom) !== matchedDraft.normalizedKey) {
        autoFixes.push({
          id: nextFixId(),
          kind: 'sub_location_dedup',
          labelVi: `Gom bối cảnh "${dedupedFrom}" về "${matchedDraft.nameVi}" (${matchedDraft.code})`,
          before: dedupedFrom,
          after: matchedDraft.nameVi,
          sceneNo: params.sceneNo
        });
      }
      return matchedDraft;
    }

    const matchedLib = findMatchingExistingLocation(cleanName, input.existingLocations);
    const code = matchedLib ? matchedLib.loc.code : allocateNextLocCode(usedLocCodes);
    usedLocCodes.add(code.toUpperCase());

    const draft: ParsedLocationDraft = {
      draftKey: `lk_${locations.length + 1}_${normKey || locations.length + 1}`,
      draftId: makeStableId('loc', `${cleanName}_${code}`),
      code,
      nameVi: cleanName,
      normalizedKey: normKey,
      settingDnaVi: cleanSettingDnaVi,
      settingDnaEn: '',
      lightingTimeEn: '',
      keyPropsEn: '',
      colorPaletteEn: '',
      isGeneralSetting: params.isGeneralSetting,
      sceneNumbers: params.sceneNo ? [params.sceneNo] : [],
      matchedLocationId: matchedLib ? matchedLib.loc.id : null,
      matchReasonVi: matchedLib ? matchedLib.reasonVi : 'Tạo mới trong thư viện kênh',
      includeInSync: true,
      updateFields: [] // Bảo toàn bối cảnh cũ mặc định
    };
    locations.push(draft);
    return draft;
  };

  const cleanGeneralPlace = stripSceneAnnotationsVi(generalSetting.place);
  const cleanGeneralSpace = stripSceneAnnotationsVi(generalSetting.space);
  const cleanGeneralTime = stripSceneAnnotationsVi(generalSetting.time);
  const cleanGeneralLighting = stripSceneAnnotationsVi(generalSetting.lighting);
  const cleanGeneralAtmosphere = stripSceneAnnotationsVi(generalSetting.atmosphere);

  if (cleanGeneralPlace || generalSetting.rawLines.length > 0) {
    const dnaParts = [
      cleanGeneralPlace ? `Địa điểm: ${cleanGeneralPlace}` : '',
      cleanGeneralSpace ? `Không gian: ${cleanGeneralSpace}` : '',
      cleanGeneralTime ? `Thời gian: ${cleanGeneralTime}` : '',
      cleanGeneralLighting ? `Ánh sáng: ${cleanGeneralLighting}` : '',
      cleanGeneralAtmosphere ? `Không khí: ${cleanGeneralAtmosphere}` : ''
    ].filter(Boolean);
    registerLocation({
      nameVi: cleanGeneralPlace || 'Bối cảnh chung',
      settingDnaVi: dnaParts.join('. ') || stripSceneAnnotationsVi(generalSetting.rawLines.join('. ')),
      isGeneralSetting: true
    });
  }

  // 3) Parse từng CẢNH + đánh số lại khi nhảy số + bảo toàn beat hành động câm (`SILENT`)
  const scenes: ParsedSceneDraft[] = [];
  const dialogueLines: ParsedDialogueLineDraft[] = [];
  const ctaLines: string[] = [];

  const resolveSpeaker = (
    rawSpeaker: string
  ): { code: string; name: string; charDraft: ParsedCharacterDraft | null; isUnknown: boolean } => {
    const cleaned = rawSpeaker.trim().replace(/\s+/g, ' ');
    const key = normalizeMatchKey(cleaned);

    if (key === 'silent' || key === 'hanh dong') {
      return { code: SILENT_SPEAKER_CODE, name: 'Hành động', charDraft: null, isUnknown: false };
    }
    if (key === 'narrator' || key === 'nguoi ke chuyen' || key === 'thuyet minh' || key === 'vo' || key === 'voiceover') {
      return { code: 'NARRATOR', name: 'Người kể chuyện', charDraft: null, isUnknown: false };
    }

    const direct = aliasToCharDraft.get(key);
    if (direct) {
      return { code: direct.code, name: direct.name, charDraft: direct, isUnknown: false };
    }

    // Thử khớp nếu bỏ kính ngữ trong rawSpeaker (VD: "CHỒNG DŨNG" / "MẸ TUYẾT" / "BÀ TUYẾT")
    const spTokens = key.split(' ').filter(Boolean);
    if (spTokens.length >= 2 && HONORIFIC_PREFIXES.has(spTokens[0])) {
      const stripped = spTokens.slice(1).join(' ');
      const byStripped = aliasToCharDraft.get(stripped);
      if (byStripped) {
        return { code: byStripped.code, name: byStripped.name, charDraft: byStripped, isUnknown: false };
      }
    }

    // Thử khớp một phần theo tên duy nhất
    const partialMatches = characters.filter((c) => {
      const cAliases = c.aliases.map(normalizeMatchKey);
      return cAliases.some((a) => a && (a === key || (key.length >= 4 && a.includes(key))));
    });
    if (partialMatches.length === 1) {
      return {
        code: partialMatches[0].code,
        name: partialMatches[0].name,
        charDraft: partialMatches[0],
        isUnknown: false
      };
    }

    return { code: 'UNKNOWN', name: titleCaseFirst(cleaned), charDraft: null, isUnknown: true };
  };

  let previousOriginalSceneNo = 0;

  rawScenes.forEach((block, sIdx) => {
    const seqSceneNo = sIdx + 1;
    if (block.originalSceneNo !== seqSceneNo) {
      const isGap = block.originalSceneNo > previousOriginalSceneNo + 1;
      autoFixes.push({
        id: nextFixId(),
        kind: 'scene_renumber',
        labelVi: `Đánh lại số cảnh ${block.originalSceneNo} → ${seqSceneNo}`,
        before: `CẢNH ${block.originalSceneNo}`,
        after: `CẢNH ${seqSceneNo}`,
        sceneNo: seqSceneNo
      });
      if (isGap) {
        warnings.push({
          id: nextWarnId(),
          severity: 'warning',
          kind: 'scene_gap',
          messageVi: `Thiếu số cảnh giữa CẢNH ${previousOriginalSceneNo} và CẢNH ${block.originalSceneNo}; đã tự đánh số lại thành CẢNH ${seqSceneNo}.`,
          sceneNo: seqSceneNo
        });
      }
    }
    previousOriginalSceneNo = block.originalSceneNo;

    // Đăng ký bối cảnh (tự dedup theo normalizedKey; chặn nội thất generalSetting.space tràn sang bối cảnh phụ khác!)
    const rawSceneLocName = stripSceneAnnotationsVi(block.locationName || cleanGeneralPlace || 'Bối cảnh chung');
    const sceneLocKey = normalizeMatchKey(rawSceneLocName);
    const generalLocKey = normalizeMatchKey(cleanGeneralPlace);
    const isSameAsGeneralPlace =
      Boolean(generalLocKey) &&
      (sceneLocKey === generalLocKey ||
        generalLocKey.startsWith(sceneLocKey + ' ') ||
        sceneLocKey.startsWith(generalLocKey + ' '));

    const effectiveTimeLabel = stripSceneAnnotationsVi(block.timeLabel || cleanGeneralTime)
      .replace(/[:\s]+$/g, '')
      .trim();
    let secondarySpaceHint = '';
    if (!isSameAsGeneralPlace) {
      // Trích chi tiết không gian vật lý từ stage_direction của cảnh (VD: "hiên ngoài, cửa chính đã khép")
      const spatialCueParts: string[] = [];
      for (const bodyLine of block.bodyLines) {
        const parenMatches = bodyLine.match(/\(([^)]+)\)/g) || [];
        for (const pm of parenMatches) {
          const inner = stripSceneAnnotationsVi(pm.slice(1, -1));
          if (
            /(?:hiên|cửa\s*chính|khép|bậc\s*thềm|sân\s*trước|mái\s*hiên|ngoài\s*hiên|ngoài\s*sân|cổng|hành\s*lang|cầu\s*thang|tường\s*nhà|ban\s*công|vỉa\s*hè|ngõ)/i.test(
              inner
            )
          ) {
            const subClauses = inner
              .split(/[,;]+/)
              .map((c) => c.trim())
              .filter((c) =>
                /(?:hiên|cửa\s*chính|khép|bậc\s*thềm|sân\s*trước|mái\s*hiên|ngoài\s*hiên|ngoài\s*sân|cổng|hành\s*lang|cầu\s*thang|tường\s*nhà|ban\s*công|vỉa\s*hè|ngõ)/i.test(
                  c
                )
              );
            spatialCueParts.push(...subClauses);
          }
        }
      }
      secondarySpaceHint = Array.from(new Set(spatialCueParts)).slice(0, 3).join(', ');
    }

    const locDraft = registerLocation({
      nameVi: rawSceneLocName,
      settingDnaVi: isSameAsGeneralPlace
        ? [
            cleanGeneralPlace ? `Địa điểm: ${cleanGeneralPlace}` : `Địa điểm: ${rawSceneLocName}`,
            cleanGeneralSpace ? `Không gian: ${cleanGeneralSpace}` : '',
            effectiveTimeLabel ? `Thời gian: ${effectiveTimeLabel}` : '',
            cleanGeneralLighting ? `Ánh sáng: ${cleanGeneralLighting}` : ''
          ]
            .filter(Boolean)
            .join('. ')
        : [
            `Địa điểm: ${rawSceneLocName}`,
            secondarySpaceHint ? `Không gian: ${secondarySpaceHint}` : '',
            effectiveTimeLabel ? `Thời gian: ${effectiveTimeLabel}` : ''
          ]
            .filter(Boolean)
            .join('. '),
      isGeneralSetting: false,
      sceneNo: seqSceneNo
    });

    const sceneDraft: ParsedSceneDraft = {
      originalSceneNo: block.originalSceneNo,
      sceneNo: seqSceneNo,
      rawHeading: block.rawHeading,
      locationName: locDraft.nameVi,
      locationCode: locDraft.code,
      timeLabel: block.timeLabel,
      isDirectToCamera: block.isDirectToCamera,
      hasDialogue: false
    };
    scenes.push(sceneDraft);

    // Duyệt từng dòng trong cảnh
    let pendingDirections: string[] = [];
    let sceneLineStartIdx = dialogueLines.length;

    const flushPendingAsSilent = () => {
      if (pendingDirections.length === 0) return;
      const dirText = pendingDirections.join(' ');
      pendingDirections = [];

      // Kiểm tra lệch trang phục trong chỉ dẫn câm
      for (const ch of characters) {
        const chAliases = ch.aliases.map(normalizeMatchKey);
        const dirKey = normalizeMatchKey(dirText);
        if (chAliases.some((a) => a.length >= 2 && dirKey.includes(a))) {
          const drift = detectOutfitDriftForLine(ch.outfitSummaryVi, dirText);
          if (drift) {
            warnings.push({
              id: nextWarnId(),
              severity: 'warning',
              kind: 'outfit_drift',
              messageVi: `Cảnh ${seqSceneNo} (${ch.name}): ${drift}`,
              sceneNo: seqSceneNo,
              lineIndex: dialogueLines.length,
              speakerCode: ch.code
            });
          }
        }
      }

      dialogueLines.push({
        index: dialogueLines.length,
        scene_no: seqSceneNo,
        speaker_code: SILENT_SPEAKER_CODE,
        speaker_name: 'Hành động',
        emotion_tone: 'Câm / Hành động',
        stage_direction: dirText,
        line_vi: '',
        isSilent: true,
        isDirectToCamera: block.isDirectToCamera,
        wordCount: 0
      });
    };

    for (const line of block.bodyLines) {
      // Dòng chỉ dẫn trong ngoặc đơn: (Tiếng pháo hoa...)
      if (/^\([^)]+\)$/.test(line)) {
        const inner = line.slice(1, -1).trim();
        if (inner) pendingDirections.push(inner);
        continue;
      }

      // Thử tách dòng thoại: SPEAKER: lời thoại
      const spMatch = line.match(/^([^:]{1,60}):\s*(.+)$/);
      if (spMatch) {
        const rawPrefix = spMatch[1].trim();
        let spokenText = spMatch[2].trim();

        // Kiểm tra trường hợp lặp tiền tố nhân vật: "BÀ TUYẾT: BÀ TUYẾT: Mày..." hoặc "DŨNG: DŨNG: Anh..."
        const dupPrefixMatch = spokenText.match(/^([^:]{1,60}):\s*(.+)$/);
        if (
          dupPrefixMatch &&
          normalizeMatchKey(dupPrefixMatch[1]) === normalizeMatchKey(rawPrefix)
        ) {
          const beforeSnippet = `${rawPrefix}: ${dupPrefixMatch[1]}:`;
          spokenText = dupPrefixMatch[2].trim();
          autoFixes.push({
            id: nextFixId(),
            kind: 'duplicate_speaker_prefix',
            labelVi: `Bỏ lặp tên người nói "${rawPrefix}:"`,
            before: beforeSnippet,
            after: `${rawPrefix}:`,
            sceneNo: seqSceneNo
          });
          warnings.push({
            id: nextWarnId(),
            severity: 'info',
            kind: 'duplicate_speaker',
            messageVi: `Cảnh ${seqSceneNo}: Đã tự động gộp lặp tên "${beforeSnippet}".`,
            sceneNo: seqSceneNo
          });
        }

        // Gỡ ngoặc hành động lồng ở đầu câu thoại nếu có: "(thở dốc) Anh ơi..."
        const inlineStartCue = spokenText.match(/^\(([^)]+)\)\s*(.+)$/);
        if (inlineStartCue) {
          pendingDirections.push(inlineStartCue[1].trim());
          spokenText = inlineStartCue[2].trim();
        }

        // Bỏ dấu ngoặc kép bọc ngoài câu thoại
        if (
          (spokenText.startsWith('"') && spokenText.endsWith('"')) ||
          (spokenText.startsWith('“') && spokenText.endsWith('”'))
        ) {
          spokenText = spokenText.slice(1, -1).trim();
        }

        const resolved = resolveSpeaker(rawPrefix);
        const stageDir = pendingDirections.join(' ');
        pendingDirections = [];

        if (resolved.isUnknown) {
          warnings.push({
            id: nextWarnId(),
            severity: 'warning',
            kind: 'unknown_speaker',
            messageVi: `Cảnh ${seqSceneNo}: Người nói "${rawPrefix}" chưa có trong danh sách NHÂN VẬT.`,
            sceneNo: seqSceneNo,
            lineIndex: dialogueLines.length
          });
        }

        // Kiểm tra lệch trang phục
        if (resolved.charDraft && stageDir) {
          const drift = detectOutfitDriftForLine(resolved.charDraft.outfitSummaryVi, stageDir);
          if (drift) {
            warnings.push({
              id: nextWarnId(),
              severity: 'warning',
              kind: 'outfit_drift',
              messageVi: `Cảnh ${seqSceneNo} (${resolved.charDraft.name}): ${drift}`,
              sceneNo: seqSceneNo,
              lineIndex: dialogueLines.length,
              speakerCode: resolved.charDraft.code
            });
          }
        }

        // Kiểm tra câu thoại dài (> 22 từ)
        const wc = countVietnameseWords(spokenText);
        if (wc > 22) {
          warnings.push({
            id: nextWarnId(),
            severity: 'warning',
            kind: 'long_line',
            messageVi: `Cảnh ${seqSceneNo} (${resolved.name}): Câu thoại dài ${wc} từ (> 22 từ), nên cân nhắc ngắt nhịp khi dựng video.`,
            sceneNo: seqSceneNo,
            lineIndex: dialogueLines.length,
            speakerCode: resolved.code
          });
        }

        // Kiểm tra lệch từ vựng vùng miền so với khóa giọng nhân vật
        if (resolved.charDraft?.voiceAccentVi) {
          const lockedRegion = detectDialectRegionKey(resolved.charDraft.voiceAccentVi);
          const mismatch = detectLexicalDialectMismatch(spokenText, lockedRegion);
          if (mismatch) {
            warnings.push({
              id: nextWarnId(),
              severity: 'warning',
              kind: 'dialect_drift',
              messageVi: `Cảnh ${seqSceneNo} (${resolved.name}): Khóa ${resolved.charDraft.voiceAccentVi} nhưng lời thoại có từ vùng khác (${mismatch.matchedTerms.join(', ')}).`,
              sceneNo: seqSceneNo,
              lineIndex: dialogueLines.length,
              speakerCode: resolved.code
            });
          }
        }

        const cleanedLine = cleanDoubledWordsAndPhrases(spokenText, { isDialogue: true });
        for (const wf of cleanedLine.wordFixes) {
          autoFixes.push({
            id: nextFixId(),
            kind: 'duplicate_word',
            labelVi: `Xóa lặp từ "${wf.before}" trong lời thoại`,
            before: wf.before,
            after: wf.after,
            sceneNo: seqSceneNo
          });
        }

        sceneDraft.hasDialogue = true;

        // Tự gộp 2 dòng thoại liên tiếp cùng speaker_code bị xuống dòng giữa câu
        // (dòng sau không có stage_direction, dòng trước kết thúc bằng dấu "," hoặc chưa có dấu kết câu . ! ? …)
        const prevLine = dialogueLines[dialogueLines.length - 1];
        const canMergeWithPrev =
          Boolean(prevLine) &&
          !prevLine.isSilent &&
          prevLine.scene_no === seqSceneNo &&
          prevLine.speaker_code === resolved.code &&
          prevLine.isDirectToCamera === block.isDirectToCamera &&
          !stageDir &&
          !/[.!?…]["”’)]*$/u.test(prevLine.line_vi.trim());

        if (canMergeWithPrev && prevLine) {
          const beforeText = `${prevLine.line_vi} ⏎ ${cleanedLine.text}`;
          prevLine.line_vi = `${prevLine.line_vi.trim()} ${cleanedLine.text.trim()}`.replace(/\s+/g, ' ').trim();
          prevLine.wordCount = countVietnameseWords(prevLine.line_vi);
          if (block.isDirectToCamera && ctaLines.length > 0) {
            ctaLines[ctaLines.length - 1] = prevLine.line_vi;
          }
          autoFixes.push({
            id: nextFixId(),
            kind: 'merge_broken_line',
            labelVi: `Gộp câu thoại xuống dòng giữa chừng của ${resolved.name}`,
            before: beforeText,
            after: prevLine.line_vi,
            sceneNo: seqSceneNo
          });
          continue;
        }

        if (block.isDirectToCamera) {
          ctaLines.push(cleanedLine.text);
        }

        dialogueLines.push({
          index: dialogueLines.length,
          scene_no: seqSceneNo,
          speaker_code: resolved.code,
          speaker_name: resolved.name,
          emotion_tone: block.isDirectToCamera ? 'Trực diện, kêu gọi khán giả' : '',
          stage_direction: stageDir,
          line_vi: cleanedLine.text,
          isSilent: false,
          isDirectToCamera: block.isDirectToCamera,
          wordCount: countVietnameseWords(cleanedLine.text)
        });
        continue;
      }

      // Nếu dòng trước là lời thoại kết thúc bằng dấu "," / ";" và ngay sau là dòng nối câu không lặp tên NV
      const prevLineForContinuation = dialogueLines[dialogueLines.length - 1];
      if (
        pendingDirections.length === 0 &&
        prevLineForContinuation &&
        !prevLineForContinuation.isSilent &&
        prevLineForContinuation.scene_no === seqSceneNo &&
        prevLineForContinuation.isDirectToCamera === block.isDirectToCamera &&
        /[,;–—-]\s*$/u.test(prevLineForContinuation.line_vi.trim())
      ) {
        const cleanedCont = cleanDoubledWordsAndPhrases(line, { isDialogue: true });
        const beforeText = `${prevLineForContinuation.line_vi} ⏎ ${cleanedCont.text}`;
        prevLineForContinuation.line_vi = `${prevLineForContinuation.line_vi.trim()} ${cleanedCont.text.trim()}`
          .replace(/\s+/g, ' ')
          .trim();
        prevLineForContinuation.wordCount = countVietnameseWords(prevLineForContinuation.line_vi);
        if (block.isDirectToCamera && ctaLines.length > 0) {
          ctaLines[ctaLines.length - 1] = prevLineForContinuation.line_vi;
        }
        autoFixes.push({
          id: nextFixId(),
          kind: 'merge_broken_line',
          labelVi: `Gộp câu nối tiếp sau dấu phẩy của ${prevLineForContinuation.speaker_name}`,
          before: beforeText,
          after: prevLineForContinuation.line_vi,
          sceneNo: seqSceneNo
        });
        continue;
      }

      // Dòng mô tả hành động đứng độc lập (không có dấu ":" của người nói):
      // bảo toàn thành beat hành động câm (SILENT) để không mất shot!
      const alreadyPending = pendingDirections.length > 0;
      if (alreadyPending) {
        flushPendingAsSilent();
      }
      pendingDirections.push(line);
      flushPendingAsSilent();
    }

    // Nếu cuối cảnh vẫn còn chỉ dẫn hành động (hoặc cả cảnh là cảnh câm), bảo toàn thành beat SILENT
    flushPendingAsSilent();

    // Đảm bảo mỗi cảnh có ít nhất 1 entry
    if (dialogueLines.length === sceneLineStartIdx) {
      dialogueLines.push({
        index: dialogueLines.length,
        scene_no: seqSceneNo,
        speaker_code: SILENT_SPEAKER_CODE,
        speaker_name: 'Hành động',
        emotion_tone: 'Câm / Thiết lập bối cảnh',
        stage_direction: block.rawHeading,
        line_vi: '',
        isSilent: true,
        isDirectToCamera: block.isDirectToCamera,
        wordCount: 0
      });
    }
  });

  // Cảnh báo thông tin về beat hành động câm đã bảo toàn
  const silentCount = dialogueLines.filter((d) => d.isSilent).length;
  if (silentCount > 0) {
    warnings.push({
      id: nextWarnId(),
      severity: 'info',
      kind: 'silent_beat',
      messageVi: `Đã bảo toàn ${silentCount} beat hành động câm (SILENT) để giữ nguyên nhịp dựng hình và không gọi TTS đọc rỗng.`
    });
  }

  // Nhắc nhẹ nếu chưa có DNA tiếng Anh (có thể dùng AI hoàn thiện tùy chọn)
  if (characters.some((c) => !c.visualDnaEn) || locations.some((l) => !l.settingDnaEn)) {
    warnings.push({
      id: nextWarnId(),
      severity: 'info',
      kind: 'missing_dna_en',
      messageVi:
        'Các trường DNA tiếng Anh (*En) đang trống từ bước tách offline. Bạn có thể dùng "AI hoàn thiện (Enrich-only)" hoặc nhập tay sau.'
    });
  }

  const firstSpoken = dialogueLines.find((d) => !d.isSilent && d.line_vi)?.line_vi || '';
  const storyBeats = scenes.map(
    (s) =>
      `Cảnh ${s.sceneNo} (${s.locationName}${s.timeLabel ? ` - ${s.timeLabel}` : ''})${
        s.isDirectToCamera ? ' [Nói với khán giả / CTA]' : ''
      }`
  );

  return {
    draftScriptOutputId:
      input.draftScriptOutputId || makeStableId('out_raw', `${input.itemId || 'script'}`),
    title: title || 'Kịch bản chuyển đổi từ bản thô',
    generalSetting,
    characters,
    locations,
    scenes,
    dialogueLines,
    ctaText: ctaLines.join(' ').trim(),
    keyMessage: title || 'Kịch bản chuyển đổi từ bản thô',
    hooks: firstSpoken ? [firstSpoken] : title ? [title] : [],
    storyBeats,
    onScreenCaptions: title ? [title] : [],
    autoFixes,
    warnings,
    enrichedByAi: false
  };
}

// ============================================================
// LIVE CODE ALLOCATION & SPEAKER / LOCATION RE-SYNC
// ============================================================

export function reconcileCharacterCodeChange(
  parsed: ParsedRawScreenplay,
  charDraftKey: string,
  updates: {
    code?: string;
    speakerName?: string;
    matchedCharacterId?: string | null;
    matchReasonVi?: string;
    includeInSync?: boolean;
    updateFields?: CharacterUpdatableField[];
  }
): ParsedRawScreenplay {
  const target = parsed.characters.find((c) => c.draftKey === charDraftKey);
  if (!target) return parsed;

  const prevCode = target.code;
  const nextCode =
    updates.code !== undefined ? normalizeEntityCode(updates.code, 'CHAR') || prevCode : prevCode;

  const nextCharacters = parsed.characters.map((c) => {
    if (c.draftKey !== charDraftKey) return c;
    return {
      ...c,
      code: nextCode,
      ...(updates.matchedCharacterId !== undefined
        ? { matchedCharacterId: updates.matchedCharacterId }
        : {}),
      ...(updates.matchReasonVi !== undefined ? { matchReasonVi: updates.matchReasonVi } : {}),
      ...(updates.includeInSync !== undefined ? { includeInSync: updates.includeInSync } : {}),
      ...(updates.updateFields !== undefined ? { updateFields: updates.updateFields } : {})
    };
  });

  const shouldResyncLines = nextCode !== prevCode || updates.speakerName !== undefined;
  const nextDialogueLines = shouldResyncLines
    ? parsed.dialogueLines.map((line) => {
        if (line.isSilent || line.speaker_code.trim().toUpperCase() === SILENT_SPEAKER_CODE) {
          return line;
        }
        if (line.speaker_code !== prevCode) return line;
        return {
          ...line,
          speaker_code: nextCode,
          ...(updates.speakerName !== undefined ? { speaker_name: updates.speakerName } : {})
        };
      })
    : parsed.dialogueLines;

  return {
    ...parsed,
    characters: nextCharacters,
    dialogueLines: nextDialogueLines
  };
}

export function reconcileLocationCodeChange(
  parsed: ParsedRawScreenplay,
  locDraftKey: string,
  updates: {
    code?: string;
    matchedLocationId?: string | null;
    matchReasonVi?: string;
    includeInSync?: boolean;
    updateFields?: LocationUpdatableField[];
  }
): ParsedRawScreenplay {
  const target = parsed.locations.find((l) => l.draftKey === locDraftKey);
  if (!target) return parsed;

  const prevCode = target.code;
  const nextCode =
    updates.code !== undefined ? normalizeEntityCode(updates.code, 'LOC') || prevCode : prevCode;

  const nextLocations = parsed.locations.map((l) => {
    if (l.draftKey !== locDraftKey) return l;
    return {
      ...l,
      code: nextCode,
      ...(updates.matchedLocationId !== undefined
        ? { matchedLocationId: updates.matchedLocationId }
        : {}),
      ...(updates.matchReasonVi !== undefined ? { matchReasonVi: updates.matchReasonVi } : {}),
      ...(updates.includeInSync !== undefined ? { includeInSync: updates.includeInSync } : {}),
      ...(updates.updateFields !== undefined ? { updateFields: updates.updateFields } : {})
    };
  });

  const shouldResyncScenes = nextCode !== prevCode;
  const nextScenes = shouldResyncScenes
    ? parsed.scenes.map((scene) =>
        scene.locationCode === prevCode ? { ...scene, locationCode: nextCode } : scene
      )
    : parsed.scenes;

  return {
    ...parsed,
    locations: nextLocations,
    scenes: nextScenes
  };
}

// ============================================================
// ENRICH-ONLY AI MERGE (không bao giờ sửa line_vi / speaker_code / scene_no)
// ============================================================

export function applyEnrichOnlyResponse(
  parsed: ParsedRawScreenplay,
  enrich: RawScreenplayEnrichResponse
): ParsedRawScreenplay {
  const charMap = new Map(
    (enrich.characterEnrichments || [])
      .filter((c) => c && typeof c.code === 'string')
      .map((c) => [c.code.trim().toUpperCase(), c])
  );
  const locMap = new Map(
    (enrich.locationEnrichments || [])
      .filter((l) => l && typeof l.code === 'string')
      .map((l) => [l.code.trim().toUpperCase(), l])
  );

  const nextCharacters = parsed.characters.map((ch) => {
    const patch = charMap.get(ch.code.trim().toUpperCase());
    if (!patch) return ch;
    return {
      ...ch,
      visualDnaEn: clampString(patch.visualDnaEn || ch.visualDnaEn, 2500),
      defaultOutfitEn: clampString(patch.defaultOutfitEn || ch.defaultOutfitEn, 1200),
      signaturePropsEn: clampString(patch.signaturePropsEn || ch.signaturePropsEn, 800)
    };
  });

  const nextLocations = parsed.locations.map((loc) => {
    const patch = locMap.get(loc.code.trim().toUpperCase());
    if (!patch) return loc;
    return {
      ...loc,
      settingDnaEn: clampString(patch.settingDnaEn || loc.settingDnaEn, 2500),
      lightingTimeEn: clampString(patch.lightingTimeEn || loc.lightingTimeEn, 800),
      keyPropsEn: clampString(patch.keyPropsEn || loc.keyPropsEn, 1200),
      colorPaletteEn: clampString(patch.colorPaletteEn || loc.colorPaletteEn, 600)
    };
  });

  const toneMap = enrich.emotionToneByIndex || {};
  // BẤT BIẾN: KHÔNG bao giờ thay đổi line_vi, số lượng dòng, speaker_code, scene_no, stage_direction
  const nextDialogueLines = parsed.dialogueLines.map((line, idx) => {
    const aiTone = toneMap[String(idx)];
    if (typeof aiTone !== 'string' || !aiTone.trim()) return line;
    return {
      ...line,
      emotion_tone: aiTone.trim().slice(0, 160)
    };
  });

  const nextHooks =
    Array.isArray(enrich.hooks) && enrich.hooks.filter((h) => String(h).trim()).length > 0
      ? enrich.hooks.map((h) => String(h).trim()).filter(Boolean).slice(0, 5)
      : parsed.hooks;

  const nextStoryBeats =
    Array.isArray(enrich.storyBeats) && enrich.storyBeats.filter((b) => String(b).trim()).length > 0
      ? enrich.storyBeats.map((b) => String(b).trim()).filter(Boolean).slice(0, 20)
      : parsed.storyBeats;

  const nextCaptions =
    Array.isArray(enrich.onScreenCaptions) &&
    enrich.onScreenCaptions.filter((c) => String(c).trim()).length > 0
      ? enrich.onScreenCaptions.map((c) => String(c).trim()).filter(Boolean).slice(0, 16)
      : parsed.onScreenCaptions;

  // Bỏ thông báo missing_dna_en nếu đã enrich đầy đủ
  const hasAllEn =
    nextCharacters.every((c) => Boolean(c.visualDnaEn)) &&
    nextLocations.every((l) => Boolean(l.settingDnaEn));
  const nextWarnings = hasAllEn
    ? parsed.warnings.filter((w) => w.kind !== 'missing_dna_en')
    : parsed.warnings;

  return {
    ...parsed,
    characters: nextCharacters,
    locations: nextLocations,
    dialogueLines: nextDialogueLines,
    hooks: nextHooks,
    storyBeats: nextStoryBeats,
    onScreenCaptions: nextCaptions,
    warnings: nextWarnings,
    enrichedByAi: true,
    enrichedModel: enrich.modelUsed || parsed.enrichedModel
  };
}

// ============================================================
// BUILD STEP 4 (`script`) AGENT RESULT PAYLOAD
// ============================================================

export function buildStep4ScriptResult(
  parsed: ParsedRawScreenplay,
  options?: {
    contentGenre?: ContentGenreId;
    formatId?: string;
  }
): AgentResultPayload {
  const nonSilentLines = parsed.dialogueLines.filter((d) => !d.isSilent && d.line_vi.trim());
  const storyLines = nonSilentLines.filter((d) => !d.isDirectToCamera);
  const directLines = nonSilentLines.filter((d) => d.isDirectToCamera);

  // Gom các câu thoại liên tiếp cùng (scene_no, speaker_code) thành lượt thoại nguyên vẹn,
  // tránh cắt ranh giới hook/problem/main/climax ngang giữa 2 câu của cùng 1 nhân vật.
  const speakerTurns: ParsedDialogueLineDraft[][] = [];
  for (const line of storyLines) {
    const prevTurn = speakerTurns[speakerTurns.length - 1];
    const prevLine = prevTurn?.[prevTurn.length - 1];
    if (
      prevTurn &&
      prevLine &&
      prevLine.scene_no === line.scene_no &&
      prevLine.speaker_code === line.speaker_code
    ) {
      prevTurn.push(line);
    } else {
      speakerTurns.push([line]);
    }
  }

  const hookTurn = speakerTurns[0] || [];
  const hookLine =
    hookTurn.map((l) => l.line_vi).join(' ').trim() || parsed.hooks[0] || parsed.title;

  const restTurns = speakerTurns.slice(1);
  let problemTurns: ParsedDialogueLineDraft[][] = [];
  let mainTurns: ParsedDialogueLineDraft[][] = [];
  let climaxTurns: ParsedDialogueLineDraft[][] = [];

  if (restTurns.length === 1) {
    problemTurns = restTurns;
  } else if (restTurns.length === 2) {
    problemTurns = [restTurns[0]];
    mainTurns = [restTurns[1]];
  } else if (restTurns.length >= 3) {
    // Ưu tiên neo điểm cắt vào ranh giới đổi cảnh nếu nằm sát tỷ lệ 35% / 75%
    const snapToSceneBoundary = (targetIdx: number, minIdx: number, maxIdx: number): number => {
      const candidates = [targetIdx, targetIdx - 1, targetIdx + 1].filter(
        (idx) => idx >= minIdx && idx <= maxIdx
      );
      for (const idx of candidates) {
        const beforeScene = restTurns[idx - 1]?.[0]?.scene_no;
        const afterScene = restTurns[idx]?.[0]?.scene_no;
        if (beforeScene !== undefined && afterScene !== undefined && beforeScene !== afterScene) {
          return idx;
        }
      }
      return Math.max(minIdx, Math.min(maxIdx, targetIdx));
    };

    const rawCut1 = Math.max(1, Math.min(restTurns.length - 2, Math.round(restTurns.length * 0.35)));
    const cut1 = snapToSceneBoundary(rawCut1, 1, restTurns.length - 2);
    const rawCut2 = Math.max(
      cut1 + 1,
      Math.min(restTurns.length - 1, Math.round(restTurns.length * 0.75))
    );
    const cut2 = snapToSceneBoundary(rawCut2, cut1 + 1, restTurns.length - 1);

    problemTurns = restTurns.slice(0, cut1);
    mainTurns = restTurns.slice(cut1, cut2);
    climaxTurns = restTurns.slice(cut2);
  }

  const problemLines = problemTurns.flat();
  const mainLines = mainTurns.flat();
  const climaxLines = climaxTurns.flat();

  const ctaText =
    parsed.ctaText.trim() || directLines.map((l) => l.line_vi).join(' ').trim();

  const dialogueRows = parsed.dialogueLines.map((line) => ({
    scene_no: line.scene_no,
    speaker_code: line.isSilent ? SILENT_SPEAKER_CODE : line.speaker_code,
    speaker_name: line.speaker_name,
    emotion_tone: line.emotion_tone,
    stage_direction: line.stage_direction,
    line_vi: line.isSilent ? '' : line.line_vi
  }));

  const contentGenre: ContentGenreId = options?.contentGenre || 'short_film_drama';
  const formatId = options?.formatId || 'short_vertical';

  const voiceover_clean = synthesizeVoiceoverCleanFromDraft({
    key_message: parsed.keyMessage || parsed.title,
    content_genre: contentGenre,
    script_mode: 'dialogue_screenplay',
    story_beats: parsed.storyBeats,
    evidence: [],
    hooks: parsed.hooks,
    script: {
      hook: hookLine,
      problem: problemLines.map((l) => l.line_vi).join(' '),
      main: mainLines.map((l) => l.line_vi).join(' '),
      climax: climaxLines.map((l) => l.line_vi).join(' '),
      cta: ctaText
    },
    dialogue_lines: dialogueRows,
    voiceover_clean: '',
    on_screen_captions: parsed.onScreenCaptions,
    format_id: formatId
  });

  return {
    core: {
      key_message: parsed.keyMessage || parsed.title,
      content_genre: contentGenre,
      script_mode: 'dialogue_screenplay',
      story_beats:
        parsed.storyBeats.length > 0
          ? parsed.storyBeats
          : [`Cảnh 1: ${parsed.title || 'Mở đầu tình huống'}`],
      evidence: parsed.generalSetting.rawLines
        .map((line) => stripSceneAnnotationsVi(line))
        .filter(Boolean)
        .slice(0, 6),
      raw_convert_meta: {
        convertedAt: new Date().toISOString(),
        title: parsed.title,
        enrichedByAi: parsed.enrichedByAi,
        autoFixesCount: parsed.autoFixes.length,
        warningsCount: parsed.warnings.length,
        sceneLocations: parsed.scenes.map((s) => ({
          scene_no: s.sceneNo,
          location_code: s.locationCode,
          location_name: s.locationName,
          scene_heading: s.rawHeading,
          time_label: s.timeLabel,
          is_direct_to_camera: s.isDirectToCamera
        }))
      }
    },
    platform: {
      hooks: parsed.hooks.length > 0 ? parsed.hooks : [hookLine].filter(Boolean),
      script: {
        hook: hookLine,
        problem: problemLines.map((l) => l.line_vi).join(' '),
        main: mainLines.map((l) => l.line_vi).join(' '),
        climax: climaxLines.map((l) => l.line_vi).join(' '),
        cta: ctaText
      },
      dialogue_lines: dialogueRows,
      on_screen_captions: parsed.onScreenCaptions,
      voiceover_clean,
      format_id: formatId
    },
    assumptions: [
      'Kịch bản được chuyển đổi từ văn bản thô bằng bộ tách offline (kết hợp tùy chọn AI hoàn thiện Enrich-only).'
    ],
    verify_next: parsed.warnings
      .filter((w) => w.severity === 'warning' || w.severity === 'error')
      .map((w) => w.messageVi)
      .slice(0, 8),
    sources: []
  };
}

// ============================================================
// PURE WRITEBATCH PLANNER (set vs update + skip empty update + idempotent output ID)
// ============================================================

export function planScreenplaySyncBatch(params: {
  parsed: ParsedRawScreenplay;
  ownerId: string;
  channelId: string;
  itemId: string;
  platformId: string;
  nextVersion: number;
  basedOn?: Record<string, number>;
  contentGenre?: ContentGenreId;
  formatId?: string;
  nowIso?: string;
  noteSuffix?: string;
}): ScreenplaySyncPlan {
  const { parsed, ownerId, channelId, itemId, platformId, nextVersion } = params;
  const nowIso = params.nowIso || new Date().toISOString();
  const ops: ScreenplaySyncBatchOp[] = [];
  const newCharacters: ChannelCharacter[] = [];
  const updatedCharacterPatches: ScreenplaySyncPlan['updatedCharacterPatches'] = [];
  const newLocations: ChannelLocation[] = [];
  const updatedLocationPatches: ScreenplaySyncPlan['updatedLocationPatches'] = [];
  let skippedCharactersCount = 0;
  let skippedLocationsCount = 0;

  // 1) Characters: set (mới) vs update (đã khớp, BỎ QUA nếu updateFields rỗng!)
  for (const ch of parsed.characters) {
    if (!ch.includeInSync) {
      skippedCharactersCount += 1;
      continue;
    }

    if (!ch.matchedCharacterId) {
      const fullChar: ChannelCharacter = {
        id: ch.draftId,
        ownerId,
        channelId,
        code: clampString(ch.code, 32),
        name: clampString(ch.name, 160),
        roleVi: clampString(ch.roleVi, 240),
        visualDnaVi: clampString(ch.visualDnaVi, 2500),
        visualDnaEn: clampString(ch.visualDnaEn, 2500),
        defaultOutfitEn: clampString(ch.defaultOutfitEn, 1200),
        ...(ch.signaturePropsEn
          ? { signaturePropsEn: clampString(ch.signaturePropsEn, 800) }
          : {}),
        ...(ch.voiceStyleVi ? { voiceStyleVi: clampString(ch.voiceStyleVi, 600) } : {}),
        ...(ch.voiceAccentVi ? { voiceAccentVi: clampString(ch.voiceAccentVi, 200) } : {}),
        ...(ch.voiceAccentEn ? { voiceAccentEn: clampString(ch.voiceAccentEn, 300) } : {}),
        isLocked: true,
        schemaVersion: RAW_SCREENPLAY_SCHEMA_VERSION,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      newCharacters.push(fullChar);
      ops.push({
        op: 'set',
        collection: 'characters',
        docId: fullChar.id,
        path: `users/${ownerId}/channels/${channelId}/characters/${fullChar.id}`,
        data: fullChar
      });
    } else {
      // Tuyệt đối không update nếu không có trường nào được người dùng tích chọn
      const uniqueFields = Array.from(new Set(ch.updateFields));
      if (uniqueFields.length === 0) {
        skippedCharactersCount += 1;
        continue;
      }

      const patch: Partial<ChannelCharacter> & { updatedAt: string } = { updatedAt: nowIso };
      const appliedFields: CharacterUpdatableField[] = [];
      for (const field of uniqueFields) {
        if (field === 'roleVi') {
          patch.roleVi = clampString(ch.roleVi, 240);
          appliedFields.push(field);
        } else if (field === 'visualDnaVi') {
          patch.visualDnaVi = clampString(ch.visualDnaVi, 2500);
          appliedFields.push(field);
        } else if (field === 'visualDnaEn') {
          patch.visualDnaEn = clampString(ch.visualDnaEn, 2500);
          appliedFields.push(field);
        } else if (field === 'defaultOutfitEn') {
          patch.defaultOutfitEn = clampString(ch.defaultOutfitEn, 1200);
          appliedFields.push(field);
        } else if (field === 'signaturePropsEn') {
          patch.signaturePropsEn = clampString(ch.signaturePropsEn, 800);
          appliedFields.push(field);
        } else if (field === 'voiceAccentVi') {
          patch.voiceAccentVi = clampString(ch.voiceAccentVi, 200);
          appliedFields.push(field);
        } else if (field === 'voiceAccentEn') {
          patch.voiceAccentEn = clampString(ch.voiceAccentEn, 300);
          appliedFields.push(field);
        } else if (field === 'voiceStyleVi') {
          patch.voiceStyleVi = clampString(ch.voiceStyleVi, 600);
          appliedFields.push(field);
        }
      }

      if (appliedFields.length === 0) {
        skippedCharactersCount += 1;
        continue;
      }

      updatedCharacterPatches.push({
        id: ch.matchedCharacterId,
        code: ch.code,
        patch,
        updatedFields: appliedFields
      });
      ops.push({
        op: 'update',
        collection: 'characters',
        docId: ch.matchedCharacterId,
        path: `users/${ownerId}/channels/${channelId}/characters/${ch.matchedCharacterId}`,
        data: patch,
        updatedFields: appliedFields
      });
    }
  }

  // 2) Locations: set (mới) vs update (đã khớp, BỎ QUA nếu updateFields rỗng!)
  for (const loc of parsed.locations) {
    if (!loc.includeInSync) {
      skippedLocationsCount += 1;
      continue;
    }

    if (!loc.matchedLocationId) {
      const fullLoc: ChannelLocation = {
        id: loc.draftId,
        ownerId,
        channelId,
        code: clampString(loc.code, 32),
        nameVi: clampString(loc.nameVi, 180),
        settingDnaVi: clampString(loc.settingDnaVi, 2500),
        settingDnaEn: clampString(loc.settingDnaEn, 2500),
        ...(loc.lightingTimeEn ? { lightingTimeEn: clampString(loc.lightingTimeEn, 800) } : {}),
        ...(loc.keyPropsEn ? { keyPropsEn: clampString(loc.keyPropsEn, 1200) } : {}),
        ...(loc.colorPaletteEn ? { colorPaletteEn: clampString(loc.colorPaletteEn, 600) } : {}),
        isLocked: true,
        schemaVersion: RAW_SCREENPLAY_SCHEMA_VERSION,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      newLocations.push(fullLoc);
      ops.push({
        op: 'set',
        collection: 'locations',
        docId: fullLoc.id,
        path: `users/${ownerId}/channels/${channelId}/locations/${fullLoc.id}`,
        data: fullLoc
      });
    } else {
      const uniqueFields = Array.from(new Set(loc.updateFields));
      if (uniqueFields.length === 0) {
        skippedLocationsCount += 1;
        continue;
      }

      const patch: Partial<ChannelLocation> & { updatedAt: string } = { updatedAt: nowIso };
      const appliedFields: LocationUpdatableField[] = [];
      for (const field of uniqueFields) {
        if (field === 'settingDnaVi') {
          patch.settingDnaVi = clampString(loc.settingDnaVi, 2500);
          appliedFields.push(field);
        } else if (field === 'settingDnaEn') {
          patch.settingDnaEn = clampString(loc.settingDnaEn, 2500);
          appliedFields.push(field);
        } else if (field === 'lightingTimeEn') {
          patch.lightingTimeEn = clampString(loc.lightingTimeEn, 800);
          appliedFields.push(field);
        } else if (field === 'keyPropsEn') {
          patch.keyPropsEn = clampString(loc.keyPropsEn, 1200);
          appliedFields.push(field);
        } else if (field === 'colorPaletteEn') {
          patch.colorPaletteEn = clampString(loc.colorPaletteEn, 600);
          appliedFields.push(field);
        }
      }

      if (appliedFields.length === 0) {
        skippedLocationsCount += 1;
        continue;
      }

      updatedLocationPatches.push({
        id: loc.matchedLocationId,
        code: loc.code,
        patch,
        updatedFields: appliedFields
      });
      ops.push({
        op: 'update',
        collection: 'locations',
        docId: loc.matchedLocationId,
        path: `users/${ownerId}/channels/${channelId}/locations/${loc.matchedLocationId}`,
        data: patch,
        updatedFields: appliedFields
      });
    }
  }

  // 3) Step 4 Output: dùng draftScriptOutputId cố định + `set` để idempotent retry khớp firestore.rules create/update
  const step4Result = buildStep4ScriptResult(parsed, {
    contentGenre: params.contentGenre,
    formatId: params.formatId
  });
  const noteParts = [
    `[Convert kịch bản thô] ${parsed.title}`,
    parsed.enrichedByAi ? '(AI Enrich-only)' : '(Offline)',
    params.noteSuffix || ''
  ].filter(Boolean);

  const scriptOutput: AgentOutput = {
    id: parsed.draftScriptOutputId,
    ownerId,
    channelId,
    agentId: 'script',
    itemId,
    version: Math.max(1, Math.round(nextVersion)),
    status: 'approved',
    inherited: false,
    notes: clampString(noteParts.join(' '), 900),
    contextSent: '',
    inputHash: `raw_${parsed.draftScriptOutputId}`.slice(0, 128),
    basedOn: params.basedOn || {},
    platformIdAtCreation: clampString(platformId || 'default', 128),
    result: step4Result,
    createdAt: nowIso,
    approvedAt: nowIso,
    schemaVersion: RAW_SCREENPLAY_SCHEMA_VERSION
  };

  ops.push({
    op: 'set',
    collection: 'outputs',
    docId: scriptOutput.id,
    path: `users/${ownerId}/channels/${channelId}/outputs/${scriptOutput.id}`,
    data: scriptOutput
  });

  return {
    ops,
    newCharacters,
    updatedCharacterPatches,
    newLocations,
    updatedLocationPatches,
    scriptOutput,
    summary: {
      newCharactersCount: newCharacters.length,
      updatedCharactersCount: updatedCharacterPatches.length,
      skippedCharactersCount,
      newLocationsCount: newLocations.length,
      updatedLocationsCount: updatedLocationPatches.length,
      skippedLocationsCount,
      totalWriteOps: ops.length
    }
  };
}
