import { normalizeContentGenreId } from '../config/contentGenres.config';
import type {
  AgentOutput,
  AgentResultPayload,
  CalendarItem,
  Channel,
  ContentGenreId,
  PlatformProfile
} from '../types/domain';
import {
  parseAndValidateImportedAgentJson,
  type ImportJsonParseResult
} from './agentJsonImportHelper';
import { countWords } from './offlineWave1Generators';
import {
  FIRESTORE_QUOTA_EXHAUSTED_MESSAGE_VI,
  isFirestoreResourceExhaustedError,
  tripFirestoreWriteQuotaCircuitBreaker
} from './firestoreWriteGuard';

export const WAVE2_SAVE_TIMEOUT_MS = 15_000;

export interface OfflineWave2Meta {
  isOfflineGenerated: true;
  generatedAt: string;
  parentOutputId: string | null;
  chainId: string | null;
  sourceScriptVersion: number | null;
  usedFallbackFromStep4?: boolean;
  missingStep7Qa?: boolean;
  aiPolishedCount?: number;
  aiModelUsed?: string;
}

/**
 * Loại bỏ đệ quy mọi key có giá trị `undefined` trong object và phần tử `undefined` trong mảng
 * trước khi ghi Firestore (giữ nguyên null, boolean, number, string).
 */
export function stripUndefinedDeep<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    const cleanedArr = value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item));
    return cleanedArr as unknown as T;
  }
  if (value instanceof Date) {
    return value;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v === undefined) continue;
    out[k] = stripUndefinedDeep(v);
  }
  return out as T;
}

/**
 * Chuẩn hóa payload AgentOutput Bước 5 / 7b khớp 100% `saveFirestoreOutput` và `isValidOutput` trong `firestore.rules`:
 * - loại bỏ đệ quy toàn bộ `undefined`
 * - bỏ hẳn key `aiModelUsed` trong `offline_generated_meta` nếu không có chuỗi model thật
 * - giữ đúng cấu trúc `{ core, platform, assumptions, verify_next, sources }`, `status: 'draft'`, `approvedAt: null`
 */
export function buildOfflineWave2SavePayload(
  output: AgentOutput,
  nowIso?: string
): AgentOutput {
  const safeNow = nowIso || new Date().toISOString();
  const rawResult = (output.result || {}) as unknown as Record<string, unknown>;
  const rawCore =
    rawResult.core && typeof rawResult.core === 'object' && !Array.isArray(rawResult.core)
      ? { ...(rawResult.core as Record<string, unknown>) }
      : {};
  const rawPlat =
    rawResult.platform && typeof rawResult.platform === 'object' && !Array.isArray(rawResult.platform)
      ? { ...(rawResult.platform as Record<string, unknown>) }
      : {};

  if (
    rawCore.offline_generated_meta &&
    typeof rawCore.offline_generated_meta === 'object' &&
    !Array.isArray(rawCore.offline_generated_meta)
  ) {
    const metaCopy = { ...(rawCore.offline_generated_meta as Record<string, unknown>) };
    if (typeof metaCopy.aiModelUsed !== 'string' || metaCopy.aiModelUsed.trim().length === 0) {
      delete metaCopy.aiModelUsed;
    } else {
      metaCopy.aiModelUsed = metaCopy.aiModelUsed.trim();
    }
    rawCore.offline_generated_meta = metaCopy;
  }

  const normalizedResult: AgentResultPayload = {
    core: rawCore,
    platform: rawPlat,
    assumptions: Array.isArray(rawResult.assumptions)
      ? rawResult.assumptions.map((x) => String(x))
      : [],
    verify_next: Array.isArray(rawResult.verify_next)
      ? rawResult.verify_next.map((x) => String(x))
      : [],
    sources: Array.isArray(rawResult.sources) ? rawResult.sources : []
  };

  const payload: AgentOutput = {
    id: String(output.id || ''),
    ownerId: String(output.ownerId || ''),
    channelId: String(output.channelId || ''),
    agentId: output.agentId,
    itemId: output.itemId ? String(output.itemId) : null,
    version: Number.isFinite(output.version) && output.version >= 1 ? Math.floor(output.version) : 1,
    status: 'draft',
    inherited: Boolean(output.inherited),
    notes: String(output.notes || ''),
    ...(output.contextSent ? { contextSent: String(output.contextSent) } : {}),
    inputHash: String(output.inputHash || `w2_off_${output.agentId}_${Date.now().toString(36)}`),
    basedOn: output.basedOn && typeof output.basedOn === 'object' ? { ...output.basedOn } : {},
    ...(output.platformIdAtCreation
      ? { platformIdAtCreation: String(output.platformIdAtCreation) }
      : {}),
    schemaVersion: typeof output.schemaVersion === 'number' ? output.schemaVersion : 3,
    result: normalizedResult,
    createdAt: String(output.createdAt || safeNow),
    approvedAt: null
  };

  return stripUndefinedDeep(payload);
}

export interface ExecuteWave2SaveResult {
  ok: boolean;
  payload: AgentOutput;
  isQuotaExhausted?: boolean;
  error?: unknown;
  errorMessage?: string;
}

/**
 * Thực thi lưu Bước 5 / 7b an toàn với `stripUndefinedDeep`, timeout 15 giây,
 * bắt riêng lỗi `resource-exhausted` để trả ngay không chờ timeout và log lỗi đầy đủ.
 */
