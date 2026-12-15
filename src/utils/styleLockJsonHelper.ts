import { CONTENT_GENRE_PRESETS, normalizeContentGenreId } from '../config/contentGenres.config';
import type { ChannelStyleLock, ContentGenreId } from '../types/domain';
import { extractJsonObjectWithPriority } from './channelProfileJsonHelper';

export const STYLE_LOCK_ROUNDTRIP_KEYS = [
  'enabled',
  'styleNameVi',
  'visualStyleEn',
  'cameraLensEn',
  'lightingColorGradeEn',
  'negativeStyleEn'
] as const;

export type StyleLockRoundTripKey = (typeof STYLE_LOCK_ROUNDTRIP_KEYS)[number];

const WHITELIST_KEY_SET = new Set<string>(STYLE_LOCK_ROUNDTRIP_KEYS);

export const STYLE_LOCK_FIELD_LIMITS = {
  styleNameVi: 160,
  visualStyleEn: 1000,
  cameraLensEn: 600,
  lightingColorGradeEn: 600,
  negativeStyleEn: 800
} as const;

export interface StyleLockImportPatch {
  enabled?: boolean;
  styleNameVi?: string;
  visualStyleEn?: string;
  cameraLensEn?: string;
  lightingColorGradeEn?: string;
  negativeStyleEn?: string;
}

export interface StyleLockAiContext {
  name?: string;
  platform?: string;
  niche?: string;
  contentGenre?: ContentGenreId;
  contentGenreNotes?: string;
  tone?: string;
}

export interface StyleLockParseResult {
  ok: boolean;
  patch: StyleLockImportPatch;
  updatedKeys: StyleLockRoundTripKey[];
  ignoredUnknownKeys: string[];
  normalizedNotes: string[];
  errorVi: string | null;
}

export interface StyleLockDiffItem {
  field: StyleLockRoundTripKey;
  labelVi: string;
  before: string;
  after: string;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function dedupeTrimmedLines(items: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of items) {
    const cleaned = raw.replace(/^\s*[-*•]\s+/, '').trim();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    result.push(cleaned);
  }
  return result;
}

function capLength(
  value: string,
  maxLength: number,
  fieldName: string,
  normalizedNotes: string[]
): string {
  if (value.length > maxLength) {
    normalizedNotes.push(`${fieldName}: vượt ${maxLength} ký tự → đã tự rút gọn.`);
    return value.slice(0, maxLength).trim();
  }
  return value;
}

/**
 * Chuẩn hóa trường prompt tiếng Anh của StyleLock (`visualStyleEn`, `cameraLensEn`,
 * `lightingColorGradeEn`, `negativeStyleEn`).
 * - Chuỗi 1 dòng: giữ nguyên hoàn toàn mọi dấu phẩy `,` (chỉ trim).
 * - Chuỗi nhiều dòng (`\n`): CHỈ tách theo `\n`, strip `- `, `* `, `• `, tuyệt đối KHÔNG tách theo `,`,
 *   rồi ghép thành chuỗi 1 dòng cách nhau bằng `, `.
 * - Mảng `string[]`: lọc chuỗi hợp lệ, khử trùng lặp, ghép bằng `, ` kèm ghi chú.
 * - Với trường cốt lõi (`allowEmpty = false`, như `visualStyleEn`): bỏ qua khi rỗng / `null` / `[]`.
 * - Với trường tùy chọn (`allowEmpty = true`): cho phép `""`, `null`, `[]` để xóa sạch về `""`.
 */
