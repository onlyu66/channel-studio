import {
  ALL_CONTENT_GENRE_IDS,
  CONTENT_GENRE_PRESETS,
  normalizeContentGenreId
} from '../config/contentGenres.config';
import {
  ALL_VIDEO_DURATION_PRESETS,
  DEFAULT_CUSTOM_DURATION_SEC,
  MAX_CUSTOM_DURATION_SEC,
  MIN_CUSTOM_DURATION_SEC,
  VIDEO_DURATION_PRESETS,
  VideoDurationPreset,
  clampCustomDurationSec,
  normalizeVideoDurationPreset
} from '../config/durationPresets';
import type {
  ChannelProfile,
  ChannelResources,
  ContentGenreId,
  ScaleConditions
} from '../types/domain';

export const CHANNEL_PROFILE_ROUNDTRIP_KEYS = [
  'niche',
  'audience',
  'tone',
  'contentLanguage',
  'contentGenre',
  'contentGenreNotes',
  'goals90d',
  'monetization',
  'targetDurationPreset',
  'targetDurationCustomSec',
  'competitors',
  'resources',
  'scaleConditions'
] as const;

export type ChannelProfileRoundTripKey = (typeof CHANNEL_PROFILE_ROUNDTRIP_KEYS)[number];

const WHITELIST_KEY_SET = new Set<string>(CHANNEL_PROFILE_ROUNDTRIP_KEYS);
const RESOURCES_KEY_SET = new Set<string>(['hoursPerWeek', 'adBudget', 'tools', 'showFace']);
const SCALE_CONDITIONS_KEY_SET = new Set<string>([
  'minWeeks',
  'minWinningFormats',
  'maxHoursPerContent',
  'signals'
]);

const MAX_CONTENT_GENRE_NOTES_LENGTH = 600;

export interface ChannelProfileImportPatch {
  niche?: string;
  audience?: string;
  tone?: string;
  contentLanguage?: string;
  contentGenre?: ContentGenreId;
  contentGenreNotes?: string;
  goals90d?: string;
  monetization?: string;
  targetDurationPreset?: VideoDurationPreset;
  targetDurationCustomSec?: number;
  competitors?: string[];
  resources?: Partial<ChannelResources>;
  scaleConditions?: Partial<ScaleConditions>;
}

export interface ChannelProfileParseOptions {
  /** Preset thời lượng hiện tại của kênh để hỗ trợ partial patch chỉ gửi targetDurationCustomSec khi kênh đang là 'custom'. */
  currentPreset?: VideoDurationPreset;
}

export interface ChannelProfileParseResult {
  ok: boolean;
  patch: ChannelProfileImportPatch;
  updatedKeys: ChannelProfileRoundTripKey[];
  ignoredUnknownKeys: string[];
  normalizedNotes: string[];
  errorVi: string | null;
}

export interface ChannelProfileDiffItem {
  field: string;
  labelVi: string;
  before: string;
  after: string;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function cleanStringArray(items: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of items) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

/**
 * Chuẩn hóa trường mảng chuỗi (`competitors`, `scaleConditions.signals`).
 * Nếu AI ngoài trả về 1 chuỗi thay vì mảng, CHỈ tách theo `\n` và strip tiền tố gạch đầu dòng (`- `, `* `, `• `),
 * TUYỆT ĐỐI KHÔNG tách theo dấu phẩy `,` để tránh chặt đôi câu tiếng Việt.
 */
function normalizeStringListField(
  raw: unknown,
  fieldPath: string,
  normalizedNotes: string[]
): string[] | undefined {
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
    if (droppedNonStrings > 0) {
      normalizedNotes.push(`${fieldPath}: đã bỏ ${droppedNonStrings} phần tử không phải chuỗi.`);
    }
    return cleanStringArray(stringItems);
  }

  if (typeof raw === 'string') {
    const lines = raw
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*[-*•]\s+/, '').trim())
      .filter(Boolean);
    const cleaned = cleanStringArray(lines);
    normalizedNotes.push(
      `${fieldPath}: đã tách chuỗi nhiều dòng thành mảng ${cleaned.length} mục (giữ nguyên dấu phẩy trong câu).`
    );
    return cleaned;
  }

  normalizedNotes.push(`${fieldPath}: bỏ qua vì không phải mảng chuỗi hoặc chuỗi nhiều dòng.`);
  return undefined;
}

function parseFiniteNumber(raw: unknown): { value: number; fromString: boolean } | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return { value: raw, fromString: false };
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw.trim());
    if (Number.isFinite(parsed)) {
      return { value: parsed, fromString: true };
    }
  }
  return null;
}

/**
 * Xuất sạch đúng 13 trường whitelist của ChannelProfile thành JSON đẹp 2 spaces.
 * Tuyệt đối loại bỏ trường hệ thống, `styleLock`, và `enableDriveMetadataPrefix`.
 */