export async function executeWave2SaveWithTimeout(params: {
  agentId: 'packaging' | 'post_publisher';
  output: AgentOutput;
  saveOutput: (output: AgentOutput) => Promise<void>;
  timeoutMs?: number;
  nowIso?: string;
}): Promise<ExecuteWave2SaveResult> {
  const {
    agentId,
    output,
    saveOutput,
    timeoutMs = WAVE2_SAVE_TIMEOUT_MS,
    nowIso
  } = params;
  const errorTag =
    agentId === 'packaging' ? '[Step5OfflineSaveError]' : '[Step7bOfflineSaveError]';
  const payload = buildOfflineWave2SavePayload(output, nowIso);
  let timerId: ReturnType<typeof setTimeout> | null = null;

  try {
    if (typeof saveOutput !== 'function') {
      throw new Error('Hàm lưu saveOutput chưa được cấu hình cho màn hình này.');
    }
    const savePromise = Promise.resolve().then(() => saveOutput(payload));
    const timeoutPromise = new Promise<never>((_, reject) => {
      timerId = setTimeout(() => {
        reject(
          new Error(
            `Quá thời gian lưu (${Math.round(timeoutMs / 1000)} giây). Kết nối Firestore hoặc máy chủ đang chậm/bị treo — vui lòng kiểm tra mạng và bấm Lưu thử lại (ID cố định không tạo bản trùng).`
          )
        );
      }, timeoutMs);
    });
    await Promise.race([savePromise, timeoutPromise]);
    return { ok: true, payload };
  } catch (err) {
    console.error(errorTag, err, payload);
    if (isFirestoreResourceExhaustedError(err)) {
      tripFirestoreWriteQuotaCircuitBreaker();
      return {
        ok: false,
        isQuotaExhausted: true,
        payload,
        error: err,
        errorMessage: FIRESTORE_QUOTA_EXHAUSTED_MESSAGE_VI
      };
    }
    const errorMessage =
      err instanceof Error && err.message.trim()
        ? err.message.trim()
        : 'Lưu thất bại do lỗi không xác định. Vui lòng thử lại (ID cố định không tạo bản trùng).';
    return { ok: false, payload, error: err, errorMessage };
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}

export interface PackagingEnrichRequestPayload {
  enrichTarget: 'packaging';
  tier: 'flash' | 'lite' | 'pro';
  topic: string;
  keyMessage: string;
  cta: string;
  hooks: string[];
  captionOptions: string[];
  coverText: string;
  discussionQuestion: string;
  channelName: string;
  platformName: string;
  contentGenre: string;
  storySummary: string;
}

export interface PackagingEnrichResponse {
  hookVariants?: string[];
  captionOptions?: string[];
  rationaleNote?: string;
  modelUsed?: string;
}

export interface MissingStep4Result {
  ok: false;
  errorCode: 'MISSING_STEP_4';
  messageVi: string;
  navigateToStep: 'script';
}

export interface OfflinePackagingMetrics {
  captionCount: number;
  coverTextWordCount: number;
  hashtagCount: number;
  validationErrorCount: number;
}

export interface OfflinePackagingSuccess {
  ok: true;
  output: AgentOutput;
  result: AgentResultPayload;
  metrics: OfflinePackagingMetrics;
  warnings: string[];
  validation: ImportJsonParseResult;
  hasApprovedForStep: boolean;
}

export type OfflinePackagingResult = OfflinePackagingSuccess | MissingStep4Result;

export interface OfflinePostPublisherMetrics {
  sourcesUsed: Array<'4' | '5' | '7'>;
  usedFallbackFromStep4: boolean;
  missingStep7Qa: boolean;
  qaPass: boolean | null;
  qaTotal: number | null;
  prePublishCheckCount: number;
  hashtagCount: number;
  validationErrorCount: number;
}

export interface OfflinePostPublisherSuccess {
  ok: true;
  output: AgentOutput;
  result: AgentResultPayload;
  metrics: OfflinePostPublisherMetrics;
  warnings: string[];
  validation: ImportJsonParseResult;
  hasApprovedForStep: boolean;
}

export type OfflinePostPublisherResult = OfflinePostPublisherSuccess | MissingStep4Result;

export const MISSING_STEP_7_QA_REMINDER_VI =
  'Chưa chạy Bước 7 QA — nên rà soát lỗi chính tả, thời lượng và nhất quán nhân vật trước khi đăng';

export const DEFAULT_POSTING_WINDOW_VI =
  'Khung giờ vàng tối 19:30–21:00 hoặc trưa 11:30–13:00 (giờ Việt Nam)';

interface ExtractedScriptDialogueLine {
  sceneNo: number;
  speakerCode: string;
  speakerName: string;
  emotionTone: string;
  stageDirection: string;
  lineVi: string;
}

interface ExtractedScriptContext {
  topic: string;
  keyMessage: string;
  contentGenre: ContentGenreId;
  hooks: string[];
  storyBeats: string[];
  hookText: string;
  problemText: string;
  mainText: string;
  climaxText: string;
  ctaText: string;
  dialogueLines: ExtractedScriptDialogueLine[];
  nonSilentDialogueLines: ExtractedScriptDialogueLine[];
  onScreenCaptions: string[];
  voiceoverClean: string;
  formatId: string;
}

const TRAILING_CONNECTOR_WORDS = new Set([
  'của', 'và', 'là', 'nhưng', 'thì', 'mà', 'để', 'vì', 'cho', 'với', 'ở', 'trong',
  'ngoài', 'từ', 'đến', 'khi', 'nếu', 'hay', 'hoặc', 'như', 'về', 'bị', 'được', 'đang',
  'đã', 'sẽ', 'rất', 'quá', 'các', 'những', 'một', 'này', 'đó', 'kia', 'người', 'bằng',
  'vào', 'ra', 'lên', 'xuống', 'chỉ', 'mới', 'vẫn', 'còn', 'cái', 'con', 'bà', 'ông'
]);

const DANGLING_SUFFIX_PHRASES = [
  'đàn bà',
  'đàn ông',
  'phụ nữ',
  'người ta',
  'như vậy',
  'chỉ vì',
  'giữa lúc',
  'sau khi',
  'trước khi',
  'mà lại',
  'không cho'
];

const LEADING_FILLER_RE =
  /^(?:câu\s+chuyện\s+về|chuyện\s+về|tình\s+huống\s+khi|khoảnh\s+khắc\s+khi|khi|chỉ\s+vì|hôm\s+nay|tập\s+này|cảnh)\s+/i;

const TRAILING_ENDING_SUFFIX_RE = /\s+và\s+cái\s+kết(?:\s+[^\s]+){0,2}$/i;

const COVER_SHORT_PATTERNS: Array<{ test: RegExp; label: string }> = [
  { test: /(?:khong\s+cho|cam)\s+vo\s+(?:ngoi\s+)?chung\s+mam/, label: 'Cấm vợ ngồi chung mâm' },
  { test: /vo\s+bo\s+di\s+(?:ngay\s+)?giua\s+bua\s+com/, label: 'Vợ bỏ đi giữa bữa cơm' },
  { test: /mam\s+tren.*mam\s+duoi/, label: 'Cấm vợ ngồi chung mâm' },
  { test: /chan\s+cua\s+(?:ngay\s+)?dem\s+giao\s+thua/, label: 'Chặn cửa đêm giao thừa' },
  { test: /dau\s+de.*chan\s+cua|chan\s+cua.*di\s+vien/, label: 'Chặn cửa đêm giao thừa' },
  { test: /duoi\s+xuong\s+bep/, label: 'Đuổi vợ xuống bếp ăn cơm' },
  { test: /(?:ra|doi)\s+o\s+rieng/, label: 'Mâu thuẫn chuyện ở riêng' },
  { test: /doi\s+ly\s+hon|viet\s+don\s+ly\s+hon/, label: 'Quyết định ly hôn trong nước mắt' }
];

const HAS_VI_DIACRITICS_RE =
  /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;

function hasExactPhraseVi(viLower: string, asciiText: string, viRe: RegExp, asciiRe: RegExp): boolean {
  return HAS_VI_DIACRITICS_RE.test(viLower) ? viRe.test(viLower) : asciiRe.test(asciiText);
}

const NEUTRAL_DRAMA_FILLER_HASHTAGS = ['#honnhan', '#phunu', '#giadinh', '#chuyenvochong'];

const HAS_MOTHER_IN_LAW_VI_RE = /(?<!bố\s)(?<!ba\s)(?<![\p{L}])(?:mẹ\s+chồng|nàng\s+dâu)(?![\p{L}])/u;
const HAS_MOTHER_IN_LAW_ASCII_RE = /(?<!bo\s)(?<!ba\s)\b(?:me\s+chong|nang\s+dau)\b/;

const CONTEXT_HASHTAG_DICTIONARY: Array<{
  tag: string;
  match: (viLower: string, asciiText: string) => boolean;
}> = [
  {
    tag: '#giatruong',
    match: (v, a) =>
      hasExactPhraseVi(v, a, /(?<![\p{L}])gia\s+trưởng(?![\p{L}])/u, /\bgia\s+truong\b/)
  },
  {
    tag: '#mechongnangdau',
    match: (v, a) =>
      hasExactPhraseVi(v, a, HAS_MOTHER_IN_LAW_VI_RE, HAS_MOTHER_IN_LAW_ASCII_RE)
  },
  {
    tag: '#giadinhviet',
    match: (v, a) =>
      hasExactPhraseVi(
        v,
        a,
        /(?<![\p{L}])(?:anh\s+chồng|em\s+dâu)(?![\p{L}])/u,
        /\b(?:anh\s+chong|em\s+dau)\b/
      )
  },
  {
    tag: '#buacomgiadinh',
    match: (v, a) =>
      hasExactPhraseVi(
        v,
        a,
        /(?<![\p{L}])(?:mâm\s+cơm|bữa\s+cơm|chung\s+mâm|ngồi\s+mâm|ngồi\s+chung\s+mâm)(?![\p{L}])/u,
        /\b(?:mam\s+com|bua\s+com|chung\s+mam|ngoi\s+mam|ngoi\s+chung\s+mam)\b/
      )
  },
  {
    tag: '#vochong',
    match: (v, a) =>
      hasExactPhraseVi(v, a, /(?<![\p{L}])vợ\s+chồng(?![\p{L}])/u, /\bvo\s+chong\b/) ||
      (hasExactPhraseVi(v, a, /(?<![\p{L}])chồng(?![\p{L}])/u, /\bchong\b/) &&
        hasExactPhraseVi(v, a, /(?<![\p{L}])vợ(?![\p{L}])/u, /\bvo\b/))
  },
  {
    tag: '#phunu',
    match: (v, a) =>
      hasExactPhraseVi(
        v,
        a,
        /(?<![\p{L}])(?:phụ\s+nữ|đàn\s+bà)(?![\p{L}])/u,
        /\b(?:phu\s+nu|dan\s+ba)\b/
      )
  },
  {
    tag: '#honnhan',
    match: (v, a) =>
      hasExactPhraseVi(
        v,
        a,
        /(?<![\p{L}])(?:hôn\s+nhân|lấy\s+chồng|lấy\s+vợ)(?![\p{L}])/u,
        /\b(?:hon\s+nhan|lay\s+chong|lay\s+vo)\b/
      )
  },
  {
    tag: '#orieng',
    match: (v, a) =>
      hasExactPhraseVi(
        v,
        a,
        /(?<![\p{L}])(?:ở\s+riêng|ra\s+riêng)(?![\p{L}])/u,
        /\b(?:o\s+rieng|ra\s+rieng)\b/
      )
  },
  {
    tag: '#chuyenvochong',
    match: (v, a) =>
      hasExactPhraseVi(
        v,
        a,
        /(?<![\p{L}])(?:bỏ\s+đi|ly\s+hôn|li\s+hôn|chia\s+tay)(?![\p{L}])/u,
        /\b(?:bo\s+di|ly\s+hon|li\s+hon|chia\s+tay)\b/
      )
  },
  {
    tag: '#giadinh',
    match: (v, a) =>
      hasExactPhraseVi(v, a, /(?<![\p{L}])gia\s+đình(?![\p{L}])/u, /\bgia\s+dinh\b/)
  },
  {
    tag: '#chuyentet',
    match: (v, a) =>
      hasExactPhraseVi(
        v,
        a,
        /(?<![\p{L}])(?:giao\s+thừa|ngày\s+tết|mùng\s+một|mùng\s+1)(?![\p{L}])/u,
        /\b(?:giao\s+thua|ngay\s+tet|mung\s+mot|mung\s+1)\b/
      )
  },
  {
    tag: '#chame',
    match: (v, a) =>
      hasExactPhraseVi(
        v,
        a,
        /(?<![\p{L}])(?:bố\s+mẹ|cha\s+mẹ|con\s+cái)(?![\p{L}])/u,
        /\b(?:bo\s+me|cha\s+me|con\s+cai)\b/
      )
  },
  {
    tag: '#taichinhgiadinh',
    match: (v, a) =>
      hasExactPhraseVi(
        v,
        a,
        /(?<![\p{L}])(?:tiền\s+bạc|tài\s+chính|nợ\s+nần)(?![\p{L}])/u,
        /\b(?:tien\s+bac|tai\s+chinh|no\s+nan)\b/
      )
  },
  {
    tag: '#meovat',
    match: (v, a) =>
      hasExactPhraseVi(
        v,
        a,
        /(?<![\p{L}])(?:mẹo\s+vặt|tiết\s+kiệm)(?![\p{L}])/u,
        /\b(?:meo\s+vat|tiet\s+kiem)\b/
      )
  },
  {
    tag: '#congso',
    match: (v, a) =>
      hasExactPhraseVi(
        v,
        a,
        /(?<![\p{L}])(?:công\s+sở|văn\s+phòng|đồng\s+nghiệp)(?![\p{L}])/u,
        /\b(?:cong\s+so|van\s+phong|dong\s+nghiep)\b/
      )
  }
];

const GENRE_HASHTAGS: Record<Exclude<ContentGenreId, 'auto_from_profile'>, string[]> = {
  short_film_drama: ['#phimngan', '#drama', '#tinhhuongdoisong', '#reelsvietnam'],
  tips_howto: ['#meohay', '#huongdan', '#kienthucnhanh', '#hocmoingay'],
  storytelling_doc: ['#kechuyen', '#gocnhin', '#cauchuyen', '#chiemnghiem'],
  product_review: ['#reviewthat', '#danhgiasanpham', '#trainghiem', '#goiyhay'],
  vlog_lifestyle: ['#vlog', '#cuocsonghangngay', '#lifestyle', '#nhatky']
};

const SPOILER_RESOLUTION_RE =
  /\b(?:ly hon di|viet don|ra o rieng di|chao tam biet|toi se di|em se di|tu nay khong con|da hieu ra|xin loi vo|sai roi|ket thuc o day|co le minh nen dung lai)\b/;

function stripOuterPunctuation(text: string): string {
  return String(text || '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.,!?;:'"“”‘’()[\]{}…—–\-•*#]+/, '')
    .replace(/[\s.,!?;:'"“”‘’()[\]{}…—–\-•*]+$/, '')
    .trim();
}

function cleanInlinePunctuation(text: string): string {
  return String(text || '')
    .normalize('NFC')
    .replace(/["""'''`]/g, '')
    .replace(/[()[\]{}]/g, ' ')
    .replace(/[.!?;:,…—–]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toAsciiSlug(text: string): string {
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

function ensureSingleHashTag(raw: string): string | null {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^#+/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase();
  if (cleaned.length < 3 || cleaned.length > 36) return null;
  if (/^\d+$/.test(cleaned)) return null;
  return `#${cleaned}`;
}

function deduplicateHashtags(tags: string[], maxCount = 8): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    const formatted = ensureSingleHashTag(raw);
    if (!formatted || seen.has(formatted)) continue;
    seen.add(formatted);
    out.push(formatted);
    if (out.length >= maxCount) break;
  }
  return out;
}

function compactText(text: string, maxChars: number): string {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxChars) return cleaned;
  const sliced = cleaned.slice(0, maxChars);
  const lastSpace = sliced.lastIndexOf(' ');
  const cut = lastSpace > maxChars * 0.6 ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.replace(/[,;:\s]+$/, '').trim()}...`;
}

function makeWave2ChainId(itemId: string): string {
  const safe = itemId.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase().slice(0, 20) || 'item';
  return `chain_w2_${safe}_${Date.now().toString(36)}`.slice(0, 96);
}

export function makeStableWave2OutputId(
  agentId: 'packaging' | 'post_publisher',
  itemId: string
): string {
  const safe = itemId.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase().slice(0, 20) || 'item';
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  return `out_off_${agentId}_${safe}_${ts}_${rand}`.slice(0, 96);
}

function findNextVersion(
  existingOutputs: AgentOutput[],
  channelId: string,
  itemId: string,
  agentId: 'packaging' | 'post_publisher'
): number {
  const versions = existingOutputs
    .filter(
      (o) =>
        o.channelId === channelId &&
        (o.itemId ?? null) === itemId &&
        o.agentId === agentId
    )
    .map((o) => o.version);
  return versions.length > 0 ? Math.max(...versions) + 1 : 1;
}

function hasApprovedOutputForStep(
  existingOutputs: AgentOutput[],
  channelId: string,
  itemId: string,
  agentId: 'packaging' | 'post_publisher'
): boolean {
  return existingOutputs.some(
    (o) =>
      o.channelId === channelId &&
      (o.itemId ?? null) === itemId &&
      o.agentId === agentId &&
      o.status === 'approved'
  );
}

function findLatestOutputForAgent(
  existingOutputs: AgentOutput[],
  channelId: string,
  itemId: string,
  agentId: AgentOutput['agentId']
): AgentOutput | null {
  const candidates = existingOutputs
    .filter(
      (o) =>
        o.channelId === channelId &&
        (o.itemId ?? null) === itemId &&
        o.agentId === agentId
    )
    .sort((a, b) => {
      if (a.status === 'approved' && b.status !== 'approved') return -1;
      if (b.status === 'approved' && a.status !== 'approved') return 1;
      return b.version - a.version;
    });
  return candidates[0] || null;
}

function readOfflineMeta(output?: AgentOutput | null): Partial<OfflineWave2Meta> | null {
  const raw = ((output?.result?.core || {}) as Record<string, unknown>).offline_generated_meta;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw as Partial<OfflineWave2Meta>;
}

function normalizePlainText(text: string): string {
  return String(text || '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractScriptContext(
  scriptOutput: AgentOutput,
  item: CalendarItem,
  channel?: Channel | null
): ExtractedScriptContext {
  const core = (scriptOutput.result?.core || {}) as Record<string, unknown>;
  const plat = (scriptOutput.result?.platform || {}) as Record<string, unknown>;
  const scriptBody =
    plat.script && typeof plat.script === 'object' && !Array.isArray(plat.script)
      ? (plat.script as Record<string, unknown>)
      : {};

  const hooks = Array.isArray(plat.hooks)
    ? plat.hooks.map((h) => normalizePlainText(String(h || ''))).filter(Boolean)
    : [];

  const storyBeats = Array.isArray(core.story_beats)
    ? core.story_beats.map((b) => normalizePlainText(String(b || ''))).filter(Boolean)
    : [];

  const onScreenCaptions = Array.isArray(plat.on_screen_captions)
    ? plat.on_screen_captions.map((c) => normalizePlainText(String(c || ''))).filter(Boolean)
    : [];

  const dialogueLines: ExtractedScriptDialogueLine[] = Array.isArray(plat.dialogue_lines)
    ? (plat.dialogue_lines as Array<Record<string, unknown>>)
        .map((row) => ({
          sceneNo: Number(row?.scene_no) || 1,
          speakerCode: String(row?.speaker_code || '').trim().toUpperCase(),
          speakerName: String(row?.speaker_name || '').trim(),
          emotionTone: String(row?.emotion_tone || '').trim(),
          stageDirection: String(row?.stage_direction || '').trim(),
          lineVi: String(row?.line_vi || '').trim()
        }))
        .filter((row) => row.speakerCode.length > 0 || row.lineVi.length > 0)
    : [];

  const nonSilentDialogueLines = dialogueLines.filter(
    (row) => row.speakerCode !== 'SILENT' && stripOuterPunctuation(row.lineVi).length > 0
  );

  const rawGenre =
    (typeof core.content_genre === 'string' && core.content_genre) ||
    item.contentGenre ||
    channel?.profile?.contentGenre ||
    'auto_from_profile';

  return {
    topic: stripOuterPunctuation(item.topic || ''),
    keyMessage: normalizePlainText(String(core.key_message || '')),
    contentGenre: normalizeContentGenreId(rawGenre) || 'auto_from_profile',
    hooks,
    storyBeats,
    hookText: normalizePlainText(String(scriptBody.hook || '')),
    problemText: normalizePlainText(String(scriptBody.problem || '')),
    mainText: normalizePlainText(String(scriptBody.main || '')),
    climaxText: normalizePlainText(String(scriptBody.climax || '')),
    ctaText: normalizePlainText(String(scriptBody.cta || '')),
    dialogueLines,
    nonSilentDialogueLines,
    onScreenCaptions,
    voiceoverClean: normalizePlainText(String(plat.voiceover_clean || '')),
    formatId: String(plat.format_id || item.formatId || 'short_vertical')
  };
}

function stripEllipsisAndOuterQuotes(text: string): string {
  return String(text || '')
    .normalize('NFC')
    .replace(/\.{3,}|…/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["""'“”‘’]+|["""'“”‘’]+$/g, '')
    .trim();
}

function splitIntoCompleteSentences(text: string): string[] {
  const cleaned = String(text || '')
    .normalize('NFC')
    .replace(/\.{3,}|…/g, '.')
    .replace(/\r?\n+/g, '. ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return [];
  const matches = cleaned.match(/[^.!?]+[.!?]*/g) || [];
  return matches
    .map((s) => s.trim())
    .map((s) => s.replace(/^["""'“”‘’]+|["""'“”‘’]+$/g, '').trim())
    .filter((s) => s.length >= 4);
}

function ensureSentenceEnding(text: string): string {
  const clean = stripEllipsisAndOuterQuotes(text).replace(/[,;:\s]+$/, '').trim();
  if (!clean) return '';
  return /[.!?]$/.test(clean) ? clean : `${clean}.`;
}

function extractLastQuestionOrSentence(text: string): string {
  const sentences = splitIntoCompleteSentences(text);
  if (sentences.length === 0) return '';
  for (let i = sentences.length - 1; i >= 0; i -= 1) {
    if (sentences[i].endsWith('?')) {
      return sentences[i];
    }
  }
  return ensureSentenceEnding(sentences[sentences.length - 1]);
}

function lowerFirstVi(text: string): string {
  const clean = String(text || '').trim();
  if (!clean) return '';
  return clean.charAt(0).toLocaleLowerCase('vi-VN') + clean.slice(1);
}

function endsWithDanglingPhrase(phrase: string): boolean {
  const clean = cleanInlinePunctuation(phrase).toLocaleLowerCase('vi-VN');
  if (!clean) return true;
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const lastWord = words[words.length - 1];
  if (TRAILING_CONNECTOR_WORDS.has(lastWord)) return true;
  return DANGLING_SUFFIX_PHRASES.some((suffix) => clean === suffix || clean.endsWith(` ${suffix}`));
}

function trimDanglingTail(words: string[]): string[] {
  let out = [...words];
  while (out.length > 3 && endsWithDanglingPhrase(out.join(' '))) {
    const joined = out.join(' ').toLocaleLowerCase('vi-VN');
    const matchedSuffix = DANGLING_SUFFIX_PHRASES.find((s) => joined.endsWith(` ${s}`));
    if (matchedSuffix) {
      const dropCount = matchedSuffix.split(/\s+/).length;
      if (out.length - dropCount >= 3) {
        out = out.slice(0, out.length - dropCount);
        continue;
      }
    }
    out = out.slice(0, -1);
  }
  return out;
}

/**
 * Rút gọn chữ ảnh bìa 9:16 sạch dấu câu thừa, trọn nghĩa 3–6 chữ (nới mềm tối đa 7 chữ nếu cần),
 * tuyệt đối không cắt cụt giữa cụm đối xứng hoặc kết thúc bằng từ lơ lửng.
 */
export function buildShortCoverText(
  candidates: string[],
  fallbackTopic = 'Đừng bỏ lỡ tập này'
): string {
  const usable = [...candidates, fallbackTopic]
    .map((raw) => stripEllipsisAndOuterQuotes(String(raw || '')))
    .filter(Boolean);

  const splitClausesFromList = (list: string[]): string[] => {
    const out: string[] = [];
    for (const raw of list) {
      const withoutEndingTail =
        countWords(raw) > 6 ? raw.replace(TRAILING_ENDING_SUFFIX_RE, '').trim() : raw;
      const parts = withoutEndingTail
        .split(/[–\-,\!?:|•\n.;—]+/)
        .map((part) => cleanInlinePunctuation(part))
        .map((part) => (countWords(part) > 6 ? part.replace(LEADING_FILLER_RE, '').trim() : part))
        .filter((part) => countWords(part) >= 2);
      out.push(...parts);
    }
    return out;
  };

  // Tách riêng nhóm ưu tiên (on_screen_captions + hooks trước key_message để không bốc câu triết lý chung chung làm cover)
  const primaryClauses = splitClausesFromList(usable.slice(0, Math.min(2, usable.length)));
  const allClauses = splitClausesFromList(usable);

  const isExactClean = (c: string) => {
    const wc = countWords(c);
    return wc >= 3 && wc <= 6 && !endsWithDanglingPhrase(c);
  };

  // 1. Ưu tiên cụm trọn nghĩa 3–6 chữ từ on_screen_captions / hooks
  const primaryExact = primaryClauses.find(isExactClean);
  if (primaryExact) return primaryExact;

  // 2. Nếu chưa có cụm ngắn đẹp từ caption/hook, kiểm tra mẫu rút gọn ý chính trung thực theo ngữ cảnh
  const combinedAscii = toAsciiSlug(usable.join(' '));
  for (const entry of COVER_SHORT_PATTERNS) {
    if (entry.test.test(combinedAscii)) {
      return entry.label;
    }
  }

  // 3. Thử cụm trọn nghĩa 3–6 chữ trên toàn bộ ứng viên (topic / key_message)
  const anyExact = allClauses.find(isExactClean);
  if (anyExact) return anyExact;

  // 4. Cho phép nới mềm tối đa 7 chữ nếu cụm trọn nghĩa không kết thúc lơ lửng
  const softSevenClean = allClauses.find((c) => {
    const wc = countWords(c);
    return wc === 7 && !endsWithDanglingPhrase(c);
  });
  if (softSevenClean) return softSevenClean;

  // 5. Cắt tại ranh giới tự nhiên từ 6 (hoặc 7) chữ và gọt bỏ phần đuôi lơ lửng
  for (const c of allClauses) {
    const words = c.split(/\s+/).filter(Boolean);
    if (words.length >= 3) {
      const sliceLen = Math.min(7, words.length);
      let candidateWords = trimDanglingTail(words.slice(0, sliceLen));
      if (candidateWords.length > 6 && !endsWithDanglingPhrase(candidateWords.join(' '))) {
        const sixWords = trimDanglingTail(words.slice(0, 6));
        if (sixWords.length >= 3 && !endsWithDanglingPhrase(sixWords.join(' '))) {
          candidateWords = sixWords;
        }
      }
      const joined = candidateWords.join(' ');
      if (candidateWords.length >= 3 && candidateWords.length <= 7 && !endsWithDanglingPhrase(joined)) {
        return joined;
      }
    }
  }

  // 6. Fallback cuối cùng an toàn, trọn nghĩa 4 chữ
  const rawShort = cleanInlinePunctuation(usable[0] || '');
  const shortWords = rawShort.split(/\s+/).filter(Boolean);
  if (shortWords.length >= 1 && shortWords.length <= 2) {
    const padded = trimDanglingTail([...shortWords, 'trong', 'gia', 'đình']);
    if (padded.length >= 3 && padded.length <= 6 && !endsWithDanglingPhrase(padded.join(' '))) {
      return padded.join(' ');
    }
  }
  return 'Chuyện đáng suy ngẫm';
}

/**
 * Lấy discussion_question trực tiếp từ trường `cta` của Bước 4.
 * Nếu Bước 4 thiếu/rỗng `cta`, tự fallback sang câu hỏi mở trích từ 1–2 lượt thoại cuối (bỏ qua SILENT).
 */
export function extractDiscussionQuestionFromStep4(ctx: ExtractedScriptContext): {
  question: string;
  usedFallback: boolean;
} {
  if (ctx.ctaText) {
    return { question: ctx.ctaText.replace(/\.{3,}|…/g, '').trim(), usedFallback: false };
  }

  const lastLines = ctx.nonSilentDialogueLines.slice(-2);
  if (lastLines.length > 0) {
    const snippetSource = lastLines[lastLines.length - 1].lineVi;
    const cleanQuote = stripEllipsisAndOuterQuotes(
      splitIntoCompleteSentences(snippetSource)[0] || snippetSource
    );
    return {
      question: `Nghe câu "${cleanQuote}" — nếu ở trong tình huống đó, bạn sẽ xử lý ra sao?`,
      usedFallback: true
    };
  }

  if (ctx.keyMessage) {
    const focus = stripEllipsisAndOuterQuotes(
      splitIntoCompleteSentences(ctx.keyMessage)[0] || ctx.keyMessage
    );
    return {
      question: `Với "${focus}", góc nhìn của bạn là đồng tình hay phản đối?`,
      usedFallback: true
    };
  }

  return {
    question: `Nếu đặt mình vào tình huống "${stripEllipsisAndOuterQuotes(ctx.topic || 'tập này')}", bạn sẽ xử lý ra sao?`,
    usedFallback: true
  };
}

function buildHashtagsFromContext(params: {
  ctx: ExtractedScriptContext;
  platformProfile?: PlatformProfile | null;
}): string[] {
  const { ctx, platformProfile } = params;

  // 1. 4 hashtag nền tảng & thể loại chuẩn (loại trùng, không có #dramaphim, không chứa #mechongnangdau mặc định)
  const rawGenreTags: string[] =
    ctx.contentGenre !== 'auto_from_profile'
      ? [...GENRE_HASHTAGS[ctx.contentGenre]]
      : ['#phimngan', '#drama', '#tinhhuongdoisong', '#reelsvietnam'];

  const platKey = toAsciiSlug(platformProfile?.id || platformProfile?.name || '');
  const platformTag = platKey.includes('facebook')
    ? '#reelsfacebook'
    : platKey.includes('tiktok')
      ? '#tiktokvietnam'
      : platKey.includes('shorts') || platKey.includes('youtube')
        ? '#youtubeshorts'
        : platKey.includes('instagram')
          ? '#reelsinstagram'
          : null;

  const baseTags = platformTag
    ? [...rawGenreTags.slice(0, 3), platformTag]
    : rawGenreTags;

  const uniqueBase = deduplicateHashtags(baseTags, 4);

  // 2. Chỉ khớp từ điển trên NỘI DUNG KỊCH BẢN TẬP HIỆN TẠI (không đọc từ channel.profile.niche để tránh rò rỉ #mechongnangdau)
  const scriptOnlyRaw = [
    ctx.keyMessage,
    ctx.hooks.join(' '),
    ctx.voiceoverClean,
    ctx.nonSilentDialogueLines.map((l) => l.lineVi).join(' '),
    ctx.onScreenCaptions.join(' '),
    ctx.topic
  ]
    .join(' ')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('vi-VN');
  const scriptOnlyAscii = toAsciiSlug(scriptOnlyRaw);
  const scriptHasMotherInLaw = hasExactPhraseVi(
    scriptOnlyRaw,
    scriptOnlyAscii,
    HAS_MOTHER_IN_LAW_VI_RE,
    HAS_MOTHER_IN_LAW_ASCII_RE
  );

  const matchedTags: string[] = [];
  for (const entry of CONTEXT_HASHTAG_DICTIONARY) {
    if (entry.match(scriptOnlyRaw, scriptOnlyAscii)) {
      matchedTags.push(entry.tag);
      if (matchedTags.length >= 4) break;
    }
  }

  // 3. Nếu chưa đủ 8 hashtag, lấp bằng các tag trung tính (#honnhan, #phunu, #giadinh, #chuyenvochong)
  const combined = deduplicateHashtags(
    [...uniqueBase, ...matchedTags, ...NEUTRAL_DRAMA_FILLER_HASHTAGS],
    8
  );

  // Chặn tuyệt đối #mechongnangdau nếu kịch bản tập hiện tại không chứa "mẹ chồng" / "nàng dâu"
  return scriptHasMotherInLaw
    ? combined
    : combined.filter((tag) => tag !== '#mechongnangdau');
}

function getTopTwoSpeakers(ctx: ExtractedScriptContext): Array<{ code: string; name: string }> {
  const counts = new Map<string, { code: string; name: string; count: number; order: number }>();
  let order = 0;
  for (const line of ctx.nonSilentDialogueLines) {
    const code = line.speakerCode.trim().toUpperCase();
    const name = line.speakerName.trim();
    if (!code || code === 'SILENT' || !name || name.toUpperCase() === 'SILENT') continue;
    const prev = counts.get(code);
    if (prev) {
      prev.count += 1;
    } else {
      counts.set(code, { code, name, count: 1, order });
      order += 1;
    }
  }
  return Array.from(counts.values())
    .sort((a, b) => b.count - a.count || a.order - b.order)
    .slice(0, 2)
    .map(({ code, name }) => ({ code, name }));
}

function computeWordOverlapRatio(candidateText: string, referenceText: string): number {
  const candWords = toAsciiSlug(candidateText)
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  const refWords = new Set(
    toAsciiSlug(referenceText)
      .split(/\s+/)
      .filter((w) => w.length >= 2)
  );
  if (candWords.length === 0 || refWords.size === 0) return 0;
  let hits = 0;
  for (const w of candWords) {
    if (refWords.has(w)) hits += 1;
  }
  return hits / candWords.length;
}

function isDialogueOverlappingHook(lineVi: string, excludeTexts: string[]): boolean {
  const lineAscii = toAsciiSlug(lineVi);
  if (!lineAscii) return false;
  for (const ex of excludeTexts) {
    const exAscii = toAsciiSlug(ex);
    if (!exAscii) continue;
    if (lineAscii === exAscii || exAscii.includes(lineAscii) || lineAscii.includes(exAscii)) {
      return true;
    }
    if (computeWordOverlapRatio(lineAscii, exAscii) >= 0.55) {
      return true;
    }
  }
  return false;
}

function pickBestSingleDialogueLine(
  ctx: ExtractedScriptContext,
  excludeTexts: string[] = []
): {
  speakerName: string;
  lineVi: string;
} | null {
  const lines = ctx.nonSilentDialogueLines;
  if (lines.length === 0) return null;

  const maxSceneNo = lines.reduce((m, l) => Math.max(m, l.sceneNo), 1);
  // Tránh lộ câu tuyên bố kết cục ở cảnh cuối (đặc biệt Cảnh 4 trở đi khi có nhiều cảnh)
  const nonSpoilerCandidates = lines.filter((line, idx) => {
    const isLastSceneOfMulti = maxSceneNo >= 3 && line.sceneNo === maxSceneNo;
    const isLastLineOfTwoScene = maxSceneNo === 2 && idx === lines.length - 1;
    const isResolution = SPOILER_RESOLUTION_RE.test(toAsciiSlug(line.lineVi));
    return !isLastSceneOfMulti && !isLastLineOfTwoScene && !isResolution;
  });

  const nonSpoilerPool =
    nonSpoilerCandidates.length > 0
      ? nonSpoilerCandidates
      : lines.slice(0, Math.max(1, lines.length - 1));

  // Ưu tiên loại bỏ các câu trùng/na ná hooks[0] để Mẫu 1 và Mẫu 2 không lặp thoại
  const distinctPool =
    excludeTexts.length > 0
      ? nonSpoilerPool.filter((line) => !isDialogueOverlappingHook(line.lineVi, excludeTexts))
      : nonSpoilerPool;
  const pool = distinctPool.length > 0 ? distinctPool : nonSpoilerPool;

  let best: { score: number; speakerName: string; lineVi: string } | null = null;

  for (const line of pool) {
    const cleanLine = ensureSentenceEnding(splitIntoCompleteSentences(line.lineVi)[0] || line.lineVi);
    const wc = countWords(cleanLine);
    if (wc < 4 || wc > 28) continue;
    const asciiLine = toAsciiSlug(cleanLine);

    let score = 0;
    if (/[!?]/.test(cleanLine)) score += 3;
    if (line.sceneNo <= 2) score += 2;
    if (wc >= 7 && wc <= 20) score += 2;
    // Ưu tiên câu đối đáp/phản kháng của nhân vật chính diện (CHAR_01)
    if (line.speakerCode === 'CHAR_01') score += 3;
    if (/\?/.test(cleanLine)) score += 2;
    if (/\b(?:xung|ton trong|khong the|tu trong|nhan nhin|chiu dung|sao anh|sao em|tai sao|cam|duoi|mam|bep|cua|khong duoc|gia truong|im di|ngay di|xui)\b/.test(asciiLine)) {
      score += 3;
    }
    if (line.emotionTone && /\b(?:nghen|cung ran|quyet liet|phan khang|buc xuc|quat|gian|gat|lanh|dau|hoang|nghiem)\b/.test(toAsciiSlug(line.emotionTone))) {
      score += 2;
    }

    if (!best || score > best.score) {
      best = { score, speakerName: line.speakerName || line.speakerCode, lineVi: cleanLine };
    }
  }

  if (best) return { speakerName: best.speakerName, lineVi: best.lineVi };

  const fallback = pool[0];
  const cleanFallback = ensureSentenceEnding(splitIntoCompleteSentences(fallback.lineVi)[0] || fallback.lineVi);
  return cleanFallback
    ? { speakerName: fallback.speakerName || fallback.speakerCode, lineVi: cleanFallback }
    : null;
}

const STANDALONE_FIRST_PERSON_TOI_RE = /(?<![\p{L}])tôi(?![\p{L}])/giu;
const STANDALONE_FIRST_PERSON_TOI_TEST_RE = /(?<![\p{L}])tôi(?![\p{L}])/iu;
const STANDALONE_FIRST_PERSON_EM_CON_RE =
  /(?<![\p{L}])(?:em(?!\s+(?:trai|gái|dâu|rể|chồng|vợ|út|cháu|nhỏ|bé))|con(?!\s+(?:trai|gái|dâu|rể|cái|người|nhà|nuôi|chó|mèo|đường|số|tim|mắt|nít)))(?![\p{L}])/iu;

function inferFirstPersonSpeakerName(
  ctx: ExtractedScriptContext,
  topSpeakers: Array<{ code: string; name: string }>
): string | null {
  const counts = new Map<string, { name: string; count: number }>();
  for (const line of ctx.nonSilentDialogueLines) {
    if (!line.speakerName || line.speakerCode === 'SILENT') continue;
    if (
      STANDALONE_FIRST_PERSON_TOI_TEST_RE.test(line.lineVi) ||
      STANDALONE_FIRST_PERSON_EM_CON_RE.test(line.lineVi)
    ) {
      const prev = counts.get(line.speakerCode);
      counts.set(line.speakerCode, {
        name: line.speakerName,
        count: (prev?.count || 0) + 1
      });
    }
  }
  const protagonist = topSpeakers.find((s) => s.code === 'CHAR_01');
  if (protagonist) return protagonist.name;
  const best = Array.from(counts.values()).sort((a, b) => b.count - a.count)[0];
  return best?.name || topSpeakers[0]?.name || null;
}

function buildPinnedFirstComment(
  ctx: ExtractedScriptContext,
  discussionQuestion: string
): string {
  const topSpeakers = getTopTwoSpeakers(ctx);
  const singleQuestion = extractLastQuestionOrSentence(discussionQuestion);
  const questionAscii = toAsciiSlug(singleQuestion);

  // Chọn phần ngữ cảnh ngắn gọn KHÔNG lặp cụm "bỏ đi" nếu câu hỏi đã có "bỏ đi"
  const contextCandidates = [
    ctx.onScreenCaptions[0],
    ctx.onScreenCaptions[1],
    ctx.hooks[0],
    ctx.topic
  ]
    .filter(Boolean)
    .map((raw) =>
      stripEllipsisAndOuterQuotes(String(raw).replace(TRAILING_ENDING_SUFFIX_RE, '')).replace(
        /[.,!?;:]+$/,
        ''
      )
    )
    .filter(Boolean);

  const hasDuplicateBoDi = (cand: string) =>
    /\bbo di\b/.test(questionAscii) && /\bbo di\b/.test(toAsciiSlug(cand));

  const cleanContext =
    contextCandidates.find((c) => !hasDuplicateBoDi(c)) || '';

  // Nếu Bước 4 đã có câu hỏi CTA -> xử lý khử lệch ngôi thứ 1 vs ngôi thứ 3 rồi nối gọn (1 dấu ?)
  if (ctx.ctaText && ctx.ctaText.includes('?')) {
    const firstPersonName = inferFirstPersonSpeakerName(ctx, topSpeakers);
    let alignedQuestion = singleQuestion;
    let hasUnresolvedFirstPerson = false;

    if (firstPersonName) {
      alignedQuestion = alignedQuestion.replace(STANDALONE_FIRST_PERSON_TOI_RE, firstPersonName);
    } else if (/(?<![\p{L}])tôi(?![\p{L}])/iu.test(alignedQuestion)) {
      hasUnresolvedFirstPerson = true;
    }

    if (STANDALONE_FIRST_PERSON_EM_CON_RE.test(alignedQuestion)) {
      hasUnresolvedFirstPerson = true;
    }

    const leadIn =
      topSpeakers.length >= 2
        ? cleanContext
          ? `Gặp cảnh "${cleanContext}" giữa ${topSpeakers[0].name} và ${topSpeakers[1].name}`
          : `Đặt mình vào câu chuyện giữa ${topSpeakers[0].name} và ${topSpeakers[1].name}`
        : topSpeakers.length === 1
          ? cleanContext
            ? `Gặp cảnh "${cleanContext}" như ${topSpeakers[0].name}`
            : `Đặt mình vào vị trí của ${topSpeakers[0].name}`
          : cleanContext
            ? `Trước tình huống "${cleanContext}"`
            : '';

    if (!leadIn) {
      return alignedQuestion;
    }
    if (hasUnresolvedFirstPerson) {
      return `${leadIn} — câu hỏi đặt ra:\n"${singleQuestion}"`;
    }
    return `${leadIn}, ${lowerFirstVi(alignedQuestion)}`;
  }

  // Fallback khi Bước 4 chưa có câu hỏi CTA: chỉ 1 câu hỏi mở sạch, không dùng "phía còn lại" hay "..."
  if (topSpeakers.length >= 2) {
    return cleanContext
      ? `Gặp tình huống "${cleanContext}" giữa ${topSpeakers[0].name} và ${topSpeakers[1].name}, mọi người đứng về góc nhìn của ai?`
      : `Trong tình huống giữa ${topSpeakers[0].name} và ${topSpeakers[1].name}, mọi người đồng tình với cách xử lý của ai?`;
  }
  return singleQuestion || 'Gặp tình huống này mọi người sẽ xử lý ra sao?';
}

function buildCaptionOptions(
  ctx: ExtractedScriptContext,
  discussionQuestion: string
): [string, string, string] {
  const firstHookRaw =
    ctx.hooks[0] ||
    ctx.onScreenCaptions[0] ||
    ctx.hookText ||
    ctx.nonSilentDialogueLines[0]?.lineVi ||
    ctx.topic ||
    'Một tình huống khiến ai xem cũng phải dừng lại.';
  const firstHookSentence = ensureSentenceEnding(
    splitIntoCompleteSentences(firstHookRaw)[0] || firstHookRaw
  );

  const secondHookRaw = ctx.hooks[1] || firstHookRaw;
  const secondHookSentence = ensureSentenceEnding(
    splitIntoCompleteSentences(secondHookRaw)[0] || secondHookRaw
  );

  const keyMsgClean = ctx.keyMessage
    ? ensureSentenceEnding(splitIntoCompleteSentences(ctx.keyMessage)[0] || ctx.keyMessage)
    : '';
  const captionHintClean = ctx.onScreenCaptions[0]
    ? ensureSentenceEnding(
        splitIntoCompleteSentences(ctx.onScreenCaptions[0])[0] || ctx.onScreenCaptions[0]
      )
    : '';
  const supportingLine =
    keyMsgClean && toAsciiSlug(keyMsgClean) !== toAsciiSlug(firstHookSentence)
      ? keyMsgClean
      : captionHintClean && toAsciiSlug(captionHintClean) !== toAsciiSlug(firstHookSentence)
        ? captionHintClean
        : '';

  const shortFinalQuestion = extractLastQuestionOrSentence(discussionQuestion);
  const fullCtaClean = ensureSentenceEnding(discussionQuestion);

  // Mẫu 1 (Kịch tính từ câu mở đầu): "<hooks[0]>" + key_message/on_screen_captions[0] + câu hỏi ngắn cuối từ cta
  const caption1 = [
    `"${stripEllipsisAndOuterQuotes(firstHookSentence)}"`,
    supportingLine,
    shortFinalQuestion
  ]
    .filter(Boolean)
    .join('\n\n');

  // Mẫu 2 (Kể tình huống + mở tranh luận): key_message + 1 câu thoại đắt nhất trọn vẹn (khác hooks[0], 1 người nói, không spoil kết) + cta
  const pickedDialogue = pickBestSingleDialogueLine(ctx, [firstHookSentence, ctx.hooks[0] || '']);
  const dialogueLineBlock = pickedDialogue
    ? `${pickedDialogue.speakerName}: "${stripEllipsisAndOuterQuotes(pickedDialogue.lineVi)}"`
    : supportingLine && supportingLine !== keyMsgClean
      ? supportingLine
      : captionHintClean;

  const caption2 = [
    keyMsgClean || `"${stripEllipsisAndOuterQuotes(firstHookSentence)}"`,
    dialogueLineBlock && toAsciiSlug(dialogueLineBlock) !== toAsciiSlug(keyMsgClean)
      ? dialogueLineBlock
      : '',
    fullCtaClean
  ]
    .filter(Boolean)
    .join('\n\n');

  // Mẫu 3 (Ngắn gọn cho Reels/Shorts): "<hooks[1] hoặc hooks[0]>" + câu kêu gọi tự nhiên theo ngữ cảnh
  const caption3 = [
    `"${stripEllipsisAndOuterQuotes(secondHookSentence)}"`,
    'Gặp tình huống này bạn sẽ xử lý sao? Để lại bình luận nhé.'
  ].join('\n\n');

  return [caption1, caption2, caption3];
}

/**
 * Bộ sinh Offline thuần cho Bước 5 — Packaging (`0đ`, `<50ms`, không phụ thuộc React/Firebase).
 */
export function generatePackagingOffline(params: {
  item: CalendarItem;
  ownerId: string;
  channelId: string;
  channel?: Channel | null;
  platformProfile?: PlatformProfile | null;
  scriptOutput?: AgentOutput | null;
  existingOutputs?: AgentOutput[];
  outputId?: string;
  chainId?: string;
  nowIso?: string;
}): OfflinePackagingResult {
  const {
    item,
    ownerId,
    channelId,
    channel = null,
    platformProfile = null,
    existingOutputs = []
  } = params;
  const nowIso = params.nowIso || new Date().toISOString();

  const scriptOutput =
    params.scriptOutput ||
    findLatestOutputForAgent(existingOutputs, channelId, item.id, 'script');

  if (!scriptOutput) {
    return {
      ok: false,
      errorCode: 'MISSING_STEP_4',
      messageVi:
        'Chưa có kết quả Bước 4 (Kịch bản) cho tập này. Vui lòng chạy hoặc Convert kịch bản ở Bước 4 trước khi tạo nhanh Offline Bước 5 (Packaging).',
      navigateToStep: 'script'
    };
  }

  const ctx = extractScriptContext(scriptOutput, item, channel);
  const { question: discussionQuestion, usedFallback: usedCtaFallback } =
    extractDiscussionQuestionFromStep4(ctx);

  const captionOptions = buildCaptionOptions(ctx, discussionQuestion);
  const coverText = buildShortCoverText(
    [
      ctx.onScreenCaptions[0] || '',
      ctx.hooks[0] || '',
      ctx.topic,
      ctx.keyMessage
    ],
    ctx.topic || 'Tình huống khó xử'
  );
  const hashtags = buildHashtagsFromContext({ ctx, platformProfile });
  const pinnedFirstComment = buildPinnedFirstComment(ctx, discussionQuestion);

  const usedSourcesList: string[] = [];
  if (ctx.hooks.length > 0) usedSourcesList.push('hooks');
  if (ctx.onScreenCaptions.length > 0) usedSourcesList.push('on_screen_captions');
  if (ctx.keyMessage) usedSourcesList.push('key_message');
  if (ctx.nonSilentDialogueLines.length > 0) usedSourcesList.push('dialogue_lines');
  if (ctx.ctaText) usedSourcesList.push('cta');

  const rationale = [
    `Nguồn dữ liệu Bước 4 đã dùng: ${usedSourcesList.length > 0 ? usedSourcesList.join(', ') : 'chủ đề tập'}.`,
    `Lọc ${hashtags.length} hashtag theo bộ nền tảng/thể loại và từ điển cụm từ tiếng Việt.`,
    usedCtaFallback
      ? 'CTA Bước 4 để trống nên tự sinh câu hỏi mở từ lời thoại cuối (bỏ qua beat SILENT).'
      : 'Giữ nguyên CTA gốc Bước 4 cho câu hỏi thảo luận và bình luận ghim.'
  ].join(' ');

  const chainId = params.chainId || makeWave2ChainId(item.id);
  const offlineMeta: OfflineWave2Meta = {
    isOfflineGenerated: true,
    generatedAt: nowIso,
    parentOutputId: scriptOutput.id,
    chainId,
    sourceScriptVersion: scriptOutput.version,
    aiPolishedCount: 0
  };

  const platformName = platformProfile?.name || channel?.platformId || 'Reels/Shorts';
  const result: AgentResultPayload = {
    core: {
      summary: `Đóng gói Offline Bước 5 cho "${ctx.topic || item.id}" trên ${platformName} (3 góc caption, cover "${coverText}", ${hashtags.length} hashtag).`,
      offline_generated_meta: offlineMeta
    },
    platform: {
      caption_options: captionOptions,
      cover_text: coverText,
      hashtags_or_keywords: hashtags,
      pinned_or_first_comment: pinnedFirstComment,
      discussion_question: discussionQuestion,
      rationale
    },
    assumptions: [
      `Sinh offline hoàn toàn từ Bước 4 v${scriptOutput.version} (không tốn quota AI).`,
      ...(usedCtaFallback
        ? ['Bước 4 thiếu hoặc để trống cta — đã tự suy luận discussion_question từ 1–2 lượt thoại cuối (bỏ qua SILENT).']
        : []),
      ...(ctx.hooks.length === 0
        ? ['Bước 4 không có hooks — đã lấy câu mở đầu từ script.hook / phụ đề / chủ đề tập.']
        : [])
    ],
    verify_next: [
      'Kiểm tra độ đọc của cover_text trên ảnh bìa 9:16 (tránh vùng chữ bị che bởi giao diện nền tảng).',
      'Có thể bấm "AI hoàn thiện" nếu muốn bổ sung biến thể hook/caption A-B test sắc hơn.'
    ],
    sources: []
  };

  const existingPackaging = findLatestOutputForAgent(
    existingOutputs,
    channelId,
    item.id,
    'packaging'
  );
  const validation = parseAndValidateImportedAgentJson({
    rawText: JSON.stringify(result),
    agentId: 'packaging',
    itemId: item.id,
    existingOutput: existingPackaging,
    allChannelOutputs: existingOutputs
  });

  const warnings: string[] = [];
  if (usedCtaFallback) {
    warnings.push(
      'Bước 4 thiếu trường cta — đã tự tạo câu hỏi thảo luận mở từ lượt thoại cuối (bỏ qua beat SILENT).'
    );
  }
  if (ctx.hooks.length === 0) {
    warnings.push(
      'Bước 4 đang rỗng mảng hooks — đã lấy hook thay thế từ nội dung kịch bản.'
    );
  }
  for (const w of validation.warnings) {
    warnings.push(w.messageVi);
  }

  const nextVersion = findNextVersion(existingOutputs, channelId, item.id, 'packaging');
  const output: AgentOutput = {
    id: params.outputId || makeStableWave2OutputId('packaging', item.id),
    ownerId,
    channelId,
    agentId: 'packaging',
    itemId: item.id,
    version: nextVersion,
    status: 'draft',
    inherited: false,
    notes: `[Offline Wave 2] Đóng gói Bước 5 từ Kịch bản v${scriptOutput.version}`,
    contextSent: '',
    inputHash: `pkg_off_${scriptOutput.id}_v${scriptOutput.version}_${hashtags.length}`,
    basedOn: {
      ...(item.basedOn || {}),
      script: scriptOutput.version
    },
    platformIdAtCreation: channel?.platformId || platformProfile?.id || 'default',
    result: validation.normalizedPayload || result,
    createdAt: nowIso,
    approvedAt: null,
    schemaVersion: 3
  };

  const cleanNormalized = buildOfflineWave2SavePayload(output, nowIso);

  return {
    ok: true,
    output: cleanNormalized,
    result: cleanNormalized.result,
    metrics: {
      captionCount: captionOptions.length,
      coverTextWordCount: countWords(coverText),
      hashtagCount: hashtags.length,
      validationErrorCount: validation.errors.length
    },
    warnings,
    validation,
    hasApprovedForStep: hasApprovedOutputForStep(
      existingOutputs,
      channelId,
      item.id,
      'packaging'
    )
  };
}

/**
 * Tạo payload gọn gửi tới route proxy Enrich-only dùng chung (`/api/script/enrich-raw`).
 */
export function buildPackagingEnrichRequest(params: {
  tier: 'flash' | 'lite' | 'pro';
  item: CalendarItem;
  scriptOutput: AgentOutput;
  packagingResult: AgentResultPayload;
  channel?: Channel | null;
  platformProfile?: PlatformProfile | null;
}): PackagingEnrichRequestPayload {
  const { tier, item, scriptOutput, packagingResult, channel = null, platformProfile = null } = params;
  const ctx = extractScriptContext(scriptOutput, item, channel);
  const plat = (packagingResult.platform || {}) as Record<string, unknown>;
  const captionOptions = Array.isArray(plat.caption_options)
    ? plat.caption_options.map((c) => String(c || '').trim()).filter(Boolean)
    : [];

  return {
    enrichTarget: 'packaging',
    tier,
    topic: ctx.topic,
    keyMessage: compactText(ctx.keyMessage, 320),
    cta: compactText(ctx.ctaText, 240),
    hooks: ctx.hooks.slice(0, 5),
    captionOptions: captionOptions.slice(0, 3),
    coverText: String(plat.cover_text || '').trim().slice(0, 100),
    discussionQuestion: String(plat.discussion_question || '').trim().slice(0, 260),
    channelName: String(channel?.name || '').trim().slice(0, 120),
    platformName: String(platformProfile?.name || channel?.platformId || 'Reels/Shorts').trim().slice(0, 80),
    contentGenre: ctx.contentGenre,
    storySummary: compactText(
      [ctx.problemText, ctx.mainText, ctx.climaxText].filter(Boolean).join(' | '),
      500
    )
  };
}

/**
 * Áp dụng kết quả AI Enrich-only lên bản khung Bước 5 mà KHÔNG thay đổi sự kiện cốt lõi,
 * nhân vật hay `discussion_question` (`cta`) gốc của Bước 4.
 */
export function applyPackagingEnrichment(params: {
  baseResult: AgentResultPayload;
  enrichment: PackagingEnrichResponse;
  modelUsed?: string | null;
}): AgentResultPayload {
  const { baseResult, enrichment, modelUsed = null } = params;
  const baseCore = (baseResult.core || {}) as Record<string, unknown>;
  const basePlat = (baseResult.platform || {}) as Record<string, unknown>;
  const baseCaptions = Array.isArray(basePlat.caption_options)
    ? basePlat.caption_options.map((c) => String(c || '').trim()).filter(Boolean)
    : [];

  const polishedCaptions = Array.isArray(enrichment.captionOptions)
    ? enrichment.captionOptions.map((c) => String(c || '').trim()).filter(Boolean)
    : [];

  const nextCaptions: string[] = [];
  for (let i = 0; i < 3; i += 1) {
    const candidate = polishedCaptions[i] || baseCaptions[i] || baseCaptions[0] || '';
    if (candidate) nextCaptions.push(candidate);
  }

  const hookVariants = Array.isArray(enrichment.hookVariants)
    ? enrichment.hookVariants
        .map((h) => String(h || '').trim())
        .filter(Boolean)
        .slice(0, 4)
    : [];

  const prevMeta = (baseCore.offline_generated_meta || {}) as Partial<OfflineWave2Meta>;
  const rationaleAddition = String(enrichment.rationaleNote || '').trim();
  const baseRationale = String(basePlat.rationale || '').trim();

  const resolvedModelUsed =
    [modelUsed, enrichment.modelUsed, prevMeta.aiModelUsed].find(
      (m): m is string => typeof m === 'string' && m.trim().length > 0
    ) || '';

  const nextMeta: OfflineWave2Meta = {
    isOfflineGenerated: true,
    generatedAt: prevMeta.generatedAt || new Date().toISOString(),
    parentOutputId: prevMeta.parentOutputId ?? null,
    chainId: prevMeta.chainId ?? null,
    sourceScriptVersion: prevMeta.sourceScriptVersion ?? null,
    aiPolishedCount: hookVariants.length + polishedCaptions.slice(0, 3).length,
    ...(resolvedModelUsed ? { aiModelUsed: resolvedModelUsed.trim() } : {})
  };

  return stripUndefinedDeep({
    ...baseResult,
    core: {
      ...baseCore,
      ...(hookVariants.length > 0 ? { hook_variants: hookVariants } : {}),
      offline_generated_meta: nextMeta
    },
    platform: {
      ...basePlat,
      caption_options: nextCaptions,
      // Khóa bất biến discussion_question (giữ CTA gốc Bước 4)
      discussion_question: basePlat.discussion_question,
      rationale:
        rationaleAddition && !baseRationale.includes(rationaleAddition)
          ? `${baseRationale} [AI hoàn thiện: ${rationaleAddition}]`.trim()
          : baseRationale
    }
  });
}

function buildBestPostingWindow(platformProfile?: PlatformProfile | null): string {
  const distText = String(platformProfile?.distribution || '');
  const customWindow = distText.match(/\b\d{1,2}:\d{2}\s*[–-]\s*\d{1,2}:\d{2}\b/);
  if (customWindow) {
    return `${customWindow[0]} theo ghi chú phân phối của ${platformProfile?.name || 'nền tảng'} (giờ Việt Nam)`;
  }

  const platId = toAsciiSlug(platformProfile?.id || platformProfile?.name || '');
  if (platId.includes('tiktok')) {
    return '19:30–21:00 tối hoặc 11:30–13:00 trưa (giờ Việt Nam — phù hợp nhịp lướt TikTok)';
  }
  if (platId.includes('shorts')) {
    return '19:30–21:00 tối hoặc 11:30–13:00 trưa (giờ Việt Nam — phù hợp kệ YouTube Shorts)';
  }
  if (platId.includes('youtube')) {
    return '19:00–21:00 tối hoặc 11:30–13:00 trưa (giờ Việt Nam — phù hợp xem video YouTube)';
  }
  return DEFAULT_POSTING_WINDOW_VI;
}

function buildCrossPostNotes(platformProfile?: PlatformProfile | null): string {
  const targetName = platformProfile?.name || 'Reels/Shorts/TikTok';
  return `Khi đăng chéo từ ${targetName} sang Reels / Shorts / TikTok: giữ phụ đề tối đa 2 dòng trong vùng an toàn (tránh thanh mô tả phía dưới và cụm nút tương tác bên phải), xuất video gốc sạch không watermark của nền tảng khác, kiểm tra lại bản quyền nhạc nền/âm thanh trước khi đăng và điều chỉnh số lượng hashtag/CTA gọn theo từng kênh.`;
}

function extractQaPrePublishChecks(qaOutput: AgentOutput): {
  checks: string[];
  qaPass: boolean | null;
  qaTotal: number | null;
  warnings: string[];
} {
  const plat = (qaOutput.result?.platform || {}) as Record<string, unknown>;
  const qaPass = typeof plat.pass === 'boolean' ? plat.pass : null;
  const qaTotal = typeof plat.total === 'number' && Number.isFinite(plat.total) ? plat.total : null;
  const agentToRedo = String(plat.agent_to_redo || '').trim();
  const issues = Array.isArray(plat.issues)
    ? (plat.issues as Array<Record<string, unknown>>)
    : [];
  const requiredFixes = Array.isArray(plat.required_fixes)
    ? plat.required_fixes.map((x) => String(x || '').trim()).filter(Boolean)
    : [];

  const checks: string[] = [];
  const warnings: string[] = [];

  if (qaPass !== null || qaTotal !== null) {
    const scorePart = qaTotal !== null ? `${qaTotal}/10` : 'đã chấm';
    const passPart = qaPass === false ? 'CHƯA ĐẠT — cần xử lý lỗi trước khi đăng' : 'ĐẠT';
    checks.push(`Kết quả Bước 7 QA (v${qaOutput.version}): ${passPart} (${scorePart})${agentToRedo ? ` · ưu tiên rà soát bước "${agentToRedo}"` : ''}.`);
    if (qaPass === false) {
      warnings.push(`Bước 7 QA v${qaOutput.version} đang ở trạng thái chưa đạt (${scorePart}).`);
    }
  }

  for (const issue of issues.slice(0, 6)) {
    const sev = String(issue?.severity || '').toLowerCase();
    const text = String(issue?.text || '').trim();
    if (!text) continue;
    const prefix = sev === 'high' ? '[QA Cao]' : sev === 'medium' ? '[QA Vừa]' : '[QA Nhẹ]';
    checks.push(`${prefix} ${text}`);
    if (sev === 'high') {
      warnings.push(`${prefix} ${text}`);
    }
  }

  if (issues.length === 0 && requiredFixes.length > 0) {
    for (const fix of requiredFixes.slice(0, 4)) {
      checks.push(`[QA cần sửa] ${fix}`);
    }
  }

  return { checks, qaPass, qaTotal, warnings };
}

/**
 * Bộ sinh Offline thuần 100% cho Bước 7b — Post Publisher (linh hoạt đầu vào: bắt buộc Bước 4,
 * ưu tiên Bước 5 & Bước 7; thiếu Bước 5 tự fallback từ Bước 4, thiếu Bước 7 vẫn chạy và chèn nhắc QA).
 */
export function generatePostPublisherOffline(params: {
  item: CalendarItem;
  ownerId: string;
  channelId: string;
  channel?: Channel | null;
  platformProfile?: PlatformProfile | null;
  scriptOutput?: AgentOutput | null;
  packagingOutput?: AgentOutput | null;
  qaOutput?: AgentOutput | null;
  existingOutputs?: AgentOutput[];
  outputId?: string;
  chainId?: string;
  nowIso?: string;
}): OfflinePostPublisherResult {
  const {
    item,
    ownerId,
    channelId,
    channel = null,
    platformProfile = null,
    existingOutputs = []
  } = params;
  const nowIso = params.nowIso || new Date().toISOString();

  const scriptOutput =
    params.scriptOutput ||
    findLatestOutputForAgent(existingOutputs, channelId, item.id, 'script');

  if (!scriptOutput) {
    return {
      ok: false,
      errorCode: 'MISSING_STEP_4',
      messageVi:
        'Chưa có kết quả Bước 4 (Kịch bản) cho tập này. Vui lòng chạy hoặc Convert kịch bản ở Bước 4 trước khi tạo nhanh Offline Bước 7b (Post Publisher).',
      navigateToStep: 'script'
    };
  }

  const packagingOutput =
    params.packagingOutput !== undefined
      ? params.packagingOutput
      : findLatestOutputForAgent(existingOutputs, channelId, item.id, 'packaging');

  const qaOutput =
    params.qaOutput !== undefined
      ? params.qaOutput
      : findLatestOutputForAgent(existingOutputs, channelId, item.id, 'qa');

  const ctx = extractScriptContext(scriptOutput, item, channel);
  const usedFallbackFromStep4 = !packagingOutput;
  const missingStep7Qa = !qaOutput;

  let resolvedPackagingResult: AgentResultPayload | null = packagingOutput?.result || null;
  if (!resolvedPackagingResult) {
    const fallbackPkg = generatePackagingOffline({
      item,
      ownerId,
      channelId,
      channel,
      platformProfile,
      scriptOutput,
      existingOutputs,
      nowIso
    });
    if (!fallbackPkg.ok) {
      return fallbackPkg;
    }
    resolvedPackagingResult = fallbackPkg.result;
  }

  const pkgCore = (resolvedPackagingResult.core || {}) as Record<string, unknown>;
  const pkgPlat = (resolvedPackagingResult.platform || {}) as Record<string, unknown>;
  const pkgCaptions = Array.isArray(pkgPlat.caption_options)
    ? pkgPlat.caption_options.map((c) => String(c || '').trim()).filter(Boolean)
    : [];
  const pkgHashtags = Array.isArray(pkgPlat.hashtags_or_keywords)
    ? pkgPlat.hashtags_or_keywords.map((h) => String(h || '').trim()).filter(Boolean)
    : [];
  const hookVariants = Array.isArray(pkgCore.hook_variants)
    ? pkgCore.hook_variants.map((h) => String(h || '').trim()).filter(Boolean)
    : [];

  const finalTitleOrHook = compactText(
    hookVariants[0] ||
      String(pkgPlat.cover_text || '').trim() ||
      ctx.hooks[0] ||
      ctx.topic ||
      'Tập mới sẵn sàng đăng',
    95
  );

  // Ưu tiên caption tốt nhất của Bước 5 (phương án 2 kể chuyện hoặc phương án 1 kịch tính)
  const finalCaption =
    pkgCaptions[1] ||
    pkgCaptions[0] ||
    pkgCaptions[2] ||
    `${ctx.topic || finalTitleOrHook}\n\n${extractDiscussionQuestionFromStep4(ctx).question}`;

  const hashtags = deduplicateHashtags(
    pkgHashtags.length > 0 ? pkgHashtags : buildHashtagsFromContext({ ctx, platformProfile }),
    8
  );

  const firstComment =
    String(pkgPlat.pinned_or_first_comment || '').trim() ||
    buildPinnedFirstComment(ctx, String(pkgPlat.discussion_question || '').trim() || extractDiscussionQuestionFromStep4(ctx).question);

  const bestPostingWindow = buildBestPostingWindow(platformProfile);
  const crossPostNotes = buildCrossPostNotes(platformProfile);

  const baseTechnicalChecks = [
    'Kiểm tra âm lượng thoại rõ chữ, không bị nhạc nền lấn át và không rè/vỡ tiếng.',
    'Kiểm tra phụ đề tiếng Việt tối đa 2 dòng, đúng chính tả và nằm trong vùng an toàn.',
    'Kiểm tra tỷ lệ khung hình 9:16 và ảnh bìa hiển thị gọn chữ ở giữa trước khi đăng.'
  ];

  const prePublishChecks: string[] = [];
  const warnings: string[] = [];
  let qaPass: boolean | null = null;
  let qaTotal: number | null = null;

  if (missingStep7Qa) {
    prePublishChecks.push(MISSING_STEP_7_QA_REMINDER_VI);
    warnings.push(MISSING_STEP_7_QA_REMINDER_VI);
  } else if (qaOutput) {
    const qaData = extractQaPrePublishChecks(qaOutput);
    qaPass = qaData.qaPass;
    qaTotal = qaData.qaTotal;
    prePublishChecks.push(...qaData.checks);
    warnings.push(...qaData.warnings);
  }

  prePublishChecks.push(...baseTechnicalChecks);

  const sourcesUsed: Array<'4' | '5' | '7'> = ['4'];
  if (packagingOutput) sourcesUsed.push('5');
  if (qaOutput) sourcesUsed.push('7');

  const targetPlatformName = platformProfile?.name || channel?.platformId || 'Reels/Shorts';
  const sourceSummaryLabel = [
    `Bước 4 v${scriptOutput.version}`,
    packagingOutput
      ? `Bước 5 v${packagingOutput.version}`
      : 'Bước 5 (tự fallback từ Bước 4)',
    qaOutput
      ? `Bước 7 QA v${qaOutput.version}`
      : 'chưa có Bước 7 QA'
  ].join(' · ');

  const publishSummary = `Gói đăng bài Offline cho "${ctx.topic || item.id}" trên ${targetPlatformName}. Nguồn ghép: ${sourceSummaryLabel}. Khung giờ gợi ý: ${bestPostingWindow}.`;

  const pkgMeta = readOfflineMeta(packagingOutput);
  const chainId = params.chainId || pkgMeta?.chainId || makeWave2ChainId(item.id);
  const parentOutputId = packagingOutput ? packagingOutput.id : scriptOutput.id;

  const offlineMeta: OfflineWave2Meta = {
    isOfflineGenerated: true,
    generatedAt: nowIso,
    parentOutputId,
    chainId,
    sourceScriptVersion: scriptOutput.version,
    usedFallbackFromStep4,
    missingStep7Qa
  };

  const assumptions: string[] = [
    `Chạy 100% Offline từ ${sourceSummaryLabel} (không tốn quota AI).`
  ];
  if (usedFallbackFromStep4) {
    assumptions.push(
      'Thiếu Bước 5 (Packaging) — đã tái sử dụng helper generatePackagingOffline để tự sinh fallback final_title_or_hook, final_caption, hashtags và first_comment từ Bước 4.'
    );
    warnings.push(
      'Chưa có Bước 5 (Packaging) — đang dùng nội dung đóng gói fallback tự sinh từ Bước 4.'
    );
  }
  if (missingStep7Qa) {
    assumptions.push(
      'Chưa có Bước 7 (QA) — vẫn tạo gói đăng bài nhưng đã chèn nhắc nhở chạy QA lên đầu pre_publish_checks.'
    );
  }

  const result: AgentResultPayload = {
    core: {
      publish_summary: publishSummary,
      cross_post_notes: crossPostNotes,
      offline_generated_meta: offlineMeta
    },
    platform: {
      final_title_or_hook: finalTitleOrHook,
      final_caption: finalCaption,
      hashtags,
      first_comment: firstComment,
      best_posting_window: bestPostingWindow,
      pre_publish_checks: prePublishChecks
    },
    assumptions,
    verify_next: [
      ...(missingStep7Qa ? ['Chạy Bước 7 QA (Offline hoặc AI) trước khi xuất bản chính thức.'] : []),
      ...(usedFallbackFromStep4 ? ['Cân nhắc chạy Bước 5 Packaging để có thêm 3 góc caption & cover text tối ưu hơn.'] : []),
      'Dán first_comment ngay sau khi bài được đăng thành công để mồi tương tác đầu.'
    ],
    sources: []
  };

  const existingPublisher = findLatestOutputForAgent(
    existingOutputs,
    channelId,
    item.id,
    'post_publisher'
  );
  const validation = parseAndValidateImportedAgentJson({
    rawText: JSON.stringify(result),
    agentId: 'post_publisher',
    itemId: item.id,
    existingOutput: existingPublisher,
    allChannelOutputs: existingOutputs
  });

  for (const w of validation.warnings) {
    warnings.push(w.messageVi);
  }

  const nextVersion = findNextVersion(existingOutputs, channelId, item.id, 'post_publisher');
  const output: AgentOutput = {
    id: params.outputId || makeStableWave2OutputId('post_publisher', item.id),
    ownerId,
    channelId,
    agentId: 'post_publisher',
    itemId: item.id,
    version: nextVersion,
    status: 'draft',
    inherited: false,
    notes: `[Offline Wave 2] Gói đăng bài từ ${sourceSummaryLabel}`,
    contextSent: '',
    inputHash: `pub_off_${scriptOutput.id}_${packagingOutput?.id || 'fb4'}_${qaOutput?.id || 'noqa'}`,
    basedOn: {
      ...(item.basedOn || {}),
      script: scriptOutput.version,
      ...(packagingOutput ? { packaging: packagingOutput.version } : {}),
      ...(qaOutput ? { qa: qaOutput.version } : {})
    },
    platformIdAtCreation: channel?.platformId || platformProfile?.id || 'default',
    result: validation.normalizedPayload || result,
    createdAt: nowIso,
    approvedAt: null,
    schemaVersion: 3
  };

  const cleanNormalized = buildOfflineWave2SavePayload(output, nowIso);

  return {
    ok: true,
    output: cleanNormalized,
    result: cleanNormalized.result,
    metrics: {
      sourcesUsed,
      usedFallbackFromStep4,
      missingStep7Qa,
      qaPass,
      qaTotal,
      prePublishCheckCount: prePublishChecks.length,
      hashtagCount: hashtags.length,
      validationErrorCount: validation.errors.length
    },
    warnings,
    validation,
    hasApprovedForStep: hasApprovedOutputForStep(
      existingOutputs,
      channelId,
      item.id,
      'post_publisher'
    )
  };
}
