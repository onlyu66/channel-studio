import type {
  AgentId,
  AgentOutput,
  AgentResultPayload,
  CalendarItem,
  ChannelCharacter,
  ChannelLocation,
  ChannelStyleLock
} from '../types/domain';
import { lintProductionJson, type ProductionLintIssue } from './productionJsonQualityLinter';
import {
  detectDialectRegionKey,
  detectLexicalDialectMismatch,
  inferAccentEnFromVoiceVi
} from './sceneConsistencyEngine';
import {
  buildGenderMapFromCharacters,
  normalizePronounsByCast,
  preprocessViTextForTranslation,
  repairPronounsByCharGender,
  translateBatchViToEn,
  type TranslateBatchItem
} from './translateOfflineService';

export type OfflineGroupingMode = 'smart_turn' | 'quota_saver' | 'one_line_per_shot';
export type OfflineRenderMode = 'video' | 'static_ken_burns';
export type OfflineTransitionDefault = 'cut' | 'crossfade';
export type OfflineSfxCue = 'impact' | 'riser' | 'whoosh_soft' | 'pop' | 'none';
export type OfflineCameraAngle =
  | 'establishing_wide'
  | 'medium_wide'
  | 'medium_shot'
  | 'medium_closeup'
  | 'medium_two_shot'
  | 'over_the_shoulder'
  | 'closeup_reaction'
  | 'reverse_shot'
  | 'low_angle'
  | 'high_angle'
  | 'insert_detail';

export const OFFLINE_MAX_GROUPED_DURATION_SEC = 8.0;
export const QUOTA_SAVER_MAX_WORDS_PER_CLIP = 26;
export const QUOTA_SAVER_MAX_DURATION_SEC = 8.5;
export const QUOTA_SAVER_WORDS_PER_SEC = 3.1;
export const OFFLINE_LONG_SINGLE_LINE_SEC = 7.5;
export const OFFLINE_REELS_MAX_DURATION_SEC = 90;
export const OFFLINE_MIN_CLIP_DURATION_SEC = 2.0;
export const OFFLINE_SILENT_MIN_SEC = 2.0;
export const OFFLINE_SILENT_MAX_SEC = 3.5;
export const OFFLINE_WORDS_PER_SEC = 2.8;
export const OFFLINE_ENRICH_CHUNK_SIZE = 9; // 8–10 shot/lần

export interface OfflineGeneratedMeta {
  isOfflineGenerated: true;
  generatedAt: string;
  groupingMode: OfflineGroupingMode;
  useKenBurnsForStaticSilent?: boolean;
  needsEnPolish: number;
  aiPolishedShotsCount?: number;
  translationEngine?: 'apps_script' | 'dictionary_fallback';
  parentOutputId?: string | null;
  chainId?: string | null;
  sourceScriptVersion?: number | null;
}

export interface ScriptInputLine {
  scene_no: number;
  speaker_code: string;
  speaker_name: string;
  emotion_tone: string;
  stage_direction: string;
  line_vi: string;
}

export interface OfflineTurnUnit {
  sceneNo: number;
  shotIndexInScene: number;
  shotCode: string; // e.g. '1A', '1B', '2A'
  isSceneAnchor: boolean;
  isSilent: boolean;
  speakerCode: string;
  speakerName: string;
  locationCode: string;
  combinedLineVi: string;
  sourceLineCount: number;
  stageDirectionVi: string;
  emotionToneVi: string;
  estimatedDurationSec: number;
  isLongSingleLine: boolean;
  isClimaxBeat: boolean;
  isDirectToCamera?: boolean;
  cameraAngle: OfflineCameraAngle;
  charactersPresent: string[];
  lightingOverrideEn?: string;
  /** Trường tiếng Anh sạch từ từ điển ánh xạ (không chèn tiếng Việt thô). */
  mappedActionEn: string;
  mappedEmotionEn: string;
  needsActionEnPolish: boolean;
  /** Chế độ render video: 'video' mặc định, hoặc 'static_ken_burns' cho shot câm tĩnh trong chế độ quota_saver. */
  renderMode?: OfflineRenderMode;
}

export interface OfflineGenerationStats {
  totalScenes: number;
  totalShots: number;
  silentShots: number;
  longSingleLines: number;
  estimatedDurationSec: number;
  needsEnPolish: number;
  kenBurnsShots?: number;
  videoShots?: number;
}

export interface OfflineSingleStepOutput {
  agentId: 'production' | 'image_gen' | 'video_gen' | 'video_edit' | 'qa';
  result: AgentResultPayload;
  warnings: string[];
  stats: OfflineGenerationStats;
}

export interface OfflineChainIds {
  chainId: string;
  productionOutputId: string;
  imageGenOutputId: string;
  videoGenOutputId: string;
  videoEditOutputId: string;
}

export interface OfflineProductionChainResult {
  chainIds: OfflineChainIds;
  groupingMode: OfflineGroupingMode;
  useKenBurnsForStaticSilent?: boolean;
  transitionDefault: OfflineTransitionDefault;
  turns: OfflineTurnUnit[];
  production: AgentOutput;
  imageGen: AgentOutput;
  videoGen: AgentOutput;
  videoEdit: AgentOutput;
  warnings: string[];
  existingApprovedSteps: Array<'production' | 'image_gen' | 'video_gen' | 'video_edit'>;
  stats: OfflineGenerationStats;
  /** Patch tối giản hợp nhất cho document ContentItem (tối đa 1 batch.update). */
  itemUpdatePatch: {
    status: CalendarItem['status'];
    updatedAt: string;
    basedOn: Record<string, number>;
  } | null;
}

export interface ShotEnrichChunkPayload {
  chunkIndex: number;
  totalChunks: number;
  shotCodes: string[];
  shots: Array<{
    shot_code: string;
    scene: number;
    speech_mode?: string;
    stage_direction_vi: string;
    line_vi: string;
    current_prompt_en: string;
  }>;
}

export interface ShotEnrichChunkResponse {
  promptsByShotCode?: Record<string, string>;
  motionByShotCode?: Record<string, string>;
  deliveryToneByShotCode?: Record<string, string>;
  lyriaPromptEn?: string;
  modelUsed?: string;
}

// ============================================================
// HELPERS: Chuẩn hóa, kiểm tra lọt tiếng Việt, từ điển ánh xạ
// ============================================================

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function normalizeAsciiKey(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function countWords(text: string): number {
  const clean = String(text || '').trim();
  if (!clean) return 0;
  return clean.split(/\s+/).filter(Boolean).length;
}

export function hasVietnameseDiacritics(text: string): boolean {
  return /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđĐ]/u.test(
    String(text || '')
  );
}

/**
 * Loại bỏ các ký tự dấu tiếng Việt nếu người dùng nhập prompt trộn tay, chỉ giữ tiếng Anh sạch.
 * Nếu sau khi dọn rỗng/quá ngắn -> trả chuỗi rỗng để fallback sang mô tả tiếng Anh trung tính.
 */
function sanitizeStrictEnglishFragment(text: string | undefined | null): string {
  const raw = String(text || '').trim();
  if (!raw || hasVietnameseDiacritics(raw)) return '';
  return raw.replace(/\s+/g, ' ').replace(/[.;,\s]+$/, '').trim();
}