export function exportChannelProfileToJson(profile: ChannelProfile): string {
  const normalizedGenre: ContentGenreId =
    normalizeContentGenreId(profile.contentGenre) || 'auto_from_profile';
  const normalizedDurationPreset: VideoDurationPreset =
    normalizeVideoDurationPreset(profile.targetDurationPreset) || 'auto';

  const exportPayload: Record<string, unknown> = {
    niche: String(profile.niche || '').trim(),
    audience: String(profile.audience || '').trim(),
    tone: String(profile.tone || '').trim(),
    contentLanguage: String(profile.contentLanguage || 'Tiếng Việt').trim() || 'Tiếng Việt',
    contentGenre: normalizedGenre,
    contentGenreNotes: String(profile.contentGenreNotes || '')
      .trim()
      .slice(0, MAX_CONTENT_GENRE_NOTES_LENGTH),
    goals90d: String(profile.goals90d || '').trim(),
    monetization: String(profile.monetization || '').trim(),
    targetDurationPreset: normalizedDurationPreset
  };

  if (normalizedDurationPreset === 'custom') {
    exportPayload.targetDurationCustomSec = clampCustomDurationSec(
      profile.targetDurationCustomSec,
      DEFAULT_CUSTOM_DURATION_SEC
    );
  }

  exportPayload.competitors = cleanStringArray(
    Array.isArray(profile.competitors) ? profile.competitors.map((c) => String(c || '')) : []
  );

  exportPayload.resources = {
    hoursPerWeek: Math.max(
      1,
      Math.min(168, Math.round(Number(profile.resources?.hoursPerWeek) || 10))
    ),
    adBudget: String(profile.resources?.adBudget || '').trim(),
    tools: String(profile.resources?.tools || '').trim(),
    showFace: Boolean(profile.resources?.showFace)
  };

  exportPayload.scaleConditions = {
    minWeeks: Math.max(1, Math.round(Number(profile.scaleConditions?.minWeeks) || 8)),
    minWinningFormats: Math.max(
      1,
      Math.round(Number(profile.scaleConditions?.minWinningFormats) || 2)
    ),
    maxHoursPerContent: Math.max(
      0.5,
      Math.round((Number(profile.scaleConditions?.maxHoursPerContent) || 3) * 10) / 10
    ),
    signals: cleanStringArray(
      Array.isArray(profile.scaleConditions?.signals)
        ? profile.scaleConditions.signals.map((s) => String(s || ''))
        : []
    )
  };

  return JSON.stringify(exportPayload, null, 2);
}

/**
 * Sinh đoạn prompt gọn (~170 từ) kèm JSON hiện tại để dán thẳng sang ChatGPT / Claude / Gemini ngoài chỉnh sửa.
 */
export function buildChannelProfileAiEditPrompt(
  profile: ChannelProfile,
  channelMeta?: { name?: string; platform?: string }
): string {
  const channelName = String(channelMeta?.name || '').trim() || '(Chưa đặt tên)';
  const platformName = String(channelMeta?.platform || '').trim() || '(Chưa xác định)';
  const genreEnumList = ALL_CONTENT_GENRE_IDS.map((g) => `"${g}"`).join(' | ');
  const durationEnumList = ALL_VIDEO_DURATION_PRESETS.map((d) => `"${d}"`).join(' | ');
  const currentJson = exportChannelProfileToJson(profile);

  return [
    'Bạn là chuyên gia chiến lược nội dung. Hãy chỉnh sửa JSON Hồ sơ kênh bên dưới theo yêu cầu của tôi ở cuối tin nhắn.',
    '',
    'Bối cảnh kênh (chỉ để tham khảo, KHÔNG đưa vào JSON trả về):',
    `- Tên kênh: ${channelName}`,
    `- Nền tảng: ${platformName}`,
    '',
    'QUY TẮC BẮT BUỘC:',
    '1. Giữ nguyên 100% tên key như JSON mẫu, KHÔNG thêm key lạ, KHÔNG trả về các trường hệ thống (id, ownerId, userId, platform, createdAt, updatedAt).',
    '2. Có thể trả về đầy đủ cả object hoặc chỉ các trường cần thay đổi — các trường giữ nguyên sẽ tự bảo toàn khi nhập lại app.',
    '3. Giá trị hợp lệ cho các trường enum & giới hạn:',
    `   - contentGenre: ${genreEnumList}`,
    `   - targetDurationPreset: ${durationEnumList}`,
    `   - targetDurationCustomSec: số nguyên từ ${MIN_CUSTOM_DURATION_SEC} đến ${MAX_CUSTOM_DURATION_SEC} (chỉ điền khi targetDurationPreset = "custom")`,
    `   - contentGenreNotes: tối đa ${MAX_CONTENT_GENRE_NOTES_LENGTH} ký tự`,
    '4. Chất lượng & nhất quán dữ liệu:',
    '   - Không dùng ký tự định dạng Markdown (`**`, `#`) trong các trường văn bản thuần (`goals90d`, `contentGenreNotes`).',
    '   - Giữ nhất quán giữa `audience`, `goals90d`, `resources`, và đồng bộ chặt `targetDurationPreset` với `goals90d` (không viết mốc giây ép cứng mâu thuẫn trong `goals90d` nếu `targetDurationPreset` là `"auto"`).',
    '5. An toàn cú pháp JSON: mọi trích dẫn nằm trong giá trị chuỗi JSON phải dùng nháy đơn `\'...\'` hoặc escape `\\"`; TUYỆT ĐỐI không để dấu ngoặc kép `"` trần gây lỗi `JSON.parse`.',
    '6. Chỉ trả về DUY NHẤT 1 khối mã ```json ... ``` hợp lệ, không kèm giải thích thừa.',
    '7. Nếu dòng cuối vẫn để nguyên `[NHẬP YÊU CẦU TẠI ĐÂY]` (tôi chưa điền yêu cầu cụ thể), hãy rà nhanh 3–4 điểm cần tối ưu và hỏi lại ngắn gọn trước khi xuất JSON.',
    '',
    'Hồ sơ kênh hiện tại:',
    '```json',
    currentJson,
    '```',
    '',
    'Yêu cầu chỉnh sửa của tôi: [NHẬP YÊU CẦU TẠI ĐÂY]'
  ].join('\n');
}

