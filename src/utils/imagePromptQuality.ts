import { CameraAngleId, ChannelCharacter } from '../types/domain';
import {
  CAMERA_ANGLE_PRESETS,
  isGenericPlaceholderCharacterDna,
  normalizeCameraAngleId,
  resolveConcreteCharacterVisualSpec,
  resolveConcreteLocationSpec,
  transliterateCharacterNamesToAscii
} from './characterContinuity';
import {
  SceneBibleEntry,
  SupportedAspectRatio,
  TEXT_NEGATIVE_GUARD
} from './cleanFrameStoryboard';

export type PromptTargetProfile =
  | 'in_app_gemini'
  | 'in_app_horde'
  | 'external_standard'
  | 'external_midjourney';

export type PromptKind = 'shot' | 'cover' | 'portrait' | 'body';

export type PromptAuditDimensionId =
  | 'character_specificity'
  | 'language_zero_text'
  | 'scene_camera_blocking'
  | 'dedup_coherence'
  | 'length_density';

export interface PromptAuditDimension {
  id: PromptAuditDimensionId;
  labelVi: string;
  score: number;
  maxScore: number;
  status: 'pass' | 'warn' | 'fail';
}

export interface PromptAuditIssue {
  id: string;
  severity: 'critical' | 'warning';
  dimension: PromptAuditDimensionId;
  titleVi: string;
  detailVi: string;
  fixHintVi: string;
  autoFixable: boolean;
}

export interface PromptAuditMetrics {
  wordCount: number;
  charCount: number;
  targetMinWords: number;
  targetMaxWords: number;
  targetMaxChars: number | null;
  vietnameseSegmentCount: number;
  duplicateClauseCount: number;
  zeroTextGuardCount: number;
}

export interface PromptAuditReport {
  target: PromptTargetProfile;
  kind: PromptKind;
  totalScore: number;
  grade: 'pass' | 'warn' | 'fail';
  dimensions: PromptAuditDimension[];
  issues: PromptAuditIssue[];
  metrics: PromptAuditMetrics;
  hasCriticalIssues: boolean;
  autoFixableCount: number;
}

export interface PromptAuditContext {
  target: PromptTargetProfile;
  kind: PromptKind;
  aspectRatio?: SupportedAspectRatio;
  cameraAngle?: CameraAngleId | string;
  isChildShot?: boolean;
  shotCode?: string;
  spatialBlocking?: string;
  characters?: Array<
    Pick<
      ChannelCharacter,
      | 'code'
      | 'name'
      | 'visualDnaEn'
      | 'visualDnaVi'
      | 'defaultOutfitEn'
      | 'signaturePropsEn'
      | 'negativeTraitsEn'
    > & { roleVi?: string }
  >;
  matchedLocation?: SceneBibleEntry | null;
  visualStyleGuide?: string;
  hasReferenceImages?: boolean;
}

export interface PromptAutoFixResult {
  originalPrompt: string;
  fixedPrompt: string;
  changesSummaryVi: string[];
  reportBefore: PromptAuditReport;
  reportAfter: PromptAuditReport;
  scoreDelta: number;
  changed: boolean;
}

export interface TargetBudgetConfig {
  id: PromptTargetProfile;
  labelVi: string;
  shortLabelVi: string;
  minWords: number;
  maxWords: number;
  hardMaxWords: number;
  maxChars: number | null;
  descriptionVi: string;
}

export const PROMPT_TARGET_BUDGETS: Record<PromptTargetProfile, TargetBudgetConfig> = {
  in_app_gemini: {
    id: 'in_app_gemini',
    labelVi: 'Trong app · Gemini Image',
    shortLabelVi: 'Gemini app',
    minWords: 55,
    maxWords: 175,
    hardMaxWords: 225,
    maxChars: null,
    descriptionVi: 'Tối ưu cho Gemini Image đa phương thức (kèm ảnh tham chiếu, tránh văn bản dài lấn ảnh neo).'
  },
  in_app_horde: {
    id: 'in_app_horde',
    labelVi: 'Trong app · AI Horde ($0)',
    shortLabelVi: 'AI Horde $0',
    minWords: 28,
    maxWords: 85,
    hardMaxWords: 105,
    maxChars: 560,
    descriptionVi: 'Nén gọn ≤ 560 ký tự, ưu tiên Chủ thể + Trang phục + Bối cảnh lên đầu để không bị cắt cụt.'
  },
  external_standard: {
    id: 'external_standard',
    labelVi: 'AI ngoài · Gemini / Whisk / Flux',
    shortLabelVi: 'AI ngoài',
    minWords: 65,
    maxWords: 215,
    hardMaxWords: 270,
    maxChars: null,
    descriptionVi: 'Tự đầy đủ 100% để dán sang Gemini Web, Google Whisk, ImageFX, ChatGPT Image hoặc Flux.'
  },
  external_midjourney: {
    id: 'external_midjourney',
    labelVi: 'AI ngoài · Midjourney',
    shortLabelVi: 'Midjourney',
    minWords: 40,
    maxWords: 135,
    hardMaxWords: 165,
    maxChars: null,
    descriptionVi: 'Súc tích 40–135 từ phần mô tả chính, tách sạch phủ định sang cuối sau tham số --no.'
  }
};

export const CLEAN_ZERO_TEXT_GUARD_COMPACT =
  'Zero text, no words, no letters, no captions, no watermarks, no typography anywhere in the frame.';

// Vietnamese diacritic character matcher (distinctive Vietnamese Latin vowels + đ/Đ)
const VIETNAMESE_CHAR_REGEX =
  /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]/;

const VIETNAMESE_WORD_REGEX =
  /[a-zA-Z]*[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ][a-zA-ZàáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]*/g;

const POSITIVE_TEXT_TRIGGER_REGEX =
  /\b(clean background space for text overlay|space for text overlay|room for text overlay|leave space for (?:text|title|headline|caption)|text overlay area|caption space|subtitle area|headline space)\b/gi;

const ZERO_TEXT_CLAUSE_PATTERNS: RegExp[] = [
  /Strictly clean photographic frame only:[^\n.]*\.?/gi,
  /Strictly clean (?:portrait |visual )?reference sheet only:[^\n.]*\.?/gi,
  /Zero text,\s*no words,\s*no letters(?:,?\s*no captions)?(?:,?\s*no titles)?(?:,?\s*no UI text overlays)?(?:,?\s*no watermarks)?(?:,?\s*no typography)?(?:\s*anywhere in the (?:image|frame))?\.?/gi,
  /(?:,?\s*)?no text,?\s*no letters(?:,?\s*no watermark(?:s)?)?(?:,?\s*no typography)?\.?/gi,
  /(?:,?\s*)?no text,?\s*no words,?\s*no letters(?:,?\s*no captions)?(?:,?\s*no titles)?(?:,?\s*no watermark(?:s)?)?(?:,?\s*no typography)?\.?/gi,
  /STRICT ZERO-TEXT(?:\s*&\s*QUALITY)? RULE:\s*/gi
];

const CAMERA_GROUP_PATTERNS: Array<{ group: 'wide' | 'medium' | 'closeup' | 'ots' | 'detail'; regex: RegExp }> = [
  { group: 'wide', regex: /\b(establishing wide|wide establishing|wide master shot|wide shot|full room wide|long shot)\b/i },
  { group: 'closeup', regex: /\b(extreme close-?up|tight close-?up|close-?up portrait|close-?up reaction|macro close-?up|tight facial close-?up)\b/i },
  { group: 'ots', regex: /\b(over-?the-?shoulder|ots framing|over the shoulder)\b/i },
  { group: 'detail', regex: /\b(insert detail|detail insert|tight macro insert)\b/i },
  { group: 'medium', regex: /\b(medium two-?shot|medium shot|waist-?up framing)\b/i }
];

const LIGHTING_CUE_REGEX =
  /\b(light(?:ing|ed)?|sunlight|daylight|warm\s+tone|cool\s+tone|tungsten|softbox|golden hour|backlight|rim light|key light|ambient|shadow(?:s)?|bright|dimly lit|natural window|fluorescent|cinematic lighting|neon|overcast|moody|contrast)\b/i;

const SETTING_CUE_REGEX =
  /\b(room|kitchen|dining|living room|bedroom|office|cafe|coffee shop|street|outdoor|indoor|studio|backdrop|background|table|desk|window|wall|house|home|apartment|market|shop|store|garden|park|restaurant|corridor|hallway|environment|setting|interior|exterior|wooden|marble|tile)\b/i;

const CAMERA_CUE_REGEX =
  /\b(shot|framing|camera|lens|\d+mm|close-?up|medium|wide|establishing|over-?the-?shoulder|low-?angle|high-?angle|eye-?level|portrait|full-?body|head-?to-?toe|depth of field|bokeh|three-?quarter|side-?profile|reverse shot)\b/i;

const BLOCKING_CUE_REGEX =
  /\b(on the left|on the right|frame left|frame right|left side|right side|screen left|screen right|facing|looking toward|looking at|across from|opposite|over-?the-?shoulder|180-?degree|foreground|background|standing next to|seated across|eye-?line|eyeline|spatial blocking)\b/i;

const APPEARANCE_CUE_REGEX =
  /\b(\d{2}\s*-?\s*year-?old|in (?:her|his|their) \d0s|hair|bun|ponytail|face|eyes|eyebrows|skin|build|slender|petite|tall|athletic|average height|vietnamese|east asian|asian|woman|man|mother|daughter|father|son|elderly|middle-?aged|young)\b/i;

const OUTFIT_CUE_REGEX =
  /\b(wearing|outfit|wardrobe|shirt|blouse|dress|tunic|trousers|pants|jeans|jacket|blazer|cardigan|sweater|coat|skirt|apron|ao ba ba|ao dai|suit|hoodie|t-?shirt|polo|sneakers|loafers|shoes|sandals|heels|collar)\b/i;