function makeStableId(prefix: string, seed: string): string {
  const safe = seed.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase().slice(0, 20) || 'item';
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}_${safe}_${ts}_${rand}`.slice(0, 96);
}

export function createStableOfflineChainIds(itemId: string): OfflineChainIds {
  const cid = makeStableId('chain', itemId);
  return {
    chainId: cid,
    productionOutputId: `out_off_6_${cid}`.slice(0, 96),
    imageGenOutputId: `out_off_6a_${cid}`.slice(0, 96),
    videoGenOutputId: `out_off_6b_${cid}`.slice(0, 96),
    videoEditOutputId: `out_off_6c_${cid}`.slice(0, 96)
  };
}

function simpleHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `h_${(h >>> 0).toString(16)}`;
}

// Từ điển ánh xạ gọn hành động tiếng Việt -> tiếng Anh điện ảnh sạch (không lọt tiếng Việt thô)
const ACTION_DICTIONARY: Array<{
  pattern: RegExp;
  en: string;
  major: boolean;
  cameraHint?: OfflineCameraAngle;
  minChars?: number;
}> = [
  // Ưu tiên mang thai / ôm chặt bụng CAO HƠN rule nắm tay/che chở
  { pattern: /om\s*(?:chat\s*)?bung|dau de|quan quai/, en: 'clutching pregnant belly in visible pain', major: true, cameraHint: 'closeup_reaction' },
  { pattern: /vo oi/, en: 'looking anxious and rushing to help', major: true, cameraHint: 'closeup_reaction' },
  { pattern: /chay xe ve|chay vao|lao vao|buoc vao|mo cua/, en: 'hurrying briskly through the doorway', major: true, cameraHint: 'medium_two_shot' },
  { pattern: /chan truoc cua|dung chan|chan lai/, en: 'standing firmly blocking the doorway', major: true, cameraHint: 'low_angle' },
  { pattern: /chan truoc mat/, en: 'standing firmly in the way with tense confrontation', major: true, cameraHint: 'over_the_shoulder' },
  { pattern: /nhin thang ong kinh|noi voi khan gia|ong kinh/, en: 'looking directly into the camera lens earnestly', major: true, cameraHint: 'closeup_reaction' },
  { pattern: /khuy xuong|nga xuong|khuỵu/, en: 'dropping down weakly with trembling hands', major: true, cameraHint: 'high_angle' },
  { pattern: /ngoi xuong|ngoi tren ghe|ngoi sofa/, en: 'sitting tensely on the wooden chair', major: true },
  { pattern: /(?:dap tay|dap ban).*(?:dung day|bat day|vung day)|(?:dung day|bat day|vung day).*(?:dap tay|dap ban)/, en: 'slamming hand hard onto the table and standing up abruptly', major: true, cameraHint: 'low_angle' },
  { pattern: /dap tay(?:\s+manh)?(?:\s+xuong\s+ban)?|dap ban/, en: 'slamming hand hard onto the table', major: true, cameraHint: 'over_the_shoulder' },
  { pattern: /dung day|bat day|vung day/, en: 'standing up abruptly in urgency', major: true, cameraHint: 'low_angle' },
  // Chỉ khớp nắm tay / đỡ lưng / dìu VÀ bắt buộc >= 2 nhân vật trong khung hình
  { pattern: /nam tay|do lung|diu/, en: 'holding hands protectively and offering support', major: true, cameraHint: 'medium_two_shot', minChars: 2 },
  { pattern: /chi tay|vung tay|dap ban/, en: 'gesturing sharply with intense confrontation', major: true, cameraHint: 'over_the_shoulder' },
  { pattern: /khoc|nuoc mat|nuc no|run ray/, en: 'tears welling up, trembling quietly', major: false, cameraHint: 'closeup_reaction' },
  { pattern: /nhan mat|cau may|nghiem nghi|tuc gian|gay gat/, en: 'furrowed brows with tense stern expression', major: false, cameraHint: 'closeup_reaction' },
  { pattern: /mo hoi|tho doc|met moi/, en: 'light sweat on brow, breathing heavily', major: false },
  { pattern: /phao hoa|tieng phao/, en: 'subtle distant night glow outside the window', major: false, cameraHint: 'establishing_wide' },
  { pattern: /gio thoi|cua bat mo|cua mo/, en: 'door swinging ajar in the night breeze', major: true, cameraHint: 'establishing_wide' },
  { pattern: /tivi|ti vi|man hinh/, en: 'soft flickering television glow in the background', major: false, cameraHint: 'establishing_wide' },
  { pattern: /hop go|dien thoai|chia khoa/, en: 'holding a small personal prop in tight focus', major: true, cameraHint: 'insert_detail' },
  { pattern: /im lang|cang thang|nin tho/, en: 'holding a tense silent pause in the room', major: false, cameraHint: 'closeup_reaction' },
  { pattern: /quay di|ngoanh lai|quay lai/, en: 'turning gaze back sharply across the room', major: true, cameraHint: 'reverse_shot' },
  { pattern: /benh vien|phong kham|cap cuu/, en: 'urgent rush toward medical help', major: true, cameraHint: 'medium_two_shot' }
];

const NEW_PHYSICAL_ACTION_RE =
  /(?:^|[\s,.;:!?()\-/])(?:gat tay|buoc toi|buoc lai|buoc ra|buoc vao|tien toi|lui lai|do lung|dung day|bat day|vung day|chan truoc|dung chan|chan lai|chan\b|chay vao|lao vao|chay\b|quay di|ngoanh lai|quay lai|nam tay|om\s*(?:chat\s*)?bung|om chat|diu\b|dap ban|keo tay|day ra|mo cua|dong cua|chi tay|vung tay|khuy xuong|nga xuong|ngoi xuong|nhin thang ong kinh|coi ao|thay ao|thay do)(?=$|[\s,.;:!?()\-/])/;

const MORNING_LIGHTING_RE =
  /\b(sang mung 1|sang mung mot|anh sang som|buoi sang|ban ngay|nang som|binh minh|morning)\b/;
const MORNING_LIGHTING_EN = 'bright natural morning sunlight streaming through the doorway';

const OUTFIT_CHANGE_HINT_RE =
  /\b(da coi ao khoac|coi ao khoac|thay ao|thay do|thay quan ao|thay vay|mac ao khoac|khoac ao|thao khan|coi khan|doi khan|bo khan|mac do khac|da thay do)\b/;

function hasNewPhysicalActionDirection(stageDirectionVi: string): boolean {
  const dirKey = normalizeAsciiKey(stageDirectionVi);
  if (!dirKey) return false;
  return NEW_PHYSICAL_ACTION_RE.test(dirKey);
}

const COMPLEX_CLUSTER_MASTER_ACTION_RE =
  /(?:^|[^\p{L}])(?:đẩy(?:\s+mạnh|\s+lại|\s+bát|\s+chén|\s+ra|\s+về)?|kéo\s+ghế|đặt\s+bát|đặt\s+chén|giằng|ném|hất|tát|đổ|mở\s+cửa|khép\s+cửa|đóng\s+cửa|bước\s+ra|bước\s+vào|đeo\s+túi|lấy\s+túi|quăng|đập\s+bàn|đập\s+tay)(?=$|[^\p{L}])/iu;

const STRONG_ACTION_MIN_3S_RE =
  /(?:^|[^\p{L}])(?:đập\s+bàn|đập\s+tay|đứng\s+dậy|bật\s+dậy|vùng\s+dậy|hất|ném|tát|đẩy\s+mạnh|giằng|mở\s+cửa|bước\s+ra|đeo\s+túi|slam|slammed|slams|stand\s+up|push(?:es|ed)?\s+(?:the\s+\w+\s+)?(?:back|away|hard|forcefully))(?=$|[^\p{L}])/iu;

const KEN_BURNS_BLOCKED_MOTION_RE =
  /(?:^|[\s,.;:!?()\-/])(?:buoc ra|buoc vao|buoc toi|buoc lai|buoc xuong|buoc di|di ra|di vao|di toi|di ve|di xuong|dung day|bat day|vung day|ngoi xuong|quay di|ngoanh lai|quay lai|mo cua|dong cua|khep cua|ra cua|lay tui|deo tui|xach tui|cam tui|chay|lao vao|lao ra|om bung|nga xuong|khuy xuong|dap ban|dap tay|gat tay|day manh|hat do|nem|tat|keo tay|chan truoc|roi di|rơi|walk|walks|walking|step|steps|stepping|turn|turns|turning|open|opens|opening|close|closes|closing|shut|shuts|door|doorway|grab\s+(?:the\s+)?bag|sling|slung|stand\s+up|stands\s+up|rise|rises|leave|leaves|leaving|exit|exits|exiting|run|runs|running|rush|rushes|slam|slams|slammed|forcefully\s+push|push\s+back|push\s+away)(?=$|[\s,.;:!?()\-/])/i;

const KEN_BURNS_STATIC_REACTION_RE =
  /(?:^|[\s,.;:!?()\-/])(?:mat do|do hoe|nuoc mat|dat dua|buong dua|de dua|nhin thang|nhin cham|nhin sang|nhin xuong|dung lang|dung yen|im lang|ngoi lang|ngoi im|ngoi yen|cuoi buon|tho gap|tho dai|nghen|cui dau|cui mat|gat dau|lac dau|run|siet tay|nam chat|dong lai|lang le|chan chu|boi roi|bang hoang|xot xa|dau long|suy tu|tinh lang|red eyes|teary|chopsticks|staring|standing still|sitting silently|motionless|heavy breathing|quietly|silent)(?=$|[\s,.;:!?()\-/])/i;

/**
 * Kiểm tra shot SILENT có phải là phản ứng cảm xúc tại chỗ ít chuyển động
 * (được phép dùng Ken Burns ảnh tĩnh thay vì render AI video trong chế độ quota_saver).
 */
export function isEligibleForStaticKenBurns(
  stageDirectionVi: string,
  emotionToneVi?: string
): boolean {
  const combinedNorm = normalizeAsciiKey(`${stageDirectionVi || ''} ${emotionToneVi || ''}`);
  if (!combinedNorm) return true;
  if (KEN_BURNS_BLOCKED_MOTION_RE.test(combinedNorm)) return false;
  if (hasNewPhysicalActionDirection(stageDirectionVi)) return false;
  return KEN_BURNS_STATIC_REACTION_RE.test(combinedNorm);
}

function isComplexClusterMasterAction(stageDirectionVi: string): boolean {
  const raw = String(stageDirectionVi || '').trim();
  if (!raw) return false;
  return (
    hasNewPhysicalActionDirection(raw) ||
    COMPLEX_CLUSTER_MASTER_ACTION_RE.test(raw) ||
    /\b(?:pushes?|pushed|slams?|slammed|pulls?\s+up\s+a\s+chair|sets?\s+(?:her|his)\s+bowl|opens?\s+(?:the\s+)?door|walks?\s+out|steps?\s+outside|grabs?\s+(?:her|his)\s+bag)\b/i.test(raw)
  );
}

function scoreEmotionIntensityVi(toneVi: string): number {
  const key = normalizeAsciiKey(toneVi);
  if (!key) return 0;
  if (
    /\b(quat|het|gao|noi gian|tuc gian|phan no|gat gong|gay gat|angry|confrontational|furious|hot[- ]?tempered|nong nay|quyet liet|du doi)\b/.test(
      key
    )
  ) {
    return 4;
  }
  if (
    /\b(stern|nghiem(?:\s*khac|\s*nghi)?|lanh lung|cold|mocking|mia mai|cham biem|khinh bi|chua chat|buc xuc|phan uat|bat binh|tran ap|gia truong|cao giong)\b/.test(
      key
    )
  ) {
    return 3;
  }
  if (
    /\b(tense|cang thang|harsh|sharp|sac ben|lo lang|worried|hoang|buon|sad|nghen|dau don|am uc|uy nghiem|kien quyet|firm|run ray)\b/.test(
      key
    )
  ) {
    return 2;
  }
  if (/\b(binh tinh|calm|neutral|nhe nhang|gentle|tu nhien|normal|binh thuong|soft|mild)\b/.test(key)) {
    return 0;
  }
  return 1;
}

// Ưu tiên khớp TIẾNG VIỆT CÓ DẤU kèm ranh giới từ Unicode để phân biệt rõ:
// "thương" ≠ "thường" ("coi thường"), "buồn" ≠ "buông" ("buông bỏ").
const EMOTION_DICTIONARY_VI: Array<{ pattern: RegExp; en: string }> = [
  {
    pattern: /(?:^|[^\p{L}])(?:quát(?:\s*lớn|\s*tháo)?|hét(?:\s*lớn)?|gào|nổi\s*giận|tức\s*giận|phẫn\s*nộ|gắt(?:\s*gỏng)?|gay\s*gắt)(?=$|[^\p{L}])/iu,
    en: 'angry and confrontational'
  },
  {
    pattern: /(?:^|[^\p{L}])(?:bức\s*xúc|phẫn\s*uất|bất\s*bình|bực\s*tức)(?=$|[^\p{L}])/iu,
    en: 'frustrated and indignant'
  },
  {
    pattern: /(?:^|[^\p{L}])(?:chua\s*chát|châm\s*biếm|mỉa\s*xỉa)(?=$|[^\p{L}])/iu,
    en: 'bitter and sarcastic'
  },
  {
    pattern: /(?:^|[^\p{L}])(?:mỉa(?:\s*mai)?|cười\s*mỉa|chế\s*giễu|coi\s*thường|khinh(?:\s*thường)?|trịch\s*thượng|bề\s*trên)(?=$|[^\p{L}])/iu,
    en: 'mocking and dismissive'
  },
  {
    pattern: /(?:^|[^\p{L}])(?:buông\s*bỏ|chấm\s*dứt|lạnh\s*lùng|nghiêm\s*giọng|nghiêm\s*nghị|dứt\s*khoát|gia\s*trưởng|mê\s*tín)(?=$|[^\p{L}])/iu,
    en: 'stern and firm'
  },
  {
    pattern: /(?:^|[^\p{L}])(?:hoảng\s*hốt|hoảng\s*loạn|gấp\s*gáp|lo\s*lắng|sợ\s*hãi|đau\s*đớn|đau\s*lắm)(?=$|[^\p{L}])/iu,
    en: 'distressed and urgent'
  },
  {
    pattern: /(?:^|[^\p{L}])(?:quyết\s*đoán|kiên\s*quyết|mạnh\s*mẽ)(?=$|[^\p{L}])/iu,
    en: 'determined and resolute'
  },
  {
    pattern: /(?:^|[^\p{L}])(?:bất\s*ngờ|sửng\s*sốt|ngỡ\s*ngàng)(?=$|[^\p{L}])/iu,
    en: 'surprised and startled'
  },
  {
    pattern: /(?:^|[^\p{L}])(?:buồn(?:\s*bã)?|tủi\s*thân|đau\s*lòng|thương(?:\s*cảm|\s*xót|\s*con)?|nghẹn\s*ngào|khóc|nức\s*nở|rưng\s*rưng)(?=$|[^\p{L}])/iu,
    en: 'sorrowful and heartfelt'
  },
  {
    pattern: /(?:^|[^\p{L}])(?:chân\s*thành|trực\s*diện|kêu\s*gọi|chia\s*sẻ)(?=$|[^\p{L}])/iu,
    en: 'sincere and reflective'
  },
  {
    pattern: /(?:^|[^\p{L}])(?:căng\s*thẳng|nín\s*thở|im\s*lặng|lặng\s*người|câm)(?=$|[^\p{L}])/iu,
    en: 'tense and suspended'
  },
  {
    pattern: /(?:^|[^\p{L}])(?:bình\s*tĩnh|nhẹ\s*nhàng|ấm\s*áp|điềm\s*tĩnh)(?=$|[^\p{L}])/iu,
    en: 'calm and gentle'
  }
];

// Fallback chỉ dùng khi đầu vào thực sự KHÔNG có dấu tiếng Việt (bắt buộc ranh giới từ đầy đủ)
const EMOTION_DICTIONARY_ASCII: Array<{ pattern: RegExp; en: string }> = [
  { pattern: /\b(?:quat|het|gao|tuc gian|phan no|gay gat|gat gong)\b/, en: 'angry and confrontational' },
  { pattern: /\b(?:buc xuc|phan uat|bat binh|buc tuc)\b/, en: 'frustrated and indignant' },
  { pattern: /\b(?:chua chat|cham biem|mia xia)\b/, en: 'bitter and sarcastic' },
  { pattern: /\b(?:mia mai|cuoi mia|che gieu|coi thuong|khinh thuong|trich thuong)\b/, en: 'mocking and dismissive' },
  { pattern: /\b(?:buong bo|lanh lung|nghiem giong|nghiem nghi|dut khoat|gia truong|me tin)\b/, en: 'stern and firm' },
  { pattern: /\b(?:hoang hot|hoang loan|gap gap|lo lang|so hai|dau don|dau lam)\b/, en: 'distressed and urgent' },
  { pattern: /\b(?:quyet doan|kien quyet|manh me)\b/, en: 'determined and resolute' },
  { pattern: /\b(?:bat ngo|sung so)\b/, en: 'surprised and startled' },
  { pattern: /\b(?:buon|nghen ngao|khoc|tui than)\b/, en: 'sorrowful and heartfelt' },
  { pattern: /\b(?:chan thanh|truc dien|keu goi|chia se)\b/, en: 'sincere and reflective' },
  { pattern: /\b(?:cang thang|nin tho|cam)\b/, en: 'tense and suspended' },
  { pattern: /\b(?:binh tinh|nhe nhang|am ap)\b/, en: 'calm and gentle' }
];

const HAS_VI_DIACRITICS_RE = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;

const HAND_TABLE_ACTION_RE =
  /(?:^|[^\p{L}])(?:bàn\s*tay|nắm\s*chặt|siết\s*tay|siết|đặt\s*tay|đập\s*bàn|gõ\s*bàn|chén|đũa|mâm\s*cơm|điện\s*thoại|tờ\s*giấy|hộp\s*gỗ|chìa\s*khóa|cầm)(?=$|[^\p{L}])/iu;

const LOCOMOTION_OR_BAG_ACTION_RE =
  /(?:^|[^\p{L}])(?:xách\s*túi|cầm\s*túi|lấy\s*túi|ôm\s*túi|đẩy\s*bát|quay\s*người|đi\s*ra\s*cửa|ra\s*cửa|gom\s*đồ|thu\s*dọn|bước\s*đi|bước\s*ra|rời\s*đi|quay\s*lưng\s*bước|đứng\s*dậy\s*bước|chạy\s*ra|bước\s*xuống|grab(?:bing|s)?\s+(?:the\s+|her\s+|his\s+)?bag|push(?:ing|es)?\s+(?:the\s+|her\s+|his\s+)?(?:rice\s+)?bowl|turn(?:ing|s)?\s+(?:around|away)|pack(?:ing|s)?|walk(?:ing|s)?\s+(?:away|out)|step(?:ping|s)?\s+out|exit(?:ing|s)?|leav(?:ing|es?))(?=$|[^\p{L}])/iu;

const EXIT_WITH_DOOR_ACTION_RE =
  /(?:^|[^\p{L}])(?:mở\s*cửa|bước\s*ra\s*cửa|rời\s*khỏi|đi\s*ra\s*ngoài|ra\s*cửa|open(?:ing|s)?\s+(?:the\s+)?door|exit(?:ing|s)?\s+(?:the\s+)?room|leav(?:ing|es?)\s+(?:the\s+)?(?:room|house))(?=$|[^\p{L}])/iu;

/**
 * Validator cỡ cảnh bắt buộc (Pha 2 — Nhóm 4):
 * - Shot có thoại `on_camera_lipsync` + hành động tay/đạo cụ trên bàn (như 3G) -> nâng từ `insert_detail` lên `medium_shot`.
 * - Shot có thoại `on_camera_lipsync` thuần -> cấm `insert_detail`, nâng lên `medium_closeup`.
 * - Hành động di chuyển / cầm túi (như 3F) -> cấm `closeup_reaction`, chuyển sang `medium_shot`.
 * - Hành động mở cửa / rời đi khi còn người ở bàn (như 4C) -> nâng từ bó eo lên `medium_wide`.
 */
export function enforceFramingRulesForShot(params: {
  cameraAngle: OfflineCameraAngle;
  isSilent: boolean;
  stageDirectionVi?: string;
  presentCount: number;
  sceneParticipantCount?: number;
}): OfflineCameraAngle {
  let angle = params.cameraAngle;
  const dirNorm = String(params.stageDirectionVi || '').normalize('NFC').toLocaleLowerCase('vi-VN');
  const hasHandTableAction = Boolean(dirNorm && HAND_TABLE_ACTION_RE.test(dirNorm));
  const hasLocomotionOrBag = Boolean(dirNorm && LOCOMOTION_OR_BAG_ACTION_RE.test(dirNorm));
  const hasExitDoor = Boolean(dirNorm && EXIT_WITH_DOOR_ACTION_RE.test(dirNorm));
  const othersInScene = Math.max(params.presentCount, params.sceneParticipantCount || 0) >= 2;

  if (!params.isSilent && angle === 'insert_detail') {
    angle = hasHandTableAction ? 'medium_shot' : 'medium_closeup';
  }
  if (angle === 'closeup_reaction' && hasLocomotionOrBag) {
    angle = 'medium_shot';
  }
  if (
    hasExitDoor &&
    othersInScene &&
    (angle === 'medium_two_shot' ||
      angle === 'medium_shot' ||
      angle === 'medium_closeup' ||
      angle === 'over_the_shoulder')
  ) {
    angle = 'medium_wide';
  }
  if (
    params.presentCount === 1 &&
    (angle === 'medium_two_shot' || angle === 'over_the_shoulder')
  ) {
    angle = params.isSilent ? 'closeup_reaction' : 'medium_closeup';
  }
  return angle;
}

export function mapStageDirectionAndEmotionToEnglish(
  stageDirectionVi: string,
  emotionToneVi: string,
  options?: { presentCount?: number }
): {
  actionEn: string;
  emotionEn: string;
  hasMajorAction: boolean;
  cameraHint?: OfflineCameraAngle;
  needsPolish: boolean;
} {
  const dirKey = normalizeAsciiKey(stageDirectionVi);
  const emoRawVi = String(emotionToneVi || '').normalize('NFC').toLocaleLowerCase('vi-VN').trim();
  const dirRawVi = String(stageDirectionVi || '').normalize('NFC').toLocaleLowerCase('vi-VN').trim();
  const combinedVi = `${emoRawVi} ${dirRawVi}`.trim();
  const emoKey = normalizeAsciiKey(emotionToneVi);
  const presentCount = options?.presentCount;

  const matchedActions: string[] = [];
  let hasMajorAction = false;
  let cameraHint: OfflineCameraAngle | undefined;

  if (dirKey) {
    for (const entry of ACTION_DICTIONARY) {
      if (entry.minChars && presentCount !== undefined && presentCount < entry.minChars) {
        continue;
      }
      if (entry.pattern.test(dirKey)) {
        matchedActions.push(entry.en);
        if (entry.major) hasMajorAction = true;
        if (!cameraHint && entry.cameraHint) cameraHint = entry.cameraHint;
      }
    }
  }

  let emotionEn = 'natural restrained emotion';
  let matchedEmotion = false;

  if (combinedVi) {
    // Luôn ưu tiên khớp tiếng Việt có dấu + ranh giới từ để tránh "coi thường" -> "thương" hoặc "buông bỏ" -> "buồn"
    if (HAS_VI_DIACRITICS_RE.test(combinedVi)) {
      for (const entry of EMOTION_DICTIONARY_VI) {
        if (entry.pattern.test(combinedVi)) {
          emotionEn = entry.en;
          matchedEmotion = true;
          break;
        }
      }
    } else {
      const combinedAscii = `${emoKey} ${dirKey}`;
      for (const entry of EMOTION_DICTIONARY_ASCII) {
        if (entry.pattern.test(combinedAscii)) {
          emotionEn = entry.en;
          matchedEmotion = true;
          break;
        }
      }
    }
  }

  const needsPolish = Boolean(dirKey && matchedActions.length === 0) || Boolean(emoKey && !matchedEmotion);
  const actionEn =
    matchedActions.length > 0
      ? matchedActions.slice(0, 2).join(', ')
      : dirKey
        ? 'reacting naturally with subtle body language'
        : 'speaking naturally in frame';

  return {
    actionEn,
    emotionEn,
    hasMajorAction,
    cameraHint,
    needsPolish
  };
}

function inferCharacterGenderStrict(ch?: ChannelCharacter | null): 'female' | 'male' {
  const rawName = String(ch?.name || '').toLocaleLowerCase('vi-VN');
  const rawRole = String(ch?.roleVi || '').toLocaleLowerCase('vi-VN');
  const rawDna = String(ch?.visualDnaVi || '').toLocaleLowerCase('vi-VN');
  const combinedRaw = `${rawRole} ${rawDna}`;

  // Loại bỏ "việt nam", "miền nam" và cụm "mẹ chồng/chị chồng/em chồng/nhà chồng" để tránh false-positive sang nam
  const sanitizedForMale = combinedRaw
    .replace(/việt\s*nam|viet\s*nam/g, ' ')
    .replace(/giọng\s*(?:miền\s*)?nam|miền\s*nam|phía\s*nam/g, ' ')
    .replace(/chồng(?=\s|$|,|\.)/g, (match, offset, str) => {
      const prefix = str.slice(Math.max(0, offset - 8), offset);
      return /(?:mẹ|chị|em|nhà|cô|bà)\s*$/.test(prefix) ? ' ' : match;
    });

  const explicitFemale = /(?:^|[\s,(;/])(nữ|phụ\s*nữ|con\s*dâu|mẹ\s*chồng|female|woman|mang\s*thai|bầu)(?=$|[\s,);/])/.test(combinedRaw);
  const explicitMale = /(?:^|[\s,(;/])(nam|đàn\s*ông|bố\s*chồng|cha\s*chồng|male|man)(?=$|[\s,);/])/.test(sanitizedForMale);
  if (explicitFemale && !explicitMale) return 'female';
  if (explicitMale && !explicitFemale) return 'male';

  const firstToken = rawName.trim().split(/\s+/)[0] || '';
  if (['bà', 'cô', 'chị', 'mẹ', 'má', 'dì', 'mợ'].includes(firstToken)) return 'female';
  if (['ông', 'chú', 'anh', 'bố', 'cha', 'ba', 'cậu'].includes(firstToken)) return 'male';

  if (/(?:^|[\s,(])(mẹ|má|em\s*gái|chị\s*gái|con\s*dâu|nàng\s*dâu)(?=$|[\s,)])/.test(combinedRaw)) return 'female';
  if (/(?:^|[\s,(])(chồng|bố|cha|anh\s*trai|em\s*trai)(?=$|[\s,)])/.test(sanitizedForMale)) return 'male';
  return 'female';
}

function isCharacterPregnant(ch?: ChannelCharacter | null): boolean {
  const combined = `${ch?.roleVi || ''} ${ch?.visualDnaVi || ''} ${ch?.visualDnaEn || ''}`.toLocaleLowerCase('vi-VN');
  return /(?:^|[\s,(])(bầu|mang\s*thai|thai\s*phụ|pregnant|maternity)(?=$|[\s,)])/.test(combined);
}

/**
 * Fallback tiếng Anh trung tính sạch cho Nhân vật khi Character Bible chưa có `*En`.
 * Tuyệt đối KHÔNG nối chuỗi tiếng Việt thô `visualDnaVi` vào `base_prompt_en`.
 */
export function buildSafeCharacterPromptEn(ch?: ChannelCharacter | null): {
  dnaEn: string;
  outfitEn: string;
  propsEn: string;
  usedFallback: boolean;
} {
  const cleanDna = sanitizeStrictEnglishFragment(ch?.visualDnaEn);
  const cleanOutfit = sanitizeStrictEnglishFragment(ch?.defaultOutfitEn);
  const cleanProps = sanitizeStrictEnglishFragment(ch?.signaturePropsEn);

  if (cleanDna && cleanOutfit) {
    return {
      dnaEn: cleanDna,
      outfitEn: cleanOutfit,
      propsEn: cleanProps,
      usedFallback: false
    };
  }

  const isMale = inferCharacterGenderStrict(ch) === 'male';
  const metaKey = normalizeAsciiKey(`${ch?.roleVi || ''} ${ch?.visualDnaVi || ''} ${ch?.name || ''}`);
  const ageMatch = metaKey.match(/\b(\d{1,3})\s*tuoi\b/);
  const age = ageMatch ? Number.parseInt(ageMatch[1], 10) : 0;

  const fallbackDna =
    age >= 1 && age <= 120
      ? `${age}-year-old Vietnamese ${isMale ? 'man' : 'woman'}, natural authentic facial features`
      : `adult Vietnamese ${isMale ? 'man' : 'woman'}, natural authentic facial features`;
  const isPregnant = isCharacterPregnant(ch);
  const fallbackOutfit = isPregnant
    ? 'modest everyday maternity dress'
    : 'simple everyday Vietnamese home attire';

  return {
    dnaEn: cleanDna || fallbackDna,
    outfitEn: cleanOutfit || fallbackOutfit,
    propsEn: cleanProps,
    usedFallback: true
  };
}

const PAREN_SCENE_ANNOTATION_RE =
  /\s*(?:\(\s*(?:Cảnh|Phân\s*cảnh|Scene)\s*\d+[^)]*\)|\[\s*(?:Cảnh|Phân\s*cảnh|Scene)\s*\d+[^\]]*\])\s*/giu;
const SCENE_LABEL_TAG_RE =
  /\b(?:Cảnh|Scene)\s*\d+(?:\s*(?:&|,|\/|-|–|—|và)\s*\d+)*\s*[:/\-–—]?\s*/gi;
const ENGLISH_NON_PHYSICAL_CLAUSE_RE =
  /\b(?:Time|Lighting|Atmosphere)\s*:[^.;|\n]*/gi;

function stripSceneAnnotationAndParens(text: string): string {
  return String(text || '')
    .normalize('NFC')
    .replace(PAREN_SCENE_ANNOTATION_RE, ' ')
    .replace(SCENE_LABEL_TAG_RE, ' ')
    .replace(/\(\s*front\s*porch[^)]*\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[,;.\-\s]+|[,;.\-\s]+$/g, '')
    .trim();
}

/**
 * Chỉ trích phần mô tả địa điểm và không gian vật lý (dòng "Địa điểm:" và "Không gian:"),
 * loại bỏ hoàn toàn "Thời gian:", "Ánh sáng:", "Không khí:", ghi chú `(Cảnh N: ...)` và nhãn "Cảnh 1 & 2 / Cảnh 3".
 */
export function extractPhysicalLocationDescriptionVi(rawVi: string): string {
  const normalized = String(rawVi || '')
    .normalize('NFC')
    .replace(/\r\n/g, '\n')
    .replace(PAREN_SCENE_ANNOTATION_RE, ' ')
    .trim();
  if (!normalized) return '';

  const hasLabeledFields =
    /(?:Địa\s*điểm|Không\s*gian|Thời\s*gian|Ánh\s*sáng|Không\s*khí)\s*:/i.test(normalized);

  if (!hasLabeledFields) {
    return normalized
      .replace(SCENE_LABEL_TAG_RE, ' ')
      .replace(ENGLISH_NON_PHYSICAL_CLAUSE_RE, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[,;.\-\s]+|[,;.\-\s]+$/g, '')
      .trim();
  }

  // Tách theo dòng / dấu phân cách có kèm nhãn
  const segments = normalized
    .replace(/\s+(?=(?:Địa\s*điểm|Không\s*gian|Thời\s*gian|Ánh\s*sáng|Không\s*khí)\s*:)/gi, '\n')
    .split(/\n|;|\|/g)
    .map((line) => line.replace(/^[\s\-•*]+/, '').trim())
    .filter(Boolean);

  const keptParts: string[] = [];
  const seenKeys = new Set<string>();
  for (const seg of segments) {
    const cleanSeg = stripSceneAnnotationAndParens(seg);
    const matchPlace = cleanSeg.match(/^(?:Địa\s*điểm|Không\s*gian)\s*:\s*(.+)$/i);
    if (matchPlace && matchPlace[1]) {
      const body = stripSceneAnnotationAndParens(matchPlace[1]);
      const bodyKey = body.toLocaleLowerCase('vi-VN');
      if (body && !seenKeys.has(bodyKey)) {
        seenKeys.add(bodyKey);
        keptParts.push(body);
      }
      continue;
    }
    // Bỏ qua hoàn toàn các nhãn thời gian, ánh sáng, không khí
    if (/^(?:Thời\s*gian|Ánh\s*sáng|Không\s*khí|Time|Lighting|Atmosphere)\s*:/i.test(cleanSeg)) {
      continue;
    }
  }

  return keptParts.join('. ').replace(/\.{2,}/g, '.').trim();
}

/**
 * Fallback tiếng Anh trung tính sạch cho Bối cảnh khi Location Bible chưa có `*En`.
 * Tuyệt đối KHÔNG nối chuỗi tiếng Việt thô `settingDnaVi` vào `base_prompt_en`.
 */
export function buildSafeLocationPromptEn(loc?: ChannelLocation | null): {
  settingEn: string;
  lightingEn: string;
  propsEn: string;
  paletteEn: string;
  usedFallback: boolean;
} {
  const rawSettingEn = sanitizeStrictEnglishFragment(loc?.settingDnaEn);
  const cleanSetting = rawSettingEn
    ? stripSceneAnnotationAndParens(rawSettingEn.replace(ENGLISH_NON_PHYSICAL_CLAUSE_RE, ''))
        .replace(/\s*,\s*,+/g, ', ')
        .replace(/^[,;.\-\s]+|[,;.\-\s]+$/g, '')
        .trim()
    : '';
  const cleanLighting = sanitizeStrictEnglishFragment(loc?.lightingTimeEn);
  const cleanProps = sanitizeStrictEnglishFragment(loc?.keyPropsEn);
  const cleanPalette = sanitizeStrictEnglishFragment(loc?.colorPaletteEn);

  if (cleanSetting && cleanLighting) {
    return {
      settingEn: cleanSetting,
      lightingEn: cleanLighting,
      propsEn: cleanProps,
      paletteEn: cleanPalette,
      usedFallback: false
    };
  }

  const physicalVi = extractPhysicalLocationDescriptionVi(loc?.settingDnaVi || '');
  const key = normalizeAsciiKey(`${stripSceneAnnotationAndParens(loc?.nameVi || '')} ${physicalVi}`);
  const fullTimeKey = normalizeAsciiKey(`${loc?.nameVi || ''} ${loc?.settingDnaVi || ''}`);
  const isPorch = /\b(hien truoc|hien nha|mai hien|hien|bac them|san truoc|porch|veranda|doorstep)\b/.test(key);
  const hasDayCue = /\b(trua|sang|chieu|ban ngay|nang|binh minh|cuoi tuan)\b/.test(fullTimeKey);
  const isNight = !hasDayCue && /\b(dem|toi|khuya|giao thua)\b/.test(fullTimeKey);

  let fallbackSetting = 'modest Vietnamese residential interior';
  let fallbackProps = '';

  if (isPorch) {
    const hasClosedDoor = /cua chinh.*khep|khep.*cua chinh|cua da khep/.test(key);
    fallbackSetting = hasClosedDoor
      ? 'quiet Vietnamese semi-outdoor front porch under eaves outside the closed wooden main doorway'
      : 'quiet Vietnamese semi-outdoor front porch under eaves outside the main doorway';
    fallbackProps = hasClosedDoor ? 'closed wooden main door, low porch step' : 'wooden main doorway, low porch step';
  } else if (/phong khach|phong an/.test(key)) {
    const realItems: string[] = [];
    if (/ban an.*da trang.*xam.*chan dong/.test(key)) realItems.push('white-and-gray marble dining table with brass legs');
    else if (/ban an.*da trang/.test(key)) realItems.push('white marble dining table');
    else if (/ban an/.test(key)) realItems.push('family dining table');
    if (/mam com/.test(key)) realItems.push('Vietnamese meal tray');
    if (/tivi|ti vi/.test(key)) realItems.push('wall-mounted television');
    if (/tu go/.test(key)) realItems.push('wooden cabinet near the door');
    if (realItems.length > 0) {
      fallbackSetting = `modest Vietnamese living and dining room with ${realItems.join(', ')}`;
      fallbackProps = realItems.join(', ');
    } else {
      fallbackSetting = 'modest rural Vietnamese living room with wooden furniture';
    }
  } else if (/bep/.test(key)) fallbackSetting = 'simple everyday Vietnamese home kitchen';
  else if (/phong ngu/.test(key)) fallbackSetting = 'quiet modest Vietnamese bedroom';
  else if (/san|vuon|ngo/.test(key)) fallbackSetting = 'quiet Vietnamese house courtyard outside the front door';
  else if (/benh vien|phong kham/.test(key)) fallbackSetting = 'clean Vietnamese hospital corridor';

  const fallbackLighting = isPorch
    ? isNight
      ? 'warm dim porch light with dark night exterior'
      : 'soft natural outdoor daylight/shade under porch eaves'
    : isNight
      ? 'warm overhead indoor LED light with dark night exterior'
      : 'soft natural daylight indoors';

  return {
    settingEn: cleanSetting || fallbackSetting,
    lightingEn: cleanLighting || fallbackLighting,
    propsEn: cleanProps || fallbackProps,
    paletteEn: cleanPalette || 'natural muted warm tones',
    usedFallback: true
  };
}

// ============================================================
// SUBTITLE WRAPPER (≤ 2 dòng, chống rớt 1 chữ đơn, SILENT = "")
// ============================================================

const VI_UNBREAKABLE_COMPOUNDS: string[] = [
  'ra ở riêng',
  'ở riêng',
  'lớn hơn',
  'nhỏ hơn',
  'mâm cơm',
  'ngồi chung',
  'cả nhà',
  'người ngoài',
  'đàn ông',
  'phụ nữ',
  'không được',
  'chồng con',
  'con dâu',
  'mẹ chồng',
  'bố mẹ',
  'vợ chồng',
  'gia đình',
  'hôm nay',
  'ngày mai',
  'không bao giờ',
  'từ hôm nay',
  'quay lại',
  'tờ giấy',
  'cấp cứu',
  'bệnh viện'
];

function breaksUnbreakableCompound(words: string[], splitIndex: number): boolean {
  const cleanWord = (w: string) =>
    w
      .normalize('NFC')
      .toLocaleLowerCase('vi-VN')
      .replace(/^["“‘(]+|[.,!?;:…"”’)]+$/g, '');
  const tokens = words.map(cleanWord);
  for (const phrase of VI_UNBREAKABLE_COMPOUNDS) {
    const pTokens = phrase.split(' ');
    const pLen = pTokens.length;
    for (let start = Math.max(0, splitIndex - pLen + 1); start < splitIndex; start += 1) {
      if (start + pLen > tokens.length) continue;
      let matched = true;
      for (let k = 0; k < pLen; k += 1) {
        if (tokens[start + k] !== pTokens[k]) {
          matched = false;
          break;
        }
      }
      if (matched) return true;
    }
  }
  return false;
}

export function wrapCaptionMaxTwoLines(rawText: string, maxCharsPerLine = 40): string {
  const clean = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';

  const words = clean.split(' ').filter(Boolean);
  if (words.length <= 4 || clean.length <= maxCharsPerLine) {
    return clean;
  }

  // 1. CHỈ ưu tiên ngắt ngay SAU dấu câu (!, ?, ., ,, ;) khi dấu câu nằm trong khoảng 35%–70% TỔNG SỐ TỪ
  //    và KHÔNG cắt đôi cụm từ ghép tiếng Việt.
  const totalWords = words.length;
  let bestPunctSplit = -1;
  let bestWordRatioDist = Number.POSITIVE_INFINITY;

  for (let i = 0; i < totalWords - 2; i += 1) {
    const endsWithPunct = /[!?.,;…]+["”’)]*$/.test(words[i]);
    if (!endsWithPunct) continue;
    const ratio = (i + 1) / totalWords;
    if (ratio >= 0.35 && ratio <= 0.7 && !breaksUnbreakableCompound(words, i + 1)) {
      const dist = Math.abs(ratio - 0.5);
      if (dist < bestWordRatioDist) {
        bestWordRatioDist = dist;
        bestPunctSplit = i + 1;
      }
    }
  }

  if (bestPunctSplit >= 1 && bestPunctSplit <= totalWords - 2) {
    const line1 = words.slice(0, bestPunctSplit).join(' ');
    const line2 = words.slice(bestPunctSplit).join(' ');
    return `${line1}\n${line2}`;
  }

  // 2. Fallback: chọn điểm chia cân bằng nhất, phạt nặng nếu cắt đôi từ ghép tiếng Việt hoặc vượt độ rộng dòng
  let bestSplit = Math.ceil(words.length / 2);
  let bestScore = Number.POSITIVE_INFINITY;

  for (let i = 2; i <= words.length - 2; i += 1) {
    const l1 = words.slice(0, i).join(' ');
    const l2 = words.slice(i).join(' ');
    const diff = Math.abs(l1.length - l2.length);
    const fits = l1.length <= maxCharsPerLine + 12 && l2.length <= maxCharsPerLine + 12;
    const breaksCompound = breaksUnbreakableCompound(words, i);
    const score = diff + (fits ? 0 : 40) + (breaksCompound ? 200 : 0);
    if (score < bestScore) {
      bestScore = score;
      bestSplit = i;
    }
  }

  const safeSplit = Math.max(1, Math.min(words.length - 2, bestSplit));
  const line1 = words.slice(0, safeSplit).join(' ');
  const line2 = words.slice(safeSplit).join(' ');
  return `${line1}\n${line2}`;
}

export function estimateLineDurationSec(lineVi: string): number {
  const wc = countWords(lineVi);
  return Math.max(OFFLINE_MIN_CLIP_DURATION_SEC, round1(wc / OFFLINE_WORDS_PER_SEC));
}

export function estimateSilentDurationSec(stageDirectionVi: string): number {
  const wc = countWords(stageDirectionVi);
  const raw = 2.0 + Math.min(1.5, wc * 0.08);
  return Math.max(OFFLINE_SILENT_MIN_SEC, Math.min(OFFLINE_SILENT_MAX_SEC, round1(raw)));
}

// ============================================================
// EXTRACT SCRIPT DATA + SMART TURN GROUPING
// ============================================================

function extractScriptLines(scriptResult?: AgentResultPayload | null): ScriptInputLine[] {
  const platform = (scriptResult?.platform || {}) as Record<string, unknown>;
  const rawLines = Array.isArray(platform.dialogue_lines) ? platform.dialogue_lines : [];
  if (rawLines.length > 0) {
    return rawLines.map((row, idx) => {
      const r = (row || {}) as Record<string, unknown>;
      return {
        scene_no: Math.max(1, Math.round(Number(r.scene_no) || 1)),
        speaker_code: String(r.speaker_code || (String(r.line_vi || '').trim() ? 'CHAR_01' : 'SILENT')).trim().toUpperCase(),
        speaker_name: String(r.speaker_name || '').trim() || `Dòng ${idx + 1}`,
        emotion_tone: String(r.emotion_tone || '').trim(),
        stage_direction: String(r.stage_direction || '').trim(),
        line_vi: String(r.line_vi || '').trim()
      };
    });
  }

  // Fallback nhẹ nếu Bước 4 chỉ có 5 phần narrator script (chưa có dialogue_lines)
  const s = (platform.script || {}) as Record<string, unknown>;
  const fallbackParts: Array<{ text: string; scene: number }> = [
    { text: String(s.hook || '').trim(), scene: 1 },
    { text: String(s.problem || '').trim(), scene: 1 },
    { text: String(s.main || '').trim(), scene: 2 },
    { text: String(s.climax || '').trim(), scene: 3 },
    { text: String(s.cta || '').trim(), scene: 4 }
  ].filter((p) => p.text.length > 0);

  return fallbackParts.map((p) => ({
    scene_no: p.scene,
    speaker_code: 'NARRATOR',
    speaker_name: 'Người kể chuyện',
    emotion_tone: '',
    stage_direction: '',
    line_vi: p.text
  }));
}

function extractSceneLocationMap(
  scriptResult: AgentResultPayload | null | undefined,
  locations: ChannelLocation[]
): Map<number, string> {
  const map = new Map<number, string>();
  const core = (scriptResult?.core || {}) as Record<string, unknown>;
  const meta = core.raw_convert_meta as { sceneLocations?: Array<{ scene_no: number; location_code: string }> } | undefined;
  if (Array.isArray(meta?.sceneLocations)) {
    for (const entry of meta.sceneLocations) {
      if (entry?.scene_no && entry?.location_code) {
        map.set(Number(entry.scene_no), String(entry.location_code).trim().toUpperCase());
      }
    }
  }
  if (map.size === 0 && locations[0]?.code) {
    map.set(1, locations[0].code.toUpperCase());
  }
  return map;
}

function extractSceneTimeLabelMap(
  scriptResult?: AgentResultPayload | null
): Map<number, string> {
  const map = new Map<number, string>();
  const core = (scriptResult?.core || {}) as Record<string, unknown>;
  const meta = core.raw_convert_meta as
    | { sceneLocations?: Array<{ scene_no: number; time_label?: string }> }
    | undefined;
  if (Array.isArray(meta?.sceneLocations)) {
    for (const entry of meta.sceneLocations) {
      if (entry?.scene_no && entry?.time_label) {
        map.set(
          Number(entry.scene_no),
          String(entry.time_label).replace(/[:\s]+$/g, '').trim()
        );
      }
    }
  }
  return map;
}

function extractDirectToCameraScenes(scriptResult?: AgentResultPayload | null): Set<number> {
  const set = new Set<number>();
  const core = (scriptResult?.core || {}) as Record<string, unknown>;
  const meta = core.raw_convert_meta as
    | { sceneLocations?: Array<{ scene_no: number; is_direct_to_camera?: boolean }> }
    | undefined;
  if (Array.isArray(meta?.sceneLocations)) {
    for (const entry of meta.sceneLocations) {
      if (entry?.scene_no && entry?.is_direct_to_camera === true) {
        set.add(Number(entry.scene_no));
      }
    }
  }
  return set;
}

function extractMorningScenesFromScript(
  scriptResult: AgentResultPayload | null | undefined,
  lines: ScriptInputLine[]
): Set<number> {
  const set = new Set<number>();
  const core = (scriptResult?.core || {}) as Record<string, unknown>;
  const meta = core.raw_convert_meta as
    | {
        sceneLocations?: Array<{
          scene_no: number;
          location_name?: string;
          scene_heading?: string;
          time_label?: string;
          title?: string;
        }>;
      }
    | undefined;

  if (Array.isArray(meta?.sceneLocations)) {
    for (const entry of meta.sceneLocations) {
      if (!entry?.scene_no) continue;
      const combined = normalizeAsciiKey(
        `${entry.scene_heading || ''} ${entry.time_label || ''} ${entry.location_name || ''} ${entry.title || ''}`
      );
      if (MORNING_LIGHTING_RE.test(combined)) {
        set.add(Number(entry.scene_no));
      }
    }
  }

  for (const line of lines) {
    if (MORNING_LIGHTING_RE.test(normalizeAsciiKey(line.stage_direction))) {
      set.add(Number(line.scene_no));
    }
  }

  return set;
}

function normalizeViMatchText(input: string): string {
  return String(input || '')
    .normalize('NFC')
    .toLocaleLowerCase('vi-VN')
    .replace(/\s+/g, ' ')
    .trim();
}

function filterActiveScriptCharacters(
  lines: ScriptInputLine[],
  characters: ChannelCharacter[]
): ChannelCharacter[] {
  const activeCodes = new Set<string>();
  for (const line of lines) {
    const code = String(line.speaker_code || '').trim().toUpperCase();
    if (code && code !== 'SILENT' && /^CHAR_\d+$/i.test(code)) {
      activeCodes.add(code);
    }
  }
  if (activeCodes.size === 0) return [];
  return characters.filter((c) => activeCodes.has(c.code.toUpperCase()));
}

function collectActiveSpeakerCodesFromTurns(turns: OfflineTurnUnit[]): Set<string> {
  const activeCodes = new Set<string>();
  for (const t of turns) {
    const code = String(t.speakerCode || '').trim().toUpperCase();
    if (!t.isSilent && code && code !== 'SILENT' && /^CHAR_\d+$/i.test(code)) {
      activeCodes.add(code);
    }
  }
  return activeCodes;
}

function findMentionedCharacterCodes(
  stageDirectionVi: string,
  characters: ChannelCharacter[]
): string[] {
  const rawDir = String(stageDirectionVi || '').trim();
  if (!rawDir || characters.length === 0) return [];

  // Giữ nguyên dấu tiếng Việt để tránh đụng độ từ vựng phổ biến (vd: "đứng" ≠ "Dũng", "bà" ≠ "ba")
  const normDir = normalizeViMatchText(rawDir);
  if (!normDir) return [];

  // Tạo danh sách cụm tìm kiếm ưu tiên dài nhất & tên đầy đủ trước để tránh "bà hạnh" (hoặc tên rút gọn của "bà hạnh") khớp nhầm vào "hạnh"
  interface AliasCandidate {
    code: string;
    normPhrase: string;
    hasHonorific: boolean;
    isShortStripped: boolean;
  }

  const HONORIFIC_WORDS = new Set(['bà', 'ông', 'chú', 'cô', 'bác', 'cụ', 'dì', 'mợ', 'cậu']);
  const candidates: AliasCandidate[] = [];

  for (const ch of characters) {
    const code = ch.code.toUpperCase();
    const rawName = String(ch.name || '').trim();
    const displayName = rawName.replace(/\([^)]*\)/g, '').trim();
    const displayTokens = displayName.split(/\s+/).filter(Boolean);
    const firstLower = displayTokens[0] ? normalizeViMatchText(displayTokens[0]) : '';
    const charHasHonorific = HONORIFIC_WORDS.has(firstLower);

    const addCandidate = (phrase: string, hasHonorific: boolean, isShortStripped = false) => {
      const normPhrase = normalizeViMatchText(phrase);
      if (normPhrase.length < 2) return;
      candidates.push({ code, normPhrase, hasHonorific, isShortStripped });
    };

    addCandidate(code, false, false);
    if (displayName) addCandidate(displayName, charHasHonorific, false);

    // Các alias trong ngoặc đơn: "Bà Tuyết (Mẹ chồng)" -> "Mẹ chồng"
    for (const m of rawName.matchAll(/\(([^)]+)\)/g)) {
      for (const part of (m[1] || '').split(/[,;/|]/)) {
        addCandidate(part.trim(), false, false);
      }
    }

    // Tên riêng bỏ kính ngữ (ưu tiên thấp hơn tên đầy đủ nếu trùng chuỗi, vd: "Hạnh" vs "Bà Hạnh")
    if (charHasHonorific && displayTokens.length >= 2) {
      const shortName = displayTokens.slice(1).join(' ');
      if (normalizeViMatchText(shortName).length >= 2) {
        addCandidate(shortName, false, true);
      }
    }
  }

  // Sắp xếp dài nhất trước; nếu cùng độ dài, ưu tiên tên đầy đủ / alias chính trước tên rút gọn bỏ kính ngữ
  candidates.sort((a, b) => {
    if (b.normPhrase.length !== a.normPhrase.length) return b.normPhrase.length - a.normPhrase.length;
    if (a.isShortStripped !== b.isShortStripped) return a.isShortStripped ? 1 : -1;
    return 0;
  });

  // Tìm vị trí xuất hiện trong normDir, mask vùng đã khớp bằng khoảng trắng
  let masked = ` ${normDir} `;
  const hits: Array<{ code: string; index: number }> = [];

  for (const cand of candidates) {
    const escaped = cand.normPhrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'gu');
    let m: RegExpExecArray | null;
    while ((m = re.exec(masked)) !== null) {
      hits.push({ code: cand.code, index: m.index });
      // Che vùng vừa khớp để không double-match alias ngắn hơn
      const spaces = ' '.repeat(cand.normPhrase.length);
      masked = `${masked.slice(0, m.index)}${spaces}${masked.slice(m.index + cand.normPhrase.length)}`;
    }
  }

  hits.sort((a, b) => a.index - b.index);
  const ordered: string[] = [];
  for (const h of hits) {
    if (!ordered.includes(h.code)) ordered.push(h.code);
  }
  return ordered;
}

export function buildOfflineTurnsFromScript(params: {
  scriptResult?: AgentResultPayload | null;
  locations: ChannelLocation[];
  characters?: ChannelCharacter[];
  groupingMode?: OfflineGroupingMode;
  useKenBurnsForStaticSilent?: boolean;
}): OfflineTurnUnit[] {
  const lines = extractScriptLines(params.scriptResult);
  const sceneLocationMap = extractSceneLocationMap(params.scriptResult, params.locations);
  const sceneTimeLabelMap = extractSceneTimeLabelMap(params.scriptResult);
  const directToCameraScenes = extractDirectToCameraScenes(params.scriptResult);
  const morningScenes = extractMorningScenesFromScript(params.scriptResult, lines);
  const defaultLocationCode = params.locations[0]?.code?.toUpperCase() || 'LOC_01';
  const groupingMode: OfflineGroupingMode = params.groupingMode || 'smart_turn';
  return groupScriptLinesIntoTurns({
    lines,
    groupingMode,
    useKenBurnsForStaticSilent: params.useKenBurnsForStaticSilent ?? (groupingMode === 'quota_saver'),
    sceneLocationMap,
    sceneTimeLabelMap,
    defaultLocationCode,
    directToCameraScenes,
    morningScenes,
    characters: params.characters
  });
}

const ANGLE_ROTATION: OfflineCameraAngle[] = [
  'medium_two_shot',
  'over_the_shoulder',
  'closeup_reaction',
  'reverse_shot'
];

export function groupScriptLinesIntoTurns(params: {
  lines: ScriptInputLine[];
  groupingMode: OfflineGroupingMode;
  useKenBurnsForStaticSilent?: boolean;
  sceneLocationMap: Map<number, string>;
  sceneTimeLabelMap?: Map<number, string>;
  defaultLocationCode: string;
  directToCameraScenes?: Set<number>;
  morningScenes?: Set<number>;
  characters?: ChannelCharacter[];
}): OfflineTurnUnit[] {
  const {
    lines,
    groupingMode,
    sceneLocationMap,
    sceneTimeLabelMap,
    defaultLocationCode,
    directToCameraScenes,
    morningScenes,
    characters = []
  } = params;
  const useKenBurnsForStaticSilent =
    params.useKenBurnsForStaticSilent ?? (groupingMode === 'quota_saver');
  if (lines.length === 0) return [];
  // CHỈ quét tên/alias trong tập nhân vật thực sự xuất hiện trong dialogue_lines Bước 4 (tuyệt đối không rò rỉ Bible ngoài kịch bản)
  const activeScriptCharacters = filterActiveScriptCharacters(lines, characters);

  interface DraftGroup {
    sceneNo: number;
    isSilent: boolean;
    speakerCode: string;
    speakerName: string;
    isClusterMaster: boolean;
    lines: ScriptInputLine[];
    estimatedDurationSec: number;
  }

  const groups: DraftGroup[] = [];
  let prevLineClusterKey = '';

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    const isSilent = line.speaker_code === 'SILENT' || !line.line_vi.trim();
    const lineDur = isSilent
      ? estimateSilentDurationSec(line.stage_direction)
      : estimateLineDurationSec(line.line_vi);
    const mapped = mapStageDirectionAndEmotionToEnglish(line.stage_direction, line.emotion_tone);
    const hasNewAction = hasNewPhysicalActionDirection(line.stage_direction);

    const lineLocCode = sceneLocationMap.get(line.scene_no) || defaultLocationCode || 'LOC_01';
    const lineTimeNorm = normalizeAsciiKey(sceneTimeLabelMap?.get(line.scene_no) || '');
    const lineIsMorning = Boolean(
      morningScenes?.has(line.scene_no) || MORNING_LIGHTING_RE.test(normalizeAsciiKey(line.stage_direction))
    );
    const lineClusterKey = `${lineLocCode}::${lineTimeNorm || (lineIsMorning ? 'morning' : 'default')}`;
    const isClusterMasterLine = lineIdx === 0 || lineClusterKey !== prevLineClusterKey;
    prevLineClusterKey = lineClusterKey;

    const prev = groups[groups.length - 1];
    const sameSpeakerNonSilent =
      !isSilent &&
      Boolean(prev) &&
      !prev.isSilent &&
      prev.sceneNo === line.scene_no &&
      prev.speakerCode === line.speaker_code;

    const canMergeSmartTurn =
      groupingMode === 'smart_turn' &&
      sameSpeakerNonSilent &&
      !mapped.hasMajorAction &&
      !hasNewAction &&
      prev.estimatedDurationSec + lineDur <= OFFLINE_MAX_GROUPED_DURATION_SEC;

    let canMergeQuotaSaver = false;
    let quotaMergedDurationSec = 0;
    if (
      groupingMode === 'quota_saver' &&
      sameSpeakerNonSilent &&
      !line.stage_direction.trim() &&
      !(prev.isClusterMaster && isComplexClusterMasterAction(prev.lines[0]?.stage_direction || ''))
    ) {
      const prevCombinedText = prev.lines
        .map((l) => l.line_vi.trim())
        .filter(Boolean)
        .join(' ');
      const nextCombinedText = `${prevCombinedText} ${line.line_vi.trim()}`.trim();
      const combinedWords = countWords(nextCombinedText);
      const estCombinedDur = round1(combinedWords / QUOTA_SAVER_WORDS_PER_SEC);
      if (
        combinedWords <= QUOTA_SAVER_MAX_WORDS_PER_CLIP &&
        estCombinedDur <= QUOTA_SAVER_MAX_DURATION_SEC
      ) {
        canMergeQuotaSaver = true;
        quotaMergedDurationSec = estCombinedDur;
      }
    }

    if ((canMergeSmartTurn || canMergeQuotaSaver) && prev) {
      prev.lines.push(line);
      if (canMergeQuotaSaver) {
        const mergedDir = prev.lines
          .map((l) => l.stage_direction.trim())
          .filter(Boolean)
          .join(' ');
        const minDur = STRONG_ACTION_MIN_3S_RE.test(mergedDir) ? 3.0 : OFFLINE_MIN_CLIP_DURATION_SEC;
        prev.estimatedDurationSec = Math.min(
          QUOTA_SAVER_MAX_DURATION_SEC,
          Math.max(minDur, quotaMergedDurationSec)
        );
      } else {
        prev.estimatedDurationSec = round1(prev.estimatedDurationSec + lineDur);
      }
    } else {
      groups.push({
        sceneNo: line.scene_no,
        isSilent,
        speakerCode: isSilent ? 'SILENT' : line.speaker_code,
        speakerName: isSilent ? 'Hành động' : line.speaker_name,
        isClusterMaster: isClusterMasterLine,
        lines: [line],
        estimatedDurationSec:
          groupingMode === 'quota_saver' && !isSilent && STRONG_ACTION_MIN_3S_RE.test(line.stage_direction)
            ? Math.max(3.0, lineDur)
            : lineDur
      });
    }
  }

  // Đánh mã shot_code (1A, 1B, 2A...), xác định climax beat & camera angle
  const sceneCounter = new Map<number, number>();
  const scenePresentChars = new Map<number, Set<string>>();
  for (const g of groups) {
    if (!g.isSilent && /^CHAR_\d+$/i.test(g.speakerCode)) {
      if (!scenePresentChars.has(g.sceneNo)) scenePresentChars.set(g.sceneNo, new Set());
      scenePresentChars.get(g.sceneNo)!.add(g.speakerCode.toUpperCase());
    }
  }

  const maxScene = Math.max(...groups.map((g) => g.sceneNo), 1);
  const totalShotsInScene = new Map<number, number>();
  for (const g of groups) {
    totalShotsInScene.set(g.sceneNo, (totalShotsInScene.get(g.sceneNo) || 0) + 1);
  }

  let prevAnchorClusterKey = '';

  return groups.map((g, idx) => {
    const shotIdx = sceneCounter.get(g.sceneNo) || 0;
    sceneCounter.set(g.sceneNo, shotIdx + 1);
    const letter = String.fromCharCode(65 + (shotIdx % 26));
    const suffix = shotIdx >= 26 ? `${Math.floor(shotIdx / 26)}` : '';
    const shotCode = `${g.sceneNo}${letter}${suffix}`;

    const combinedLineVi = g.isSilent
      ? ''
      : g.lines
          .map((l) => l.line_vi.trim())
          .filter(Boolean)
          .join(' ');
    const stageDirectionVi = g.lines
      .map((l) => l.stage_direction.trim())
      .filter(Boolean)
      .join(' ');
    const nonEmptyTones = g.lines
      .map((l) => l.emotion_tone.trim())
      .filter(Boolean);
    const emotionToneVi =
      groupingMode === 'quota_saver' && nonEmptyTones.length > 1
        ? nonEmptyTones.reduce((best, cur) =>
            scoreEmotionIntensityVi(cur) > scoreEmotionIntensityVi(best) ? cur : best
          )
        : nonEmptyTones[0] || '';

    const mapped = mapStageDirectionAndEmotionToEnglish(stageDirectionVi, emotionToneVi);
    const isSingleLong =
      !g.isSilent &&
      (groupingMode === 'quota_saver'
        ? countWords(combinedLineVi) > QUOTA_SAVER_MAX_WORDS_PER_CLIP
        : g.lines.length === 1 && g.estimatedDurationSec > OFFLINE_LONG_SINGLE_LINE_SEC);

    const isDirectToCamera = Boolean(directToCameraScenes?.has(g.sceneNo));
    const prevGroup = idx > 0 ? groups[idx - 1] : null;
    const isSpeakerChange =
      Boolean(prevGroup) &&
      !g.isSilent &&
      !prevGroup!.isSilent &&
      prevGroup!.speakerCode !== g.speakerCode;

    const locationCode = sceneLocationMap.get(g.sceneNo) || defaultLocationCode || 'LOC_01';
    const sceneTimeNorm = normalizeAsciiKey(sceneTimeLabelMap?.get(g.sceneNo) || '');
    const isMorningCluster = Boolean(
      morningScenes?.has(g.sceneNo) || MORNING_LIGHTING_RE.test(normalizeAsciiKey(stageDirectionVi))
    );
    const anchorClusterKey = `${locationCode}::${sceneTimeNorm || (isMorningCluster ? 'morning' : 'default')}`;
    // Gộp chung 1 Master Anchor duy nhất cho các cảnh liên tiếp cùng (location_code, time_label)
    // (Cảnh 1–4 cùng ngồi bàn ăn LOC_04 dùng chung 1A; chỉ tạo Anchor mới khi đổi địa điểm hoặc mốc thời gian).
    const isSceneAnchor = idx === 0 || anchorClusterKey !== prevAnchorClusterKey;
    prevAnchorClusterKey = anchorClusterKey;

    const sceneTotal = totalShotsInScene.get(g.sceneNo) || 1;

    let cameraAngle: OfflineCameraAngle;
    if (isDirectToCamera) {
      // Cảnh nói trực diện ống kính: siết dần từ trung cảnh -> trung cận -> cận cảnh ở shot chốt CTA
      if (shotIdx === 0) {
        cameraAngle = 'medium_shot';
      } else if (shotIdx === sceneTotal - 1) {
        cameraAngle = 'closeup_reaction';
      } else {
        cameraAngle = 'medium_closeup';
      }
    } else if (isSceneAnchor) {
      cameraAngle = 'establishing_wide';
    } else {
      const candidate =
        mapped.cameraHint || ANGLE_ROTATION[Math.max(0, shotIdx - 1) % ANGLE_ROTATION.length];
      // Tuyệt đối KHÔNG gán reverse_shot nếu cùng người nói với shot liền trước (hoặc shot SILENT)
      if (candidate === 'reverse_shot' && !isSpeakerChange) {
        cameraAngle = 'closeup_reaction';
      } else {
        cameraAngle = candidate;
      }
    }
    const isClimaxBeat =
      (maxScene >= 2 && g.sceneNo === maxScene - 1 && shotIdx === sceneTotal - 1) ||
      (groups.length >= 2 && idx === groups.length - 2) ||
      /cao trao|tranh cai|het lon|khan cap|dau de|vo oi|quyet doan/.test(
        normalizeAsciiKey(`${combinedLineVi} ${stageDirectionVi} ${emotionToneVi}`)
      );

    // Xác định chính xác characters_present bằng cách quét stage_direction TRONG PHẠM VI activeScriptCharacters + ngữ cảnh góc máy
    const mentionedInDir = findMentionedCharacterCodes(stageDirectionVi, activeScriptCharacters);
    const hasSpeakerChar = !g.isSilent && /^CHAR_\d+$/i.test(g.speakerCode);
    const speakerUpper = hasSpeakerChar ? g.speakerCode.toUpperCase() : '';
    const isMultiPersonFraming =
      cameraAngle === 'establishing_wide' ||
      cameraAngle === 'medium_two_shot' ||
      cameraAngle === 'over_the_shoulder';

    const presentSet: string[] = [];
    const pushUnique = (code: string) => {
      const up = code.toUpperCase();
      if (up && /^CHAR_\d+$/i.test(up) && !presentSet.includes(up)) {
        presentSet.push(up);
      }
    };

    if (g.isSilent) {
      if (mentionedInDir.length > 0) {
        mentionedInDir.forEach(pushUnique);
      } else {
        Array.from(scenePresentChars.get(g.sceneNo) || []).slice(0, 2).forEach(pushUnique);
      }
    } else {
      if (speakerUpper) pushUnique(speakerUpper);
      // Thêm mọi nhân vật được nhắc trực tiếp trong stage_direction (vd: "đứng cạnh bà Tuyết", "đỡ lưng Hạnh")
      mentionedInDir.forEach(pushUnique);

      // Với medium_two_shot / over_the_shoulder, nếu mới có 1 NV và cảnh có >= 2 NV -> thêm người đối thoại liền kề
      if (
        (cameraAngle === 'medium_two_shot' || cameraAngle === 'over_the_shoulder') &&
        presentSet.length < 2 &&
        (scenePresentChars.get(g.sceneNo)?.size || 0) >= 2
      ) {
        let partnerCode = '';
        for (let back = idx - 1; back >= 0 && groups[back].sceneNo === g.sceneNo; back -= 1) {
          if (!groups[back].isSilent && /^CHAR_\d+$/i.test(groups[back].speakerCode) && groups[back].speakerCode.toUpperCase() !== speakerUpper) {
            partnerCode = groups[back].speakerCode.toUpperCase();
            break;
          }
        }
        if (!partnerCode) {
          for (let fwd = idx + 1; fwd < groups.length && groups[fwd].sceneNo === g.sceneNo; fwd += 1) {
            if (!groups[fwd].isSilent && /^CHAR_\d+$/i.test(groups[fwd].speakerCode) && groups[fwd].speakerCode.toUpperCase() !== speakerUpper) {
              partnerCode = groups[fwd].speakerCode.toUpperCase();
              break;
            }
          }
        }
        if (partnerCode) pushUnique(partnerCode);
      } else if (isMultiPersonFraming && presentSet.length === 0) {
        Array.from(scenePresentChars.get(g.sceneNo) || []).slice(0, 2).forEach(pushUnique);
      }
    }

    const charactersPresent = presentSet;

    // Đồng bộ góc máy qua validator Pha 2 (3G insert_detail+thoại -> medium_shot, 3F di chuyển/túi -> medium_shot, 4C mở cửa rời đi -> medium_wide, solo -> không dùng two-shot)
    cameraAngle = enforceFramingRulesForShot({
      cameraAngle,
      isSilent: g.isSilent,
      stageDirectionVi,
      presentCount: charactersPresent.length,
      sceneParticipantCount: scenePresentChars.get(g.sceneNo)?.size || 0
    });

    // Lọc lại actionEn theo đúng charactersPresent.length (chặn "holding hands protectively" lọt vào shot 1 mình như 1L)
    const mappedFinal = mapStageDirectionAndEmotionToEnglish(stageDirectionVi, emotionToneVi, {
      presentCount: charactersPresent.length
    });
    const isMorningScene = Boolean(
      morningScenes?.has(g.sceneNo) || MORNING_LIGHTING_RE.test(normalizeAsciiKey(stageDirectionVi))
    );

    const renderMode: OfflineRenderMode =
      g.isSilent &&
      useKenBurnsForStaticSilent &&
      isEligibleForStaticKenBurns(stageDirectionVi, emotionToneVi)
        ? 'static_ken_burns'
        : 'video';
    const finalEstimatedDurationSec =
      renderMode === 'static_ken_burns'
        ? Math.max(3.0, Math.min(OFFLINE_SILENT_MAX_SEC, round1(g.estimatedDurationSec)))
        : g.isSilent
          ? Math.max(OFFLINE_SILENT_MIN_SEC, Math.min(OFFLINE_SILENT_MAX_SEC, g.estimatedDurationSec))
          : Math.max(OFFLINE_MIN_CLIP_DURATION_SEC, g.estimatedDurationSec);

    return {
      sceneNo: g.sceneNo,
      shotIndexInScene: shotIdx,
      shotCode,
      isSceneAnchor,
      isSilent: g.isSilent,
      speakerCode: g.speakerCode,
      speakerName: g.speakerName,
      locationCode,
      combinedLineVi,
      sourceLineCount: g.lines.length,
      stageDirectionVi,
      emotionToneVi,
      estimatedDurationSec: finalEstimatedDurationSec,
      isLongSingleLine: isSingleLong,
      isClimaxBeat,
      isDirectToCamera,
      cameraAngle,
      charactersPresent,
      ...(isMorningScene ? { lightingOverrideEn: MORNING_LIGHTING_EN } : {}),
      mappedActionEn: mappedFinal.actionEn,
      mappedEmotionEn: mappedFinal.emotionEn,
      needsActionEnPolish: mappedFinal.needsPolish,
      ...(renderMode === 'static_ken_burns' ? { renderMode } : {})
    };
  });
}

function buildStatsFromTurns(turns: OfflineTurnUnit[], needsEnPolish: number): OfflineGenerationStats {
  const scenes = new Set(turns.map((t) => t.sceneNo));
  const kenBurnsShots = turns.filter((t) => t.renderMode === 'static_ken_burns').length;
  return {
    totalScenes: scenes.size,
    totalShots: turns.length,
    silentShots: turns.filter((t) => t.isSilent).length,
    longSingleLines: turns.filter((t) => t.isLongSingleLine).length,
    estimatedDurationSec: round1(turns.reduce((sum, t) => sum + t.estimatedDurationSec, 0)),
    needsEnPolish,
    kenBurnsShots,
    videoShots: Math.max(0, turns.length - kenBurnsShots)
  };
}

function resolveAspectRatio(formatId?: string): '9:16' | '16:9' | '1:1' | '4:5' {
  const key = normalizeAsciiKey(formatId || '');
  if (key.includes('16_9') || key.includes('16:9') || key.includes('horizontal') || key.includes('youtube_long')) {
    return '16:9';
  }
  if (key.includes('1_1') || key.includes('square')) return '1:1';
  if (key.includes('4_5')) return '4:5';
  return '9:16';
}

// ============================================================
// WAVE 1 GENERATORS: 6, 6a, 6b, 6c
// ============================================================

export function generateOfflineProductionResult(params: {
  turns: OfflineTurnUnit[];
  locations: ChannelLocation[];
  item: CalendarItem;
  groupingMode: OfflineGroupingMode;
  nowIso?: string;
  chainId?: string | null;
  parentOutputId?: string | null;
  sourceScriptVersion?: number | null;
}): OfflineSingleStepOutput {
  const { turns, locations, item, groupingMode } = params;
  const nowIso = params.nowIso || new Date().toISOString();
  const aspectRatio = resolveAspectRatio(item.formatId);
  const totalSec = Math.round(turns.reduce((sum, t) => sum + t.estimatedDurationSec, 0));

  const shotList = turns.map((t) => ({
    scene: `Cảnh ${t.sceneNo} · ${t.shotCode} (${t.estimatedDurationSec}s)`,
    visual: `${t.locationCode} · ${t.cameraAngle}${t.renderMode === 'static_ken_burns' ? ' [STATIC_KEN_BURNS]' : ''}${t.stageDirectionVi ? ` — ${t.stageDirectionVi}` : ''}`,
    audio_or_dialogue: t.isSilent
      ? t.renderMode === 'static_ken_burns'
        ? '[STATIC KEN BURNS — bỏ render AI video, giữ âm thanh hiện trường]'
        : '[SILENT — chỉ hình ảnh & âm thanh hiện trường]'
      : `${t.speakerCode}: ${t.combinedLineVi}`,
    ...(t.renderMode === 'static_ken_burns' ? { render_mode: 'static_ken_burns' as const } : {})
  }));

  // Xuất đủ toàn bộ shot có thoại (bỏ qua SILENT), không cắt cụt ở 12 phần tử
  const onScreenText = turns
    .filter((t) => !t.isSilent && t.combinedLineVi)
    .map((t) => `${t.shotCode}: ${wrapCaptionMaxTwoLines(t.combinedLineVi).replace(/\n/g, ' / ')}`);

  // Nhắc nhở vào verify_next nếu có shot đơn > 7.5s (hoặc > 26 từ ở chế độ quota_saver)
  const verifyNext: string[] = [];
  const longSingleShots =
    groupingMode === 'quota_saver'
      ? turns.filter((t) => !t.isSilent && countWords(t.combinedLineVi) > QUOTA_SAVER_MAX_WORDS_PER_CLIP)
      : turns.filter((t) => !t.isSilent && t.isLongSingleLine);
  if (longSingleShots.length > 0) {
    verifyNext.push(
      groupingMode === 'quota_saver'
        ? `Có ${longSingleShots.length} shot thoại vượt ngưỡng ${QUOTA_SAVER_MAX_WORDS_PER_CLIP} từ (${longSingleShots
            .map((t) => `${t.shotCode}: ${countWords(t.combinedLineVi)} từ`)
            .join(', ')}) — cân nhắc ngắt nhịp hoặc rút gọn lời thoại.`
        : `Có ${longSingleShots.length} shot thoại đơn > ${OFFLINE_LONG_SINGLE_LINE_SEC}s (${longSingleShots
            .map((t) => `${t.shotCode}: ${t.estimatedDurationSec}s`)
            .join(', ')}) — cân nhắc ngắt nhịp hoặc rút gọn lời thoại.`
    );
  }
  const formatKey = normalizeAsciiKey(item.formatId || '');
  const isReelsFormat = formatKey.includes('reels') || formatKey.includes('short_vertical');
  if (isReelsFormat && totalSec > OFFLINE_REELS_MAX_DURATION_SEC) {
    verifyNext.push(
      `Tổng thời lượng ước tính ~${totalSec}s vượt ngưỡng ${OFFLINE_REELS_MAX_DURATION_SEC}s cho định dạng reels — nên siết nhịp hoặc lược bớt cảnh phụ.`
    );
  }

  // Gom cảnh quay theo bối cảnh LOC_XX
  const byLoc = new Map<string, number[]>();
  for (const t of turns) {
    if (!byLoc.has(t.locationCode)) byLoc.set(t.locationCode, []);
    const list = byLoc.get(t.locationCode)!;
    if (!list.includes(t.sceneNo)) list.push(t.sceneNo);
  }
  const locNameByCode = new Map(locations.map((l) => [l.code.toUpperCase(), l.nameVi]));
  const batchPlan = Array.from(byLoc.entries())
    .map(([code, sc]) => `${code}${locNameByCode.get(code) ? ` (${locNameByCode.get(code)})` : ''}: quay chung cảnh ${sc.join(', ')}`)
    .join('; ');

  const meta: OfflineGeneratedMeta = {
    isOfflineGenerated: true,
    generatedAt: nowIso,
    groupingMode,
    needsEnPolish: 0,
    parentOutputId: params.parentOutputId ?? null,
    chainId: params.chainId ?? null,
    sourceScriptVersion: params.sourceScriptVersion ?? null
  };

  const result: AgentResultPayload = {
    core: {
      summary: `Bảng hậu cần & danh sách ${turns.length} shot (${byLoc.size} bối cảnh) sinh nhanh offline từ Bước 4.`,
      offline_generated_meta: meta
    },
    platform: {
      shot_list: shotList,
      on_screen_text: onScreenText,
      aspect_ratio_and_length: `${aspectRatio} · ~${totalSec} giây`,
      music_notes: 'Nhạc nền kịch tính nhẹ, giữ mức ducking thấp để lời thoại rõ nét.',
      tools: ['CapCut Desktop', 'Phonic Studio TTS', 'CleanFrame Storyboard'],
      checklist: [
        'Khóa trang phục nhân vật đúng Character Bible xuyên suốt các cảnh',
        'Kiểm tra phụ đề đặt vùng an toàn tránh che bởi UI nền tảng',
        'Không chạy TTS cho các shot hành động câm (SILENT)'
      ],
      batch_plan: batchPlan || 'Quay gom theo từng bối cảnh chính của tập.'
    },
    assumptions: ['Sinh offline bằng bộ quy tắc từ kịch bản Bước 4.'],
    verify_next: verifyNext,
    sources: []
  };

  return {
    agentId: 'production',
    result,
    warnings: verifyNext,
    stats: buildStatsFromTurns(turns, 0)
  };
}

const REMOVED_OUTERWEAR_RE =
  /\b(?:da\s+coi\s+ao\s+khoac(?:\s+gio)?|coi\s+ao\s+khoac(?:\s+gio)?)\b/;

export function sanitizeToneEn(tone: string): string {
  let clean = String(tone || '').trim().replace(/[.。,;:\s]+$/g, '');
  let prev = '';
  while (clean && clean !== prev) {
    prev = clean;
    clean = clean.replace(/^(?:a|an|the|in|with|to)\s+/i, '').trim();
  }
  return clean.replace(/\s+(?:emotion|tone)$/i, '').trim();
}

function normalizeTranslatedEmotionEn(raw: string): string {
  const lowered = String(raw || '')
    .trim()
    .replace(/[.。,;:\s]+$/g, '')
    .replace(/\b(CHAR_\d+)\b|[A-Za-zÀ-ỹ]+/g, (tok, charCode) =>
      charCode ? String(charCode).toUpperCase() : tok.toLowerCase()
    )
    .replace(/\s+/g, ' ')
    .trim();
  return sanitizeToneEn(lowered);
}

function buildStageDirectionTranslateItems(
  turns: OfflineTurnUnit[],
  activeScriptCharacters: ChannelCharacter[]
): TranslateBatchItem[] {
  const items: TranslateBatchItem[] = [];
  for (const t of turns) {
    const rawDir = String(t.stageDirectionVi || '').trim();
    if (rawDir) {
      const pre = preprocessViTextForTranslation({
        textVi: rawDir,
        activeScriptCharacters,
        speakerCode: t.speakerCode,
        isSilent: t.isSilent
      });
      if (pre) {
        items.push({ key: `dir:${t.shotCode}`, textVi: pre });
      }
    }

    // Gom luôn các emotion_tone chưa khớp từ điển cứng vào cùng 1 batch để needsEnPolish về 0
    const rawEmo = String(t.emotionToneVi || '').trim();
    if (rawEmo && t.mappedEmotionEn === 'natural restrained emotion') {
      const preEmo = preprocessViTextForTranslation({
        textVi: rawEmo,
        activeScriptCharacters,
        skipSubjectPrefix: true
      });
      if (preEmo) {
        items.push({ key: `emo:${t.shotCode}`, textVi: preEmo });
      }
    }
  }
  return items;
}

export async function generateOfflineImageGenResult(params: {
  turns: OfflineTurnUnit[];
  item: CalendarItem;
  characters: ChannelCharacter[];
  locations: ChannelLocation[];
  styleLock?: ChannelStyleLock | null;
  groupingMode: OfflineGroupingMode;
  nowIso?: string;
  chainId?: string | null;
  parentOutputId?: string | null;
  sourceScriptVersion?: number | null;
}): Promise<OfflineSingleStepOutput> {
  const { turns, item, characters, locations, styleLock, groupingMode } = params;
  const nowIso = params.nowIso || new Date().toISOString();
  const warnings: string[] = [];

  const activeScriptCodes = collectActiveSpeakerCodesFromTurns(turns);
  const scopedCharacters =
    activeScriptCodes.size > 0
      ? characters.filter((c) => activeScriptCodes.has(c.code.toUpperCase()))
      : characters;
  const charByCode = new Map(scopedCharacters.map((c) => [c.code.toUpperCase(), c]));
  const genderByCode = buildGenderMapFromCharacters(scopedCharacters);
  const locByCode = new Map(locations.map((l) => [l.code.toUpperCase(), l]));

  const clampPresentCodes = (codes: string[]): string[] =>
    activeScriptCodes.size > 0
      ? codes.filter((c) => activeScriptCodes.has(c.toUpperCase()))
      : codes;

  const usedCharCodes = new Set<string>();
  const usedLocCodes = new Set<string>();
  turns.forEach((t) => {
    clampPresentCodes(t.charactersPresent).forEach((c) => usedCharCodes.add(c.toUpperCase()));
    if (t.locationCode) usedLocCodes.add(t.locationCode.toUpperCase());
  });

  // Gom 1 lượt batch duy nhất: toàn bộ stage_direction không rỗng + tên bối cảnh LOC_XX trống *En trong Bible
  const translateItems: TranslateBatchItem[] = buildStageDirectionTranslateItems(turns, scopedCharacters);
  const locSafeMap = new Map<string, ReturnType<typeof buildSafeLocationPromptEn>>();
  for (const code of usedLocCodes) {
    const loc = locByCode.get(code);
    const safe = buildSafeLocationPromptEn(loc);
    locSafeMap.set(code, safe);
    if (safe.usedFallback) {
      const physicalLocVi = extractPhysicalLocationDescriptionVi(
        String(loc?.settingDnaVi || loc?.nameVi || '')
      );
      if (physicalLocVi) {
        const preLoc = preprocessViTextForTranslation({
          textVi: physicalLocVi,
          activeScriptCharacters: scopedCharacters,
          skipSubjectPrefix: true
        });
        if (preLoc) {
          translateItems.push({ key: `loc:${code}`, textVi: preLoc });
        }
      }
    }
  }

  const trBatch = await translateBatchViToEn(translateItems);
  let usedGasTranslation = false;
  let usedDictFallback = false;

  let needsEnPolish = 0;

  const castSheet = Array.from(usedCharCodes).map((code) => {
    const ch = charByCode.get(code);
    const safe = buildSafeCharacterPromptEn(ch);
    if (safe.usedFallback) {
      needsEnPolish += 1;
      warnings.push(`Nhân vật ${code} (${ch?.name || 'chưa rõ'}) trống *En trong Bible — tạm dùng mô tả tiếng Anh trung tính.`);
    }
    return {
      code,
      name: ch?.name || code,
      role_vi: ch?.roleVi || 'Nhân vật trong cảnh',
      visual_dna_vi: ch?.visualDnaVi || ch?.name || code,
      visual_dna_en: safe.dnaEn,
      default_outfit_en: safe.outfitEn,
      ...(safe.propsEn ? { signature_props_en: safe.propsEn } : {})
    };
  });

  const sceneBible = Array.from(usedLocCodes).map((code) => {
    const loc = locByCode.get(code);
    const safe = locSafeMap.get(code) || buildSafeLocationPromptEn(loc);
    const rawTranslatedLoc = safe.usedFallback ? trBatch.translations[`loc:${code}`] : undefined;
    const translatedLoc = rawTranslatedLoc
      ? rawTranslatedLoc
          .replace(ENGLISH_NON_PHYSICAL_CLAUSE_RE, '')
          .replace(SCENE_LABEL_TAG_RE, '')
          .replace(/\s*,\s*,+/g, ', ')
          .replace(/^[,;.\-\s]+|[,;.\-\s]+$/g, '')
          .trim()
      : undefined;
    if (translatedLoc) {
      usedGasTranslation = true;
    } else if (safe.usedFallback) {
      needsEnPolish += 1;
      usedDictFallback = true;
      warnings.push(`Bối cảnh ${code} (${loc?.nameVi || 'chưa rõ'}) trống *En trong Bible — tạm dùng mô tả tiếng Anh trung tính.`);
    }
    return {
      id: code,
      name_vi: loc?.nameVi || code,
      setting_dna_en: translatedLoc || safe.settingEn,
      lighting_time_en: safe.lightingEn,
      ...(safe.propsEn ? { key_props_en: safe.propsEn } : {}),
      ...(safe.paletteEn ? { color_palette_en: safe.paletteEn } : {})
    };
  });

  const cleanStyleEn =
    (styleLock?.enabled && sanitizeStrictEnglishFragment(styleLock.visualStyleEn)) ||
    'photorealistic Vietnamese cinema still, 35mm lens, shallow depth of field, natural skin tones';
  const aspectRatio = resolveAspectRatio(item.formatId);

  const stripRuralStyleConflict = (styleStr: string, locObj?: ChannelLocation | null): string => {
    const locKey = normalizeAsciiKey(`${locObj?.nameVi || ''} ${locObj?.settingDnaVi || ''} ${locObj?.settingDnaEn || ''}`);
    const isRural = /\b(nong thon|rural|nha cap 4|nha cap bon|lang que|vung que|village)\b/.test(locKey);
    if (!isRural) return styleStr;
    const viUrbanRe =
      /\b(authentic\s+)?(?:(?:(?:upper|middle|working)[-\s]?class|modern|contemporary|typical)\s+)*vietnamese\s+(?:(?:(?:upper|middle|working)[-\s]?class|modern|contemporary|typical)\s+)*urban\s+(?:home\s+|house\s+|apartment\s+|living\s+room\s+)?interiors?\b/gi;
    const urbanOnlyRe = /\burban\s+(?:home\s+|house\s+|apartment\s+|living\s+room\s+)?interiors?\b/i;

    return styleStr
      .split(',')
      .map((rawClause) => {
        const clause = rawClause.trim();
        if (!clause) return '';
        if (viUrbanRe.test(clause)) {
          viUrbanRe.lastIndex = 0;
          return clause
            .replace(viUrbanRe, (_match, authPrefix?: string) =>
              `${authPrefix ? 'authentic ' : ''}rural Vietnamese home interiors`
            )
            .replace(/\s{2,}/g, ' ')
            .trim();
        }
        if (urbanOnlyRe.test(clause)) {
          return '';
        }
        return clause;
      })
      .filter(Boolean)
      .join(', ');
  };

  const castByCode = new Map(castSheet.map((c) => [c.code, c]));
  const locBibleByCode = new Map(sceneBible.map((l) => [l.id, l]));

  // Nhận diện cảnh ban ngày/buổi sáng & nhân vật đã cởi áo khoác trên toàn bộ shot của cảnh
  const morningSceneNumbers = new Set<number>();
  const sceneRemovedOutfitChars = new Map<number, Set<string>>();
  for (const t of turns) {
    const dirNorm = normalizeAsciiKey(t.stageDirectionVi);
    if (t.lightingOverrideEn || MORNING_LIGHTING_RE.test(dirNorm)) {
      morningSceneNumbers.add(t.sceneNo);
    }
    if (REMOVED_OUTERWEAR_RE.test(dirNorm)) {
      let bucket = sceneRemovedOutfitChars.get(t.sceneNo);
      if (!bucket) {
        bucket = new Set<string>();
        sceneRemovedOutfitChars.set(t.sceneNo, bucket);
      }
      const present = clampPresentCodes(t.charactersPresent);
      if (/^CHAR_\d+$/i.test(t.speakerCode)) {
        bucket.add(t.speakerCode.toUpperCase());
      } else {
        present.forEach((c) => bucket!.add(c.toUpperCase()));
      }
    }
  }

  const sceneImages = turns.map((t) => {
    const safePresentCodes = clampPresentCodes(t.charactersPresent);
    const safeCameraAngle: OfflineCameraAngle = enforceFramingRulesForShot({
      cameraAngle: t.cameraAngle,
      isSilent: t.isSilent,
      stageDirectionVi: t.stageDirectionVi,
      presentCount: safePresentCodes.length
    });
    const safeTurn: OfflineTurnUnit =
      safePresentCodes.length === t.charactersPresent.length && safeCameraAngle === t.cameraAngle
        ? t
        : { ...t, charactersPresent: safePresentCodes, cameraAngle: safeCameraAngle };

    const locObj = locByCode.get(safeTurn.locationCode);
    const locEntry = locBibleByCode.get(safeTurn.locationCode);
    const removedSet = sceneRemovedOutfitChars.get(safeTurn.sceneNo);
    const charDescriptions = safePresentCodes
      .map((code) => {
        const entry = castByCode.get(code);
        if (!entry) return code;
        const omitDefaultOutfit = Boolean(removedSet && removedSet.has(code.toUpperCase()));
        return omitDefaultOutfit
          ? `${code} (${entry.visual_dna_en})`
          : `${code} (${entry.visual_dna_en}, wearing ${entry.default_outfit_en})`;
      })
      .join(' and ');

    // Chặn lặp "shot shot" (vd: "medium two shot shot" -> "medium two shot")
    const rawFraming = safeTurn.cameraAngle.replace(/_/g, ' ').trim();
    const framingLabel = /\bshot$/i.test(rawFraming) ? rawFraming : `${rawFraming} shot`;

    // Pipeline bắt buộc: translateBatchViToEn -> sanitizeToneEn -> normalizePronounsByCast (áp dụng cho cả cache hit)
    const rawTranslatedAction = safeTurn.stageDirectionVi.trim()
      ? trBatch.translations[`dir:${safeTurn.shotCode}`]
      : undefined;
    const translatedAction = rawTranslatedAction
      ? repairPronounsByCharGender(
          rawTranslatedAction,
          genderByCode,
          safeTurn.isSilent ? undefined : safeTurn.speakerCode
        )
      : undefined;
    const rawTranslatedEmo =
      safeTurn.emotionToneVi.trim() && safeTurn.mappedEmotionEn === 'natural restrained emotion'
        ? trBatch.translations[`emo:${safeTurn.shotCode}`]
        : undefined;
    const translatedEmotion = rawTranslatedEmo
      ? normalizeTranslatedEmotionEn(rawTranslatedEmo)
      : undefined;
    if (translatedEmotion) {
      usedGasTranslation = true;
    }
    const effectiveEmotionEn = sanitizeToneEn(translatedEmotion || safeTurn.mappedEmotionEn);

    let actionForPrompt: string;
    if (translatedAction) {
      actionForPrompt = translatedAction;
      usedGasTranslation = true;
    } else {
      actionForPrompt = resolveSafeShotActionEn(safeTurn, charByCode);
      if (safeTurn.stageDirectionVi.trim()) {
        usedDictFallback = true;
      }
    }

    const dirNeedsPolish = Boolean(safeTurn.stageDirectionVi.trim()) && !translatedAction;
    const emoNeedsPolish =
      Boolean(safeTurn.emotionToneVi.trim()) &&
      safeTurn.mappedEmotionEn === 'natural restrained emotion' &&
      !translatedEmotion;
    if ((dirNeedsPolish || emoNeedsPolish) && t.needsActionEnPolish) {
      needsEnPolish += 1;
    }

    const shotLightingEn =
      safeTurn.lightingOverrideEn ||
      (morningSceneNumbers.has(safeTurn.sceneNo) ? MORNING_LIGHTING_EN : locEntry?.lighting_time_en || 'warm indoor lighting');

    const shotStyleEn = stripRuralStyleConflict(cleanStyleEn, locObj);
    const rawBasePromptEn = [
      framingLabel,
      charDescriptions || 'empty establishing frame',
      `in ${safeTurn.locationCode} (${locEntry?.setting_dna_en || 'modest Vietnamese interior'})`,
      actionForPrompt,
      effectiveEmotionEn,
      shotLightingEn,
      shotStyleEn,
      'clean composition, no text, no watermark'
    ]
      .filter(Boolean)
      .join(', ');
    const basePromptEn = normalizePronounsByCast(
      rawBasePromptEn,
      safePresentCodes,
      castSheet,
      safeTurn.isSilent ? undefined : safeTurn.speakerCode
    );

    return {
      scene: safeTurn.sceneNo,
      shot_code: safeTurn.shotCode,
      is_scene_anchor: safeTurn.isSceneAnchor,
      camera_angle: safeTurn.cameraAngle,
      location_id: safeTurn.locationCode,
      characters_present: safePresentCodes,
      spatial_blocking: safeTurn.stageDirectionVi
        ? `Ref (VI): ${safeTurn.stageDirectionVi}`
        : `${safePresentCodes.join(', ') || 'Scene'} centered clearly in ${safeTurn.locationCode}`,
      base_prompt_en: basePromptEn,
      overlay_text_vi: t.isSilent ? '' : wrapCaptionMaxTwoLines(t.combinedLineVi),
      text_position: 'bottom_safe',
      visual_goal: t.isSilent
        ? `Beat hành động câm cảnh ${t.sceneNo}: ${t.stageDirectionVi || 'nhấn nhịp hình ảnh'}`
        : `Cảnh ${t.sceneNo} (${t.speakerName}): truyền đạt biểu cảm "${t.emotionToneVi || 'tự nhiên'}"`,
      ...(safeTurn.renderMode === 'static_ken_burns' ? { render_mode: 'static_ken_burns' as const } : {})
    };
  });

  // COVER chọn cặp nhân vật đối lập chính (2 nhân vật có số lượt thoại cao nhất) thay vì chỉ castSheet[0]
  const turnCountByChar = new Map<string, number>();
  for (const t of turns) {
    if (!t.isSilent && /^CHAR_\d+$/i.test(t.speakerCode)) {
      const up = t.speakerCode.toUpperCase();
      turnCountByChar.set(up, (turnCountByChar.get(up) || 0) + 1);
    }
  }
  const rankedCast = [...castSheet].sort(
    (a, b) => (turnCountByChar.get(b.code) || 0) - (turnCountByChar.get(a.code) || 0)
  );
  const leadChar = rankedCast[0] || castSheet[0];
  const opposingChar = rankedCast[1];
  const leadLoc = sceneBible[0];
  const leadLocObj = leadLoc ? locByCode.get(leadLoc.id) : undefined;
  const coverStyleEn = stripRuralStyleConflict(cleanStyleEn, leadLocObj);
  const coverSubjectsEn =
    leadChar && opposingChar
      ? `${leadChar.code} (${leadChar.visual_dna_en}, wearing ${leadChar.default_outfit_en}) facing off against ${opposingChar.code} (${opposingChar.visual_dna_en}, wearing ${opposingChar.default_outfit_en})`
      : leadChar
        ? `${leadChar.code} (${leadChar.visual_dna_en}, wearing ${leadChar.default_outfit_en})`
        : 'expressive Vietnamese protagonist';
  const coverPromptEn = normalizePronounsByCast(
    [
      leadChar && opposingChar ? 'dramatic medium two-shot' : 'dramatic medium close-up',
      coverSubjectsEn,
      leadLoc ? `in ${leadLoc.id} (${leadLoc.setting_dna_en})` : 'in modest Vietnamese living room',
      'strong emotional tension, opposing confrontation framing, eye-catching focal contrast',
      leadLoc?.lighting_time_en || 'warm dramatic lighting',
      coverStyleEn,
      'leave clean negative space at top for title, no text'
    ].join(', '),
    [leadChar?.code, opposingChar?.code].filter((c): c is string => Boolean(c)),
    castSheet
  );

  const cleanCoverOverlayVi = (() => {
    const raw = item.topic.replace(/\s+(?:và\s+cái\s+kết|va\s+cai\s+ket)(?:\s+.*)?$/i, '').trim();
    // Ưu tiên cắt tại ranh giới dấu phẩy/dấu câu ở khoảng 5–7 từ (VD: "Đêm giao thừa giữ con dâu, mẹ chồng...")
    const words = raw.split(/\s+/).filter(Boolean);
    for (let i = Math.min(7, words.length) - 1; i >= 4; i--) {
      if (/[,;:—–\-!?.…]$/.test(words[i])) {
        const atPunct = words
          .slice(0, i + 1)
          .join(' ')
          .replace(/[,;:…–—\-\s]+$/g, '')
          .trim();
        if (atPunct.split(/\s+/).length >= 5) return atPunct;
      }
    }
    const withoutWith = raw
      .replace(/\s+(?:với|voi|khi|mà|ma|rồi|roi|bởi|boi|vì|vi)\s+.+$/i, '')
      .replace(/[,;:…–—\-\s]+$/g, '')
      .trim();
    const wBefore = withoutWith.split(/\s+/).filter(Boolean);
    if (wBefore.length >= 6 && wBefore.length <= 9) {
      return withoutWith;
    }
    return words
      .slice(0, 8)
      .join(' ')
      .replace(/[,;:…–—\-\s]+$/g, '')
      .trim();
  })();

  const translationEngine6a: 'apps_script' | 'dictionary_fallback' = usedGasTranslation
    ? 'apps_script'
    : 'dictionary_fallback';

  const meta: OfflineGeneratedMeta = {
    isOfflineGenerated: true,
    generatedAt: nowIso,
    groupingMode,
    needsEnPolish,
    translationEngine: translationEngine6a,
    parentOutputId: params.parentOutputId ?? null,
    chainId: params.chainId ?? null,
    sourceScriptVersion: params.sourceScriptVersion ?? null
  };

  const longShots6a =
    groupingMode === 'quota_saver'
      ? turns.filter((t) => !t.isSilent && countWords(t.combinedLineVi) > QUOTA_SAVER_MAX_WORDS_PER_CLIP)
      : turns.filter((t) => t.isLongSingleLine);
  if (longShots6a.length > 0) {
    warnings.push(
      groupingMode === 'quota_saver'
        ? `Có ${longShots6a.length} shot thoại vượt ngưỡng ${QUOTA_SAVER_MAX_WORDS_PER_CLIP} từ (${longShots6a.map((t) => t.shotCode).join(', ')}) — cân nhắc ngắt nhịp hoặc rút gọn lời thoại.`
        : `Có ${longShots6a.length} câu thoại đơn lẻ dài > 7.5 giây (giữ nguyên thành 1 shot độc lập để không cắt ngang giữa câu).`
    );
  }

  const outfitChangeShots = turns
    .filter((t) => OUTFIT_CHANGE_HINT_RE.test(normalizeAsciiKey(t.stageDirectionVi)))
    .map((t) => t.shotCode);
  if (outfitChangeShots.length > 0) {
    warnings.push(
      `Phát hiện đổi/cởi trang phục trong stage_direction (${outfitChangeShots.join(', ')}): cân nhắc bổ sung outfit_override_en trên shot tương ứng khi render ảnh để giữ đúng continuity.`
    );
  }

  const assumptionNote6a =
    usedGasTranslation && !trBatch.usedFallback && !usedDictFallback
      ? 'Dịch tự động qua Apps Script (có khóa mã CHAR_XX & cache).'
      : usedGasTranslation
        ? 'Dịch tự động qua Apps Script (có khóa mã CHAR_XX & cache), một phần dùng Fallback từ điển offline.'
        : 'Fallback từ điển offline.';

  const result: AgentResultPayload = {
    core: {
      visual_style_guide: cleanStyleEn,
      character_consistency_notes:
        'Giữ nguyên khuôn mặt, kiểu tóc và trang phục theo mã CHAR_XX và ảnh chuẩn trong Character Bible xuyên suốt các shot.',
      cast_sheet: castSheet,
      scene_bible: sceneBible,
      offline_generated_meta: meta
    },
    platform: {
      aspect_ratio: aspectRatio,
      cover_image: {
        base_prompt_en: coverPromptEn,
        overlay_text_vi: cleanCoverOverlayVi,
        text_position: 'top_safe',
        composition_notes: 'Chừa khoảng thoáng phía trên để đặt chữ tiếng Việt rõ ràng.',
        characters_present: [leadChar?.code, opposingChar?.code].filter((c): c is string => Boolean(c)),
        location_id: leadLoc?.id || 'LOC_01'
      },
      scene_images: sceneImages
    },
    assumptions: [assumptionNote6a],
    verify_next: warnings.slice(0, 8),
    sources: []
  };

  return {
    agentId: 'image_gen',
    result,
    warnings,
    stats: buildStatsFromTurns(turns, needsEnPolish)
  };
}

const HIGH_TENSION_CAMERA_RE =
  /\b(phan no|hoang loan|hoang hot|gay gat|gap gap|cang thang|tuc gian|het lon|khan cap|dau de|dau don|quan quai|tranh cai|cao trao)\b/;

const SILENT_LEADING_GERUND_RE =
  /^(?:reacting|standing|sitting|walking|holding|looking|clutching|hurrying|dropping|gesturing|turning|speaking|breathing|crying|waiting|watching|leaning|stepping|running|opening|closing|staring|shaking|nodding|moving|freezing|kneeling|reaching|hugging|embracing|pacing|whispering|pausing|glancing|gazing|resting|lying|rising|falling|entering|exiting|leaving)\b/i;

function normalizeDeliveryToneForPhrase(rawToneEn: string): string {
  const cleaned = String(rawToneEn || '')
    .trim()
    .replace(/\s+(?:emotion|tone)(?:\s+(?:emotion|tone))*\s*$/i, '')
    .trim();
  return cleaned || 'natural restrained';
}

function formatCharCodeListEn(codes: string[]): string {
  if (codes.length === 0) return 'empty frame';
  if (codes.length === 1) return codes[0];
  if (codes.length === 2) return `${codes[0]} and ${codes[1]}`;
  return `${codes.slice(0, -1).join(', ')}, and ${codes[codes.length - 1]}`;
}

function resolveSafeShotActionEn(
  turn: OfflineTurnUnit,
  charByCode: Map<string, ChannelCharacter>
): string {
  let safeActionEn = String(turn.mappedActionEn || '').trim();
  if (turn.charactersPresent.length < 2 && /holding hands protectively/i.test(safeActionEn)) {
    safeActionEn = safeActionEn
      .replace(/,?\s*holding hands protectively and offering support/gi, '')
      .replace(/^,\s*/, '')
      .trim();
  }
  if (/pregnant belly/i.test(safeActionEn)) {
    const pregnantInShot = turn.charactersPresent.filter((c) => isCharacterPregnant(charByCode.get(c)));
    if (pregnantInShot.length === 0) {
      safeActionEn = safeActionEn
        .replace(/clutching pregnant belly in visible pain/gi, 'reacting in urgent distress')
        .replace(/,\s*,/g, ',')
        .trim();
    } else if (turn.charactersPresent.length >= 2) {
      const targetCode = pregnantInShot[0];
      const alreadyPrefixed = new RegExp(`\\b${targetCode}\\s+clutching pregnant belly`, 'i').test(safeActionEn);
      if (!alreadyPrefixed) {
        safeActionEn = safeActionEn.replace(
          /clutching pregnant belly in visible pain/gi,
          `${targetCode} clutching pregnant belly in visible pain`
        );
      }
    }
  }
  return safeActionEn;
}

function findLeadingSubjectCharacterCode(
  clause: string,
  characters: ChannelCharacter[],
  allowedCodes: string[]
): string | null {
  const allowedSet = new Set(allowedCodes.map((c) => c.toUpperCase()));
  const trimmed = normalizeViMatchText(clause)
    .replace(/^[\s("'`‘“–—-]+/, '')
    .replace(/^(?:(?:trong khi|đồng thời|sau đó|còn|rồi|và|nhưng|khi)\s+)+/u, '')
    .trim();
  if (!trimmed) return null;

  const HONORIFIC_WORDS = new Set(['bà', 'ông', 'chú', 'cô', 'bác', 'cụ', 'dì', 'mợ', 'cậu']);
  const candidates: Array<{ code: string; normPhrase: string; isShortStripped: boolean }> = [];

  for (const ch of characters) {
    const code = ch.code.toUpperCase();
    if (!allowedSet.has(code)) continue;
    const rawName = String(ch.name || '').trim();
    const displayName = rawName.replace(/\([^)]*\)/g, '').trim();
    const displayTokens = displayName.split(/\s+/).filter(Boolean);
    const firstLower = displayTokens[0] ? normalizeViMatchText(displayTokens[0]) : '';
    const charHasHonorific = HONORIFIC_WORDS.has(firstLower);

    const addCand = (phrase: string, isShortStripped = false) => {
      const normPhrase = normalizeViMatchText(phrase);
      if (normPhrase.length >= 2) candidates.push({ code, normPhrase, isShortStripped });
    };

    addCand(code, false);
    if (displayName) addCand(displayName, false);
    for (const m of rawName.matchAll(/\(([^)]+)\)/g)) {
      for (const part of (m[1] || '').split(/[,;/|]/)) {
        addCand(part.trim(), false);
      }
    }
    if (charHasHonorific && displayTokens.length >= 2) {
      addCand(displayTokens.slice(1).join(' '), true);
    }
  }

  // Ưu tiên cụm dài nhất & tên đầy đủ đứng ngay đầu mệnh đề làm chủ thể (tránh tân ngữ sau động từ như "đỡ lưng Hạnh", "chặn trước mặt Dũng")
  candidates.sort((a, b) => {
    if (b.normPhrase.length !== a.normPhrase.length) return b.normPhrase.length - a.normPhrase.length;
    if (a.isShortStripped !== b.isShortStripped) return a.isShortStripped ? 1 : -1;
    return 0;
  });
  for (const cand of candidates) {
    const escaped = cand.normPhrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`^${escaped}(?![\\p{L}\\p{N}])`, 'u');
    if (re.test(trimmed)) {
      return cand.code;
    }
  }
  return null;
}