/**
 * Tìm đối tượng JSON cân bằng đầu tiên (`{ ... }`) có thể `JSON.parse` thành plain object,
 * tôn trọng chuỗi trong ngoặc kép `"` và ký tự escape `\`.
 */
function extractFirstBalancedJsonObject(text: string): {
  parsed: Record<string, unknown>;
  rawCandidate: string;
} | null {
  for (let start = 0; start < text.length; start += 1) {
    if (text[start] !== '{') continue;
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          const candidate = text.slice(start, i + 1).trim();
          try {
            const parsed = JSON.parse(candidate);
            if (isPlainObject(parsed)) {
              return { parsed, rawCandidate: candidate };
            }
          } catch {
            // Tiếp tục tìm cặp ngoặc cân bằng kế tiếp (ví dụ lời dẫn có `{...}` không phải JSON hợp lệ)
          }
          break;
        }
      }
    }
  }
  return null;
}

function formatJsonSyntaxErrorVi(err: unknown, source: string): string {
  const rawMsg = err instanceof Error ? err.message : String(err);
  const posMatch = rawMsg.match(/position\s+(\d+)/i);
  if (posMatch) {
    const pos = Number.parseInt(posMatch[1], 10);
    if (Number.isFinite(pos) && pos >= 0 && pos <= source.length) {
      const prefix = source.slice(0, pos);
      const lines = prefix.split('\n');
      const lineNo = lines.length;
      const colNo = lines[lines.length - 1].length + 1;
      return `Lỗi cú pháp JSON tại dòng ${lineNo}, cột ${colNo}. Hãy kiểm tra lại dấu ngoặc kép hoặc dấu phẩy thừa.`;
    }
  }
  return `Không thể đọc JSON do lỗi cú pháp: ${rawMsg}`;
}

/**
 * Bóc tách JSON theo thứ tự ưu tiên chặt:
 * 1. Toàn bộ khối markdown code fence (```json ... ``` hoặc ``` ... ```) trước — tránh bị lời dẫn có `{...}` làm bóc nhầm.
 * 2. Parse trực tiếp chuỗi gốc nếu không có code fence.
 * 3. Fallback tìm cặp `{ ... }` cân bằng (tôn trọng string & escape) khi không có code fence hợp lệ.
 */
export function extractJsonObjectWithPriority(rawText: string):
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; errorVi: string } {
  let text = String(rawText || '').replace(/^\uFEFF/, '');
  if (typeof text.normalize === 'function') {
    text = text.normalize('NFC');
  }
  text = text.trim();

  if (!text) {
    return {
      ok: false,
      errorVi: 'Nội dung đang trống. Hãy dán phản hồi JSON từ AI hoặc tải lên tệp .json.'
    };
  }

  // Ưu tiên 1: Quét markdown code fence (```json ... ``` hoặc ``` ... ```)
  const fenceRegex = /```(?:jsonc?)?\s*([\s\S]*?)```/gi;
  const fenceBodies: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(text)) !== null) {
    const body = match[1].trim();
    if (body) fenceBodies.push(body);
  }

  if (fenceBodies.length > 0) {
    let lastFenceError: string | null = null;
    let sawNonObjectJson = false;

    for (const body of fenceBodies) {
      try {
        const parsed = JSON.parse(body);
        if (isPlainObject(parsed)) {
          return { ok: true, value: parsed };
        }
        sawNonObjectJson = true;
      } catch (err) {
        lastFenceError = formatJsonSyntaxErrorVi(err, body);
      }
    }

    if (sawNonObjectJson) {
      return {
        ok: false,
        errorVi: 'Khối JSON trong code fence phải là một đối tượng Object ({ ... }), không phải mảng hay giá trị đơn.'
      };
    }
    return {
      ok: false,
      errorVi:
        lastFenceError ||
        'Không tìm thấy đối tượng JSON hợp lệ bên trong khối ```json ... ```.'
    };
  }

  // Ưu tiên 2: Parse trực tiếp toàn bộ chuỗi nếu không có code fence
  let directError: unknown = null;
  try {
    const parsedDirect = JSON.parse(text);
    if (isPlainObject(parsedDirect)) {
      return { ok: true, value: parsedDirect };
    }
    return {
      ok: false,
      errorVi: 'JSON gốc phải là một đối tượng Object ({ ... }), không phải mảng hay giá trị đơn.'
    };
  } catch (err) {
    directError = err;
  }

  // Ưu tiên 3: Fallback tìm cặp { ... } cân bằng khi có lời dẫn quanh JSON (không có code fence)
  const balanced = extractFirstBalancedJsonObject(text);
  if (balanced) {
    return { ok: true, value: balanced.parsed };
  }

  if (text.startsWith('{') || text.startsWith('[')) {
    return { ok: false, errorVi: formatJsonSyntaxErrorVi(directError, text) };
  }

  return {
    ok: false,
    errorVi:
      'Không tìm thấy khối JSON đối tượng ({ ... }) hợp lệ trong nội dung đã dán. Hãy kiểm tra lại phản hồi từ AI.'
  };
}