function normalizePromptField(params: {
  raw: unknown;
  fieldName: 'visualStyleEn' | 'cameraLensEn' | 'lightingColorGradeEn' | 'negativeStyleEn';
  maxLength: number;
  allowEmpty: boolean;
  normalizedNotes: string[];
}): { valid: true; value: string } | { valid: false } {
  const { raw, fieldName, maxLength, allowEmpty, normalizedNotes } = params;

  if (raw === null) {
    if (allowEmpty) {
      return { valid: true, value: '' };
    }
    normalizedNotes.push(`${fieldName}: giá trị null → bỏ qua để bảo vệ trường cốt lõi.`);
    return { valid: false };
  }

  if (typeof raw === 'string') {
    const hasNewline = /\r?\n/.test(raw);
    if (!hasNewline) {
      const trimmed = raw.trim();
      if (!trimmed) {
        if (allowEmpty) {
          return { valid: true, value: '' };
        }
        normalizedNotes.push(`${fieldName}: chuỗi trống → bỏ qua để bảo vệ trường cốt lõi.`);
        return { valid: false };
      }
      return {
        valid: true,
        value: capLength(trimmed, maxLength, fieldName, normalizedNotes)
      };
    }

    const rawLines = raw.split(/\r?\n/);
    const hadBullets = rawLines.some((line) => /^\s*[-*•]\s+/.test(line));
    const cleanedLines = dedupeTrimmedLines(rawLines);
    if (cleanedLines.length === 0) {
      if (allowEmpty) {
        return { valid: true, value: '' };
      }
      normalizedNotes.push(`${fieldName}: chuỗi chỉ chứa khoảng trắng → bỏ qua để bảo vệ trường cốt lõi.`);
      return { valid: false };
    }

    const joined = cleanedLines.join(', ');
    if (cleanedLines.length > 1 || hadBullets) {
      normalizedNotes.push(
        `${fieldName}: đã gộp ${cleanedLines.length} dòng mô tả (giữ nguyên dấu phẩy trong từng mệnh đề).`
      );
    }
    return {
      valid: true,
      value: capLength(joined, maxLength, fieldName, normalizedNotes)
    };
  }

  if (Array.isArray(raw)) {
    const stringItems: string[] = [];
    let droppedNonStrings = 0;
    for (const item of raw) {
      if (typeof item === 'string') {
        stringItems.push(item);
      } else if (typeof item === 'number' && Number.isFinite(item)) {
        stringItems.push(String(item));
      } else {
        droppedNonStrings += 1;
      }
    }
    const cleaned = dedupeTrimmedLines(stringItems);
    if (cleaned.length === 0) {
      if (allowEmpty) {
        if (droppedNonStrings > 0) {
          normalizedNotes.push(
            `${fieldName}: mảng không có chuỗi hợp lệ (đã bỏ ${droppedNonStrings} phần tử) → đặt về trống.`
          );
        } else {
          normalizedNotes.push(`${fieldName}: mảng rỗng → đặt về trống.`);
        }
        return { valid: true, value: '' };
      }
      normalizedNotes.push(
        `${fieldName}: mảng rỗng hoặc không có chuỗi hợp lệ → bỏ qua để bảo vệ trường cốt lõi.`
      );
      return { valid: false };
    }

    const joined = cleaned.join(', ');
    const droppedSuffix =
      droppedNonStrings > 0 ? ` (đã bỏ ${droppedNonStrings} phần tử không phải chuỗi)` : '';
    normalizedNotes.push(
      `${fieldName}: đã gộp mảng ${cleaned.length} mục thành chuỗi chuẩn${droppedSuffix}.`
    );
    return {
      valid: true,
      value: capLength(joined, maxLength, fieldName, normalizedNotes)
    };
  }

  normalizedNotes.push(`${fieldName}: bỏ qua vì không phải chuỗi (string) hoặc mảng chuỗi.`);
  return { valid: false };
}

/**
 * Xuất sạch đúng 6 trường whitelist của ChannelStyleLock thành JSON đẹp 2 spaces.
 * Tuyệt đối không xuất các trường Ảnh Neo / Drive (`styleAnchor*`) hay `updatedAt`.
 */