function resolveAttributedVideoActionEn(
  turn: OfflineTurnUnit,
  charByCode: Map<string, ChannelCharacter>
): string {
  if (turn.isSilent || turn.charactersPresent.length < 2 || !turn.stageDirectionVi.trim()) {
    return resolveSafeShotActionEn(turn, charByCode);
  }

  const knownChars = Array.from(charByCode.values());
  const speakerUpper = turn.speakerCode.toUpperCase();
  const pregnantInShot = turn.charactersPresent.filter((c) => isCharacterPregnant(charByCode.get(c)));
  const clauses = turn.stageDirectionVi
    .split(/[.;!?,]+/)
    .map((c) => c.trim())
    .filter(Boolean);

  if (clauses.length === 0) {
    return resolveSafeShotActionEn(turn, charByCode);
  }

  const speakerActions: string[] = [];
  const otherActions: Array<{ code: string; actionEn: string }> = [];
  const ambientActions: string[] = [];
  const seenActions = new Set<string>();
  let currentOwnerCode = speakerUpper;
  let matchedAnyClauseAction = false;

  for (const clause of clauses) {
    const leadingSubject = findLeadingSubjectCharacterCode(
      clause,
      knownChars,
      turn.charactersPresent
    );
    if (leadingSubject) {
      currentOwnerCode = leadingSubject;
    }

    const clauseKey = normalizeAsciiKey(clause);
    for (const entry of ACTION_DICTIONARY) {
      if (entry.minChars && turn.charactersPresent.length < entry.minChars) continue;
      if (!entry.pattern.test(clauseKey)) continue;
      matchedAnyClauseAction = true;

      let actionEn = entry.en;
      let ownerCode = currentOwnerCode;

      if (/pregnant belly/i.test(actionEn)) {
        if (pregnantInShot.length === 0) {
          actionEn = 'reacting in urgent distress';
        } else {
          ownerCode = pregnantInShot[0];
        }
      }

      const dedupeKey = `${ownerCode}:${actionEn}`;
      if (seenActions.has(dedupeKey)) continue;
      seenActions.add(dedupeKey);

      if (!SILENT_LEADING_GERUND_RE.test(actionEn)) {
        ambientActions.push(actionEn);
      } else if (ownerCode === speakerUpper) {
        speakerActions.push(actionEn);
      } else {
        otherActions.push({ code: ownerCode, actionEn });
      }
    }
  }

  if (!matchedAnyClauseAction) {
    return resolveSafeShotActionEn(turn, charByCode);
  }

  const parts: string[] = [
    ...speakerActions.slice(0, 2),
    ...otherActions.slice(0, 1).map((o) => `while ${o.code} is ${o.actionEn}`),
    ...ambientActions.slice(0, 1)
  ];
  return parts.join(', ');
}

