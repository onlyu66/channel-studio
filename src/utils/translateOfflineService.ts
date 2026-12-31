import type { ChannelCharacter } from '../types/domain';

export const CACHE_SCHEMA_VERSION = 'v2_pronoun_fix';
const CACHE_STORAGE_PREFIX_LEGACY = 'channelstudio_vi_en_tr_';
const CACHE_STORAGE_PREFIX = `${CACHE_STORAGE_PREFIX_LEGACY}${CACHE_SCHEMA_VERSION}:`;
const REQUEST_TIMEOUT_MS = 10_000;

// In-memory cache (lớp 1) + localStorage (lớp 2)
const memoryCache = new Map<string, string>();

const MINI_GLOSSARY_VI_EN: Array<{ vi: string; en: string }> = [
  // Sắp xếp cụm dài trước để "tờ giấy xem giờ sinh" thay trước "tờ giấy xem giờ"
  { vi: 'tờ giấy xem giờ sinh', en: 'folded fortune-telling birth-hour paper note' },
  { vi: 'tờ giấy xem giờ', en: 'folded birth-hour paper note' },
  { vi: 'lên mặt chủ nhà', en: 'acting entitled as the elder of the house' },
  { vi: 'sáng mùng 1 tết', en: 'first morning of Lunar New Year' },
  { vi: 'đêm giao thừa', en: "Lunar New Year's Eve" },
  { vi: 'nhà cấp 4', en: 'single-story rural house' },
  { vi: 'vỡ ối', en: 'amniotic fluid breaking' },
  { vi: 'bàn trà', en: 'wooden tea table' },
  { vi: 'nền gạch', en: 'ceramic tiled floor' }
];

const HONORIFIC_WORDS = new Set(['bà', 'ông', 'chú', 'cô', 'bác', 'cụ', 'dì', 'mợ', 'cậu']);

// Động từ mở đầu phổ biến của stage_direction khuyết chủ ngữ (vd: "gạt điện thoại...", "chắp hai tay...", "đỡ lưng...")
const LEADING_VERB_RE =
  /^(?:gạt|chắp|đỡ|bước|đứng|ngồi|ôm|nắm|cầm|đặt|đập|chỉ|vung|kéo|đẩy|chạy|lao|quay|ngoảnh|ngoái|mở|đóng|cười|khóc|thở|nhìn|liếc|ngước|cúi|lùi|tiến|khuỵu|ngã|nín|lặng|rơi|đưa|lấy|giơ|hét|nói|quát|gắt|thì thầm|run|bám|siết|lau|gật|lắc|vẫy|dừng|chặn|dìu|tránh|cởi|mặc|đeo|tháo|rút|bật|tắt|gõ|nhấn|nghe|nhíu|cau|nheo|cắn|nuốt|vùng|giằng|giật|ném|quăng|đạp|xô|vớ|nhặt|chùi|dụi|vuốt|sờ|chạm|vỗ|lẩm bẩm|nghẹn|lên tiếng|ngồi xuống|đứng dậy|bật dậy|quỳ)(?![\p{L}])/iu;

const AMBIENT_SUBJECT_RE =
  /^(?:tiếng|ánh\s*sáng|ánh\s*đèn|ánh\s*nắng|gió|pháo\s*hoa|mưa|cảnh|tivi|ti\s*vi|cửa|đèn|ngoài\s*trời|không\s*khí|không\s*gian|bầu\s*trời|bóng|khói|lửa|nước|màn\s*hình|đồng\s*hồ|điện\s*thoại\s*reo)\b/iu;