const GENERIC_STOP_TOKENS = new Set([
  'with', 'from', 'that', 'this', 'into', 'over', 'near', 'warm', 'soft', 'clean', 'light',
  'natural', 'vietnamese', 'contemporary', 'modern', 'realistic', 'indoor', 'interior',
  'background', 'setting', 'woman', 'man', 'person', 'people', 'wearing', 'outfit', 'simple',
  'casual', 'dark', 'medium', 'short', 'long', 'neat', 'neatly', 'small', 'large', 'subtle',
  'balanced', 'average', 'build', 'skin', 'face', 'eyes', 'hair', 'room', 'home', 'house',
  'style', 'tones', 'color', 'frame', 'looking', 'standing', 'seated', 'sitting'
]);

function extractDistinctiveKeywords(text?: string | null): string[] {
  const cleaned = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 4 && !GENERIC_STOP_TOKENS.has(w));
  return Array.from(new Set(cleaned));
}

function promptHasConcreteCharacterInfo(
  promptBody: string,
  ch: NonNullable<PromptAuditContext['characters']>[number]
): boolean {
  const lower = promptBody.toLowerCase();
  const spec = resolveConcreteCharacterVisualSpec(ch);
  const codeRegex = new RegExp(`\\b${ch.code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  const hasCode = codeRegex.test(promptBody);

  const dnaKeywords = extractDistinctiveKeywords(spec.visualDnaEn);
  const outfitKeywords = extractDistinctiveKeywords(spec.defaultOutfitEn);
  const dnaHits = dnaKeywords.filter((k) => lower.includes(k)).length;
  const outfitHits = outfitKeywords.filter((k) => lower.includes(k)).length;

  // Concrete if either (code + at least 1 concrete visual/outfit trait) OR (>= 2 visual tokens & >= 1 outfit token)
  if (hasCode && (dnaHits >= 1 || outfitHits >= 1)) {
    return true;
  }
  if (dnaHits >= 2 && (outfitKeywords.length === 0 || outfitHits >= 1)) {
    return true;
  }
  return false;
}

function promptHasConcreteLocationInfo(
  promptBody: string,
  loc: SceneBibleEntry,
  visualStyleGuide?: string
): boolean {
  const lower = promptBody.toLowerCase();
  const concrete = resolveConcreteLocationSpec(loc, visualStyleGuide);
  const idRegex = new RegExp(`\\b${loc.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  const settingKeywords = extractDistinctiveKeywords(
    `${concrete.settingDnaEn} ${concrete.keyPropsEn || ''}`
  );
  const settingHits = settingKeywords.filter((k) => lower.includes(k)).length;

  if (idRegex.test(promptBody) && settingHits >= 1) return true;
  if (settingHits >= 2) return true;
  return false;
}

export function hasVietnameseText(text: string): boolean {
  return VIETNAMESE_CHAR_REGEX.test(String(text || ''));
}

export function extractVietnameseSegments(text: string): string[] {
  const raw = String(text || '');
  if (!VIETNAMESE_CHAR_REGEX.test(raw)) return [];
  const matches = raw.match(VIETNAMESE_WORD_REGEX) || [];
  return Array.from(new Set(matches.map((m) => m.trim()).filter(Boolean)));
}

export function countWords(text: string): number {
  const cleaned = String(text || '').trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

/**
 * Tách phần mô tả chính và hậu tố tham số Midjourney (--ar / --style / --no).
 */
export function splitMidjourneyPrompt(prompt: string): {
  positiveBody: string;
  flagsSuffix: string;
  noClause: string;
} {
  const raw = String(prompt || '').trim();
  const flagIdx = raw.search(/\s--(?:ar|style|no|v|s|cref|sref)\b/i);
  if (flagIdx === -1) {
    return { positiveBody: raw, flagsSuffix: '', noClause: '' };
  }
  const positiveBody = raw.slice(0, flagIdx).trim();
  const flagsSuffix = raw.slice(flagIdx).trim();
  const noMatch = flagsSuffix.match(/--no\s+([^-\n]+(?:(?!--\w)[^-\n]*)*)/i);
  return {
    positiveBody,
    flagsSuffix,
    noClause: noMatch ? noMatch[1].trim() : ''
  };
}

/**
 * Làm sạch nhãn ảnh tham chiếu gửi vào Gemini multimodal để không rò rỉ chữ tiếng Việt.
 */
export function cleanReferenceLabelEn(rawLabel: string): string {
  const cleaned = String(rawLabel || '')
    .replace(/\([^)]*[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ][^)]*\)/g, '')
    .replace(/\s*[-–—·]\s*[^,;.\n]*[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ][^,;.\n]*/g, '')
    .replace(VIETNAMESE_WORD_REGEX, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;:)])/g, '$1')
    .trim();
  return cleaned || 'Reference Sheet';
}

/**
 * Chuyển đổi các cụm chỉ dẫn vị trí trục 180° phổ biến viết bằng tiếng Việt sang tiếng Anh điện ảnh chuẩn.
 */
export function translateCommonVietnameseBlocking(rawBlocking?: string | null): string {
  const text = String(rawBlocking || '').trim();
  if (!text) return '';
  if (!hasVietnameseText(text)) return text;

  const charCodes = Array.from(new Set((text.match(/\bCHAR_\d+\b/gi) || []).map((c) => c.toUpperCase())));

  let translated = text
    .replace(/qua vai\s+(CHAR_\d+)/gi, 'over the shoulder of $1')
    .replace(/đứng bên trái|ngồi bên trái|ở bên trái|phía bên trái|bên trái khung hình|bên trái/gi, 'positioned on frame left')
    .replace(/đứng bên phải|ngồi bên phải|ở bên phải|phía bên phải|bên phải khung hình|bên phải/gi, 'positioned on frame right')
    .replace(/ở giữa khung hình|ở chính giữa|ở giữa/gi, 'positioned center frame')
    .replace(/nhìn sang phải|hướng nhìn sang phải|quay mặt sang phải/gi, 'looking toward frame right')
    .replace(/nhìn sang trái|hướng nhìn sang trái|quay mặt sang trái/gi, 'looking toward frame left')
    .replace(/nhìn thẳng ống kính|nhìn vào máy quay|nhìn thẳng camera/gi, 'looking directly into the camera')
    .replace(/nhìn về phía|nhìn sang|hướng về phía|hướng nhìn về/gi, 'looking toward')
    .replace(/đối diện nhau|ngồi đối diện|đứng đối diện/gi, 'facing each other across the frame')
    .replace(/cạnh nhau|ngồi cạnh|đứng cạnh/gi, 'side by side')
    .replace(/theo trục 180 độ|trục 180 độ|trục 180°/gi, 'preserving the 180-degree line of action')
    .replace(/tiền cảnh/gi, 'foreground')
    .replace(/hậu cảnh/gi, 'background')
    .replace(/đạo cụ/gi, 'props');

  // Remove any remaining Vietnamese words/parentheticals
  translated = stripVietnameseFromEnglishPrompt(translated);
  if (translated.length >= 18 && !hasVietnameseText(translated)) {
    return translated;
  }

  // Fallback clean English blocking using extracted character codes
  if (charCodes.length >= 2) {
    return `${charCodes[0]} positioned on frame left looking right toward ${charCodes[1]} positioned on frame right, preserving consistent 180-degree eyeline continuity`;
  }
  if (charCodes.length === 1) {
    return `${charCodes[0]} framed cleanly with consistent 180-degree eyeline direction`;
  }
  return 'Consistent left-to-right subject positioning and 180-degree eyeline continuity';
}

/**
 * Loại bỏ các cụm tiếng Việt rò rỉ trong prompt render tiếng Anh mà vẫn giữ nguyên cấu trúc câu tiếng Anh.
 */