export async function generateOfflineVideoGenResult(params: {
  turns: OfflineTurnUnit[];
  characters: ChannelCharacter[];
  groupingMode: OfflineGroupingMode;
  nowIso?: string;
  chainId?: string | null;
  parentOutputId?: string | null;
  sourceScriptVersion?: number | null;
}): Promise<OfflineSingleStepOutput> {
  const { turns, characters, groupingMode } = params;
  const nowIso = params.nowIso || new Date().toISOString();
  const warnings: string[] = [];
  const activeScriptCodes = collectActiveSpeakerCodesFromTurns(turns);
  const scopedCharacters =
    activeScriptCodes.size > 0
      ? characters.filter((c) => activeScriptCodes.has(c.code.toUpperCase()))
      : characters;
  const charByCode = new Map(scopedCharacters.map((c) => [c.code.toUpperCase(), c]));
  const genderByCode = buildGenderMapFromCharacters(scopedCharacters);
  const clampPresentCodes = (codes: string[]): string[] =>
    activeScriptCodes.size > 0
      ? codes.filter((c) => activeScriptCodes.has(c.toUpperCase()))
      : codes;

  // Đọc lại đúng kết quả đã cache từ 6a (không gọi lặp Apps Script nhờ cache 2 tầng)
  const translateItems = buildStageDirectionTranslateItems(turns, scopedCharacters);
  const trBatch = await translateBatchViToEn(translateItems);
  let usedGasTranslation = false;
  let usedDictFallback = false;

  let needsEnPolish = 0;

  const sceneClips = turns.map((t) => {
    const safePresentCodes = clampPresentCodes(t.charactersPresent);
    const safeTurn: OfflineTurnUnit =
      safePresentCodes.length === t.charactersPresent.length
        ? t
        : { ...t, charactersPresent: safePresentCodes };

    const charObj = charByCode.get(safeTurn.speakerCode.toUpperCase());
    const accentEn =
      sanitizeStrictEnglishFragment(charObj?.voiceAccentEn) ||
      inferAccentEnFromVoiceVi(charObj?.voiceAccentVi, charObj?.voiceStyleVi);

    const emotionKey = normalizeAsciiKey(`${safeTurn.emotionToneVi} ${safeTurn.stageDirectionVi}`);
    const isHighTensionEmotion = HIGH_TENSION_CAMERA_RE.test(emotionKey);

    let cameraMovement: string;
    if (safeTurn.isDirectToCamera) {
      // Cảnh nói trực diện ống kính: chỉ dùng nhịp máy êm, tuyệt đối không dùng handheld
      cameraMovement = safeTurn.isSceneAnchor ? 'Slow gentle push-in' : 'Steady subtle breathing camera';
    } else if (safeTurn.isSceneAnchor) {
      cameraMovement = 'Slow gentle push-in';
    } else if (isHighTensionEmotion) {
      cameraMovement = 'Subtle tense handheld push-in';
    } else {
      cameraMovement = 'Steady subtle breathing camera';
    }

    const rawTranslatedDir = safeTurn.stageDirectionVi.trim()
      ? trBatch.translations[`dir:${safeTurn.shotCode}`]
      : undefined;
    const translatedDir = rawTranslatedDir
      ? repairPronounsByCharGender(
          rawTranslatedDir,
          genderByCode,
          safeTurn.isSilent ? undefined : safeTurn.speakerCode
        )
      : undefined;
    const rawTranslatedEmo =
      safeTurn.emotionToneVi.trim() && safeTurn.mappedEmotionEn === 'natural restrained emotion'
        ? trBatch.translations[`emo:${safeTurn.shotCode}`]
        : undefined;
    const translatedEmotion = rawTranslatedEmo
      ? normalizeTranslatedEmotionEn(rawTranslatedEmo)
      : undefined;
    if (translatedEmotion) {
      usedGasTranslation = true;
    }
    const effectiveEmotionEn = sanitizeToneEn(translatedEmotion || safeTurn.mappedEmotionEn);
    const deliveryTonePhrase = sanitizeToneEn(normalizeDeliveryToneForPhrase(effectiveEmotionEn));
    const speakingMetaParts = [deliveryTonePhrase, accentEn].filter(Boolean);
    const speakingMetaSuffix = speakingMetaParts.length > 0 ? ` (${speakingMetaParts.join(', ')})` : '';

    const dirNeedsPolish = Boolean(safeTurn.stageDirectionVi.trim()) && !translatedDir;
    const emoNeedsPolish =
      Boolean(safeTurn.emotionToneVi.trim()) &&
      safeTurn.mappedEmotionEn === 'natural restrained emotion' &&
      !translatedEmotion;

    let motionPromptEn: string;
    if (translatedDir) {
      usedGasTranslation = true;
      if (safeTurn.isSilent) {
        const subjectEn = formatCharCodeListEn(safePresentCodes);
        const startsWithChar = /^CHAR_\d+\b/i.test(translatedDir);
        const subjectActionClause =
          safePresentCodes.length === 0 || startsWithChar
            ? translatedDir
            : `${subjectEn} in frame, ${translatedDir}`;
        motionPromptEn = `${cameraMovement}, ${subjectActionClause}, ${effectiveEmotionEn}, ambient natural motion, stable lighting, no dialogue`;
      } else {
        // Rút gọn mã speaker_code ở đầu bản dịch để không lặp "on CHAR_13 ..., CHAR_13 ..."
        const speakerEsc = safeTurn.speakerCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const trimmedAction = translatedDir
          .replace(new RegExp(`^${speakerEsc}\\s+`, 'i'), '')
          .trim();
        const actionSuffix = trimmedAction ? `, ${trimmedAction}` : '';
        motionPromptEn = `${cameraMovement} on ${safeTurn.speakerCode} speaking naturally${speakingMetaSuffix}${actionSuffix}, realistic lip movement and blinking, stable lighting`;
      }
    } else {
      if (safeTurn.stageDirectionVi.trim()) {
        usedDictFallback = true;
      }

      const safeActionEn = resolveAttributedVideoActionEn(safeTurn, charByCode);
      const hasRedundantSpeakingFallback = !safeActionEn || /speaking naturally/i.test(safeActionEn);

      if (safeTurn.isSilent) {
        const subjectEn = formatCharCodeListEn(safePresentCodes);
        const silentActionEn = hasRedundantSpeakingFallback
          ? 'standing quietly in frame'
          : safeActionEn;
        const actionMentionsChar = /\bCHAR_\d+\b/i.test(silentActionEn);
        const startsWithActionVerb = SILENT_LEADING_GERUND_RE.test(silentActionEn);
        const subjectActionClause =
          safePresentCodes.length === 0
            ? silentActionEn
            : actionMentionsChar
              ? `${subjectEn} in frame, ${silentActionEn}`
              : startsWithActionVerb
                ? `${subjectEn} ${silentActionEn}`
                : `${subjectEn} standing quietly in frame, ${silentActionEn}`;
        motionPromptEn = `${cameraMovement}, ${subjectActionClause}, ${effectiveEmotionEn}, ambient natural motion, stable lighting, no dialogue`;
      } else {
        const actionSuffix = hasRedundantSpeakingFallback ? '' : `, ${safeActionEn}`;
        motionPromptEn = `${cameraMovement} on ${safeTurn.speakerCode} speaking naturally${speakingMetaSuffix}${actionSuffix}, realistic lip movement and blinking, stable lighting`;
      }
    }

    if ((dirNeedsPolish || emoNeedsPolish) && t.needsActionEnPolish) {
      needsEnPolish += 1;
    }

    // Pipeline bắt buộc: translateBatchViToEn -> sanitizeToneEn -> normalizePronounsByCast (áp dụng cho cả cache hit)
    const normalizedMotionPromptEn = normalizePronounsByCast(
      motionPromptEn,
      safePresentCodes,
      scopedCharacters,
      safeTurn.isSilent ? undefined : safeTurn.speakerCode
    );

    return {
      scene: safeTurn.sceneNo,
      shot_code: safeTurn.shotCode,
      location_id: safeTurn.locationCode,
      characters_present: safePresentCodes,
      duration_sec: safeTurn.estimatedDurationSec,
      camera_movement:
        safeTurn.renderMode === 'static_ken_burns'
          ? 'Static Ken Burns slow zoom-in (3-5%)'
          : cameraMovement,
      motion_prompt_en:
        safeTurn.renderMode === 'static_ken_burns'
          ? `STATIC KEN BURNS FROM START FRAME: slow subtle 3-5% zoom-in over ${safeTurn.estimatedDurationSec}s, ambient SFX only, no AI video generation needed`
          : normalizedMotionPromptEn,
      speech_mode: safeTurn.isSilent ? 'silent' : 'on_camera_lipsync',
      speaker_code: safeTurn.isSilent ? 'SILENT' : safeTurn.speakerCode,
      delivery_tone_en: safeTurn.isSilent ? 'silent tension' : effectiveEmotionEn,
      spoken_line_vi: safeTurn.isSilent ? '' : safeTurn.combinedLineVi,
      on_screen_caption_vi: safeTurn.isSilent ? '' : wrapCaptionMaxTwoLines(safeTurn.combinedLineVi),
      ...(safeTurn.renderMode === 'static_ken_burns' ? { render_mode: 'static_ken_burns' as const } : {})
    };
  });

  const nonSilentText = turns
    .filter((t) => !t.isSilent && t.combinedLineVi)
    .map((t) => t.combinedLineVi)
    .join(' ');
  const totalSec = round1(turns.reduce((sum, t) => sum + t.estimatedDurationSec, 0));

  const accentHints = Array.from(
    new Set(
      scopedCharacters
        .map((c) => c.voiceAccentVi || c.voiceAccentEn)
        .filter((x): x is string => Boolean(x && x.trim()))
    )
  );

  const translationEngine6b: 'apps_script' | 'dictionary_fallback' = usedGasTranslation
    ? 'apps_script'
    : 'dictionary_fallback';

  const meta: OfflineGeneratedMeta = {
    isOfflineGenerated: true,
    generatedAt: nowIso,
    groupingMode,
    needsEnPolish,
    translationEngine: translationEngine6b,
    parentOutputId: params.parentOutputId ?? null,
    chainId: params.chainId ?? null,
    sourceScriptVersion: params.sourceScriptVersion ?? null
  };

  const longShots6b =
    groupingMode === 'quota_saver'
      ? turns.filter((t) => !t.isSilent && countWords(t.combinedLineVi) > QUOTA_SAVER_MAX_WORDS_PER_CLIP)
      : turns.filter((t) => t.isLongSingleLine);
  if (longShots6b.length > 0) {
    warnings.push(
      groupingMode === 'quota_saver'
        ? `Có ${longShots6b.length} clip thoại vượt ngưỡng ${QUOTA_SAVER_MAX_WORDS_PER_CLIP} từ (${longShots6b.map((t) => t.shotCode).join(', ')}) — cân nhắc ngắt nhịp hoặc rút gọn lời thoại.`
        : `Có ${longShots6b.length} câu thoại đơn dài > 7.5s — đã giữ nguyên thành 1 clip độc lập.`
    );
  }
  if (needsEnPolish > 0) {
    warnings.push(
      `Có ${needsEnPolish} clip dùng mô tả hành động/cảm xúc offline cơ bản — nên bấm AI hoàn thiện để tả chi tiết động tác.`
    );
  }

  const kenBurnsShotCodes = turns
    .filter((t) => t.renderMode === 'static_ken_burns')
    .map((t) => t.shotCode);
  const groupingLabel6b =
    groupingMode === 'quota_saver'
      ? `tiết kiệm lượt video (≤ ${QUOTA_SAVER_MAX_WORDS_PER_CLIP} từ/clip)`
      : groupingMode === 'smart_turn'
        ? `≤ ${OFFLINE_MAX_GROUPED_DURATION_SEC.toFixed(1)}s/clip`
        : '1 dòng = 1 shot';

  const assumptionNote6b =
    usedGasTranslation && !trBatch.usedFallback && !usedDictFallback
      ? 'Dịch tự động qua Apps Script (có khóa mã CHAR_XX & cache).'
      : usedGasTranslation
        ? 'Dịch tự động qua Apps Script (có khóa mã CHAR_XX & cache), một phần dùng Fallback từ điển offline.'
        : 'Fallback từ điển offline.';

  const result: AgentResultPayload = {
    core: {
      pacing_plan: `Nhịp ${turns.length} clip (${turns.length - kenBurnsShotCodes.length} video AI${
        kenBurnsShotCodes.length > 0 ? ` + ${kenBurnsShotCodes.length} Ken Burns` : ''
      }, ~${totalSec}s), gom lượt thoại ${groupingLabel6b}, giữ riêng ${turns.filter((t) => t.isSilent).length} beat SILENT.`,
      audio_direction: `Giọng thoại tự nhiên rõ chữ${
        accentHints.length > 0 ? ` (${accentHints.join(', ')})` : ''
      }, nhạc nền êm dưới -18dB, giữ âm thanh hiện trường tự nhiên (không thoại) cho beat SILENT.`,
      offline_generated_meta: meta
    },
    platform: {
      voiceover: {
        voice_preset: 'Kore',
        speaking_style_prompt: `Đọc tự nhiên, truyền cảm, bám sát cảm xúc từng lượt thoại.${
          accentHints.length > 0 ? ` Khóa giọng: ${accentHints.join(', ')}.` : ''
        }`,
        clean_text_vi: nonSilentText || 'Chưa có lời thoại.',
        estimated_duration_sec: Math.max(2, Math.round(totalSec))
      },
      background_music: {
        lyria_prompt_en: 'minimal emotional cinematic strings and soft piano underscore, subtle tension, no vocals',
        bpm: 84,
        mood: 'kịch tính, lắng đọng',
        ducking_gain: 0.18
      },
      scene_clips: sceneClips,
      assembly_notes: `Ghép nối theo đúng thứ tự shot_code khớp 1-1 với Bước 6a, giữ âm thanh hiện trường tự nhiên (không thoại) cho các clip SILENT.${
        kenBurnsShotCodes.length > 0
          ? ` Các shot Ken Burns ảnh tĩnh (${kenBurnsShotCodes.join(', ')}) dựng bằng ffmpeg zoompan 3-5% (30fps CFR, 3.0-3.5s) từ Start Frame, bỏ render AI video.`
          : ''
      }`
    },
    assumptions: [assumptionNote6b],
    verify_next: warnings.slice(0, 8),
    sources: []
  };

  return {
    agentId: 'video_gen',
    result,
    warnings,
    stats: buildStatsFromTurns(turns, needsEnPolish)
  };
}