/**
 * Parse, lọc whitelist chặt và chuẩn hóa JSON Import cho ChannelProfile.
 * Hỗ trợ object phẳng hoặc object bọc `{ profile: { ... } }`, tuyệt đối không ghi đè trường hệ thống.
 */
export function parseChannelProfileImportJson(
  rawText: string,
  options?: ChannelProfileParseOptions
): ChannelProfileParseResult {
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

  // Hỗ trợ cả cấu trúc phẳng { niche, ... } lẫn cấu trúc bọc { profile: { ... } }
  let sourceObj: Record<string, unknown> = rootObj;
  if (isPlainObject(rootObj.profile)) {
    sourceObj = rootObj.profile;
    for (const outerKey of Object.keys(rootObj)) {
      if (outerKey !== 'profile') {
        addIgnoredKey(outerKey);
      }
    }
  }

  const patch: ChannelProfileImportPatch = {};
  const updatedKeySet = new Set<ChannelProfileRoundTripKey>();

  // 1. Thu thập mọi key ngoài whitelist (bao gồm trường hệ thống id, ownerId, platform, styleLock...)
  for (const key of Object.keys(sourceObj)) {
    if (!WHITELIST_KEY_SET.has(key)) {
      addIgnoredKey(key);
    }
  }

  // 2. Các trường chuỗi phẳng tiêu chuẩn
  const stringKeys = [
    'niche',
    'audience',
    'tone',
    'contentLanguage',
    'goals90d',
    'monetization'
  ] as const;

  for (const key of stringKeys) {
    if (!(key in sourceObj) || sourceObj[key] === undefined) continue;
    const rawVal = sourceObj[key];
    if (typeof rawVal === 'string') {
      patch[key] = rawVal.trim();
      updatedKeySet.add(key);
    } else {
      normalizedNotes.push(`${key}: bỏ qua vì không phải chuỗi (string).`);
    }
  }

  // 3. contentGenre
  if ('contentGenre' in sourceObj && sourceObj.contentGenre !== undefined) {
    const rawGenre = sourceObj.contentGenre;
    if (rawGenre === null || rawGenre === '') {
      patch.contentGenre = 'auto_from_profile';
      updatedKeySet.add('contentGenre');
      normalizedNotes.push('contentGenre: trống/null → chuẩn hóa về "auto_from_profile".');
    } else {
      const normalized = normalizeContentGenreId(rawGenre);
      if (normalized) {
        patch.contentGenre = normalized;
        updatedKeySet.add('contentGenre');
      } else {
        normalizedNotes.push(
          `contentGenre: giá trị "${String(rawGenre)}" không nằm trong danh sách hợp lệ → bỏ qua.`
        );
      }
    }
  }

  // 4. contentGenreNotes (cắt tối đa 600 ký tự khớp migrateChannelInMemory & UI)
  if ('contentGenreNotes' in sourceObj && sourceObj.contentGenreNotes !== undefined) {
    const rawNotes = sourceObj.contentGenreNotes;
    if (rawNotes === null) {
      patch.contentGenreNotes = '';
      updatedKeySet.add('contentGenreNotes');
    } else if (typeof rawNotes === 'string') {
      const trimmed = rawNotes.trim();
      if (trimmed.length > MAX_CONTENT_GENRE_NOTES_LENGTH) {
        patch.contentGenreNotes = trimmed.slice(0, MAX_CONTENT_GENRE_NOTES_LENGTH);
        normalizedNotes.push(
          `contentGenreNotes: vượt ${MAX_CONTENT_GENRE_NOTES_LENGTH} ký tự → đã tự rút gọn.`
        );
      } else {
        patch.contentGenreNotes = trimmed;
      }
      updatedKeySet.add('contentGenreNotes');
    } else {
      normalizedNotes.push('contentGenreNotes: bỏ qua vì không phải chuỗi (string).');
    }
  }

  // 5. targetDurationPreset
  if ('targetDurationPreset' in sourceObj && sourceObj.targetDurationPreset !== undefined) {
    const rawPreset = sourceObj.targetDurationPreset;
    if (rawPreset === null || rawPreset === '') {
      patch.targetDurationPreset = 'auto';
      updatedKeySet.add('targetDurationPreset');
      normalizedNotes.push('targetDurationPreset: trống/null → chuẩn hóa về "auto".');
    } else {
      const normalizedPreset = normalizeVideoDurationPreset(rawPreset);
      if (normalizedPreset) {
        patch.targetDurationPreset = normalizedPreset;
        updatedKeySet.add('targetDurationPreset');
      } else {
        normalizedNotes.push(
          `targetDurationPreset: giá trị "${String(rawPreset)}" không hợp lệ → bỏ qua.`
        );
      }
    }
  }

  // 6. targetDurationCustomSec — xét theo preset hiệu lực (patch.targetDurationPreset ?? options?.currentPreset)
  const effectivePreset: VideoDurationPreset =
    patch.targetDurationPreset ??
    normalizeVideoDurationPreset(options?.currentPreset) ??
    'auto';

  if ('targetDurationCustomSec' in sourceObj && sourceObj.targetDurationCustomSec !== undefined) {
    const rawCustomSec = sourceObj.targetDurationCustomSec;
    if (effectivePreset === 'custom') {
      if (rawCustomSec === null || rawCustomSec === '') {
        // Bỏ qua êm; mergeChannelProfileImport sẽ giữ số cũ hoặc khởi tạo 60s nếu chưa có
      } else {
        const parsedNum = parseFiniteNumber(rawCustomSec);
        if (parsedNum) {
          const clamped = clampCustomDurationSec(parsedNum.value, DEFAULT_CUSTOM_DURATION_SEC);
          patch.targetDurationCustomSec = clamped;
          updatedKeySet.add('targetDurationCustomSec');
          if (clamped !== parsedNum.value) {
            normalizedNotes.push(
              `targetDurationCustomSec: ${parsedNum.value} → kẹp về ${clamped}s (biên ${MIN_CUSTOM_DURATION_SEC}–${MAX_CUSTOM_DURATION_SEC}s).`
            );
          } else if (parsedNum.fromString) {
            normalizedNotes.push(
              `targetDurationCustomSec: đã chuyển chuỗi "${String(rawCustomSec).trim()}" thành số ${clamped}s.`
            );
          }
        } else {
          normalizedNotes.push(
            `targetDurationCustomSec: giá trị "${String(rawCustomSec)}" không phải số hợp lệ → bỏ qua.`
          );
        }
      }
    } else {
      // Preset hiệu lực khác 'custom': null/rỗng thì bỏ qua êm không cảnh báo thừa
      if (rawCustomSec !== null && rawCustomSec !== '') {
        normalizedNotes.push(
          `targetDurationCustomSec: đã bỏ qua vì targetDurationPreset hiện là "${effectivePreset}" (không phải "custom").`
        );
      }
    }
  }

  // 7. competitors
  if ('competitors' in sourceObj && sourceObj.competitors !== undefined) {
    const normalizedCompetitors = normalizeStringListField(
      sourceObj.competitors,
      'competitors',
      normalizedNotes
    );
    if (normalizedCompetitors !== undefined) {
      patch.competitors = normalizedCompetitors;
      updatedKeySet.add('competitors');
    }
  }

  // 8. resources (nested partial merge)
  if ('resources' in sourceObj && sourceObj.resources !== undefined) {
    const rawRes = sourceObj.resources;
    if (isPlainObject(rawRes)) {
      const resPatch: Partial<ChannelResources> = {};
      for (const subKey of Object.keys(rawRes)) {
        if (!RESOURCES_KEY_SET.has(subKey)) {
          addIgnoredKey(`resources.${subKey}`);
        }
      }

      if ('hoursPerWeek' in rawRes && rawRes.hoursPerWeek !== undefined) {
        const parsedNum = parseFiniteNumber(rawRes.hoursPerWeek);
        if (parsedNum) {
          const clamped = Math.max(1, Math.min(168, Math.round(parsedNum.value)));
          resPatch.hoursPerWeek = clamped;
          if (clamped !== parsedNum.value) {
            normalizedNotes.push(
              `resources.hoursPerWeek: ${parsedNum.value} → kẹp về ${clamped} giờ/tuần (1–168).`
            );
          }
        } else {
          normalizedNotes.push('resources.hoursPerWeek: bỏ qua vì không phải số hợp lệ.');
        }
      }

      if ('adBudget' in rawRes && rawRes.adBudget !== undefined) {
        if (typeof rawRes.adBudget === 'string') {
          resPatch.adBudget = rawRes.adBudget.trim();
        } else {
          normalizedNotes.push('resources.adBudget: bỏ qua vì không phải chuỗi.');
        }
      }

      if ('tools' in rawRes && rawRes.tools !== undefined) {
        if (typeof rawRes.tools === 'string') {
          resPatch.tools = rawRes.tools.trim();
        } else {
          normalizedNotes.push('resources.tools: bỏ qua vì không phải chuỗi.');
        }
      }

      if ('showFace' in rawRes && rawRes.showFace !== undefined) {
        if (typeof rawRes.showFace === 'boolean') {
          resPatch.showFace = rawRes.showFace;
        } else if (typeof rawRes.showFace === 'string') {
          const lower = rawRes.showFace.trim().toLowerCase();
          if (lower === 'true' || lower === 'false') {
            resPatch.showFace = lower === 'true';
            normalizedNotes.push(
              `resources.showFace: chuyển chuỗi "${rawRes.showFace}" thành ${resPatch.showFace}.`
            );
          } else {
            normalizedNotes.push('resources.showFace: bỏ qua vì không phải boolean (true/false).');
          }
        } else {
          normalizedNotes.push('resources.showFace: bỏ qua vì không phải boolean (true/false).');
        }
      }

      if (Object.keys(resPatch).length > 0) {
        patch.resources = resPatch;
        updatedKeySet.add('resources');
      }
    } else {
      normalizedNotes.push('resources: bỏ qua vì không phải đối tượng (Object).');
    }
  }

  // 9. scaleConditions (nested partial merge)
  if ('scaleConditions' in sourceObj && sourceObj.scaleConditions !== undefined) {
    const rawScale = sourceObj.scaleConditions;
    if (isPlainObject(rawScale)) {
      const scalePatch: Partial<ScaleConditions> = {};
      for (const subKey of Object.keys(rawScale)) {
        if (!SCALE_CONDITIONS_KEY_SET.has(subKey)) {
          addIgnoredKey(`scaleConditions.${subKey}`);
        }
      }

      if ('minWeeks' in rawScale && rawScale.minWeeks !== undefined) {
        const parsedNum = parseFiniteNumber(rawScale.minWeeks);
        if (parsedNum) {
          const clamped = Math.max(1, Math.round(parsedNum.value));
          scalePatch.minWeeks = clamped;
          if (clamped !== parsedNum.value) {
            normalizedNotes.push(
              `scaleConditions.minWeeks: ${parsedNum.value} → chuẩn hóa thành ${clamped}.`
            );
          }
        } else {
          normalizedNotes.push('scaleConditions.minWeeks: bỏ qua vì không phải số hợp lệ.');
        }
      }

      if ('minWinningFormats' in rawScale && rawScale.minWinningFormats !== undefined) {
        const parsedNum = parseFiniteNumber(rawScale.minWinningFormats);
        if (parsedNum) {
          const clamped = Math.max(1, Math.round(parsedNum.value));
          scalePatch.minWinningFormats = clamped;
          if (clamped !== parsedNum.value) {
            normalizedNotes.push(
              `scaleConditions.minWinningFormats: ${parsedNum.value} → chuẩn hóa thành ${clamped}.`
            );
          }
        } else {
          normalizedNotes.push('scaleConditions.minWinningFormats: bỏ qua vì không phải số hợp lệ.');
        }
      }

      if ('maxHoursPerContent' in rawScale && rawScale.maxHoursPerContent !== undefined) {
        const parsedNum = parseFiniteNumber(rawScale.maxHoursPerContent);
        if (parsedNum) {
          const clamped = Math.max(0.5, Math.round(parsedNum.value * 10) / 10);
          scalePatch.maxHoursPerContent = clamped;
          if (clamped !== parsedNum.value) {
            normalizedNotes.push(
              `scaleConditions.maxHoursPerContent: ${parsedNum.value} → chuẩn hóa thành ${clamped}.`
            );
          }
        } else {
          normalizedNotes.push(
            'scaleConditions.maxHoursPerContent: bỏ qua vì không phải số hợp lệ.'
          );
        }
      }

      if ('signals' in rawScale && rawScale.signals !== undefined) {
        const normalizedSignals = normalizeStringListField(
          rawScale.signals,
          'scaleConditions.signals',
          normalizedNotes
        );
        if (normalizedSignals !== undefined) {
          scalePatch.signals = normalizedSignals;
        }
      }

      if (Object.keys(scalePatch).length > 0) {
        patch.scaleConditions = scalePatch;
        updatedKeySet.add('scaleConditions');
      }
    } else {
      normalizedNotes.push('scaleConditions: bỏ qua vì không phải đối tượng (Object).');
    }
  }

  return {
    ok: true,
    patch,
    updatedKeys: CHANNEL_PROFILE_ROUNDTRIP_KEYS.filter((k) => updatedKeySet.has(k)),
    ignoredUnknownKeys,
    normalizedNotes,
    errorVi: null
  };
}