export function exportStyleLockToJson(styleLock: Partial<ChannelStyleLock> | null | undefined): string {
  const safe = styleLock || {};
  const payload = {
    enabled: Boolean(safe.enabled),
    styleNameVi: String(safe.styleNameVi || '').trim().slice(0, STYLE_LOCK_FIELD_LIMITS.styleNameVi),
    visualStyleEn: String(safe.visualStyleEn || '')
      .trim()
      .slice(0, STYLE_LOCK_FIELD_LIMITS.visualStyleEn),
    cameraLensEn: String(safe.cameraLensEn || '')
      .trim()
      .slice(0, STYLE_LOCK_FIELD_LIMITS.cameraLensEn),
    lightingColorGradeEn: String(safe.lightingColorGradeEn || '')
      .trim()
      .slice(0, STYLE_LOCK_FIELD_LIMITS.lightingColorGradeEn),
    negativeStyleEn: String(safe.negativeStyleEn || '')
      .trim()
      .slice(0, STYLE_LOCK_FIELD_LIMITS.negativeStyleEn)
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Sinh prompt ngắn gọn kèm ngữ cảnh đọc-only của kênh và JSON Khóa Phong cách hiện tại
 * để người dùng dán sang ChatGPT / Claude / Gemini ngoài tinh chỉnh gu hình ảnh.
 */
export function buildStyleLockAiEditPrompt(
  styleLock: Partial<ChannelStyleLock> | null | undefined,
  channelContext?: StyleLockAiContext
): string {
  const channelName = String(channelContext?.name || '').trim() || '(Chưa đặt tên)';
  const platformName = String(channelContext?.platform || '').trim() || '(Chưa xác định)';
  const nicheText = String(channelContext?.niche || '').trim() || '(Chưa khai báo)';
  const normalizedGenre = normalizeContentGenreId(channelContext?.contentGenre) || 'auto_from_profile';
  const genreLabel = `${CONTENT_GENRE_PRESETS[normalizedGenre].shortLabelVi} (${normalizedGenre})`;
  const toneText = String(channelContext?.tone || '').trim() || '(Chưa khai báo)';
  const rawGenreNotes = String(channelContext?.contentGenreNotes || '')
    .replace(/\s+/g, ' ')
    .trim();
  const genreNotesText =
    rawGenreNotes.length > 250 ? `${rawGenreNotes.slice(0, 249).trim()}…` : rawGenreNotes;
  const currentJson = exportStyleLockToJson(styleLock);

  const contextLines = [
    `- Tên kênh: ${channelName}`,
    `- Nền tảng: ${platformName}`,
    `- Ngách nội dung: ${nicheText}`,
    `- Thể loại video mặc định: ${genreLabel}`,
    ...(genreNotesText ? [`- Quy tắc riêng của kênh: ${genreNotesText}`] : []),
    `- Giọng điệu kênh: ${toneText}`
  ];

  return [
    'Bạn là Giám đốc Hình ảnh (DOP / Art Director). Hãy tinh chỉnh JSON cấu hình Khóa Phong cách & Tông màu toàn tập (Master Style & Color Lock) bên dưới theo yêu cầu ở cuối tin nhắn.',
    '',
    'Ngữ cảnh kênh (chỉ để tham khảo gu hình ảnh, KHÔNG đưa vào JSON trả về):',
    ...contextLines,
    '',
    'QUY TẮC BẮT BUỘC:',
    '1. Giữ nguyên 100% tên 6 key hợp lệ như JSON mẫu: enabled, styleNameVi, visualStyleEn, cameraLensEn, lightingColorGradeEn, negativeStyleEn.',
    '2. TUYỆT ĐỐI KHÔNG thêm key lạ, KHÔNG trả về trường ảnh/Drive/hệ thống (styleAnchorLocalKey, styleAnchorDriveFileId, styleAnchorDriveUrl, styleAnchorMimeType, styleAnchorLabel, updatedAt, id, ownerId).',
    '3. Có thể trả về đủ 6 trường hoặc chỉ các trường cần sửa — các trường lược bỏ và Ảnh Neo Phong cách hiện tại sẽ tự động bảo toàn khi nhập lại app.',
    '4. Ràng buộc định dạng:',
    '   - enabled: boolean (true hoặc false)',
    `   - styleNameVi: Tiếng Việt ngắn gọn, tối đa ${STYLE_LOCK_FIELD_LIMITS.styleNameVi} ký tự`,
    `   - visualStyleEn (≤${STYLE_LOCK_FIELD_LIMITS.visualStyleEn} ký tự), cameraLensEn (≤${STYLE_LOCK_FIELD_LIMITS.cameraLensEn} ký tự), lightingColorGradeEn (≤${STYLE_LOCK_FIELD_LIMITS.lightingColorGradeEn} ký tự), negativeStyleEn (≤${STYLE_LOCK_FIELD_LIMITS.negativeStyleEn} ký tự): mô tả tiếng Anh sắc nét, phân tách cụm từ bằng dấu phẩy để dùng trực tiếp cho Gemini Image / Midjourney / Google Flow.`,
    '5. An toàn cú pháp JSON: mọi trích dẫn nằm trong giá trị chuỗi JSON phải dùng nháy đơn `\'...\'` hoặc escape `\\"`; TUYỆT ĐỐI không để dấu ngoặc kép `"` trần gây lỗi `JSON.parse`.',
    '6. Chỉ trả về DUY NHẤT 1 khối mã ```json ... ``` hợp lệ, không kèm giải thích thừa.',
    '7. Nếu dòng cuối vẫn để nguyên `[NHẬP YÊU CẦU TẠI ĐÂY]` (tôi chưa điền yêu cầu cụ thể), hãy rà nhanh 3–4 điểm cần tối ưu và hỏi lại ngắn gọn trước khi xuất JSON.',
    '',
    'Cấu hình Khóa Phong cách hiện tại:',
    '```json',
    currentJson,
    '```',
    '',
    'Yêu cầu chỉnh sửa của tôi: [NHẬP YÊU CẦU TẠI ĐÂY]'
  ].join('\n');
}

/**
 * Parse, lọc whitelist chặt và chuẩn hóa JSON Import cho ChannelStyleLock.
 * - Dùng chung chiến lược bóc tách ưu tiên code fence (`extractJsonObjectWithPriority`).
 * - Hỗ trợ 3 hình thái: phẳng `{ ... }`, bọc 1 tầng `{ styleLock: { ... } }`,
 *   và bọc 2 tầng `{ profile: { styleLock: { ... } } }`.
 * - Bảo vệ tuyệt đối mọi trường Ảnh Neo / Google Drive / hệ thống.
 */
export function parseStyleLockImportJson(rawText: string): StyleLockParseResult {
  const extracted = extractJsonObjectWithPriority(rawText);
  if (!extracted.ok) {
    return {
      ok: false,
      patch: {},
      updatedKeys: [],
      ignoredUnknownKeys: [],
      normalizedNotes: [],
      errorVi: extracted.errorVi
    };
  }

  const rootObj = extracted.value;
  const ignoredUnknownKeys: string[] = [];
  const normalizedNotes: string[] = [];
  const addIgnoredKey = (key: string) => {
    if (!ignoredUnknownKeys.includes(key)) {
      ignoredUnknownKeys.push(key);
    }
  };

  // Unwrap linh hoạt: { profile: { styleLock: { ... } } } -> { styleLock: { ... } } -> phẳng { ... }
  let sourceObj: Record<string, unknown> = rootObj;
  if (isPlainObject(rootObj.styleLock)) {
    sourceObj = rootObj.styleLock;
    for (const outerKey of Object.keys(rootObj)) {
      if (outerKey !== 'styleLock') {
        addIgnoredKey(outerKey);
      }
    }
  } else if (isPlainObject(rootObj.profile) && isPlainObject(rootObj.profile.styleLock)) {
    sourceObj = rootObj.profile.styleLock;
    for (const outerKey of Object.keys(rootObj)) {
      if (outerKey !== 'profile') {
        addIgnoredKey(outerKey);
      }
    }
    for (const profileKey of Object.keys(rootObj.profile)) {
      if (profileKey !== 'styleLock') {
        addIgnoredKey(`profile.${profileKey}`);
      }
    }
  }

  // 1. Thu thập mọi key ngoài whitelist (bao gồm toàn bộ styleAnchor*, updatedAt, id, ownerId, base64...)
  for (const key of Object.keys(sourceObj)) {
    if (!WHITELIST_KEY_SET.has(key)) {
      addIgnoredKey(key);
    }
  }

  const patch: StyleLockImportPatch = {};
  const updatedKeySet = new Set<StyleLockRoundTripKey>();

  // 2. enabled (boolean hoặc chuỗi "true"/"false")
  if ('enabled' in sourceObj && sourceObj.enabled !== undefined) {
    const rawEnabled = sourceObj.enabled;
    if (typeof rawEnabled === 'boolean') {
      patch.enabled = rawEnabled;
      updatedKeySet.add('enabled');
    } else if (typeof rawEnabled === 'string') {
      const lower = rawEnabled.trim().toLowerCase();
      if (lower === 'true' || lower === 'false') {
        patch.enabled = lower === 'true';
        updatedKeySet.add('enabled');
        normalizedNotes.push(`enabled: chuyển chuỗi "${rawEnabled}" thành ${patch.enabled}.`);
      } else {
        normalizedNotes.push('enabled: bỏ qua vì không phải boolean (true/false).');
      }
    } else {
      normalizedNotes.push('enabled: bỏ qua vì không phải boolean (true/false).');
    }
  }

  // 3. styleNameVi (bắt buộc không rỗng, tối đa 160 ký tự)
  if ('styleNameVi' in sourceObj && sourceObj.styleNameVi !== undefined) {
    const rawName = sourceObj.styleNameVi;
    if (rawName === null) {
      normalizedNotes.push('styleNameVi: giá trị null → bỏ qua để bảo vệ tên gói phong cách.');
    } else if (typeof rawName === 'string') {
      const trimmed = rawName.trim();
      if (!trimmed) {
        normalizedNotes.push('styleNameVi: chuỗi trống → bỏ qua để bảo vệ tên gói phong cách.');
      } else {
        patch.styleNameVi = capLength(
          trimmed,
          STYLE_LOCK_FIELD_LIMITS.styleNameVi,
          'styleNameVi',
          normalizedNotes
        );
        updatedKeySet.add('styleNameVi');
      }
    } else {
      normalizedNotes.push('styleNameVi: bỏ qua vì không phải chuỗi (string).');
    }
  }

  // 4. visualStyleEn (trường cốt lõi — không cho phép xóa rỗng bằng "", null, [])
  if ('visualStyleEn' in sourceObj && sourceObj.visualStyleEn !== undefined) {
    const normalized = normalizePromptField({
      raw: sourceObj.visualStyleEn,
      fieldName: 'visualStyleEn',
      maxLength: STYLE_LOCK_FIELD_LIMITS.visualStyleEn,
      allowEmpty: false,
      normalizedNotes
    });
    if (normalized.valid) {
      patch.visualStyleEn = normalized.value;
      updatedKeySet.add('visualStyleEn');
    }
  }

  // 5. Ba trường tùy chọn (cho phép xóa rỗng về "" khi truyền "", null, [])
  const optionalPromptFields = [
    { key: 'cameraLensEn', limit: STYLE_LOCK_FIELD_LIMITS.cameraLensEn },
    { key: 'lightingColorGradeEn', limit: STYLE_LOCK_FIELD_LIMITS.lightingColorGradeEn },
    { key: 'negativeStyleEn', limit: STYLE_LOCK_FIELD_LIMITS.negativeStyleEn }
  ] as const;

  for (const { key, limit } of optionalPromptFields) {
    if (!(key in sourceObj) || sourceObj[key] === undefined) continue;
    const normalized = normalizePromptField({
      raw: sourceObj[key],
      fieldName: key,
      maxLength: limit,
      allowEmpty: true,
      normalizedNotes
    });
    if (normalized.valid) {
      patch[key] = normalized.value;
      updatedKeySet.add(key);
    }
  }

  return {
    ok: true,
    patch,
    updatedKeys: STYLE_LOCK_ROUNDTRIP_KEYS.filter((k) => updatedKeySet.has(k)),
    ignoredUnknownKeys,
    normalizedNotes,
    errorVi: null
  };
}

/**
 * Gộp an toàn bản vá vào `currentStyleLock`:
 * - Bảo toàn 100% trường không xuất hiện trong `parsedPatch`.
 * - Bảo toàn tuyệt đối toàn bộ trường Ảnh Neo / Google Drive (`styleAnchor*`) và `updatedAt`.
 */
export function mergeStyleLockImport(
  currentStyleLock: ChannelStyleLock,
  parsedPatch: StyleLockImportPatch
): ChannelStyleLock {
  const merged: ChannelStyleLock = {
    ...currentStyleLock
  };

  if (parsedPatch.enabled !== undefined) merged.enabled = parsedPatch.enabled;
  if (parsedPatch.styleNameVi !== undefined) merged.styleNameVi = parsedPatch.styleNameVi;
  if (parsedPatch.visualStyleEn !== undefined) merged.visualStyleEn = parsedPatch.visualStyleEn;
  if (parsedPatch.cameraLensEn !== undefined) merged.cameraLensEn = parsedPatch.cameraLensEn;
  if (parsedPatch.lightingColorGradeEn !== undefined) {
    merged.lightingColorGradeEn = parsedPatch.lightingColorGradeEn;
  }
  if (parsedPatch.negativeStyleEn !== undefined) {
    merged.negativeStyleEn = parsedPatch.negativeStyleEn;
  }

  return merged;
}

function formatTextForDiff(val: string | undefined): string {
  const trimmed = String(val || '').trim();
  return trimmed ? trimmed : '(Trống)';
}

/**
 * Tạo danh sách thay đổi thực sự (`Cũ → Mới`) cho bảng xem trước trong Modal Import.
 * Coi `undefined` và `""` (hoặc chuỗi chỉ khoảng trắng) là tương đương trên 3 trường tùy chọn
 * để vòng Export → Import lại không bao giờ báo giả.
 */
export function diffStyleLockImport(
  currentStyleLock: ChannelStyleLock,
  parsedPatch: StyleLockImportPatch
): StyleLockDiffItem[] {
  const merged = mergeStyleLockImport(currentStyleLock, parsedPatch);
  const diffs: StyleLockDiffItem[] = [];

  if (Boolean(currentStyleLock.enabled) !== Boolean(merged.enabled)) {
    diffs.push({
      field: 'enabled',
      labelVi: 'Trạng thái khóa toàn tập',
      before: currentStyleLock.enabled ? 'Đang bật (true)' : 'Đang tắt (false)',
      after: merged.enabled ? 'Đang bật (true)' : 'Đang tắt (false)'
    });
  }

  const compareString = (
    field: Exclude<StyleLockRoundTripKey, 'enabled'>,
    labelVi: string,
    before?: string,
    after?: string
  ) => {
    const b = String(before || '').trim();
    const a = String(after || '').trim();
    if (b !== a) {
      diffs.push({
        field,
        labelVi,
        before: formatTextForDiff(b),
        after: formatTextForDiff(a)
      });
    }
  };

  compareString(
    'styleNameVi',
    'Tên gói phong cách kênh',
    currentStyleLock.styleNameVi,
    merged.styleNameVi
  );
  compareString(
    'visualStyleEn',
    'Phong cách hình ảnh cốt lõi (Visual Style EN)',
    currentStyleLock.visualStyleEn,
    merged.visualStyleEn
  );
  compareString(
    'cameraLensEn',
    'Ống kính & chất máy quay (Camera & Lens EN)',
    currentStyleLock.cameraLensEn,
    merged.cameraLensEn
  );
  compareString(
    'lightingColorGradeEn',
    'Ánh sáng & chỉnh màu (Lighting & Color Grade EN)',
    currentStyleLock.lightingColorGradeEn,
    merged.lightingColorGradeEn
  );
  compareString(
    'negativeStyleEn',
    'Phong cách cấm xuất hiện (Negative Style EN)',
    currentStyleLock.negativeStyleEn,
    merged.negativeStyleEn
  );

  return diffs;
}