export function generateOfflineVideoEditResult(params: {
  turns: OfflineTurnUnit[];
  item: CalendarItem;
  groupingMode: OfflineGroupingMode;
  transitionDefault?: OfflineTransitionDefault;
  nowIso?: string;
  chainId?: string | null;
  parentOutputId?: string | null;
  sourceScriptVersion?: number | null;
}): OfflineSingleStepOutput {
  const { turns, item, groupingMode } = params;
  const nowIso = params.nowIso || new Date().toISOString();
  const transitionDefault: OfflineTransitionDefault = params.transitionDefault || 'cut';
  const aspectRatio = resolveAspectRatio(item.formatId);
  const resolutionPreset = aspectRatio === '16:9' ? '1920x1080' : aspectRatio === '1:1' ? '1080x1080' : '1080x1920';

  let cursorSec = 0;
  const timelineCuts = turns.map((t, idx) => {
    const startSec = round1(cursorSec);
    const dur = Math.max(OFFLINE_MIN_CLIP_DURATION_SEC, round1(t.estimatedDurationSec));
    const endSec = round1(startSec + dur);
    cursorSec = endSec;

    const prevTurn = idx > 0 ? turns[idx - 1] : null;
    const isNewScene = Boolean(prevTurn && prevTurn.sceneNo !== t.sceneNo);
    const transitionIn: 'cut' | 'crossfade' =
      transitionDefault === 'crossfade' && isNewScene ? 'crossfade' : 'cut';

    const sfxCue: OfflineSfxCue = t.isDirectToCamera
      ? 'none'
      : t.isClimaxBeat
        ? t.isSilent
          ? 'impact'
          : 'riser'
        : isNewScene
          ? 'whoosh_soft'
          : 'none';

    const muteBgmGap = Boolean(t.isClimaxBeat && t.isSilent);

    return {
      scene: t.sceneNo,
      shot_code: t.shotCode,
      start_sec: startSec,
      end_sec: endSec,
      duration_sec: dur,
      visual_source_preference:
        t.renderMode === 'static_ken_burns' ? ('image_first' as const) : ('video_first' as const),
      ...(t.renderMode === 'static_ken_burns' ? { render_mode: 'static_ken_burns' as const } : {}),
      camera_effect:
        t.renderMode === 'static_ken_burns' || idx % 2 === 0 ? ('zoom_in' as const) : ('none' as const),
      zoom_intensity: t.renderMode === 'static_ken_burns' ? 1.04 : idx % 2 === 0 ? 1.05 : 1.0,
      transition_in: transitionIn,
      transition_duration_sec: transitionIn === 'crossfade' ? 0.35 : 0,
      // BẮT BUỘC: Beat SILENT để overlay_caption_vi rỗng (không đưa stage_direction lên màn hình!)
      overlay_caption_vi: t.isSilent ? '' : wrapCaptionMaxTwoLines(t.combinedLineVi),
      caption_position: 'bottom_safe' as const,
      sfx_cue: sfxCue,
      ...(muteBgmGap ? { mute_bgm_gap: true } : {})
    };
  });

  const finalDurationSec = round1(cursorSec);

  const meta: OfflineGeneratedMeta = {
    isOfflineGenerated: true,
    generatedAt: nowIso,
    groupingMode,
    needsEnPolish: 0,
    parentOutputId: params.parentOutputId ?? null,
    chainId: params.chainId ?? null,
    sourceScriptVersion: params.sourceScriptVersion ?? null
  };

  const result: AgentResultPayload = {
    core: {
      edit_strategy: `Dựng liền mạch ${timelineCuts.length} cut (${transitionDefault}), giữ nhịp drama nhanh và tôn trọng beat SILENT không phụ đề.`,
      audio_mastering_plan:
        'Chuẩn hóa thoại -14 LUFS, ducking nhạc nền -18dB khi có thoại, hỗ trợ ngắt BGM (mute_bgm_gap) tại điểm cao trào im lặng.',
      offline_generated_meta: meta
    },
    platform: {
      master_specs: {
        aspect_ratio: aspectRatio,
        target_fps: 30,
        resolution_preset: resolutionPreset,
        estimated_final_duration_sec: finalDurationSec,
        silence_trim_ms: 180
      },
      timeline_cuts: timelineCuts,
      caption_styling: {
        font_family: 'Be Vietnam Pro',
        font_weight: '700',
        text_color: '#FFFFFF',
        stroke_color: '#0F172A',
        background_scrim_opacity: 0.55,
        highlight_keywords_vi: []
      },
      nle_export_notes:
        'Nhập timeline kèm media & file .SRT vào CapCut Desktop / Premiere Pro; kiểm tra các cut đánh dấu mute_bgm_gap để tạo khoảng lặng kịch tính.'
    },
    assumptions: ['Sinh offline nối tiếp chính xác theo thời lượng từng clip của Bước 6b.'],
    verify_next: [],
    sources: []
  };

  return {
    agentId: 'video_edit',
    result,
    warnings: [],
    stats: buildStatsFromTurns(turns, 0)
  };
}