/**
 * Gộp an toàn bản vá vào `currentProfile`:
 * - Bảo toàn 100% các trường không có mặt trong `parsedPatch` (bao gồm `styleLock` & `enableDriveMetadataPrefix`).
 * - Thực hiện nested merge cho `resources` & `scaleConditions`.
 * - Đồng bộ nhất quán `targetDurationPreset` ↔ `targetDurationCustomSec`:
 *   + Khi chuyển sang preset khác `'custom'` -> xóa sạch `targetDurationCustomSec` về `undefined`.
 *   + Khi preset đích là `'custom'` mà chưa có số giây (cả patch lẫn hồ sơ cũ) -> khởi tạo về 60s.
 */
export function mergeChannelProfileImport(
  currentProfile: ChannelProfile,
  parsedPatch: ChannelProfileImportPatch
): ChannelProfile {
  const merged: ChannelProfile = {
    ...currentProfile,
    resources: {
      ...currentProfile.resources,
      ...(parsedPatch.resources || {})
    },
    scaleConditions: {
      ...currentProfile.scaleConditions,
      ...(parsedPatch.scaleConditions || {}),
      signals:
        parsedPatch.scaleConditions?.signals !== undefined
          ? [...parsedPatch.scaleConditions.signals]
          : [...(currentProfile.scaleConditions?.signals || [])]
    },
    competitors:
      parsedPatch.competitors !== undefined
        ? [...parsedPatch.competitors]
        : [...(currentProfile.competitors || [])]
  };

  if (parsedPatch.niche !== undefined) merged.niche = parsedPatch.niche;
  if (parsedPatch.audience !== undefined) merged.audience = parsedPatch.audience;
  if (parsedPatch.tone !== undefined) merged.tone = parsedPatch.tone;
  if (parsedPatch.contentLanguage !== undefined) {
    merged.contentLanguage = parsedPatch.contentLanguage;
  }
  if (parsedPatch.contentGenre !== undefined) {
    merged.contentGenre = parsedPatch.contentGenre;
  }
  if (parsedPatch.contentGenreNotes !== undefined) {
    merged.contentGenreNotes = parsedPatch.contentGenreNotes;
  }
  if (parsedPatch.goals90d !== undefined) merged.goals90d = parsedPatch.goals90d;
  if (parsedPatch.monetization !== undefined) merged.monetization = parsedPatch.monetization;

  const currentPreset = normalizeVideoDurationPreset(currentProfile.targetDurationPreset) || 'auto';
  const nextPreset = parsedPatch.targetDurationPreset ?? currentPreset;

  if (parsedPatch.targetDurationPreset !== undefined) {
    if (parsedPatch.targetDurationPreset === 'auto') {
      delete merged.targetDurationPreset;
    } else {
      merged.targetDurationPreset = parsedPatch.targetDurationPreset;
    }
  }

  if (nextPreset === 'custom') {
    if (parsedPatch.targetDurationCustomSec !== undefined) {
      merged.targetDurationCustomSec = clampCustomDurationSec(
        parsedPatch.targetDurationCustomSec,
        DEFAULT_CUSTOM_DURATION_SEC
      );
    } else if (currentProfile.targetDurationCustomSec !== undefined) {
      merged.targetDurationCustomSec = clampCustomDurationSec(
        currentProfile.targetDurationCustomSec,
        DEFAULT_CUSTOM_DURATION_SEC
      );
    } else {
      merged.targetDurationCustomSec = DEFAULT_CUSTOM_DURATION_SEC;
    }
  } else {
    delete merged.targetDurationCustomSec;
  }

  return merged;
}

