import type { ChannelCharacter } from '../types/domain';

const CACHE_STORAGE_PREFIX = 'channelstudio_vi_en_tr_v1:';
const REQUEST_TIMEOUT_MS = 10_000;

// In-memory cache (lớp 1) + localStorage (lớp 2)
const memoryCache = new Map<string, string>();

const MINI_GLOSSARY_VI_EN: Array<{ vi: string; en: string }> = [
  // Sắp xếp cụm dài trước để "tờ giấy xem giờ sinh" thay trước "tờ giấy xem giờ"
  { vi: 'tờ giấy xem giờ sinh', en: 'folded fortune-telling birth-hour paper note' },
  { vi: 'tờ giấy xem giờ', en: 'folded birth-hour paper note' },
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
      if (k && k.startsWith(CACHE_STORAGE_PREFIX)) {
        keysToDelete.push(k);
      }
    }
    keysToDelete.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Bỏ qua lỗi storage
  }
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

function inferCharacterGender(ch?: ChannelCharacter | null): 'male' | 'female' | '' {
  if (!ch) return '';
  const rawName = normalizeViNfc(ch.name).toLocaleLowerCase('vi-VN');
  const rawRole = normalizeViNfc(ch.roleVi || '').toLocaleLowerCase('vi-VN');
  const rawDna = normalizeViNfc(ch.visualDnaVi || '').toLocaleLowerCase('vi-VN');
  const rawDnaEn = String(ch.visualDnaEn || '').toLowerCase();
  const combinedRaw = `${rawRole} ${rawDna}`;

  // Loại bỏ "việt nam", "miền nam" và "mẹ chồng/chị chồng/em chồng/nhà chồng" để tránh false-positive sang nam
  const sanitizedForMale = combinedRaw
    .replace(/việt\s*nam|viet\s*nam/g, ' ')
    .replace(/giọng\s*(?:miền\s*)?nam|miền\s*nam|phía\s*nam/g, ' ')
    .replace(/chồng(?=\s|$|,|\.)/g, (match, offset, str) => {
      const prefix = str.slice(Math.max(0, offset - 8), offset);
      return /(?:mẹ|chị|em|nhà|cô|bà)\s*$/.test(prefix) ? ' ' : match;
    });

  const explicitFemale =
    /(?<![\p{L}\p{N}])(?:nữ|phụ\s*nữ|con\s*dâu|mẹ\s*chồng|mẹ|má|bà|cô|chị|vợ|dì|mợ|em\s*gái|con\s*gái|thai\s*phụ|mang\s*thai|bầu)(?![\p{L}\p{N}])/iu.test(
      combinedRaw
    ) || /\b(?:woman|female|pregnant|mother|daughter-in-law)\b/i.test(rawDnaEn);
  const explicitMale =
    /(?<![\p{L}\p{N}])(?:nam|đàn\s*ông|bố\s*chồng|cha\s*chồng|chồng|bố|cha|ông|chú|cậu|anh\s*trai|em\s*trai|con\s*trai)(?![\p{L}\p{N}])/iu.test(
      sanitizedForMale
    ) || /\b(?:man|male|father|husband|son)\b/i.test(rawDnaEn);

  const firstToken = rawName.split(/\s+/)[0] || '';
  if (explicitFemale && !explicitMale) return 'female';
  if (explicitMale && !explicitFemale) return 'male';
  if (['bà', 'cô', 'chị', 'mẹ', 'má', 'dì', 'mợ'].includes(firstToken)) return 'female';
  if (['ông', 'chú', 'anh', 'bố', 'cha', 'ba', 'cậu'].includes(firstToken)) return 'male';
  if (explicitFemale) return 'female';
  if (explicitMale) return 'male';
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

  const replacePronounsForGender = (clause: string, gender: 'male' | 'female'): string => {
    if (gender === 'male') {
      return clause
        .replace(/\bherself\b/gi, (m) => matchWordCase(m, 'himself'))
        .replace(/\bshe\b/gi, (m) => matchWordCase(m, 'he'))
        .replace(/\bher\b/gi, (m) => matchWordCase(m, 'his'));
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

  // 3) Mini-glossary thay thế cụm văn hóa Việt hay dịch sai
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