// ============================================================
// FULL CHAIN 6 -> 6a -> 6b -> 6c (đồng bộ 1-1 shot_code + ID cố định)
// ============================================================

export async function generateOfflineProductionChain(params: {
  item: CalendarItem;
  ownerId: string;
  channelId: string;
  platformId: string;
  scriptOutput: AgentOutput;
  existingOutputs: AgentOutput[];
  characters: ChannelCharacter[];
  locations: ChannelLocation[];
  styleLock?: ChannelStyleLock | null;
  groupingMode?: OfflineGroupingMode;
  useKenBurnsForStaticSilent?: boolean;
  transitionDefault?: OfflineTransitionDefault;
  chainIds?: OfflineChainIds;
  nowIso?: string;
}): Promise<OfflineProductionChainResult> {
  const {
    item,
    ownerId,
    channelId,
    platformId,
    scriptOutput,
    existingOutputs,
    characters,
    locations,
    styleLock
  } = params;

  const groupingMode: OfflineGroupingMode = params.groupingMode || 'smart_turn';
  const useKenBurnsForStaticSilent =
    params.useKenBurnsForStaticSilent ?? (groupingMode === 'quota_saver');
  const transitionDefault: OfflineTransitionDefault = params.transitionDefault || 'cut';
  const nowIso = params.nowIso || new Date().toISOString();
  const chainIds = params.chainIds || createStableOfflineChainIds(item.id);

  const scriptLines = extractScriptLines(scriptOutput.result);
  const activeScriptCharacters = filterActiveScriptCharacters(scriptLines, characters);

  const turns = buildOfflineTurnsFromScript({
    scriptResult: scriptOutput.result,
    locations,
    characters: activeScriptCharacters,
    groupingMode,
    useKenBurnsForStaticSilent
  });

  const nextVer = (agentId: AgentId): number => {
    const versions = existingOutputs
      .filter((o) => o.channelId === channelId && (o.itemId ?? null) === item.id && o.agentId === agentId)
      .map((o) => o.version);
    return versions.length > 0 ? Math.max(...versions) + 1 : 1;
  };

  const existingApprovedSteps = (['production', 'image_gen', 'video_gen', 'video_edit'] as const).filter(
    (step) =>
      existingOutputs.some(
        (o) =>
          o.channelId === channelId &&
          (o.itemId ?? null) === item.id &&
          o.agentId === step &&
          o.status === 'approved'
      )
  );

  const prodOut = generateOfflineProductionResult({
    turns,
    locations,
    item,
    groupingMode,
    nowIso,
    chainId: chainIds.chainId,
    parentOutputId: scriptOutput.id,
    sourceScriptVersion: scriptOutput.version
  });
  const imgOut = await generateOfflineImageGenResult({
    turns,
    item,
    characters: activeScriptCharacters,
    locations,
    styleLock,
    groupingMode,
    nowIso,
    chainId: chainIds.chainId,
    parentOutputId: chainIds.productionOutputId,
    sourceScriptVersion: scriptOutput.version
  });
  const vidOut = await generateOfflineVideoGenResult({
    turns,
    characters: activeScriptCharacters,
    groupingMode,
    nowIso,
    chainId: chainIds.chainId,
    parentOutputId: chainIds.imageGenOutputId,
    sourceScriptVersion: scriptOutput.version
  });
  const editOut = generateOfflineVideoEditResult({
    turns,
    item,
    groupingMode,
    transitionDefault,
    nowIso,
    chainId: chainIds.chainId,
    parentOutputId: chainIds.videoGenOutputId,
    sourceScriptVersion: scriptOutput.version
  });

  const baseBasedOn: Record<string, number> = {
    ...(item.basedOn || {}),
    script: scriptOutput.version
  };

  const prodVer = nextVer('production');
  const imgVer = nextVer('image_gen');
  const vidVer = nextVer('video_gen');
  const editVer = nextVer('video_edit');

  const production: AgentOutput = {
    id: chainIds.productionOutputId,
    ownerId,
    channelId,
    agentId: 'production',
    itemId: item.id,
    version: prodVer,
    status: 'draft',
    inherited: false,
    notes: `[Offline chuỗi 6→6c] Bước 6 từ kịch bản v${scriptOutput.version}`,
    contextSent: '',
    inputHash: simpleHash(`6|${scriptOutput.id}|${groupingMode}|${useKenBurnsForStaticSilent ? 'kb' : 'vid'}|${turns.length}`),
    basedOn: { ...baseBasedOn },
    platformIdAtCreation: platformId || 'default',
    result: prodOut.result,
    createdAt: nowIso,
    approvedAt: null,
    schemaVersion: 1
  };

  const imageGen: AgentOutput = {
    id: chainIds.imageGenOutputId,
    ownerId,
    channelId,
    agentId: 'image_gen',
    itemId: item.id,
    version: imgVer,
    status: 'draft',
    inherited: false,
    notes: `[Offline chuỗi 6→6c] Bước 6a (${groupingMode})`,
    contextSent: '',
    inputHash: simpleHash(`6a|${production.inputHash}|${turns.map((t) => t.shotCode).join(',')}`),
    basedOn: { ...baseBasedOn, production: prodVer },
    platformIdAtCreation: platformId || 'default',
    result: imgOut.result,
    createdAt: nowIso,
    approvedAt: null,
    schemaVersion: 1
  };

  const videoGen: AgentOutput = {
    id: chainIds.videoGenOutputId,
    ownerId,
    channelId,
    agentId: 'video_gen',
    itemId: item.id,
    version: vidVer,
    status: 'draft',
    inherited: false,
    notes: `[Offline chuỗi 6→6c] Bước 6b (${groupingMode})`,
    contextSent: '',
    inputHash: simpleHash(`6b|${imageGen.inputHash}|${turns.map((t) => t.estimatedDurationSec).join(',')}`),
    basedOn: { ...baseBasedOn, production: prodVer, image_gen: imgVer },
    platformIdAtCreation: platformId || 'default',
    result: vidOut.result,
    createdAt: nowIso,
    approvedAt: null,
    schemaVersion: 1
  };

  const videoEdit: AgentOutput = {
    id: chainIds.videoEditOutputId,
    ownerId,
    channelId,
    agentId: 'video_edit',
    itemId: item.id,
    version: editVer,
    status: 'draft',
    inherited: false,
    notes: `[Offline chuỗi 6→6c] Bước 6c (${transitionDefault})`,
    contextSent: '',
    inputHash: simpleHash(`6c|${videoGen.inputHash}|${transitionDefault}`),
    basedOn: { ...baseBasedOn, production: prodVer, image_gen: imgVer, video_gen: vidVer },
    platformIdAtCreation: platformId || 'default',
    result: editOut.result,
    createdAt: nowIso,
    approvedAt: null,
    schemaVersion: 1
  };

  const combinedWarnings = Array.from(
    new Set([...imgOut.warnings, ...vidOut.warnings, ...editOut.warnings])
  );

  // Duy nhất 1 lệnh batch.update hợp nhất lên document ContentItem (nếu chưa là in_progress/ready/published)
  const nextStatus: CalendarItem['status'] = item.status === 'idea' ? 'in_progress' : item.status;
  const itemUpdatePatch: OfflineProductionChainResult['itemUpdatePatch'] = {
    status: nextStatus,
    updatedAt: nowIso,
    basedOn: {
      ...baseBasedOn
    }
  };

  return {
    chainIds,
    groupingMode,
    useKenBurnsForStaticSilent,
    transitionDefault,
    turns,
    production,
    imageGen,
    videoGen,
    videoEdit,
    warnings: combinedWarnings,
    existingApprovedSteps: [...existingApprovedSteps],
    stats: buildStatsFromTurns(turns, imgOut.stats.needsEnPolish + vidOut.stats.needsEnPolish),
    itemUpdatePatch
  };
}