function formatTextForDiff(val: string | undefined): string {
  const trimmed = String(val || '').trim();
  return trimmed ? trimmed : '(Trống)';
}

function formatArrayForDiff(items: string[] | undefined): string {
  const cleaned = cleanStringArray(Array.isArray(items) ? items : []);
  return cleaned.length > 0 ? cleaned.join(' • ') : '(Trống)';
}

function formatGenreForDiff(genre?: ContentGenreId): string {
  const normalized = normalizeContentGenreId(genre) || 'auto_from_profile';
  const preset = CONTENT_GENRE_PRESETS[normalized];
  return `${preset.shortLabelVi} (${normalized})`;
}

function formatDurationPresetForDiff(preset?: VideoDurationPreset): string {
  const normalized = normalizeVideoDurationPreset(preset) || 'auto';
  const meta = VIDEO_DURATION_PRESETS[normalized];
  return `${meta.labelVi} (${normalized})`;
}

function arraysEqual(a: string[] | undefined, b: string[] | undefined): boolean {
  const left = cleanStringArray(Array.isArray(a) ? a : []);
  const right = cleanStringArray(Array.isArray(b) ? b : []);
  if (left.length !== right.length) return false;
  return left.every((item, idx) => item === right[idx]);
}

/**
 * Tạo danh sách thay đổi thực sự (`Cũ → Mới`) cho bảng xem trước trong Modal Import.
 * Chỉ liệt kê những trường thực sự đổi giá trị sau khi merge, tránh báo giả.
 */