export function stripVietnameseFromEnglishPrompt(
  rawPrompt: string,
  knownCharacters?: Array<Pick<ChannelCharacter, 'name'> | string>
): string {
  const input = transliterateCharacterNamesToAscii(String(rawPrompt || ''), knownCharacters);
  if (!input.trim()) return '';

  // 1. Remove parenthetical Vietnamese translations/names e.g. "(Mẹ chồng)" or "(Phòng ăn gia đình)"
  let cleaned = input.replace(
    /\s*\([^)]*[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ][^)]*\)/g,
    ''
  );

  // 2. Remove "- Tên tiếng Việt" inside LOC_01 - Phòng ăn gia đình
  cleaned = cleaned.replace(
    /(\b(?:LOC|CHAR)_\d+\b)\s*[-–—]\s*[^:()\n.,;]*[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ][^:()\n.,;]*/g,
    '$1'
  );

  // 3. Process line-by-line / clause-by-clause: drop predominantly Vietnamese clauses
  const lines = cleaned.split('\n');
  const keptLines: string[] = [];

  for (const line of lines) {
    if (!hasVietnameseText(line)) {
      keptLines.push(line);
      continue;
    }

    // Preserve section prefix if present (e.g. "Subject & Lighting Consistency: ...")
    const colonIdx = line.indexOf(':');
    const hasHeading = colonIdx > 0 && colonIdx <= 48 && !hasVietnameseText(line.slice(0, colonIdx));
    const heading = hasHeading ? line.slice(0, colonIdx + 1) : '';
    const body = hasHeading ? line.slice(colonIdx + 1) : line;

    const subClauses = body.split(/(?<=[.!?;])\s+/);
    const keptSubClauses = subClauses
      .map((clause) => {
        const trimmedClause = clause.trim();
        if (!trimmedClause) return '';
        if (!hasVietnameseText(trimmedClause)) return trimmedClause;
        const words = trimmedClause.split(/\s+/).filter(Boolean);
        const vnWords = trimmedClause.match(VIETNAMESE_WORD_REGEX) || [];
        // If >= 20% of words in this clause are Vietnamese, drop the Vietnamese clause completely
        if (words.length === 0 || vnWords.length / words.length >= 0.2) {
          return '';
        }
        // Otherwise strip stray Vietnamese tokens (like a Vietnamese proper name)
        return trimmedClause
          .replace(VIETNAMESE_WORD_REGEX, '')
          .replace(/\s{2,}/g, ' ')
          .replace(/\s+([,.;:])/g, '$1')
          .trim();
      })
      .filter(Boolean);

    if (keptSubClauses.length > 0) {
      keptLines.push(heading ? `${heading} ${keptSubClauses.join(' ')}` : keptSubClauses.join(' '));
    }
  }

  return keptLines
    .join('\n')
    .replace(VIETNAMESE_WORD_REGEX, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/([,.;:])\s*([,.;:])+/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Loại bỏ các cụm cấm chữ trùng lặp và cụm trigger "text overlay" trước khi gắn đúng 1 guard chuẩn.
 */
export function stripRedundantNoTextClauses(rawPrompt: string): string {
  let text = String(rawPrompt || '');
  text = text.replace(POSITIVE_TEXT_TRIGGER_REGEX, ' ');
  for (const pattern of ZERO_TEXT_CLAUSE_PATTERNS) {
    text = text.replace(pattern, ' ');
  }
  text = text.replace(
    /(?:[,;.\s]*)\b(?:zero|no)\s+(?:on-screen\s+|burned-in\s+)?(?:text|words|letters|captions|titles|subtitles|ui\s+text\s+overlays?|text\s+overlays?|ui\s+overlays?|watermarks?|typography|labels?|logos?)\b(?:(?:\s*,\s*|\s+and\s+|\s+)\b(?:zero|no)\s+(?:on-screen\s+|burned-in\s+)?(?:text|words|letters|captions|titles|subtitles|ui\s+text\s+overlays?|text\s+overlays?|ui\s+overlays?|watermarks?|typography|labels?|logos?)\b)+(?:\s+anywhere(?:\s+in\s+the\s+image)?)?\.?/gi,
    ' '
  );
  text = text.replace(
    /(?:[,;\s]*)\b(?:no\s+subtitles|no\s+captions|no\s+watermarks?|no\s+ui\s+text\s+overlays?|no\s+text\s+overlays?)\b\.?/gi,
    ' '
  );
  return text
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/(?:,\s*){2,}/g, ', ')
    .replace(/\.{2,}/g, '.')
    .replace(/^\s*[,.;:\s]+/, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Đếm số lần xuất hiện cụm quy tắc cấm chữ trong prompt.
 */
function countZeroTextGuards(prompt: string): number {
  const raw = String(prompt || '');
  let count = 0;
  const checks = [
    /Strictly clean photographic frame only:/gi,
    /Strictly clean (?:portrait |visual )?reference sheet only:/gi,
    /Zero text,\s*no words,\s*no letters/gi,
    /\bno text,?\s*no letters(?:,?\s*no watermark(?:s)?)?(?:,?\s*no typography)?/gi,
    /--no\b[^\n]*\btext\b/gi
  ];
  for (const re of checks) {
    const m = raw.match(re);
    if (m) count += m.length;
  }
  return count;
}

/**
 * Phát hiện các câu/mệnh đề trùng lặp hoặc gần trùng nhau trong prompt.
 */
function findDuplicateClauses(prompt: string): string[] {
  const { positiveBody } = splitMidjourneyPrompt(prompt);
  const rawClauses = positiveBody
    .split(/\n+|(?<=[.!?;])\s+/)
    .map((c) => c.trim())
    .filter((c) => c.length >= 24);

  const normalizedSeen = new Map<string, string>();
  const duplicates: string[] = [];

  for (const clause of rawClauses) {
    const norm = clause
      .toLowerCase()
      .replace(/^[a-z0-9\s&()/-]{2,36}:\s*/i, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (norm.length < 22) continue;

    // Exact or strong prefix/substring overlap check
    let isDup = false;
    for (const [seenNorm] of normalizedSeen) {
      if (seenNorm === norm) {
        isDup = true;
        break;
      }
      if (norm.length >= 36 && seenNorm.length >= 36) {
        if (seenNorm.includes(norm) || norm.includes(seenNorm)) {
          isDup = true;
          break;
        }
        // Jaccard token overlap >= 0.78 on long clauses
        const tokensA = new Set(norm.split(' ').filter((w) => w.length > 2));
        const tokensB = new Set(seenNorm.split(' ').filter((w) => w.length > 2));
        if (tokensA.size >= 6 && tokensB.size >= 6) {
          let intersect = 0;
          for (const t of tokensA) {
            if (tokensB.has(t)) intersect += 1;
          }
          const union = tokensA.size + tokensB.size - intersect;
          if (union > 0 && intersect / union >= 0.78) {
            isDup = true;
            break;
          }
        }
      }
    }

    if (isDup) {
      duplicates.push(clause.slice(0, 72));
    } else {
      normalizedSeen.set(norm, clause);
    }
  }

  return duplicates;
}

/**
 * Phát hiện xung đột góc máy trong cùng 1 prompt (ví dụ: vừa wide establishing vừa extreme close-up).
 */
function detectCameraAngleConflict(prompt: string, kind: PromptKind): string | null {
  if (kind === 'portrait' || kind === 'body') return null;
  const { positiveBody } = splitMidjourneyPrompt(prompt);
  // Ignore reference instruction lines when checking shot framing
  const shotText = positiveBody
    .replace(/^STRICT MULTI-ANGLE CONTINUITY INSTRUCTIONS:[\s\S]*?(?=TARGET SHOT|SCENE & ACTION|$)/i, '')
    .replace(/Reference Image \d+[^\n]*/gi, '');

  const foundGroups = new Set<string>();
  for (const item of CAMERA_GROUP_PATTERNS) {
    if (item.regex.test(shotText)) {
      foundGroups.add(item.group);
    }
  }
  if (foundGroups.has('wide') && (foundGroups.has('closeup') || foundGroups.has('detail'))) {
    return 'Vừa mô tả góc toàn (wide/establishing) vừa mô tả cận cảnh (close-up/detail) trong cùng 1 khung hình';
  }
  if (foundGroups.has('ots') && foundGroups.has('wide')) {
    return 'Vừa yêu cầu góc qua vai (over-the-shoulder) vừa yêu cầu góc toàn (wide establishing)';
  }
  return null;
}

/**
 * Kiểm định chất lượng prompt render ảnh theo 5 nhóm tiêu chí định lượng (tổng 100 điểm).
 */
export function auditImagePrompt(
  prompt: string,
  context: PromptAuditContext
): PromptAuditReport {
  const rawPrompt = String(prompt || '').trim();
  const budget = PROMPT_TARGET_BUDGETS[context.target];
  const issues: PromptAuditIssue[] = [];
  const { positiveBody, flagsSuffix, noClause } = splitMidjourneyPrompt(rawPrompt);
  const inspectedBody = context.target === 'external_midjourney' ? positiveBody : rawPrompt;

  const wordCount = countWords(context.target === 'external_midjourney' ? positiveBody : rawPrompt);
  const charCount = rawPrompt.length;
  const vnSegments = extractVietnameseSegments(rawPrompt);
  const duplicateClauses = findDuplicateClauses(rawPrompt);
  const zeroTextGuardCount = countZeroTextGuards(rawPrompt);

  // =========================================================================
  // 1. CHARACTER & WARDROBE SPECIFICITY (25 pts)
  // =========================================================================
  let charScore = 25;
  const chars = context.characters || [];
  const hasPortraitFraming = /\b(close-?up|head-?and-?shoulders|portrait|facial geometry|face structure)\b/i.test(
    inspectedBody
  );
  const hasFullBodyFraming = /\b(full-?body|head-?to-?toe|standing|feet and shoes|footwear)\b/i.test(
    inspectedBody
  );

  if (!rawPrompt) {
    charScore = 0;
    issues.push({
      id: 'empty_prompt',
      severity: 'critical',
      dimension: 'character_specificity',
      titleVi: 'Prompt đang trống',
      detailVi: 'Chưa có nội dung mô tả cảnh hoặc nhân vật để gửi render.',
      fixHintVi: 'Bấm Tự sửa lỗi để tái tạo prompt chuẩn từ dữ liệu nhân vật và bối cảnh.',
      autoFixable: true
    });
  } else if (context.kind === 'portrait' || context.kind === 'body') {
    const ch = chars[0];
    const hasGenericDna = ch ? isGenericPlaceholderCharacterDna(ch.visualDnaEn, ch.name) : false;
    const hasAppearance = APPEARANCE_CUE_REGEX.test(inspectedBody);
    const hasOutfit = OUTFIT_CUE_REGEX.test(inspectedBody);

    if (hasGenericDna || !hasAppearance) {
      charScore -= 13;
      issues.push({
        id: 'char_missing_appearance',
        severity: 'critical',
        dimension: 'character_specificity',
        titleVi: 'Thiếu đặc tả ngoại hình cụ thể của nhân vật',
        detailVi: 'Prompt chưa mô tả rõ độ tuổi, kiểu tóc, khuôn mặt hoặc vóc dáng nên AI dễ vẽ lệch mặt.',
        fixHintVi: 'Bổ sung mô tả cụ thể tuổi, kiểu tóc, đường nét khuôn mặt và vóc dáng.',
        autoFixable: true
      });
    }
    if (!hasOutfit) {
      charScore -= 7;
      issues.push({
        id: 'char_missing_outfit',
        severity: 'warning',
        dimension: 'character_specificity',
        titleVi: 'Thiếu mô tả trang phục khóa đồng nhất',
        detailVi: 'Chưa có chi tiết trang phục (áo/quần/váy/giày) để khóa xuyên suốt các cảnh.',
        fixHintVi: 'Bổ sung trang phục mặc định cụ thể (màu sắc, chất liệu, kiểu dáng).',
        autoFixable: true
      });
    }
    if (context.kind === 'portrait' && !hasPortraitFraming) {
      charScore -= 5;
      issues.push({
        id: 'portrait_framing_missing',
        severity: 'warning',
        dimension: 'character_specificity',
        titleVi: 'Thiếu chỉ dẫn khuôn hình cận mặt cho Ảnh Chân dung',
        detailVi: 'Ảnh Chân dung cần khóa rõ bố cục head-and-shoulders close-up portrait.',
        fixHintVi: 'Thêm chỉ dẫn 3 góc cận mặt (chính diện, 3/4, nghiêng) bằng ống kính 85mm.',
        autoFixable: true
      });
    }
    if (context.kind === 'body' && !hasFullBodyFraming) {
      charScore -= 5;
      issues.push({
        id: 'body_framing_missing',
        severity: 'warning',
        dimension: 'character_specificity',
        titleVi: 'Thiếu chỉ dẫn toàn thân đầu-tới-chân cho Ảnh Cơ thể',
        detailVi: 'Ảnh Cơ thể dễ bị AI cắt cụt chân nếu thiếu từ khóa head-to-toe và footwear.',
        fixHintVi: 'Thêm chỉ dẫn full-body head-to-toe với chân và giày hiển thị rõ.',
        autoFixable: true
      });
    }
  } else if (chars.length > 0) {
    // Shot or cover with matched characters — check concrete DNA & outfit, not just generic "woman/shirt"
    const missingCodeOrDetails = chars.filter((ch) => !promptHasConcreteCharacterInfo(inspectedBody, ch));

    const hasAppearance = APPEARANCE_CUE_REGEX.test(inspectedBody);
    const hasOutfit = OUTFIT_CUE_REGEX.test(inspectedBody);

    if (!hasAppearance) {
      charScore -= 12;
      issues.push({
        id: 'shot_missing_char_appearance',
        severity: 'critical',
        dimension: 'character_specificity',
        titleVi: 'Prompt cảnh chưa mô tả rõ ngoại hình nhân vật',
        detailVi: `Khung hình có ${chars.map((c) => c.code).join(', ')} nhưng thiếu chi tiết tuổi, tóc, khuôn mặt cụ thể.`,
        fixHintVi: 'Nhúng Visual DNA cụ thể của từng nhân vật vào prompt để tránh đổi mặt.',
        autoFixable: true
      });
    }
    if (!hasOutfit) {
      charScore -= 7;
      issues.push({
        id: 'shot_missing_outfit',
        severity: 'warning',
        dimension: 'character_specificity',
        titleVi: 'Trang phục nhân vật còn chung chung hoặc bị thiếu',
        detailVi: 'Thiếu mô tả trang phục khóa cố định khiến AI tự đổi màu áo/kiểu đồ giữa các góc quay.',
        fixHintVi: 'Bơm trang phục mặc định từ Hồ sơ Nhân vật vào prompt.',
        autoFixable: true
      });
    }
    if (missingCodeOrDetails.length > 0) {
      const penalty =
        context.target === 'in_app_horde'
          ? Math.min(6, missingCodeOrDetails.length * 3)
          : Math.min(10, missingCodeOrDetails.length * 5);
      charScore -= penalty;
      issues.push({
        id: 'shot_unreferenced_characters',
        severity: missingCodeOrDetails.length === chars.length ? 'critical' : 'warning',
        dimension: 'character_specificity',
        titleVi: `Thiếu đặc tả Visual DNA & trang phục khóa cho ${missingCodeOrDetails.map((c) => c.code).join(', ')}`,
        detailVi: 'Prompt chỉ nêu chung chung hoặc bỏ sót mô tả nhận diện & trang phục khóa cố định của nhân vật trong cảnh.',
        fixHintVi: 'Bấm Tự sửa lỗi để nhúng đủ Visual DNA, trang phục và đạo cụ đặc trưng của từng nhân vật.',
        autoFixable: true
      });
    }
  }
  charScore = Math.max(0, charScore);

  // =========================================================================
  // 2. LANGUAGE PURITY & ZERO-TEXT HYGIENE (25 pts)
  // =========================================================================
  let langScore = 25;
  if (vnSegments.length > 0) {
    const penalty = vnSegments.length >= 4 ? 15 : vnSegments.length >= 2 ? 12 : 9;
    langScore -= penalty;
    issues.push({
      id: 'vietnamese_leakage',
      severity: 'critical',
      dimension: 'language_zero_text',
      titleVi: `Phát hiện ${vnSegments.length} từ/cụm tiếng Việt lọt trong prompt tiếng Anh`,
      detailVi: `Các từ tiếng Việt (${vnSegments.slice(0, 5).join(', ')}${vnSegments.length > 5 ? '...' : ''}) dễ khiến AI vẽ chữ lỗi nét hoặc hiểu sai bố cục.`,
      fixHintVi: 'Gỡ bỏ tên/câu tiếng Việt khỏi prompt render và chuẩn hóa chỉ dẫn không gian sang tiếng Anh.',
      autoFixable: true
    });
  }

  if (POSITIVE_TEXT_TRIGGER_REGEX.test(inspectedBody)) {
    langScore -= 6;
    issues.push({
      id: 'text_overlay_trigger',
      severity: 'warning',
      dimension: 'language_zero_text',
      titleVi: 'Chứa từ khóa dễ kích hoạt AI tự vẽ khung chữ ("text overlay")',
      detailVi: 'Cụm "space for text overlay" hay làm Gemini/Midjourney vẽ hộp chữ rỗng hoặc chữ giả lên ảnh.',
      fixHintVi: 'Xóa bỏ cụm nhắc tới text overlay trong mô tả chính, chỉ giữ mô tả bố cục sạch.',
      autoFixable: true
    });
  }

  if (context.target === 'external_midjourney') {
    const hasPositiveNegation = /\b(no text|no letters|no watermark|no typography|zero text)\b/i.test(
      positiveBody
    );
    const hasNoParam = /--no\b/i.test(flagsSuffix) && /\btext\b/i.test(noClause);
    if (hasPositiveNegation) {
      langScore -= 9;
      issues.push({
        id: 'midjourney_positive_negation',
        severity: 'critical',
        dimension: 'language_zero_text',
        titleVi: 'Lỗi bẫy phủ định Midjourney ("no text" nằm trước --no)',
        detailVi: 'Đặt cụm "no text / no typography" trong phần mô tả chính khiến Midjourney hiểu ngược và vẽ thêm chữ.',
        fixHintVi: 'Xóa cụm phủ định ở thân prompt và chuyển toàn bộ sang cuối sau --no.',
        autoFixable: true
      });
    }
    if (!hasNoParam) {
      langScore -= 6;
      issues.push({
        id: 'midjourney_missing_no_flag',
        severity: 'warning',
        dimension: 'language_zero_text',
        titleVi: 'Thiếu tham số --no text cho Midjourney',
        detailVi: 'Prompt Midjourney cần kết thúc bằng --ar và --no text, typography, watermark.',
        fixHintVi: 'Bổ sung cụm tham số --ar và --no sạch ở cuối prompt.',
        autoFixable: true
      });
    }
  } else if (context.target !== 'in_app_horde' && zeroTextGuardCount === 0) {
    langScore -= 7;
    issues.push({
      id: 'missing_zero_text_guard',
      severity: 'warning',
      dimension: 'language_zero_text',
      titleVi: 'Thiếu quy tắc cấm vẽ chữ (Zero-Text Guard)',
      detailVi: 'Không có chỉ dẫn cấm chữ rõ ràng có thể khiến AI tự chèn phụ đề/chữ ký lên ảnh.',
      fixHintVi: 'Gắn đúng 1 câu quy tắc sạch chữ ngắn gọn ở cuối prompt.',
      autoFixable: true
    });
  }
  langScore = Math.max(0, langScore);

  // =========================================================================
  // 3. SCENE, LIGHTING, CAMERA & 180° CONTINUITY (20 pts)
  // =========================================================================
  let sceneScore = 20;
  const hasSetting = SETTING_CUE_REGEX.test(inspectedBody);
  const hasLighting = LIGHTING_CUE_REGEX.test(inspectedBody);
  const hasCamera = CAMERA_CUE_REGEX.test(inspectedBody);
  const hasBlocking = BLOCKING_CUE_REGEX.test(inspectedBody);
  const needsBlocking =
    context.kind === 'shot' && (chars.length >= 2 || Boolean(context.isChildShot));

  if (!hasSetting) {
    sceneScore -= 6;
    issues.push({
      id: 'missing_setting',
      severity: 'warning',
      dimension: 'scene_camera_blocking',
      titleVi: 'Thiếu mô tả bối cảnh / không gian nền',
      detailVi: 'Prompt chưa mô tả rõ không gian xung quanh khiến nền ảnh dễ bị AI bịa ngẫu nhiên giữa các cảnh.',
      fixHintVi: 'Bổ sung mô tả bối cảnh cố định từ Scene Bible (LOC_XX) hoặc studio backdrop.',
      autoFixable: true
    });
  } else if (
    context.kind !== 'portrait' &&
    context.kind !== 'body' &&
    context.matchedLocation &&
    !promptHasConcreteLocationInfo(inspectedBody, context.matchedLocation, context.visualStyleGuide)
  ) {
    sceneScore -= 4;
    issues.push({
      id: 'missing_locked_location_details',
      severity: 'warning',
      dimension: 'scene_camera_blocking',
      titleVi: `Thiếu chi tiết kiến trúc/đạo cụ khóa của bối cảnh ${context.matchedLocation.id}`,
      detailVi: `Prompt mới nhắc bối cảnh chung chung, chưa nhúng mô tả khóa của ${context.matchedLocation.id} (${context.matchedLocation.nameVi}).`,
      fixHintVi: 'Bấm Tự sửa lỗi để chèn chi tiết kiến trúc, ánh sáng và đạo cụ cố định của bối cảnh.',
      autoFixable: true
    });
  }
  if (!hasLighting) {
    sceneScore -= 5;
    issues.push({
      id: 'missing_lighting',
      severity: 'warning',
      dimension: 'scene_camera_blocking',
      titleVi: 'Thiếu hướng ánh sáng hoặc sắc độ màu',
      detailVi: 'Thiếu mô tả ánh sáng (natural daylight, warm tungsten, softbox...) làm ảnh kém đồng nhất tông màu.',
      fixHintVi: 'Thêm chỉ dẫn hướng sáng và không khí ánh sáng phù hợp bối cảnh.',
      autoFixable: true
    });
  }
  if (!hasCamera) {
    sceneScore -= 5;
    issues.push({
      id: 'missing_camera_framing',
      severity: 'warning',
      dimension: 'scene_camera_blocking',
      titleVi: 'Thiếu chỉ dẫn góc máy / khuôn hình (Camera Framing)',
      detailVi: 'Không chỉ định cỡ cảnh (wide/medium/close-up/OTS) làm AI chọn góc máy tùy tiện.',
      fixHintVi: 'Chèn góc máy chuẩn từ cấu hình cảnh lên đầu prompt.',
      autoFixable: true
    });
  }
  if (needsBlocking && !hasBlocking) {
    sceneScore -= 4;
    issues.push({
      id: 'missing_180_blocking',
      severity: 'warning',
      dimension: 'scene_camera_blocking',
      titleVi: 'Thiếu chỉ dẫn vị trí trái/phải theo trục 180 độ',
      detailVi: 'Cảnh có nhiều nhân vật hoặc góc quay phụ (1B/1C) cần khóa rõ ai đứng trái/phải và hướng nhìn để không bị đảo trục.',
      fixHintVi: 'Bổ sung mô tả vị trí trái/phải & hướng mắt theo trục 180° bằng tiếng Anh.',
      autoFixable: true
    });
  }
  sceneScore = Math.max(0, sceneScore);

  // =========================================================================
  // 4. DEDUPLICATION & ANTI-CONTRADICTION (15 pts)
  // =========================================================================
  let dedupScore = 15;
  if (zeroTextGuardCount >= 2) {
    dedupScore -= 6;
    issues.push({
      id: 'duplicate_zero_text_guard',
      severity: 'warning',
      dimension: 'dedup_coherence',
      titleVi: `Lặp quy tắc cấm chữ ${zeroTextGuardCount} lần`,
      detailVi: 'Việc lặp lại cùng câu cấm chữ nhiều lần làm loãng trọng số chú ý của mô hình ảnh.',
      fixHintVi: 'Gộp về đúng 1 câu quy tắc sạch chữ duy nhất ở cuối prompt.',
      autoFixable: true
    });
  }

  if (duplicateClauses.length > 0) {
    dedupScore -= Math.min(7, duplicateClauses.length * 4);
    issues.push({
      id: 'duplicate_clauses',
      severity: duplicateClauses.length >= 2 ? 'critical' : 'warning',
      dimension: 'dedup_coherence',
      titleVi: `Phát hiện ${duplicateClauses.length} mệnh đề trùng lặp ý`,
      detailVi: 'Một số đoạn mô tả phong cách, nhân vật hoặc bối cảnh bị lặp lại nhiều lần trong cùng prompt.',
      fixHintVi: 'Lọc bỏ các câu trùng lặp để prompt sắc gọn và nhất quán.',
      autoFixable: true
    });
  }

  const cameraConflict = detectCameraAngleConflict(rawPrompt, context.kind);
  if (cameraConflict) {
    dedupScore -= 6;
    issues.push({
      id: 'camera_angle_conflict',
      severity: 'critical',
      dimension: 'dedup_coherence',
      titleVi: 'Mâu thuẫn góc máy trong cùng một prompt',
      detailVi: `${cameraConflict} — khiến AI dễ tạo bố cục méo hoặc sai cỡ cảnh.`,
      fixHintVi: 'Chuẩn hóa về đúng 1 góc máy ưu tiên theo cấu hình cảnh.',
      autoFixable: true
    });
  }
  dedupScore = Math.max(0, dedupScore);

  // =========================================================================
  // 5. PROMPT LENGTH & SIGNAL DENSITY (15 pts)
  // =========================================================================
  let lengthScore = 15;
  if (budget.maxChars !== null && charCount > budget.maxChars) {
    const excess = charCount - budget.maxChars;
    lengthScore -= excess > 220 ? 13 : 9;
    issues.push({
      id: 'horde_char_overflow',
      severity: 'critical',
      dimension: 'length_density',
      titleVi: `Vượt giới hạn ${budget.maxChars} ký tự của AI Horde (${charCount} ký tự)`,
      detailVi: 'AI Horde sẽ tự cắt cụt phần cuối prompt (nơi chứa mô tả nhân vật/bối cảnh) nếu vượt quá 560–600 ký tự.',
      fixHintVi: 'Nén gọn prompt theo thứ tự ưu tiên (Chủ thể → Trang phục → Bối cảnh → Ánh sáng) dưới 560 ký tự.',
      autoFixable: true
    });
  } else if (wordCount > budget.hardMaxWords) {
    lengthScore -= 11;
    issues.push({
      id: 'prompt_too_long_critical',
      severity: 'critical',
      dimension: 'length_density',
      titleVi: `Prompt quá dài (${wordCount} từ, ngưỡng chuẩn ≤ ${budget.maxWords} từ)`,
      detailVi: 'Prompt quá dài làm loãng sự tập trung của AI (attention dilution), khiến chi tiết hành động và khuôn mặt bị mờ nhạt.',
      fixHintVi: 'Nén gọn các đoạn giải thích rườm rà và giữ lại các từ khóa thị giác cốt lõi.',
      autoFixable: true
    });
  } else if (wordCount > budget.maxWords) {
    lengthScore -= 6;
    issues.push({
      id: 'prompt_slightly_long',
      severity: 'warning',
      dimension: 'length_density',
      titleVi: `Prompt hơi dài (${wordCount} từ, lý tưởng ${budget.minWords}–${budget.maxWords} từ)`,
      detailVi: 'Rút gọn câu dẫn và thông tin lặp sẽ giúp mô hình ảnh bám sát nhân vật & ánh sáng tốt hơn.',
      fixHintVi: 'Bấm Tự sửa lỗi để tối ưu mật độ từ khóa thị giác.',
      autoFixable: true
    });
  } else if (wordCount > 0 && wordCount < budget.minWords) {
    lengthScore -= wordCount < 20 ? 10 : 5;
    issues.push({
      id: 'prompt_too_short',
      severity: wordCount < 20 ? 'critical' : 'warning',
      dimension: 'length_density',
      titleVi: `Prompt quá ngắn (${wordCount} từ, nên từ ${budget.minWords} từ trở lên)`,
      detailVi: 'Thiếu chi tiết thị giác khiến AI phải tự suy diễn bối cảnh, ánh sáng và ngoại hình.',
      fixHintVi: 'Bổ sung mô tả nhân vật, bối cảnh, ánh sáng và góc máy chuẩn.',
      autoFixable: true
    });
  }
  lengthScore = Math.max(0, lengthScore);

  const dimensions: PromptAuditDimension[] = [
    {
      id: 'character_specificity',
      labelVi: 'Nhân vật & Trang phục',
      score: charScore,
      maxScore: 25,
      status: charScore >= 21 ? 'pass' : charScore >= 15 ? 'warn' : 'fail'
    },
    {
      id: 'language_zero_text',
      labelVi: 'Sạch tiếng Việt & Không chữ',
      score: langScore,
      maxScore: 25,
      status: langScore >= 21 ? 'pass' : langScore >= 15 ? 'warn' : 'fail'
    },
    {
      id: 'scene_camera_blocking',
      labelVi: 'Bối cảnh, Ánh sáng & Trục 180°',
      score: sceneScore,
      maxScore: 20,
      status: sceneScore >= 17 ? 'pass' : sceneScore >= 12 ? 'warn' : 'fail'
    },
    {
      id: 'dedup_coherence',
      labelVi: 'Không trùng lặp & Mâu thuẫn',
      score: dedupScore,
      maxScore: 15,
      status: dedupScore >= 13 ? 'pass' : dedupScore >= 9 ? 'warn' : 'fail'
    },
    {
      id: 'length_density',
      labelVi: 'Độ dài & Mật độ ý',
      score: lengthScore,
      maxScore: 15,
      status: lengthScore >= 13 ? 'pass' : lengthScore >= 9 ? 'warn' : 'fail'
    }
  ];

  const totalScore = dimensions.reduce((sum, d) => sum + d.score, 0);
  const hasCriticalIssues = issues.some((i) => i.severity === 'critical');
  const grade: 'pass' | 'warn' | 'fail' =
    totalScore >= 85 && !hasCriticalIssues ? 'pass' : totalScore >= 65 ? 'warn' : 'fail';

  return {
    target: context.target,
    kind: context.kind,
    totalScore,
    grade,
    dimensions,
    issues,
    metrics: {
      wordCount,
      charCount,
      targetMinWords: budget.minWords,
      targetMaxWords: budget.maxWords,
      targetMaxChars: budget.maxChars,
      vietnameseSegmentCount: vnSegments.length,
      duplicateClauseCount: duplicateClauses.length,
      zeroTextGuardCount
    },
    hasCriticalIssues,
    autoFixableCount: issues.filter((i) => i.autoFixable).length
  };
}

function deduplicateSentences(text: string): { result: string; removedCount: number } {
  const paragraphs = String(text || '')
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const seenNorms: string[] = [];
  const keptParagraphs: string[] = [];
  let removedCount = 0;

  for (const para of paragraphs) {
    const colonIdx = para.indexOf(':');
    const isListBlock = para.startsWith('- ') || /^Reference Image \d+/i.test(para);
    if (isListBlock) {
      const norm = para.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
      if (seenNorms.includes(norm)) {
        removedCount += 1;
        continue;
      }
      seenNorms.push(norm);
      keptParagraphs.push(para);
      continue;
    }

    const hasHeading = colonIdx > 0 && colonIdx <= 48 && /^[A-Z0-9\s&()/-]+$/.test(para.slice(0, colonIdx).trim());
    const heading = hasHeading ? para.slice(0, colonIdx + 1).trim() : '';
    const body = hasHeading ? para.slice(colonIdx + 1).trim() : para;
    const sentences = body
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const keptSentences: string[] = [];
    for (const s of sentences) {
      const norm = s
        .toLowerCase()
        .replace(/^[a-z0-9\s&()/-]{2,34}:\s*/i, '')
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!norm) continue;
      const isDup = seenNorms.some((prev) => {
        if (prev === norm) return true;
        if (norm.length >= 36 && prev.length >= 36 && (prev.includes(norm) || norm.includes(prev))) {
          return true;
        }
        return false;
      });
      if (isDup) {
        removedCount += 1;
      } else {
        seenNorms.push(norm);
        keptSentences.push(s);
      }
    }

    if (keptSentences.length > 0) {
      keptParagraphs.push(heading ? `${heading} ${keptSentences.join(' ')}` : keptSentences.join(' '));
    }
  }

  return {
    result: keptParagraphs.join('\n\n').trim(),
    removedCount
  };
}

function stripConflictingCameraPhrases(text: string, preferredAngle?: CameraAngleId | string): string {
  if (!preferredAngle) return text;
  const normalized = normalizeCameraAngleId(preferredAngle);
  const isClose =
    normalized === 'closeup_reaction' ||
    normalized === 'insert_detail' ||
    normalized === 'over_the_shoulder' ||
    normalized === 'reverse_shot';
  const isWide = normalized === 'establishing_wide';

  let out = text;
  if (isClose) {
    out = out.replace(
      /\b(?:establishing wide master shot|wide establishing master shot|wide establishing shot|establishing wide shot|full room wide shot)\b[,.]?\s*/gi,
      ''
    );
  } else if (isWide) {
    out = out.replace(
      /\b(?:extreme close-?up|tight facial close-?up|tight close-?up reaction shot|macro close-?up)\b[,.]?\s*/gi,
      ''
    );
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}

/**
 * Nén prompt thông minh theo thứ tự ưu tiên thị giác cho AI Horde (≤ 560 ký tự, không cắt ngang giữa từ).
 */
function trimAtWordBoundary(text: string, maxChars: number): string {
  const clean = String(text || '').trim();
  if (clean.length <= maxChars) return clean;
  const sliced = clean.slice(0, maxChars);
  const lastBreak = Math.max(sliced.lastIndexOf(','), sliced.lastIndexOf(' '));
  return (lastBreak > Math.floor(maxChars * 0.5) ? sliced.slice(0, lastBreak) : sliced)
    .replace(/[,;:\s]+$/, '')
    .trim();
}

export function compactPromptForAiHorde(
  rawPrompt: string,
  maxChars = 560,
  context?: Partial<PromptAuditContext>
): string {
  const { positiveBody } = splitMidjourneyPrompt(rawPrompt);
  const cleaned = stripRedundantNoTextClauses(stripVietnameseFromEnglishPrompt(positiveBody))
    .replace(/^STRICT MULTI-ANGLE CONTINUITY INSTRUCTIONS:[\s\S]*?(?=TARGET SHOT|SCENE & ACTION|$)/i, '')
    .replace(/^CONTINUITY REFERENCES:[\s\S]*?(?=TARGET SHOT|SCENE & ACTION|$)/i, '')
    .replace(/Reference Image \d+[^\n]*/gi, '')
    .replace(
      /\b(?:SCENE & ACTION|TARGET SHOT|CHARACTERS IN FRAME|LOCKED ENVIRONMENT|CAMERA & BLOCKING|CAMERA FRAMING|SPATIAL BLOCKING|LIGHTING & TIME|VISUAL STYLE & LIGHTING|STRICT ZERO-TEXT & QUALITY RULE|Locked Character Visual DNA|CHARACTER DNA REINFORCEMENT|CHARACTER DNA|Subject & Lighting Consistency|Visual Style Guide|Visual Style|Framing|Setting|Lighting|Blocking)\b[^:\n]*:\s*/gi,
      ''
    )
    .replace(/\n+/g, '. ')
    .replace(/\s*\.\s*\./g, '.')
    .replace(/\s{2,}/g, ' ')
    .trim();

  const sentences = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);

  // Reserve guaranteed space for ALL 4 essential pillars: Camera + Action + Characters + Location/Lighting
  const cameraSeg = context?.cameraAngle
    ? trimAtWordBoundary(
        CAMERA_ANGLE_PRESETS[normalizeCameraAngleId(context.cameraAngle)].promptHintEn.split(',')[0].trim(),
        58
      )
    : '';

  const chars = (context?.characters || []).slice(0, 2);
  let charSeg = '';
  if (chars.length > 0) {
    const perCharDnaMax = chars.length >= 2 ? 56 : 92;
    const perCharOutfitMax = chars.length >= 2 ? 44 : 68;
    const charBits = chars.map((ch) => {
      const spec = resolveConcreteCharacterVisualSpec(ch);
      const shortDna = trimAtWordBoundary(spec.visualDnaEn.split(/[.;]/)[0].trim(), perCharDnaMax);
      const shortOutfit = spec.defaultOutfitEn
        ? ` wearing ${trimAtWordBoundary(spec.defaultOutfitEn.split(/[.;]/)[0].trim(), perCharOutfitMax)}`
        : '';
      return `${ch.code}: ${shortDna}${shortOutfit}`;
    });
    charSeg = charBits.join('; ');
  }

  let locationSeg = '';
  if (context?.matchedLocation) {
    const concreteLoc = resolveConcreteLocationSpec(
      context.matchedLocation,
      context.visualStyleGuide
    );
    const locSetting = trimAtWordBoundary(
      concreteLoc.settingDnaEn.split(/[.;]/)[0].trim(),
      chars.length >= 2 ? 78 : 105
    );
    const locLight = trimAtWordBoundary(
      concreteLoc.lightingTimeEn.split(/[.;]/)[0].trim(),
      chars.length >= 2 ? 54 : 72
    );
    locationSeg = [locSetting, locLight].filter(Boolean).join(', ');
  }

  const reservedForEssentials =
    (cameraSeg ? cameraSeg.length + 2 : 0) +
    (charSeg ? charSeg.length + 2 : 0) +
    (locationSeg ? locationSeg.length + 2 : 0) +
    2; // trailing period safety

  const actionBudget = Math.max(72, maxChars - reservedForEssentials);
  const rawAction = sentences[0] || cleaned;
  const actionSeg = rawAction ? trimAtWordBoundary(rawAction, actionBudget) : '';

  const coreSegments = [cameraSeg, actionSeg, charSeg, locationSeg].filter(Boolean);
  const extraSegments = sentences.slice(1);

  const keptNorms: string[] = [];
  const kept: string[] = [];
  let currentLen = 0;

  const tryPush = (seg: string, allowTrimIfEssential: boolean) => {
    const cleanSeg = seg.replace(/[.;,\s]+$/, '').trim();
    if (!cleanSeg) return;
    const norm = cleanSeg.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!norm) return;
    const isDuplicate = keptNorms.some(
      (prev) =>
        prev === norm ||
        (norm.length >= 28 && prev.includes(norm)) ||
        (prev.length >= 28 && norm.includes(prev))
    );
    if (isDuplicate) return;

    const sepLen = kept.length === 0 ? 0 : 2;
    const maxAllowed = maxChars - 1; // leave 1 char for final '.'
    if (currentLen + sepLen + cleanSeg.length <= maxAllowed) {
      keptNorms.push(norm);
      kept.push(cleanSeg);
      currentLen += sepLen + cleanSeg.length;
    } else if (allowTrimIfEssential) {
      const remaining = maxAllowed - currentLen - sepLen;
      if (remaining >= 32) {
        const fitted = trimAtWordBoundary(cleanSeg, remaining);
        if (fitted) {
          keptNorms.push(norm);
          kept.push(fitted);
          currentLen += sepLen + fitted.length;
        }
      }
    }
  };

  for (const seg of coreSegments) {
    tryPush(seg, true);
  }
  for (const seg of extraSegments) {
    tryPush(seg, false);
  }

  const joined = kept.join('. ').replace(/\.\s*\./g, '.').trim();
  if (!joined) {
    return `${trimAtWordBoundary(cleaned, maxChars - 1)}.`;
  }
  return joined.endsWith('.') ? joined : `${joined}.`;
}

/**
 * Nén số từ về trong ngân sách đích nhưng TUYỆT ĐỐI bảo vệ đủ các khối cốt lõi:
 * Hành động cảnh + Mô tả nhân vật (CHARACTERS) + Bối cảnh khóa (LOCKED ENVIRONMENT) + Trục 180° + Guard cuối.
 */
function trimPromptToWordBudget(text: string, maxWords: number): { result: string; trimmed: boolean } {
  if (countWords(text) <= maxWords) {
    return { result: text, trimmed: false };
  }

  // First shorten verbose boilerplate headers & filler phrases
  let tightened = text
    .replace(/\bKEEP FACE, HAIR, AGE & OUTFIT 100% IDENTICAL\b/gi, 'LOCKED IDENTITY')
    .replace(/\bLOCKED IDENTITY & OUTFIT\b/gi, 'LOCKED')
    .replace(/\bPreserve the EXACT same room geometry, background props, color grading, lighting direction, time of day, and character outfits\/positions from this master shot\. Only move the camera to the new angle requested below without breaking the 180-degree rule\./gi, 'Match exact room layout, lighting, and outfits from this anchor; change only camera angle keeping 180-degree continuity.')
    .replace(/\bPreserve the EXACT same room architecture, furniture, background props, lighting direction, time of day, and color grading from this shared location master shot, while staging the new scene action below\./gi, 'Match exact room architecture, props, and lighting from this location anchor.')
    .replace(/\bLock this exact character's face structure, eyes, eyebrows, nose, skin tone, hairline, and facial accessories 100% identically\./gi, 'Lock exact face, eyes, hair, and skin tone identically.')
    .replace(/\bKeep this exact character's height, body build, posture, full outfit, footwear, and proportions 100% consistent\./gi, 'Keep exact body proportions and full outfit consistent.')
    .replace(/\barranged cleanly side-by-side horizontally\b/gi, 'side-by-side horizontally')
    .replace(/\bphotorealistic film character\b/gi, 'photorealistic character')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (countWords(tightened) <= maxWords) {
    return { result: tightened, trimmed: true };
  }

  // Paragraph-aware proportional trimming: NEVER drop Character DNA or Locked Environment paragraphs!
  const paragraphs = tightened
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (paragraphs.length <= 1) {
    const words = tightened.split(/\s+/);
    const sliced = words.slice(0, maxWords).join(' ').replace(/[,;:\s]+$/, '');
    return {
      result: sliced.endsWith('.') ? sliced : `${sliced}.`,
      trimmed: true
    };
  }

  const lastPara = paragraphs[paragraphs.length - 1];
  const isLastGuard = /zero text|no text|strictly clean/i.test(lastPara);
  const guardPara = isLastGuard ? lastPara : '';
  const bodyParas = isLastGuard ? paragraphs.slice(0, -1) : paragraphs;

  const classifyPara = (p: string): 'character' | 'environment' | 'blocking' | 'style' | 'refs' | 'action' => {
    if (/^(?:CHARACTERS IN FRAME|Locked Character Visual DNA|CHARACTER DNA|Characters\b)/i.test(p)) {
      return 'character';
    }
    if (/^(?:LOCKED ENVIRONMENT|Locked Environment|Setting\b|Lighting\b)/i.test(p)) {
      return 'environment';
    }
    if (/^(?:CAMERA & BLOCKING|SPATIAL BLOCKING|Spatial Blocking|Blocking\b)/i.test(p)) {
      return 'blocking';
    }
    if (/^(?:VISUAL STYLE|Visual Style|Subject & Lighting Consistency)/i.test(p)) {
      return 'style';
    }
    if (/^(?:CONTINUITY REFERENCES|Reference Image \d+)/i.test(p)) {
      return 'refs';
    }
    return 'action';
  };

  const guardWords = countWords(guardPara);
  const allowedBodyWords = Math.max(36, maxWords - guardWords);

  // Drop optional redundant Visual Style paragraph first if we are over budget and environment/lighting already exists
  const hasEnvPara = bodyParas.some((p) => classifyPara(p) === 'environment');
  let workingParas = bodyParas.filter((p) => !(hasEnvPara && classifyPara(p) === 'style'));
  if (workingParas.reduce((sum, p) => sum + countWords(p), 0) <= allowedBodyWords) {
    const out = guardPara ? [...workingParas, guardPara] : workingParas;
    return { result: out.join('\n\n').trim(), trimmed: true };
  }

  const trimSinglePara = (para: string, targetWords: number): string => {
    if (countWords(para) <= targetWords) return para;
    // Preserve multi-line character bullet list evenly so every character keeps DNA + outfit
    const lines = para.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length >= 2 && lines.some((l) => l.startsWith('- ') || /^Reference Image \d+/i.test(l))) {
      const header = !lines[0].startsWith('- ') && !/^Reference Image \d+/i.test(lines[0]) ? lines[0] : '';
      const itemLines = header ? lines.slice(1) : lines;
      const headerWords = countWords(header);
      const perItemBudget = Math.max(12, Math.floor((targetWords - headerWords) / Math.max(1, itemLines.length)));
      const trimmedItems = itemLines.map((line) => {
        if (countWords(line) <= perItemBudget) return line;
        const w = line.split(/\s+/).slice(0, perItemBudget).join(' ').replace(/[,;:\s]+$/, '');
        return w.endsWith('.') ? w : `${w}.`;
      });
      return header ? `${header}\n${trimmedItems.join('\n')}` : trimmedItems.join('\n');
    }
    const w = para.split(/\s+/).slice(0, targetWords).join(' ').replace(/[,;:\s]+$/, '');
    return w.endsWith('.') ? w : `${w}.`;
  };

  // Proportional allocation guaranteeing minimum share for character & environment paragraphs
  const totalCurrentWords = workingParas.reduce((sum, p) => sum + countWords(p), 0);
  const scale = allowedBodyWords / Math.max(1, totalCurrentWords);

  const resultParas = workingParas.map((para) => {
    const kind = classifyPara(para);
    const cur = countWords(para);
    const minShare =
      kind === 'character'
        ? Math.min(cur, 38)
        : kind === 'environment'
          ? Math.min(cur, 26)
          : kind === 'action'
            ? Math.min(cur, 24)
            : Math.min(cur, 14);
    const target = Math.max(minShare, Math.floor(cur * scale));
    return trimSinglePara(para, target);
  });

  // Final gentle trim on the longest non-guard paragraph if still slightly over budget
  let finalWords = resultParas.reduce((sum, p) => sum + countWords(p), 0);
  let safetyLoop = 0;
  while (finalWords > allowedBodyWords && safetyLoop < 6) {
    safetyLoop += 1;
    let longestIdx = 0;
    for (let i = 1; i < resultParas.length; i += 1) {
      if (countWords(resultParas[i]) > countWords(resultParas[longestIdx])) {
        longestIdx = i;
      }
    }
    const excess = finalWords - allowedBodyWords;
    const curLen = countWords(resultParas[longestIdx]);
    const nextTarget = Math.max(14, curLen - excess);
    if (nextTarget >= curLen) break;
    resultParas[longestIdx] = trimSinglePara(resultParas[longestIdx], nextTarget);
    finalWords = resultParas.reduce((sum, p) => sum + countWords(p), 0);
  }

  if (guardPara) {
    resultParas.push(guardPara);
  }

  return {
    result: resultParas.join('\n\n').trim(),
    trimmed: true
  };
}

/**
 * Bộ Tự Sửa Lỗi 1 Chạm (6 bước tất định):
 * 1. Làm sạch tiếng Việt & chuẩn hóa spatial blocking sang tiếng Anh
 * 2. Xóa cụm trigger "text overlay" & gom gọn quy tắc cấm chữ trùng lặp
 * 3. Khử mệnh đề trùng lặp & giải mâu thuẫn góc máy
 * 4. Bù chi tiết thiếu (nhân vật, trang phục, bối cảnh, ánh sáng, góc máy, trục 180°)
 * 5. Tối ưu độ dài & định dạng theo đích (Gemini / AI Horde ≤560 ký tự / Standard / Midjourney --no)
 * 6. Tái kiểm định để trả về báo cáo điểm Trước → Sau minh bạch
 */
export function autoFixImagePrompt(
  rawPrompt: string,
  context: PromptAuditContext
): PromptAutoFixResult {
  const originalPrompt = String(rawPrompt || '').trim();
  const reportBefore = auditImagePrompt(originalPrompt, context);
  const changesSummaryVi: string[] = [];
  const budget = PROMPT_TARGET_BUDGETS[context.target];
  const aspectRatio = context.aspectRatio || '9:16';

  const { positiveBody, noClause } = splitMidjourneyPrompt(originalPrompt);
  let working = context.target === 'external_midjourney' ? positiveBody : originalPrompt;

  // Step 1: Remove Vietnamese leakage
  const vnBefore = extractVietnameseSegments(working).length;
  if (vnBefore > 0) {
    working = stripVietnameseFromEnglishPrompt(working, context.characters);
    changesSummaryVi.push(`Đã loại ${vnBefore} từ/cụm tiếng Việt rò rỉ khỏi prompt tiếng Anh`);
  }

  // Step 2: Strip positive text-overlay triggers and redundant zero-text guards
  const hadTextTrigger = POSITIVE_TEXT_TRIGGER_REGEX.test(working);
  const guardsBefore = countZeroTextGuards(originalPrompt);
  working = stripRedundantNoTextClauses(working);
  if (hadTextTrigger) {
    changesSummaryVi.push('Đã xóa từ khóa kích hoạt vẽ khung chữ ("text overlay")');
  }
  if (guardsBefore >= 2) {
    changesSummaryVi.push(`Đã gộp ${guardsBefore} câu cấm chữ trùng lặp thành 1 quy tắc gọn`);
  }

  // Step 3: Deduplicate repeated clauses & resolve camera conflict
  const dedup = deduplicateSentences(working);
  working = dedup.result;
  if (dedup.removedCount > 0) {
    changesSummaryVi.push(`Đã lọc bỏ ${dedup.removedCount} câu/mệnh đề trùng lặp ý`);
  }

  const conflictBefore = detectCameraAngleConflict(working, context.kind);
  if (conflictBefore && context.cameraAngle) {
    working = stripConflictingCameraPhrases(working, context.cameraAngle);
    changesSummaryVi.push('Đã giải quyết mâu thuẫn góc máy theo cấu hình khung hình');
  }

  // Step 4: Backfill missing character, setting, lighting, camera, and 180° blocking details
  const chars = context.characters || [];
  const addedBackfills: string[] = [];

  if (context.kind === 'portrait' || context.kind === 'body') {
    const ch = chars[0];
    if (ch) {
      const spec = resolveConcreteCharacterVisualSpec(ch);
      if (!APPEARANCE_CUE_REGEX.test(working)) {
        working = `${working ? `${working}\n\n` : ''}Subject (${ch.code}): ${spec.visualDnaEn}.`;
        addedBackfills.push('ngoại hình nhân vật');
      }
      if (spec.defaultOutfitEn && !OUTFIT_CUE_REGEX.test(working)) {
        working = `${working}\n\nOutfit: ${spec.defaultOutfitEn}.`;
        addedBackfills.push('trang phục');
      }
    }
    if (context.kind === 'portrait' && !/\b(close-?up|head-?and-?shoulders|portrait)\b/i.test(working)) {
      working = `Photorealistic 3-angle head-and-shoulders close-up portrait sheet (front, 3/4, side profile) on 85mm lens.\n\n${working}`;
      addedBackfills.push('khuôn hình chân dung');
    }
    if (context.kind === 'body' && !/\b(full-?body|head-?to-?toe)\b/i.test(working)) {
      working = `Photorealistic 3-angle full-body head-to-toe turnaround sheet (front, 3/4, side standing views with shoes visible).\n\n${working}`;
      addedBackfills.push('khuôn hình toàn thân');
    }
    if (!LIGHTING_CUE_REGEX.test(working)) {
      working = `${working}\n\nStudio Lighting: Neutral light-gray seamless backdrop, even softbox studio lighting.`;
      addedBackfills.push('ánh sáng studio');
    }
  } else {
    // Shot or cover backfills
    if (!CAMERA_CUE_REGEX.test(working)) {
      if (context.cameraAngle) {
        const preset = CAMERA_ANGLE_PRESETS[normalizeCameraAngleId(context.cameraAngle)];
        working = `${preset.promptHintEn}.\n\n${working}`.trim();
      } else if (context.kind === 'cover') {
        working = `Medium portrait editorial shot framing the subject cleanly at eye level on a 50mm lens.\n\n${working}`.trim();
      } else {
        working = `Cinematic medium shot framing the subject and surrounding action clearly.\n\n${working}`.trim();
      }
      addedBackfills.push('góc máy');
    }

    // Always ensure EVERY matched character has concrete Visual DNA + outfit + props (not fooled by bare "woman/shirt")
    const missingConcreteChars = chars.filter((ch) => !promptHasConcreteCharacterInfo(working, ch));
    if (
      chars.length > 0 &&
      (missingConcreteChars.length > 0 ||
        !APPEARANCE_CUE_REGEX.test(working) ||
        !OUTFIT_CUE_REGEX.test(working))
    ) {
      const charsToInject = missingConcreteChars.length > 0 ? missingConcreteChars : chars;
      const charLines = charsToInject.slice(0, 3).map((ch) => {
        const spec = resolveConcreteCharacterVisualSpec(ch);
        const parts = [spec.visualDnaEn];
        if (spec.defaultOutfitEn) parts.push(`wearing ${spec.defaultOutfitEn}`);
        if (spec.signaturePropsEn) parts.push(`props: ${spec.signaturePropsEn}`);
        return `- ${ch.code}: ${parts.join(', ')}.`;
      });
      working = `${working}\n\nCHARACTERS IN FRAME (LOCKED IDENTITY & OUTFIT):\n${charLines.join('\n')}`.trim();
      addedBackfills.push('mô tả nhân vật & trang phục');
    }

    // Always ensure Locked Environment + Lighting DNA is embedded (not fooled by bare "room" or "cinematic lighting")
    const concreteLoc = context.matchedLocation
      ? resolveConcreteLocationSpec(context.matchedLocation, context.visualStyleGuide)
      : null;
    const needsLockedLocation = Boolean(
      context.matchedLocation &&
        !promptHasConcreteLocationInfo(working, context.matchedLocation, context.visualStyleGuide)
    );

    const trimDot = (s: string) => s.trim().replace(/\.+$/, '').trim();
    if (needsLockedLocation && context.matchedLocation && concreteLoc) {
      const locParts = [trimDot(concreteLoc.settingDnaEn)];
      if (concreteLoc.lightingTimeEn) locParts.push(`Lighting & Time: ${trimDot(concreteLoc.lightingTimeEn)}`);
      if (concreteLoc.keyPropsEn) locParts.push(`Key Props: ${trimDot(concreteLoc.keyPropsEn)}`);
      if (concreteLoc.colorPaletteEn) locParts.push(`Palette: ${trimDot(concreteLoc.colorPaletteEn)}`);
      working = `${working}\n\nLOCKED ENVIRONMENT (${context.matchedLocation.id}):\n${locParts.filter(Boolean).join('. ')}.`.trim();
      addedBackfills.push(`bối cảnh ${context.matchedLocation.id} & ánh sáng`);
    } else {
      if (!SETTING_CUE_REGEX.test(working)) {
        const settingText =
          concreteLoc?.settingDnaEn ||
          'Realistic contemporary Vietnamese indoor home setting with natural everyday props';
        working = `${working}\n\nLOCKED ENVIRONMENT:\n${trimDot(stripVietnameseFromEnglishPrompt(settingText))}.`.trim();
        addedBackfills.push('bối cảnh');
      }

      if (!LIGHTING_CUE_REGEX.test(working)) {
        const lightingText =
          concreteLoc?.lightingTimeEn ||
          (context.visualStyleGuide ? stripVietnameseFromEnglishPrompt(context.visualStyleGuide) : '') ||
          'Soft natural directional daylight with balanced shadows and realistic skin tones';
        working = `${working}\n\nLighting: ${trimDot(stripVietnameseFromEnglishPrompt(lightingText))}.`.trim();
        addedBackfills.push('ánh sáng');
      }
    }

    const needsBlocking = chars.length >= 2 || Boolean(context.isChildShot);
    if (needsBlocking && !BLOCKING_CUE_REGEX.test(working)) {
      const blockingEn =
        translateCommonVietnameseBlocking(context.spatialBlocking) ||
        (chars.length >= 2
          ? `${chars[0].code} positioned on frame left looking right toward ${chars[1].code} positioned on frame right, preserving 180-degree continuity`
          : 'Consistent 180-degree eyeline and screen-left/right subject placement matching anchor shot');
      working = `${working}\n\nBlocking: ${trimDot(blockingEn)}.`.trim();
      addedBackfills.push('trục 180°');
    }
  }

  if (addedBackfills.length > 0) {
    changesSummaryVi.push(`Đã bổ sung chi tiết còn thiếu: ${addedBackfills.join(', ')}`);
  }

  // Step 5: Target-aware formatting & length optimization
  let fixedPrompt = working;
  const wordsBeforeTrim = countWords(working);

  if (context.target === 'in_app_horde') {
    fixedPrompt = compactPromptForAiHorde(working, budget.maxChars ?? 560, context);
    if (originalPrompt.length > (budget.maxChars ?? 560)) {
      changesSummaryVi.push(
        `Đã nén gọn theo thứ tự ưu tiên từ ${originalPrompt.length} → ${fixedPrompt.length} ký tự (vừa chuẩn AI Horde ≤ 560)`
      );
    }
  } else if (context.target === 'external_midjourney') {
    // Preserve paragraph structure during budget trimming so Characters AND Setting BOTH survive before flattening
    const trimmedStructured = trimPromptToWordBudget(working, budget.maxWords);
    const flatBody = trimmedStructured.result
      .replace(/\b(?:SCENE & ACTION|CHARACTERS IN FRAME|LOCKED ENVIRONMENT|CAMERA & BLOCKING|VISUAL STYLE & LIGHTING)\b[^:\n]*:\s*/gi, '')
      .replace(/\n+/g, '. ')
      .replace(/\s*\.\s*\./g, '.')
      .replace(/\s{2,}/g, ' ')
      .trim();
    const cleanBody = flatBody.replace(/\s+/g, ' ').replace(/[.,;\s]+$/, '').trim();
    if (trimmedStructured.trimmed) {
      changesSummaryVi.push(
        `Đã rút gọn thân prompt Midjourney (${wordsBeforeTrim} → ${countWords(cleanBody)} từ)`
      );
    }
    const extraNegList = chars
      .map((c) => stripVietnameseFromEnglishPrompt(c.negativeTraitsEn || ''))
      .filter(Boolean);
    const baseNoItems = [
      'text',
      'typography',
      'letters',
      'captions',
      'subtitles',
      'watermark',
      'logo',
      'UI overlay'
    ];
    if (context.kind === 'portrait') baseNoItems.push('full body', 'labels', 'arrows');
    if (context.kind === 'body') baseNoItems.push('cropped feet', 'labels', 'arrows');
    if (noClause) {
      for (const tok of noClause.split(',').map((s) => s.trim()).filter(Boolean)) {
        if (!hasVietnameseText(tok) && !baseNoItems.some((b) => b.toLowerCase() === tok.toLowerCase())) {
          baseNoItems.push(tok);
        }
      }
    }
    for (const extra of extraNegList) {
      if (!baseNoItems.some((b) => b.toLowerCase() === extra.toLowerCase())) {
        baseNoItems.push(extra);
      }
    }
    const targetAr = context.kind === 'portrait' || context.kind === 'body' ? '16:9' : aspectRatio;
    fixedPrompt = `${cleanBody} --ar ${targetAr} --style raw --no ${baseNoItems.join(', ')}`;
    if (!originalPrompt.includes('--no') || /\bno text\b/i.test(positiveBody)) {
      changesSummaryVi.push('Đã chuẩn hóa cú pháp Midjourney (--ar --style raw --no sạch)');
    }
  } else {
    // in_app_gemini or external_standard
    const guardLine =
      context.target === 'in_app_gemini'
        ? CLEAN_ZERO_TEXT_GUARD_COMPACT
        : `${CLEAN_ZERO_TEXT_GUARD_COMPACT} Aspect ratio ${
            context.kind === 'portrait' || context.kind === 'body' ? '16:9' : aspectRatio
          }.`;

    const bodyWithGuard = `${working.trim()}\n\n${guardLine}`;
    const trimmedRes = trimPromptToWordBudget(bodyWithGuard, budget.maxWords);
    fixedPrompt = trimmedRes.result;
    if (trimmedRes.trimmed) {
      changesSummaryVi.push(
        `Đã tối ưu độ dài tránh loãng ý (${wordsBeforeTrim} → ${countWords(fixedPrompt)} từ)`
      );
    }
    if (guardsBefore === 0) {
      changesSummaryVi.push('Đã gắn 1 quy tắc cấm vẽ chữ gọn ở cuối prompt');
    }
  }

  // Final safety pass: guarantee zero Vietnamese characters remain
  if (hasVietnameseText(fixedPrompt)) {
    fixedPrompt = stripVietnameseFromEnglishPrompt(fixedPrompt, context.characters);
  }

  const reportAfter = auditImagePrompt(fixedPrompt, context);
  const changed = fixedPrompt.trim() !== originalPrompt.trim();

  if (changed && changesSummaryVi.length === 0) {
    changesSummaryVi.push('Đã chuẩn hóa cấu trúc và làm gọn câu lệnh render ảnh');
  }

  return {
    originalPrompt,
    fixedPrompt,
    changesSummaryVi,
    reportBefore,
    reportAfter,
    scoreDelta: reportAfter.totalScore - reportBefore.totalScore,
    changed
  };
}

export interface BatchPromptAuditSummary {
  totalCount: number;
  averageScore: number;
  passCount: number;
  warnCount: number;
  failCount: number;
  totalIssues: number;
  criticalIssueCount: number;
  autoFixableFramesCount: number;
}

export function summarizeBatchPromptAudit(reports: PromptAuditReport[]): BatchPromptAuditSummary {
  if (reports.length === 0) {
    return {
      totalCount: 0,
      averageScore: 0,
      passCount: 0,
      warnCount: 0,
      failCount: 0,
      totalIssues: 0,
      criticalIssueCount: 0,
      autoFixableFramesCount: 0
    };
  }
  let sum = 0;
  let passCount = 0;
  let warnCount = 0;
  let failCount = 0;
  let totalIssues = 0;
  let criticalIssueCount = 0;
  let autoFixableFramesCount = 0;

  for (const r of reports) {
    sum += r.totalScore;
    if (r.grade === 'pass') passCount += 1;
    else if (r.grade === 'warn') warnCount += 1;
    else failCount += 1;
    totalIssues += r.issues.length;
    criticalIssueCount += r.issues.filter((i) => i.severity === 'critical').length;
    if (r.autoFixableCount > 0 && r.totalScore < 95) {
      autoFixableFramesCount += 1;
    }
  }

  return {
    totalCount: reports.length,
    averageScore: Math.round(sum / reports.length),
    passCount,
    warnCount,
    failCount,
    totalIssues,
    criticalIssueCount,
    autoFixableFramesCount
  };
}