// ============================================================
// SEQUENTIAL CHUNKED AI ENRICH-ONLY FOR 6a / 6b (8–10 shot/lần)
// ============================================================

export function chunkShotsForEnrich(
  target: 'image_gen' | 'video_gen',
  result: AgentResultPayload,
  chunkSize: number = OFFLINE_ENRICH_CHUNK_SIZE
): ShotEnrichChunkPayload[] {
  const safeSize = Math.max(8, Math.min(10, Math.round(chunkSize)));
  const platform = (result.platform || {}) as Record<string, unknown>;
  const items =
    target === 'image_gen'
      ? (Array.isArray(platform.scene_images) ? platform.scene_images : [])
      : (Array.isArray(platform.scene_clips) ? platform.scene_clips : []);

  const mapped = items
    .filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object'))
    .map((row) => ({
      shot_code: String(row.shot_code || '').trim(),
      scene: Number(row.scene) || 1,
      ...(target === 'video_gen' ? { speech_mode: String(row.speech_mode || '') } : {}),
      stage_direction_vi: String(row.spatial_blocking || row.visual_goal || '').replace(/^Ref \(VI\):\s*/i, '').slice(0, 220),
      line_vi: String(row.spoken_line_vi || row.overlay_text_vi || '').slice(0, 260),
      current_prompt_en: String(row.base_prompt_en || row.motion_prompt_en || '').slice(0, 320)
    }))
    .filter((s) => s.shot_code.length > 0);

  if (mapped.length === 0) return [];
  const totalChunks = Math.ceil(mapped.length / safeSize);
  const chunks: ShotEnrichChunkPayload[] = [];
  for (let i = 0; i < totalChunks; i += 1) {
    const slice = mapped.slice(i * safeSize, (i + 1) * safeSize);
    chunks.push({
      chunkIndex: i,
      totalChunks,
      shotCodes: slice.map((s) => s.shot_code),
      shots: slice
    });
  }
  return chunks;
}