export function diffChannelProfileImport(
  currentProfile: ChannelProfile,
  parsedPatch: ChannelProfileImportPatch
): ChannelProfileDiffItem[] {
  const merged = mergeChannelProfileImport(currentProfile, parsedPatch);
  const diffs: ChannelProfileDiffItem[] = [];

  const compareString = (field: string, labelVi: string, before?: string, after?: string) => {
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

  compareString('niche', 'Ngách nội dung (Niche)', currentProfile.niche, merged.niche);
  compareString('audience', 'Khán giả mục tiêu', currentProfile.audience, merged.audience);
  compareString('tone', 'Giọng văn & Phong cách', currentProfile.tone, merged.tone);
  compareString(
    'contentLanguage',
    'Ngôn ngữ nội dung',
    currentProfile.contentLanguage,
    merged.contentLanguage
  );

  const prevGenre = normalizeContentGenreId(currentProfile.contentGenre) || 'auto_from_profile';
  const nextGenre = normalizeContentGenreId(merged.contentGenre) || 'auto_from_profile';
  if (prevGenre !== nextGenre) {
    diffs.push({
      field: 'contentGenre',
      labelVi: 'Thể loại video mặc định',
      before: formatGenreForDiff(prevGenre),
      after: formatGenreForDiff(nextGenre)
    });
  }

  compareString(
    'contentGenreNotes',
    'Quy tắc riêng cho thể loại',
    currentProfile.contentGenreNotes,
    merged.contentGenreNotes
  );
  compareString('goals90d', 'Mục tiêu 90 ngày', currentProfile.goals90d, merged.goals90d);
  compareString(
    'monetization',
    'Mô hình kiếm tiền kỳ vọng',
    currentProfile.monetization,
    merged.monetization
  );

  const prevPreset = normalizeVideoDurationPreset(currentProfile.targetDurationPreset) || 'auto';
  const nextPreset = normalizeVideoDurationPreset(merged.targetDurationPreset) || 'auto';
  if (prevPreset !== nextPreset) {
    diffs.push({
      field: 'targetDurationPreset',
      labelVi: 'Thời lượng video mặc định',
      before: formatDurationPresetForDiff(prevPreset),
      after: formatDurationPresetForDiff(nextPreset)
    });
  }

  const prevCustomSec =
    prevPreset === 'custom' && currentProfile.targetDurationCustomSec !== undefined
      ? clampCustomDurationSec(currentProfile.targetDurationCustomSec, DEFAULT_CUSTOM_DURATION_SEC)
      : undefined;
  const nextCustomSec =
    nextPreset === 'custom' && merged.targetDurationCustomSec !== undefined
      ? clampCustomDurationSec(merged.targetDurationCustomSec, DEFAULT_CUSTOM_DURATION_SEC)
      : undefined;
  if (prevCustomSec !== nextCustomSec) {
    diffs.push({
      field: 'targetDurationCustomSec',
      labelVi: 'Số giây tùy chỉnh',
      before: prevCustomSec !== undefined ? `${prevCustomSec}s` : '(Không dùng)',
      after: nextCustomSec !== undefined ? `${nextCustomSec}s` : '(Đã xóa theo preset mới)'
    });
  }

  if (!arraysEqual(currentProfile.competitors, merged.competitors)) {
    diffs.push({
      field: 'competitors',
      labelVi: 'Kênh đối thủ / tham chiếu',
      before: formatArrayForDiff(currentProfile.competitors),
      after: formatArrayForDiff(merged.competitors)
    });
  }

  // Resources (từng khóa con)
  if ((currentProfile.resources?.hoursPerWeek ?? 0) !== (merged.resources?.hoursPerWeek ?? 0)) {
    diffs.push({
      field: 'resources.hoursPerWeek',
      labelVi: 'Nguồn lực · Số giờ/tuần',
      before: `${currentProfile.resources?.hoursPerWeek ?? 0} giờ`,
      after: `${merged.resources?.hoursPerWeek ?? 0} giờ`
    });
  }
  compareString(
    'resources.adBudget',
    'Nguồn lực · Ngân sách',
    currentProfile.resources?.adBudget,
    merged.resources?.adBudget
  );
  compareString(
    'resources.tools',
    'Nguồn lực · Thiết bị & Công cụ',
    currentProfile.resources?.tools,
    merged.resources?.tools
  );
  if (Boolean(currentProfile.resources?.showFace) !== Boolean(merged.resources?.showFace)) {
    diffs.push({
      field: 'resources.showFace',
      labelVi: 'Nguồn lực · Xuất hiện mặt',
      before: currentProfile.resources?.showFace ? 'Có' : 'Không',
      after: merged.resources?.showFace ? 'Có' : 'Không'
    });
  }

  // Scale Conditions (từng khóa con)
  if (
    (currentProfile.scaleConditions?.minWeeks ?? 0) !==
    (merged.scaleConditions?.minWeeks ?? 0)
  ) {
    diffs.push({
      field: 'scaleConditions.minWeeks',
      labelVi: 'Mở rộng · Số tuần tối thiểu',
      before: `${currentProfile.scaleConditions?.minWeeks ?? 0} tuần`,
      after: `${merged.scaleConditions?.minWeeks ?? 0} tuần`
    });
  }
  if (
    (currentProfile.scaleConditions?.minWinningFormats ?? 0) !==
    (merged.scaleConditions?.minWinningFormats ?? 0)
  ) {
    diffs.push({
      field: 'scaleConditions.minWinningFormats',
      labelVi: 'Mở rộng · Định dạng thắng tối thiểu',
      before: String(currentProfile.scaleConditions?.minWinningFormats ?? 0),
      after: String(merged.scaleConditions?.minWinningFormats ?? 0)
    });
  }
  if (
    (currentProfile.scaleConditions?.maxHoursPerContent ?? 0) !==
    (merged.scaleConditions?.maxHoursPerContent ?? 0)
  ) {
    diffs.push({
      field: 'scaleConditions.maxHoursPerContent',
      labelVi: 'Mở rộng · Giờ tối đa/bài',
      before: `${currentProfile.scaleConditions?.maxHoursPerContent ?? 0} giờ`,
      after: `${merged.scaleConditions?.maxHoursPerContent ?? 0} giờ`
    });
  }
  if (!arraysEqual(currentProfile.scaleConditions?.signals, merged.scaleConditions?.signals)) {
    diffs.push({
      field: 'scaleConditions.signals',
      labelVi: 'Mở rộng · Tín hiệu sẵn sàng',
      before: formatArrayForDiff(currentProfile.scaleConditions?.signals),
      after: formatArrayForDiff(merged.scaleConditions?.signals)
    });
  }

  return diffs;
}