function normalizeViNfc(input: string): string {
  return String(input || '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
}

function hashTextKey(preprocessedText: string): string {
  // FNV-1a 32-bit hash kết hợp độ dài chuỗi để key ngắn, ổn định trên mọi môi trường
  let h = 0x811c9dc5;
  for (let i = 0; i < preprocessedText.length; i += 1) {
    h ^= preprocessedText.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${CACHE_STORAGE_PREFIX}${(h >>> 0).toString(16)}_${preprocessedText.length}`;
}

function readFromStorage(storageKey: string): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const val = localStorage.getItem(storageKey);
    return typeof val === 'string' && val.trim().length > 0 ? val : null;
  } catch {
    return null;
  }
}

function writeToStorage(storageKey: string, value: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(storageKey, value);
  } catch {
    // Bỏ qua lỗi quota hoặc private mode / môi trường Node
  }
}

export function clearTranslateOfflineCache(): void {
  memoryCache.clear();
  try {
    if (typeof localStorage === 'undefined') return;
    const keysToDelete: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(CACHE_STORAGE_PREFIX_LEGACY)) {
        keysToDelete.push(k);
      }
    }
    keysToDelete.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Bỏ qua lỗi storage
  }
}

if (typeof window !== 'undefined') {
  (window as unknown as { __clearTranslateCache?: () => void }).__clearTranslateCache =
    clearTranslateOfflineCache;
}

let testEnvOverride: { url: string; secret: string } | null = null;

export function setTranslateEnvForTest(config: { url: string; secret: string } | null): void {
  testEnvOverride = config;
}

function readTranslateEnvConfig(): { url: string; secret: string } {
  if (testEnvOverride !== null) {
    return testEnvOverride;
  }
  const url =
    typeof import.meta !== 'undefined' && import.meta.env
      ? String(import.meta.env.VITE_TRANSLATE_GAS_URL || '').trim()
      : '';
  const secret =
    typeof import.meta !== 'undefined' && import.meta.env
      ? String(import.meta.env.VITE_TRANSLATE_SECRET || '').trim()
      : '';
  return { url, secret };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const EN_OBJECT_FEMALE_REF_RE =
  /\b(?:with|to|at|of|for|beside|behind|near|against|facing|toward|towards|scolding|mocking|blaming|yelling\s+at|shouting\s+at|glaring\s+at|staring\s+at|ignoring|holding|helping|interrupting)\s+(?:his|her|the|a|an)?\s*(?:wife|mother|sister|daughter|woman|lady|girl|mother-in-law|sister-in-law|daughter-in-law)(?:'s)?\b/gi;

const EN_OBJECT_MALE_REF_RE =
  /\b(?:with|to|at|of|for|beside|behind|near|against|facing|toward|towards|scolding|mocking|blaming|yelling\s+at|shouting\s+at|glaring\s+at|staring\s+at|ignoring|holding|helping|interrupting)\s+(?:his|her|the|a|an)?\s*(?:husband|father|brother|son|man|gentleman|boy|father-in-law|brother-in-law|older\s+brother|younger\s+brother)(?:'s)?\b/gi;

const VI_OBJECT_FEMALE_REF_RE =
  /(?:với|của|cho|bên|cùng|đối\s*với|đối\s*lập\s*với|nghe\s*lời|bắt\s*nạt|mắng|quát|đánh|ép|đuổi|ghen\s*với|nhà|xem\s*thường|khinh|coi\s*thường|nói\s*với|nhìn)\s+(?:người\s+)?(?:vợ|mẹ|chị|em\s*gái|con\s*gái|phụ\s*nữ|con\s*dâu)/giu;

const VI_OBJECT_MALE_REF_RE =
  /(?:với|của|cho|bên|cùng|đối\s*với|đối\s*lập\s*với|nghe\s*lời|bắt\s*nạt|mắng|quát|đánh|ép|đuổi|ghen\s*với|nhà|xem\s*thường|khinh|coi\s*thường|nói\s*với|nhìn)\s+(?:người\s+)?(?:chồng|bố|cha|anh\s*trai|em\s*trai|con\s*trai|đàn\s*ông)/giu;

function sanitizeViForGender(raw: string): string {
  return normalizeViNfc(raw)
    .toLocaleLowerCase('vi-VN')
    .replace(/việt\s*nam|viet\s*nam/g, ' ')
    .replace(/giọng\s*(?:miền\s*)?nam|miền\s*nam|phía\s*nam/g, ' ')
    .replace(VI_OBJECT_FEMALE_REF_RE, ' ')
    .replace(VI_OBJECT_MALE_REF_RE, ' ')
    .replace(/chồng(?=\s|$|,|\.)/g, (match, offset, str) => {
      const prefix = str.slice(Math.max(0, offset - 10), offset);
      return /(?:mẹ|chị|em\s*trai|em\s*gái|em|nhà|cô|bà)\s*$/.test(prefix) ? ' ' : match;
    });
}

function firstMatchIndex(text: string, re: RegExp): number {
  const m = text.match(re);
  return m && m.index !== undefined ? m.index : -1;
}

const VI_FEMALE_SUBJECT_RE =
  /(?<![\p{L}\p{N}])(?:nữ|phụ\s*nữ|con\s*dâu|mẹ\s*chồng|chị\s*chồng|em\s*chồng|mẹ|má|bà|cô|chị|vợ|dì|mợ|em\s*gái|con\s*gái|thai\s*phụ|mang\s*thai|bầu)(?![\p{L}\p{N}])/iu;

const VI_MALE_SUBJECT_RE =
  /(?<![\p{L}\p{N}])(?:nam|đàn\s*ông|bố\s*chồng|cha\s*chồng|anh\s*chồng|em\s*trai\s*chồng|em\s*trai|chồng|bố|cha|ông|chú|cậu|anh\s*trai|con\s*trai)(?![\p{L}\p{N}])/iu;

const EN_FEMALE_SUBJECT_RE =
  /\b(?:woman|female|girl|lady|pregnant|mother|mother-in-law|wife|daughter|daughter-in-law|sister|sister-in-law|aunt|grandmother)\b/i;

const EN_MALE_SUBJECT_RE =
  /\b(?:man|male|boy|gentleman|father|father-in-law|husband|son|brother|brother-in-law|uncle|grandfather)\b/i;

function inferGenderFromViChunk(chunk: string): 'male' | 'female' | '' {
  if (!chunk) return '';
  const cleaned = sanitizeViForGender(chunk);
  // Kiểm tra cụm vai trò kép có "chồng"/"vợ" nhưng mang giới tính cụ thể trước
  const hasFemaleKin = /(?<![\p{L}\p{N}])(?:mẹ\s*chồng|chị\s*chồng|em\s*gái\s*chồng|con\s*dâu)(?![\p{L}\p{N}])/iu.test(
    normalizeViNfc(chunk).toLocaleLowerCase('vi-VN')
  );
  const hasMaleKin = /(?<![\p{L}\p{N}])(?:em\s*trai\s*chồng|anh\s*trai\s*chồng|em\s*trai\s*vợ|anh\s*trai\s*vợ|bố\s*chồng|cha\s*chồng)(?![\p{L}\p{N}])/iu.test(
    normalizeViNfc(chunk).toLocaleLowerCase('vi-VN')
  );
  if (hasFemaleKin && !hasMaleKin) return 'female';
  if (hasMaleKin && !hasFemaleKin) return 'male';

  const fIdx = firstMatchIndex(cleaned, VI_FEMALE_SUBJECT_RE);
  const mIdx = firstMatchIndex(cleaned, VI_MALE_SUBJECT_RE);
  if (fIdx >= 0 && mIdx < 0) return 'female';
  if (mIdx >= 0 && fIdx < 0) return 'male';
  if (fIdx >= 0 && mIdx >= 0) {
    // Ưu tiên từ chỉ giới tính xuất hiện đầu tiên làm chủ thể câu (VD: "người đàn ông... vợ" -> male)
    return mIdx < fIdx ? 'male' : 'female';
  }
  return '';
}

function inferCharacterGender(ch?: ChannelCharacter | null): 'male' | 'female' | '' {
  if (!ch) return '';
  const rawName = normalizeViNfc(ch.name).toLocaleLowerCase('vi-VN');
  const rawRole = normalizeViNfc(ch.roleVi || '');
  const rawDna = normalizeViNfc(ch.visualDnaVi || '');
  const rawDnaEn = String(ch.visualDnaEn || '')
    .toLowerCase()
    .replace(EN_OBJECT_FEMALE_REF_RE, ' ')
    .replace(EN_OBJECT_MALE_REF_RE, ' ');

  // 1) Ưu tiên chủ thể trực tiếp trong `visualDnaEn` / `identity` (VD: "32-year-old Vietnamese man...")
  const enFIdx = firstMatchIndex(rawDnaEn, EN_FEMALE_SUBJECT_RE);
  const enMIdx = firstMatchIndex(rawDnaEn, EN_MALE_SUBJECT_RE);
  if (enFIdx >= 0 && enMIdx < 0) return 'female';
  if (enMIdx >= 0 && enFIdx < 0) return 'male';
  if (enFIdx >= 0 && enMIdx >= 0) {
    return enMIdx < enFIdx ? 'male' : 'female';
  }

  // 2) Ưu tiên vai trò (`roleVi`) đứng độc lập TRƯỚC khi quét cả đoạn mô tả dài `visualDnaVi`
  const roleGender = inferGenderFromViChunk(rawRole);
  if (roleGender) return roleGender;

  // 3) Quét `visualDnaVi` đã lọc tân ngữ ("với vợ", "mắng vợ", "bên mẹ"...)
  const dnaGender = inferGenderFromViChunk(rawDna);
  if (dnaGender) return dnaGender;

  // 4) Fallback tiền tố tên tiếng Việt
  const firstToken = rawName.split(/\s+/)[0] || '';
  if (['bà', 'cô', 'chị', 'mẹ', 'má', 'dì', 'mợ'].includes(firstToken)) return 'female';
  if (['ông', 'chú', 'anh', 'bố', 'cha', 'ba', 'cậu'].includes(firstToken)) return 'male';
  return '';
}

function inferCharacterGenderAndPrefix(ch?: ChannelCharacter | null): 'bà' | 'ông' | '' {
  const gender = inferCharacterGender(ch);
  if (gender === 'male') return 'ông';
  if (gender === 'female') return 'bà';
  return '';
}

export function buildGenderMapFromCharacters(
  characters: ChannelCharacter[]
): Map<string, 'male' | 'female'> {
  const map = new Map<string, 'male' | 'female'>();
  for (const ch of characters) {
    const code = String(ch.code || '').trim().toUpperCase();
    if (!/^CHAR_\d+$/.test(code)) continue;
    const gender = inferCharacterGender(ch);
    if (gender) {
      map.set(code, gender);
    }
  }
  return map;
}

function matchWordCase(original: string, target: string): string {
  if (!original) return target;
  if (original === original.toUpperCase() && original.length > 1) return target.toUpperCase();
  if (original[0] === original[0].toUpperCase()) {
    return target.charAt(0).toUpperCase() + target.slice(1);
  }
  return target;
}

/**
 * Hậu xử lý đại từ theo ranh giới câu & mã CHAR_XX:
 * - Trong phạm vi của một mã CHAR_XX nam (cho tới dấu . ; ! ? hoặc mã CHAR_YY khác): her->his, she->he, herself->himself
 * - Trong phạm vi của một mã CHAR_XX nữ: his->her, he->she, himself->herself
 */
export function repairPronounsByCharGender(
  textEn: string,
  genderByCode: Map<string, 'male' | 'female'>,
  defaultCharCode?: string
): string {
  const input = String(textEn || '');
  if (!input || genderByCode.size === 0) return input;

  const PREP_BEFORE_OBJECT_HER_RE =
    /\b(?:towards|toward|to|at|for|with|from|behind|beside|next\s+to)\s+$/i;
  const NON_NOUN_AFTER_PREP_HER_RE =
    /^(?:in|on|at|to|from|with|by|for|and|or|but|as|while|when|then|that|who|which|into|onto|toward|towards|behind|beside|near|under|over|through|across|along|away|out|up|down|off|again|too|now|still|back|tightly|sharply|silently|quietly|softly|angrily|coldly|loudly|immediately|suddenly|firmly|forcefully|slowly|quickly|calmly|clearly|without|before|after)$/i;

  const replacePronounsForGender = (clause: string, gender: 'male' | 'female'): string => {
    if (gender === 'male') {
      return clause
        .replace(/\bherself\b/gi, (m) => matchWordCase(m, 'himself'))
        .replace(/\bshe\b/gi, (m) => matchWordCase(m, 'he'))
        .replace(/\bher\b/gi, (m, offset: number, str: string) => {
          const before = str.slice(Math.max(0, offset - 20), offset);
          if (PREP_BEFORE_OBJECT_HER_RE.test(before)) {
            const afterMatch = str.slice(offset + m.length).match(/^\s+([A-Za-z][\w'-]*)/);
            const nextWord = afterMatch?.[1] || '';
            // Không đổi tân ngữ "her" đứng sau giới từ khi ở cuối vế hoặc không có danh từ theo sau
            if (!nextWord || NON_NOUN_AFTER_PREP_HER_RE.test(nextWord)) {
              return m;
            }
          }
          return matchWordCase(m, 'his');
        });
    }
    return clause
      .replace(/\bhimself\b/gi, (m) => matchWordCase(m, 'herself'))
      .replace(/\bhe\b/gi, (m) => matchWordCase(m, 'she'))
      .replace(/\bhis\b/gi, (m) => matchWordCase(m, 'her'));
  };

  // Tách theo dấu kết thúc câu (. ; ! ?) nhưng giữ nguyên dấu câu gốc
  const sentences = input.split(/([.;!?]+)/);
  const out: string[] = [];

  for (let s = 0; s < sentences.length; s += 1) {
    const part = sentences[s];
    if (/^[.;!?]+$/.test(part) || !part) {
      out.push(part);
      continue;
    }

    // Tách theo mã CHAR_\d+ để mỗi vế sau mã nhận đúng giới tính của mã đó
    const tokens = part.split(/(\bCHAR_\d+\b)/i);
    let currentGender: 'male' | 'female' | undefined = defaultCharCode
      ? genderByCode.get(defaultCharCode.toUpperCase())
      : undefined;

    const rebuilt: string[] = [];
    for (const tok of tokens) {
      if (/^CHAR_\d+$/i.test(tok)) {
        const codeUpper = tok.toUpperCase();
        currentGender = genderByCode.get(codeUpper);
        rebuilt.push(codeUpper);
      } else if (currentGender) {
        rebuilt.push(replacePronounsForGender(tok, currentGender));
      } else {
        rebuilt.push(tok);
      }
    }
    out.push(rebuilt.join(''));
  }

  return out.join('');
}

export interface CastGenderEntry {
  code?: string;
  name?: string;
  gender?: string;
  identity?: string;
  roleVi?: string;
  role_vi?: string;
  visualDnaVi?: string;
  visual_dna_vi?: string;
  visualDnaEn?: string;
  visual_dna_en?: string;
}

function parseExplicitGender(raw?: string): 'male' | 'female' | undefined {
  const norm = String(raw || '').normalize('NFC').trim().toLocaleLowerCase('vi-VN');
  if (!norm) return undefined;
  if (norm === 'male' || norm === 'nam' || norm === 'm' || norm === 'man') return 'male';
  if (norm === 'female' || norm === 'nữ' || norm === 'nu' || norm === 'f' || norm === 'woman') {
    return 'female';
  }
  return undefined;
}

function resolveGenderMapFromCast(castSheet: CastGenderEntry[]): Map<string, 'male' | 'female'> {
  const map = new Map<string, 'male' | 'female'>();
  for (const entry of castSheet) {
    const code = String(entry.code || '').trim().toUpperCase();
    if (!/^CHAR_\d+$/.test(code)) continue;
    const explicit = parseExplicitGender(entry.gender);
    if (explicit) {
      map.set(code, explicit);
      continue;
    }
    const mergedEn = [entry.visualDnaEn, entry.visual_dna_en, entry.identity]
      .filter(Boolean)
      .join(' ');
    const gender = inferCharacterGender({
      id: '',
      channelId: '',
      ownerId: '',
      code,
      name: entry.name || code,
      roleVi: entry.roleVi || entry.role_vi || '',
      visualDnaVi: entry.visualDnaVi || entry.visual_dna_vi || '',
      visualDnaEn: mergedEn,
      defaultOutfitEn: '',
      signaturePropsEn: '',
      negativeTraitsEn: '',
      voiceAccentVi: '',
      voiceAccentEn: '',
      voiceStyleVi: '',
      isLocked: false,
      createdAt: '',
      updatedAt: ''
    });
    if (gender) map.set(code, gender);
  }
  return map;
}

const OBJECT_PREPOSITION_BEFORE_CHAR_RE =
  /\b(?:mocked|mocks?|mocking|scolded|scolds?|scolding|yelled\s+at|shouted\s+at|glared\s+at|stared\s+at|looked\s+at|pointed\s+at|slapped|hit|pushed|pulled|grabbed|held|helped|helping|supported|supporting|comforted|comforting|interrupted|blocked|blocking|faced|facing|ignored|ignoring|told|asked|warned|blamed|blaming|watched|watching|siding\s+with|sided\s+with|sides?\s+with|to|at|with|from|toward|towards|beside|behind|near|before|after|for|of|by|about|against|onto|upon)\s+$/i;

/**
 * Chuẩn hóa đại từ giới tính BẮT BUỘC ở bước hậu xử lý cuối cùng của cả 6a (`base_prompt_en`)
 * lẫn 6b (`motion_prompt_en`) — áp dụng đồng nhất cho cả kết quả dịch mới lẫn cache hit.
 * - Khóa đại từ theo chủ thể chính `CHAR_XX` trong từng mệnh đề (`.`, `;`, `!`, `?` hoặc `CHAR_YY` làm chủ ngữ mới)
 * - Xử lý chuẩn `wearing her/his windbreaker`, `held her/his wife's hand tightly with her/his other hand`,
 *   `helped her/his wife`, `taken off her/his windbreaker`, `slammed her/his hand`, `her/his teeth`
 * - Giữ nguyên `her` cho nhân vật nữ & sửa case self-target (`CHAR_15 mocked CHAR_15` -> `herself`,
 *   `she mocked CHAR_15` khi người nói là nam -> `he mocked CHAR_15`).
 */
export function normalizePronounsByCast(
  textEn: string,
  charactersPresent: string[],
  castSheet: CastGenderEntry[],
  speakerCode?: string
): string {
  const input = String(textEn || '');
  if (!input) return input;

  const genderByCode = resolveGenderMapFromCast(castSheet);
  if (genderByCode.size === 0) return input;

  const presentUpper = (charactersPresent || [])
    .map((c) => String(c || '').trim().toUpperCase())
    .filter((c) => /^CHAR_\d+$/.test(c));
  const speakerUpper = String(speakerCode || '').trim().toUpperCase();
  const primarySpeakerCode =
    speakerUpper && /^CHAR_\d+$/.test(speakerUpper)
      ? speakerUpper
      : presentUpper.length === 1
        ? presentUpper[0]
        : '';
  const primaryGender = primarySpeakerCode ? genderByCode.get(primarySpeakerCode) : undefined;
  const hasFemalePresent = presentUpper.some((c) => genderByCode.get(c) === 'female');
  const hasMalePresent = presentUpper.some((c) => genderByCode.get(c) === 'male');

  const isMixedGender = hasMalePresent && hasFemalePresent;
  const MALE_POSSESSIVE_NOUN_RE =
    /^(?:hand|hands|arm|arms|leg|legs|foot|feet|finger|fingers|fist|fists|teeth|tooth|jaw|mouth|lips|eye|eyes|brow|brows|face|head|hair|neck|chest|back|shoulder|shoulders|body|voice|tone|breath|gaze|expression|jacket|windbreaker|coat|shirt|t-?shirt|tee|pants|trousers|jeans|clothes|sleeve|sleeves|pocket|pockets|collar|watch|wristwatch|phone|wallet|bag|chair|seat|cup|bowl|plate|wife|wife's|husband|husband's|brother|older|younger|sister|mother|father|son|daughter|other|own|left|right|glass|chopsticks)$/i;

  const NON_NOUN_AFTER_OBJECT_HER_RE =
    /^(?:in|on|at|to|from|with|by|for|and|or|but|as|while|when|then|that|who|which|into|onto|toward|towards|behind|beside|near|under|over|through|across|along|away|out|up|down|off|again|too|now|still|back|tightly|sharply|silently|quietly|softly|angrily|coldly|loudly|immediately|suddenly|firmly|forcefully|slowly|quickly|calmly|clearly|without|before|after)$/i;

  const PREP_BEFORE_OBJECT_RE =
    /\b(?:towards|toward|to|at|for|with|from|behind|beside|next\s+to)\s+$/i;

  const fixPronounsForGender = (clause: string, gender: 'male' | 'female'): string => {
    if (gender === 'male') {
      if (isMixedGender) {
        // Trong khung hình có CẢ nam lẫn nữ (VD: 1A):
        // - TUYỆT ĐỐI GIỮ NGUYÊN tân ngữ sau giới từ ("towards her", "at her", "to her", "with her", "beside her", "next to her")
        //   vì đó là nhân vật nữ (tránh đổi sai thành "towards his" / "towards him").
        // - Tự động vá ngược lỗi cache cũ "towards his" (vô nghĩa ngữ pháp) -> "towards her"
        // - CHỈ đổi sở hữu cách rõ ràng của chủ thể nam ("her hand", "her teeth", "her older brother", "her windbreaker", "her wife"...).
        return clause
          .replace(/\bherself\b/gi, (m) => matchWordCase(m, 'himself'))
          .replace(/\bshe\b/gi, (m) => matchWordCase(m, 'he'))
          .replace(
            /\b(towards|toward|to|at|for|with|from|behind|beside|next\s+to)\s+(his)\b/gi,
            (full, prep: string, pron: string, offset: number, str: string) => {
              const after = str.slice(offset + full.length).match(/^\s+([A-Za-z][\w'-]*)/);
              const nextWord = after?.[1] || '';
              if (!nextWord || NON_NOUN_AFTER_OBJECT_HER_RE.test(nextWord)) {
                return `${prep} ${matchWordCase(pron, 'her')}`;
              }
              return full;
            }
          )
          .replace(/\bher\b/gi, (m, offset: number, str: string) => {
            const after = str.slice(offset + m.length).match(/^\s+([A-Za-z][\w'-]*)/);
            const nextWord = after?.[1] || '';
            const before = str.slice(Math.max(0, offset - 20), offset);
            if (PREP_BEFORE_OBJECT_RE.test(before) && (!nextWord || NON_NOUN_AFTER_OBJECT_HER_RE.test(nextWord))) {
              return m;
            }
            return nextWord && MALE_POSSESSIVE_NOUN_RE.test(nextWord) ? matchWordCase(m, 'his') : m;
          });
      }
      return clause
        .replace(/\bherself\b/gi, (m) => matchWordCase(m, 'himself'))
        .replace(/\bshe\b/gi, (m) => matchWordCase(m, 'he'))
        // Sửa tân ngữ giới từ/động từ trước "her" thành "him" (tuyệt đối không đổi thành "his")
        .replace(
          /\b(behind|toward|towards|beside|next\s+to|near|at|to|with|for|from|against|watching|facing|interrupting|blocking|ignoring|mocking|scolding|blaming|holding|helping)\s+(her)\b(?=\s|$|[,.;!?])/gi,
          (full, prep: string, pron: string, offset: number, str: string) => {
            const after = str.slice(offset + full.length).match(/^\s+([A-Za-z][\w'-]*)/);
            const nextWord = after?.[1] || '';
            if (nextWord && MALE_POSSESSIVE_NOUN_RE.test(nextWord)) {
              return full;
            }
            return `${prep} ${matchWordCase(pron, 'him')}`;
          }
        )
        // Sửa đại từ sở hữu "her <danh từ>" -> "his <danh từ>" (chặn ở cuối vế hoặc sau giới từ không có danh từ)
        .replace(/\bher\b/gi, (m, offset: number, str: string) => {
          const after = str.slice(offset + m.length).match(/^\s+([A-Za-z][\w'-]*)/);
          const nextWord = after?.[1] || '';
          const before = str.slice(Math.max(0, offset - 20), offset);
          if (!nextWord || NON_NOUN_AFTER_OBJECT_HER_RE.test(nextWord)) {
            return m;
          }
          if (PREP_BEFORE_OBJECT_RE.test(before) && !MALE_POSSESSIVE_NOUN_RE.test(nextWord)) {
            return m;
          }
          return matchWordCase(m, 'his');
        });
    }
    return clause
      .replace(/\bhimself\b/gi, (m) => matchWordCase(m, 'herself'))
      .replace(/\bhe\b/gi, (m) => matchWordCase(m, 'she'))
      .replace(/\bhis\b/gi, (m) => matchWordCase(m, 'her'));
  };

  // Tách theo ranh giới câu (. ; ! ?) nhưng giữ nguyên dấu câu gốc
  const sentences = input.split(/([.;!?]+)/);
  const out: string[] = [];

  for (let s = 0; s < sentences.length; s += 1) {
    let part = sentences[s];
    if (/^[.;!?]+$/.test(part) || !part) {
      out.push(part);
      continue;
    }

    // 0) Trung tính hóa vị trí tivi sau lưng trong cảnh master/1A để không phụ thuộc giới tính nhân vật
    if (/\b(?:television|tv)\b/i.test(part)) {
      part = part.replace(
        /\b(directly\s+behind)\s+(?:her|him)\b(?=\s+(?:in\s+the\s+background\b|[,.;!?]|$))/gi,
        '$1 the table'
      );
    }

    // 1) Khóa quan hệ vợ/chồng bất biến theo giới tính + các cụm tay/răng/anh em nam chắc chắn thuộc chủ thể nam
    part = part
      .replace(/\bher\s+(wife(?:'s)?)\b/gi, (m, noun: string) =>
        `${matchWordCase(m.split(/\s+/)[0], 'his')} ${noun}`
      )
      .replace(/\bhis\s+(husband(?:'s)?)\b/gi, (m, noun: string) =>
        `${matchWordCase(m.split(/\s+/)[0], 'her')} ${noun}`
      );
    if (primaryGender === 'male') {
      part = part
        .replace(/\b(siding\s+with|sided\s+with|sides?\s+with)\s+her\b/gi, (m, v: string) =>
          `${v} ${matchWordCase(m.slice(m.length - 3), 'his')}`
        )
        .replace(/\b(slammed|slams|slamming|clenched|clenches|clenching|gritted|grits|gritting)\s+her\b/gi, (m, v: string) =>
          `${v} ${matchWordCase(m.slice(m.length - 3), 'his')}`
        )
        .replace(/\bher\s+(hands?\s+clenched|teeth|older\s+brother|windbreaker)\b/gi, (m, noun: string) =>
          `${matchWordCase(m.split(/\s+/)[0], 'his')} ${noun}`
        )
        .replace(/\b(directly\s+behind)\s+her\b/gi, (m, p: string) =>
          `${p} ${matchWordCase(m.slice(m.length - 3), 'him')}`
        );
    }

    // 2) Sửa self-target lặp mã CHAR_XX: "CHAR_15 mocked CHAR_15" -> "CHAR_15 mocked herself"
    part = part.replace(
      /\b(CHAR_\d+)\s+([a-z]+(?:ed|s|ing)?)\s+\1\b/gi,
      (full, codeRaw: string, verb: string) => {
        const g = genderByCode.get(codeRaw.toUpperCase());
        if (!g) return full;
        return `${codeRaw.toUpperCase()} ${verb} ${g === 'male' ? 'himself' : 'herself'}`;
      }
    );

    // 3) Sửa đại từ chủ ngữ đầu mệnh đề bị đảo giới tính trước tân ngữ CHAR_YY (VD: "she mocked CHAR_15" khi speaker là CHAR_16 nam)
    if (primaryGender === 'male') {
      part = part.replace(
        /\b(she)\s+([a-z]+(?:ed|s|ing)?)\s+(CHAR_\d+)\b/gi,
        (_m, pron: string, verb: string, objCode: string) =>
          `${matchWordCase(pron, 'he')} ${verb} ${objCode.toUpperCase()}`
      );
    } else if (primaryGender === 'female') {
      part = part.replace(
        /\b(he)\s+([a-z]+(?:ed|s|ing)?)\s+(CHAR_\d+)\b/gi,
        (_m, pron: string, verb: string, objCode: string) =>
          `${matchWordCase(pron, 'she')} ${verb} ${objCode.toUpperCase()}`
      );
    }

    // 4) Tách theo mã CHAR_XX và phân ranh giới chủ ngữ thật (KHÔNG đổi chủ thể sang CHAR_YY khi CHAR_YY đứng sau động từ/giới từ làm tân ngữ)
    const tokens = part.split(/(\bCHAR_\d+\b)/i);
    let currentGender: 'male' | 'female' | undefined = primaryGender;
    // Nếu chỉ có 1 giới tính trong shot -> chắc chắn mọi đại từ thuộc về giới tính đó
    const singleGenderOnly =
      hasMalePresent && !hasFemalePresent
        ? 'male'
        : hasFemalePresent && !hasMalePresent
          ? 'female'
          : undefined;

    const rebuilt: string[] = [];
    let prevText = '';
    for (const tok of tokens) {
      if (/^CHAR_\d+$/i.test(tok)) {
        const codeUpper = tok.toUpperCase();
        const isObjectPosition = OBJECT_PREPOSITION_BEFORE_CHAR_RE.test(prevText);
        if (!isObjectPosition && genderByCode.has(codeUpper)) {
          currentGender = genderByCode.get(codeUpper);
        }
        rebuilt.push(codeUpper);
        prevText = '';
      } else {
        // Nếu đoạn văn bản chứa mệnh đề phụ bắt đầu bằng ", while / and / as / when / then ", giữ chủ thể hiện tại (trừ khi có CHAR_YY mới làm chủ ngữ)
        const targetGender = singleGenderOnly || currentGender;
        const fixedTok = targetGender ? fixPronounsForGender(tok, targetGender) : tok;
        rebuilt.push(fixedTok);
        prevText = fixedTok;
      }
    }
    out.push(rebuilt.join(''));
  }

  return out.join('');
}

function buildCharNameCandidates(activeScriptCharacters: ChannelCharacter[]): Array<{
  code: string;
  phrase: string;
  prefix: 'bà' | 'cô' | 'ông' | 'anh' | '';
  isShortStripped: boolean;
}> {
  const candidates: Array<{
    code: string;
    phrase: string;
    prefix: 'bà' | 'cô' | 'ông' | 'anh' | '';
    isShortStripped: boolean;
  }> = [];

  for (const ch of activeScriptCharacters) {
    const code = String(ch.code || '').trim().toUpperCase();
    if (!/^CHAR_\d+$/i.test(code)) continue;

    const prefix = inferCharacterGenderAndPrefix(ch);
    const rawName = normalizeViNfc(ch.name);
    const displayName = rawName.replace(/\([^)]*\)/g, '').trim();
    const displayTokens = displayName.split(/\s+/).filter(Boolean);
    const firstLower = displayTokens[0]?.toLocaleLowerCase('vi-VN') || '';
    const hasHonorific = HONORIFIC_WORDS.has(firstLower);

    const push = (phrase: string, isShortStripped: boolean) => {
      const clean = normalizeViNfc(phrase);
      if (clean.length < 2) return;
      candidates.push({ code, phrase: clean, prefix, isShortStripped });
    };

    if (displayName) push(displayName, false);
    for (const m of rawName.matchAll(/\(([^)]+)\)/g)) {
      for (const part of (m[1] || '').split(/[,;/|]/)) {
        push(part.trim(), false);
      }
    }
    if (hasHonorific && displayTokens.length >= 2) {
      push(displayTokens.slice(1).join(' '), true);
    }
  }

  // Sắp xếp dài nhất trước (vd: "Bà Tuyết" trước "Tuyết"); cùng độ dài ưu tiên tên đầy đủ trước tên rút gọn
  candidates.sort((a, b) => {
    if (b.phrase.length !== a.phrase.length) return b.phrase.length - a.phrase.length;
    if (a.isShortStripped !== b.isShortStripped) return a.isShortStripped ? 1 : -1;
    return 0;
  });

  return candidates;
}

/**
 * Tiền xử lý stage_direction tiếng Việt trước khi gửi sang Apps Script:
 * 1) Khóa toàn bộ tên/alias nhân vật trong activeScriptCharacters -> mã CHAR_XX
 * 2) Nếu shot có thoại mở đầu trực tiếp bằng động từ (khuyết chủ ngữ) -> tự chèn <speaker_code> vào đầu
 * 3) Áp mini-glossary các từ văn hóa Việt hay bị dịch sai
 */
export function preprocessViTextForTranslation(params: {
  textVi: string;
  activeScriptCharacters?: ChannelCharacter[];
  speakerCode?: string;
  isSilent?: boolean;
  skipSubjectPrefix?: boolean;
}): string {
  let text = normalizeViNfc(params.textVi);
  if (!text) return '';

  // Bỏ cặp ngoặc đơn bao trọn cả câu nếu có: "(gạt điện thoại...)" -> "gạt điện thoại..."
  if (text.startsWith('(') && text.endsWith(')') && text.length > 2) {
    const inner = text.slice(1, -1).trim();
    if (!inner.includes('(') && !inner.includes(')')) {
      text = inner;
    }
  }

  // 1) Khóa tên nhân vật (chỉ trong activeScriptCharacters của Bước 4), kèm tiền tố giới tính để dịch đúng he/she/his/her
  const activeChars = params.activeScriptCharacters || [];
  const candidates = buildCharNameCandidates(activeChars);
  const placeholders: Array<{ token: string; replacement: string }> = [];
  for (const cand of candidates) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(cand.phrase)}(?![\\p{L}\\p{N}])`, 'giu');
    if (re.test(text)) {
      re.lastIndex = 0;
      const replacement = cand.prefix ? `${cand.prefix} ${cand.code}` : cand.code;
      const token = `__CHARLOCK_${placeholders.length}__`;
      placeholders.push({ token, replacement });
      text = text.replace(re, token);
    }
  }
  for (const p of placeholders) {
    text = text.split(p.token).join(p.replacement);
  }

  // 2) Chèn chủ ngữ kèm tiền tố giới tính cho câu khuyết chủ ngữ mở đầu trực tiếp bằng động từ (chỉ shot có thoại)
  const speakerUpper = String(params.speakerCode || '').trim().toUpperCase();
  const alreadyHasCharSubject = /^(?:(?:bà|ông|cô|anh|chú|bác|dì|mợ|cậu|cụ)\s+)?CHAR_\d+\b/iu.test(text);
  const canInsertSubject =
    !params.skipSubjectPrefix &&
    !params.isSilent &&
    /^CHAR_\d+$/i.test(speakerUpper) &&
    !alreadyHasCharSubject &&
    !AMBIENT_SUBJECT_RE.test(text);

  if (canInsertSubject && LEADING_VERB_RE.test(text)) {
    const speakerChar = activeChars.find((c) => String(c.code || '').trim().toUpperCase() === speakerUpper);
    const speakerPrefix = inferCharacterGenderAndPrefix(speakerChar);
    text = `${speakerPrefix ? `${speakerPrefix} ` : ''}${speakerUpper} ${text}`;
  }

  // 3) Chuẩn hóa hướng không gian (tránh Google Translate đảo "tivi sáng phía sau" -> "facing the television")
  const activeSpeakerObj = activeChars.find(
    (c) => String(c.code || '').trim().toUpperCase() === speakerUpper
  );
  const speakerGender = inferCharacterGender(activeSpeakerObj);
  const behindPronoun = speakerGender === 'male' ? 'him' : speakerGender === 'female' ? 'her' : 'them';
  text = text
    .replace(
      /(?:ngồi\s+(?:ở\s+)?đầu\s+bàn\s+(?:phía|gần|trước)\s+ti\s*vi\s*[,;.]?\s*)?ti\s*vi\s+(?:đang\s+)?sáng\s+(?:ở\s+)?phía\s+sau/giu,
      `seated with the lit television directly behind ${behindPronoun} in the background`
    )
    .replace(
      /(?:quay\s+lưng\s+(?:vào|về\s+phía)|lưng\s+quay\s+(?:vào|về\s+phía))\s+ti\s*vi/giu,
      `seated with back turned to the television behind ${behindPronoun}`
    )
    .replace(
      /phía\s+sau\s+(?:là|có)\s+ti\s*vi/giu,
      `with the television directly behind ${behindPronoun} in the background`
    );

  // 4) Mini-glossary thay thế cụm văn hóa Việt hay dịch sai
  for (const item of MINI_GLOSSARY_VI_EN) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(item.vi)}(?![\\p{L}\\p{N}])`, 'giu');
    text = text.replace(re, item.en);
  }

  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Hậu xử lý chuỗi tiếng Anh sau khi nhận từ Apps Script:
 * - Khôi phục mã CHAR_XX nếu máy dịch tách dấu cách/chữ thường ("char_ 13" -> "CHAR_13")
 * - Xóa danh xưng tiếng Anh đứng ngay trước CHAR_XX ("Mrs. CHAR_13" -> "CHAR_13", giữ nguyên his/her/he/she)
 * - Xóa dấu chấm thừa cuối câu và khoảng trắng dư để nối mượt vào dấu phẩy của prompt
 */
export function postprocessEnTranslation(rawEn: string): string {
  const restored = String(rawEn || '')
    .replace(/\bchar\s*[_-]?\s*(\d+)\b/gi, 'CHAR_$1')
    .replace(/\b(?:Mr|Mrs|Ms|Miss|Madam|Lady|Sir|Uncle|Aunt|Brother|Sister)\.?\s+(?=CHAR_\d+\b)/gi, '')
    .replace(/\bchar\s*[_-]?\s*(\d+)\b/gi, 'CHAR_$1')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.。,;:\s]+$/g, '')
    .trim();
  return restored;
}

export interface TranslateBatchItem {
  key: string;
  textVi: string;
}

export interface TranslateBatchResult {
  translations: Record<string, string>;
  usedFallback: boolean;
  fromCacheCount: number;
  fetchedCount: number;
  error?: string;
}

/**
 * Dịch batch Việt -> Anh qua Google Apps Script Web App với cache 2 tầng (Map + localStorage).
 * An toàn tuyệt đối: thiếu URL, mất mạng, timeout 10s hoặc lỗi JSON đều trả usedFallback: true và KHÔNG throw.
 */
export async function translateBatchViToEn(
  items: TranslateBatchItem[]
): Promise<TranslateBatchResult> {
  const translations: Record<string, string> = {};
  if (!Array.isArray(items) || items.length === 0) {
    return { translations, usedFallback: false, fromCacheCount: 0, fetchedCount: 0 };
  }

  const uncachedByHash = new Map<string, { textVi: string; keys: string[] }>();
  let fromCacheCount = 0;

  for (const item of items) {
    const cleanText = normalizeViNfc(item.textVi);
    if (!cleanText) continue;

    const hashKey = hashTextKey(cleanText);
    let cached = memoryCache.get(hashKey) || null;
    if (!cached) {
      cached = readFromStorage(hashKey);
      if (cached) memoryCache.set(hashKey, cached);
    }

    if (cached) {
      translations[item.key] = cached;
      fromCacheCount += 1;
    } else {
      const bucket = uncachedByHash.get(hashKey);
      if (bucket) {
        bucket.keys.push(item.key);
      } else {
        uncachedByHash.set(hashKey, { textVi: cleanText, keys: [item.key] });
      }
    }
  }

  if (uncachedByHash.size === 0) {
    return { translations, usedFallback: false, fromCacheCount, fetchedCount: 0 };
  }

  const { url, secret } = readTranslateEnvConfig();
  if (!url) {
    return {
      translations,
      usedFallback: true,
      fromCacheCount,
      fetchedCount: 0,
      error: 'Chưa cấu hình VITE_TRANSLATE_GAS_URL'
    };
  }

  const entries = Array.from(uncachedByHash.entries());
  const textsPayload = entries.map(([, entry]) => entry.textVi);

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timerId = controller
    ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    : null;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      redirect: 'follow',
      body: JSON.stringify({
        secret,
        source: 'vi',
        target: 'en',
        texts: textsPayload
      }),
      ...(controller ? { signal: controller.signal } : {})
    });

    if (!response.ok) {
      return {
        translations,
        usedFallback: true,
        fromCacheCount,
        fetchedCount: 0,
        error: `HTTP ${response.status}`
      };
    }

    const data = (await response.json()) as {
      ok?: boolean;
      translated?: unknown;
      error?: string;
    };

    if (!data || data.ok !== true || !Array.isArray(data.translated) || data.translated.length !== entries.length) {
      return {
        translations,
        usedFallback: true,
        fromCacheCount,
        fetchedCount: 0,
        error: data?.error || 'Phản hồi dịch batch không hợp lệ'
      };
    }

    let fetchedCount = 0;
    for (let i = 0; i < entries.length; i += 1) {
      const [hashKey, entry] = entries[i];
      const cleanedEn = postprocessEnTranslation(String(data.translated[i] ?? ''));
      if (!cleanedEn) continue;
      memoryCache.set(hashKey, cleanedEn);
      writeToStorage(hashKey, cleanedEn);
      for (const k of entry.keys) {
        translations[k] = cleanedEn;
      }
      fetchedCount += 1;
    }

    const allTranslated = entries.every(([hashKey]) => Boolean(memoryCache.get(hashKey)));
    return {
      translations,
      usedFallback: !allTranslated,
      fromCacheCount,
      fetchedCount
    };
  } catch (err) {
    return {
      translations,
      usedFallback: true,
      fromCacheCount,
      fetchedCount: 0,
      error: err instanceof Error ? err.message : String(err)
    };
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }
}