/**
 * Hợp nhất kết quả Enrich-only vào bản 6a/6b mà TUYỆT ĐỐI KHÔNG đổi
 * `shot_code`, `spoken_line_vi`, `speech_mode`, `speaker_code`, `CHAR_XX` hay `LOC_XX`.
 */
export function applyShotEnrichChunk(
  target: 'image_gen' | 'video_gen',
  current: AgentResultPayload,
  chunk: ShotEnrichChunkResponse
): AgentResultPayload {
  const core = { ...(current.core || {}) } as Record<string, unknown>;
  const platform = { ...(current.platform || {}) } as Record<string, unknown>;
  const prevMeta = (core.offline_generated_meta || {}) as Partial<OfflineGeneratedMeta>;
  let patchedCount = 0;

  if (target === 'image_gen') {
    const promptsMap = chunk.promptsByShotCode || {};
    const sceneImages = Array.isArray(platform.scene_images) ? platform.scene_images : [];
    platform.scene_images = sceneImages.map((raw) => {
      if (!raw || typeof raw !== 'object') return raw;
      const rec = raw as Record<string, unknown>;
      const code = String(rec.shot_code || '').trim();
      const nextPrompt = promptsMap[code];
      if (typeof nextPrompt === 'string' && nextPrompt.trim() && !hasVietnameseDiacritics(nextPrompt)) {
        patchedCount += 1;
        return { ...rec, base_prompt_en: nextPrompt.trim().slice(0, 1200) };
      }
      return rec;
    });
  } else {
    const motionMap = chunk.motionByShotCode || {};
    const toneMap = chunk.deliveryToneByShotCode || {};
    const clips = Array.isArray(platform.scene_clips) ? platform.scene_clips : [];
    platform.scene_clips = clips.map((raw) => {
      if (!raw || typeof raw !== 'object') return raw;
      const rec = raw as Record<string, unknown>;
      const code = String(rec.shot_code || '').trim();
      const nextMotion = motionMap[code];
      const nextTone = toneMap[code];
      const updated: Record<string, unknown> = { ...rec };
      let changed = false;
      if (typeof nextMotion === 'string' && nextMotion.trim() && !hasVietnameseDiacritics(nextMotion)) {
        updated.motion_prompt_en = nextMotion.trim().slice(0, 1000);
        changed = true;
      }
      if (typeof nextTone === 'string' && nextTone.trim() && !hasVietnameseDiacritics(nextTone)) {
        updated.delivery_tone_en = nextTone.trim().slice(0, 120);
        changed = true;
      }
      if (changed) patchedCount += 1;
      return updated;
    });
    if (
      typeof chunk.lyriaPromptEn === 'string' &&
      chunk.lyriaPromptEn.trim() &&
      platform.background_music &&
      typeof platform.background_music === 'object'
    ) {
      platform.background_music = {
        ...(platform.background_music as Record<string, unknown>),
        lyria_prompt_en: chunk.lyriaPromptEn.trim().slice(0, 500)
      };
    }
  }

  if (prevMeta.isOfflineGenerated) {
    const nextPolished = (prevMeta.aiPolishedShotsCount || 0) + patchedCount;
    core.offline_generated_meta = {
      ...prevMeta,
      aiPolishedShotsCount: nextPolished,
      needsEnPolish: Math.max(0, (prevMeta.needsEnPolish || 0) - patchedCount)
    };
  }

  return {
    ...current,
    core,
    platform
  };
}

/**
 * Chạy tuần tự từng lô 8–10 shot (KHÔNG bắn song song) kèm hỗ trợ Dừng giữa chừng.
 * Khi người dùng dừng hoặc lô sau gặp lỗi, vẫn bảo toàn toàn bộ các lô đã xong.
 */
export async function runSequentialShotEnrich(params: {
  target: 'image_gen' | 'video_gen';
  initialResult: AgentResultPayload;
  chunkSize?: number;
  shouldStop?: () => boolean;
  onProgress?: (info: { completedChunks: number; totalChunks: number; currentShotCodes: string[] }) => void;
  sendChunk: (chunk: ShotEnrichChunkPayload) => Promise<ShotEnrichChunkResponse>;
}): Promise<{
  result: AgentResultPayload;
  completedChunks: number;
  totalChunks: number;
  stoppedByUser: boolean;
  errorMessage: string | null;
}> {
  const chunks = chunkShotsForEnrich(params.target, params.initialResult, params.chunkSize);
  let workingResult = params.initialResult;
  let completedChunks = 0;

  for (const chunk of chunks) {
    if (params.shouldStop?.()) {
      return {
        result: workingResult,
        completedChunks,
        totalChunks: chunks.length,
        stoppedByUser: true,
        errorMessage: null
      };
    }

    params.onProgress?.({
      completedChunks,
      totalChunks: chunks.length,
      currentShotCodes: chunk.shotCodes
    });

    try {
      const response = await params.sendChunk(chunk);
      workingResult = applyShotEnrichChunk(params.target, workingResult, response);
      completedChunks += 1;
      params.onProgress?.({
        completedChunks,
        totalChunks: chunks.length,
        currentShotCodes: chunk.shotCodes
      });
    } catch (err) {
      return {
        result: workingResult,
        completedChunks,
        totalChunks: chunks.length,
        stoppedByUser: false,
        errorMessage: err instanceof Error ? err.message : String(err)
      };
    }
  }

  return {
    result: workingResult,
    completedChunks,
    totalChunks: chunks.length,
    stoppedByUser: false,
    errorMessage: null
  };
}

// ============================================================
// STEP 7: QA OFFLINE (gói lintProductionJson + đồng bộ offline_generated_meta)
// ============================================================

export function generateOfflineQaResult(params: {
  scriptResult?: AgentResultPayload | null;
  imageGenResult?: AgentResultPayload | null;
  videoGenResult?: AgentResultPayload | null;
  videoEditResult?: AgentResultPayload | null;
  characters?: ChannelCharacter[];
  nowIso?: string;
}): OfflineSingleStepOutput {
  const {
    scriptResult = null,
    imageGenResult = null,
    videoGenResult = null,
    videoEditResult = null,
    characters = []
  } = params;
  const nowIso = params.nowIso || new Date().toISOString();

  const qaIssues: Array<{ severity: 'high' | 'medium' | 'low'; text: string; step: AgentId }> = [];

  const imgOfflineMeta = ((imageGenResult?.core || {}) as Record<string, unknown>)
    .offline_generated_meta as Partial<OfflineGeneratedMeta> | undefined;
  const vidOfflineMeta = ((videoGenResult?.core || {}) as Record<string, unknown>)
    .offline_generated_meta as Partial<OfflineGeneratedMeta> | undefined;
  const isImgOffline = Boolean(imgOfflineMeta?.isOfflineGenerated);
  const isVidOffline = Boolean(vidOfflineMeta?.isOfflineGenerated);

  const pushLintIssues = (lintIssues: ProductionLintIssue[], isOfflineStep: boolean) => {
    for (const issue of lintIssues) {
      const isEnPolishOnly =
        isOfflineStep &&
        /english|prompt|latin|vietnamese|missing.*en|dna_en|short/i.test(
          `${issue.code} ${issue.messageVi}`
        );
      const severity: 'high' | 'medium' | 'low' =
        issue.severity === 'ERROR'
          ? isEnPolishOnly
            ? 'medium'
            : 'high'
          : 'low';
      qaIssues.push({
        severity,
        text: `[${issue.step}${issue.shotCode ? ` · ${issue.shotCode}` : ''}] ${issue.messageVi}`,
        step: issue.step
      });
    }
  };

  if (imageGenResult) {
    const imgLint = lintProductionJson({ agentId: 'image_gen', result: imageGenResult });
    pushLintIssues(imgLint.issues, isImgOffline);
    if (isImgOffline && (imgOfflineMeta?.needsEnPolish || 0) > 0) {
      qaIssues.push({
        severity: 'low',
        text: `[6a] Bản sinh offline còn ${imgOfflineMeta?.needsEnPolish} mục chưa chạy AI hoàn thiện *En (gợi ý bấm AI hoàn thiện chia lô khi muốn prompt điện ảnh sâu hơn).`,
        step: 'image_gen'
      });
    }
  }

  if (videoGenResult) {
    const vidLint = lintProductionJson({
      agentId: 'video_gen',
      result: videoGenResult,
      upstreamImageResult: imageGenResult
    });
    pushLintIssues(vidLint.issues, isVidOffline);

    // Kiểm tra câu thoại đơn dài > 7.5s
    const clips = Array.isArray(videoGenResult.platform?.scene_clips)
      ? (videoGenResult.platform.scene_clips as Array<Record<string, unknown>>)
      : [];
    for (const clip of clips) {
      const dur = Number(clip.duration_sec) || 0;
      const mode = String(clip.speech_mode || '');
      if (mode !== 'silent' && dur > OFFLINE_LONG_SINGLE_LINE_SEC) {
        qaIssues.push({
          severity: 'medium',
          text: `[6b · ${String(clip.shot_code || '?')}] Câu thoại dài ước tính ${dur}s (> 7.5s), nên cân nhắc ngắt nhịp hoặc rút gọn lời thoại.`,
          step: 'video_gen'
        });
      }
    }
  }

  // Kiểm tra đồng bộ shot_code 6a <-> 6b
  if (imageGenResult && videoGenResult) {
    const imgCodes = new Set(
      (Array.isArray(imageGenResult.platform?.scene_images)
        ? (imageGenResult.platform.scene_images as Array<Record<string, unknown>>)
        : []
      ).map((r) => String(r.shot_code || '').trim())
    );
    const vidCodes = new Set(
      (Array.isArray(videoGenResult.platform?.scene_clips)
        ? (videoGenResult.platform.scene_clips as Array<Record<string, unknown>>)
        : []
      ).map((r) => String(r.shot_code || '').trim())
    );
    const missingInVid = Array.from(imgCodes).filter((c) => c && !vidCodes.has(c));
    if (missingInVid.length > 0) {
      qaIssues.push({
        severity: 'high',
        text: `[6b] Lệch shot_code so với 6a (thiếu: ${missingInVid.join(', ')}).`,
        step: 'video_gen'
      });
    }
  }

  // Kiểm tra SILENT caption leak trong 6c
  if (videoEditResult && Array.isArray(videoEditResult.platform?.timeline_cuts)) {
    const cuts = videoEditResult.platform.timeline_cuts as Array<Record<string, unknown>>;
    const vidClipsByCode = new Map(
      (Array.isArray(videoGenResult?.platform?.scene_clips)
        ? (videoGenResult!.platform.scene_clips as Array<Record<string, unknown>>)
        : []
      ).map((c) => [String(c.shot_code || ''), c])
    );
    for (const cut of cuts) {
      const code = String(cut.shot_code || '');
      const clip = vidClipsByCode.get(code);
      if (clip && String(clip.speech_mode) === 'silent' && String(cut.overlay_caption_vi || '').trim()) {
        qaIssues.push({
          severity: 'high',
          text: `[6c · ${code}] Beat SILENT đang có chữ trên overlay_caption_vi — cần để trống.`,
          step: 'video_edit'
        });
      }
    }
  }

  // Kiểm tra thoại dài & lệch phương ngữ ở Bước 4
  if (scriptResult) {
    const charByCode = new Map(characters.map((c) => [c.code.toUpperCase(), c]));
    const lines = Array.isArray(scriptResult.platform?.dialogue_lines)
      ? (scriptResult.platform.dialogue_lines as Array<Record<string, unknown>>)
      : [];
    lines.forEach((row, idx) => {
      const code = String(row.speaker_code || '').toUpperCase();
      const text = String(row.line_vi || '').trim();
      if (code === 'SILENT' || !text) return;
      if (countWords(text) > 22) {
        qaIssues.push({
          severity: 'low',
          text: `[4 · dòng ${idx + 1}] Câu thoại dài ${countWords(text)} từ (> 22 từ).`,
          step: 'script'
        });
      }
      const ch = charByCode.get(code);
      if (ch?.voiceAccentVi) {
        const region = detectDialectRegionKey(ch.voiceAccentVi);
        const mismatch = detectLexicalDialectMismatch(text, region);
        if (mismatch) {
          qaIssues.push({
            severity: 'medium',
            text: `[4 · ${ch.name}] Khóa ${ch.voiceAccentVi} nhưng lời thoại có từ vùng khác (${mismatch.matchedTerms.join(', ')}).`,
            step: 'script'
          });
        }
      }
    });
  }

  const highCount = qaIssues.filter((i) => i.severity === 'high').length;
  const medCount = qaIssues.filter((i) => i.severity === 'medium').length;
  const lowCount = qaIssues.filter((i) => i.severity === 'low').length;

  const penalty = highCount * 1.6 + medCount * 0.6 + lowCount * 0.2;
  const clampScore = (base: number) => Math.max(2, Math.min(10, round1(base)));

  const scores = {
    positioning: clampScore(9.0 - medCount * 0.3),
    appeal: clampScore(8.8 - lowCount * 0.15 - medCount * 0.25),
    honesty: clampScore(9.2 - highCount * 0.8),
    originality: clampScore(8.5),
    policy: clampScore(9.5 - highCount * 1.2)
  };
  const total = clampScore(
    (scores.positioning + scores.appeal + scores.honesty + scores.originality + scores.policy) / 5 -
      Math.max(0, penalty - 1.2) * 0.25
  );
  const pass = highCount === 0 && total >= 7.0;

  // Tìm bước cần làm lại có lỗi nặng nhất
  let agentToRedo = '';
  const highIssue = qaIssues.find((i) => i.severity === 'high');
  const medIssue = qaIssues.find((i) => i.severity === 'medium');
  const picked = highIssue || (!pass ? medIssue : undefined);
  if (picked) {
    const allowed: Array<AgentId> = [
      'script',
      'packaging',
      'production',
      'image_gen',
      'video_gen',
      'video_edit',
      'strategy'
    ];
    agentToRedo = allowed.includes(picked.step) ? picked.step : '';
  }

  const result: AgentResultPayload = {
    core: {
      summary: pass
        ? `Đạt kiểm duyệt Offline (${total}/10) — ${highCount} lỗi nghiêm trọng, ${medCount} cảnh báo vừa, ${lowCount} góp ý nhẹ.`
        : `Chưa đạt QA Offline (${total}/10) — cần xử lý ${highCount} lỗi nghiêm trọng và ${medCount} cảnh báo vừa.`,
      offline_generated_meta: {
        isOfflineGenerated: true,
        generatedAt: nowIso,
        groupingMode: 'smart_turn',
        needsEnPolish: 0
      }
    },
    platform: {
      scores,
      total,
      pass,
      issues: qaIssues.map((i) => ({ severity: i.severity, text: i.text })),
      required_fixes: qaIssues
        .filter((i) => i.severity === 'high' || i.severity === 'medium')
        .map((i) => i.text)
        .slice(0, 10),
      agent_to_redo: agentToRedo
    },
    assumptions: [
      'QA Offline tổng hợp trực tiếp từ lintProductionJson, kiểm tra phương ngữ, thoại dài, đồng bộ shot_code và tôn trọng cờ offline_generated_meta.'
    ],
    verify_next: qaIssues.slice(0, 6).map((i) => i.text),
    sources: []
  };

  return {
    agentId: 'qa',
    result,
    warnings: qaIssues.filter((i) => i.severity !== 'low').map((i) => i.text),
    stats: {
      totalScenes: 0,
      totalShots: 0,
      silentShots: 0,
      longSingleLines: 0,
      estimatedDurationSec: 0,
      needsEnPolish: 0
    }
  };
}
