import {
  CONTENT_GENRE_PRESETS,
  normalizeContentGenreId
} from '../config/contentGenres.config';
import type { EffectiveVideoDurationPolicy } from '../config/durationPresets';
import type { AgentId, ContentGenreId } from '../types/domain';
import type { ProductionLintIssue } from './productionJsonQualityLinter';

export interface AgentEditChannelContext {
  name?: string;
  platformName?: string;
  niche?: string;
  contentGenre?: ContentGenreId;
  tone?: string;
}

export interface AgentEditItemContext {
  title?: string;
  formatId?: string;
  goal?: string;
  contentGenre?: ContentGenreId;
}

export interface AgentOutputAiEditPromptParams {
  agentId: AgentId;
  agentLabelVi?: string;
  currentResult: unknown;
  channelContext?: AgentEditChannelContext;
  itemContext?: AgentEditItemContext;
  /** Chế độ hiện hành cho bước 9 (adapter) */
  adapterMode?: 'REPURPOSE' | 'MIGRATE';
  /** Nền tảng đích (dùng cho bước 9 adapter) */
  targetPlatformName?: string;
  /** Danh sách cảnh báo/lỗi từ productionJsonQualityLinter (tự truyền cho 6a / 6b nếu có) */
  lintIssues?: ProductionLintIssue[];
  /** Chính sách thời lượng hiệu lực (chỉ áp dụng khi isExplicit === true và không phải phi-video) */
  targetDurationPolicy?: EffectiveVideoDurationPolicy | null;
  /** Cờ định dạng phi-video (bài ảnh/carousel/text) để chặn chèn ràng buộc thời lượng video */
  isNonVideoFormat?: boolean;
}

export const AGENT_STEP_LABELS_VI: Record<AgentId, string> = {
  research: 'Bước 1 — Nghiên cứu Ngách',
  strategy: 'Bước 2 — Chiến lược Kênh',
  planner: 'Bước 3 — Kế hoạch Nội dung 30 Ngày',
  script: 'Bước 4 — Kịch bản',
  packaging: 'Bước 5 — Tiêu đề & Ảnh bìa',
  production: 'Bước 6 — Hướng dẫn Sản xuất',
  image_gen: 'Bước 6a — Đạo diễn Ảnh & Khung hình',
  video_gen: 'Bước 6b — Đạo diễn Video & Motion',
  video_edit: 'Bước 6c — Đạo diễn Dựng & Chỉnh sửa Video',
  qa: 'Bước 7 — Kiểm duyệt Chất lượng QA',
  post_publisher: 'Bước 7b — Chuẩn bị Đăng bài',
  analytics: 'Bước 8 — Phân tích & Tối ưu',
  adapter: 'Bước 9 — Chuyển đổi Nền tảng'
};

export const DURATION_RELEVANT_AGENT_IDS: ReadonlySet<AgentId> = new Set<AgentId>([
  'planner',
  'script',
  'production',
  'image_gen',
  'video_gen',
  'video_edit',
  'qa'
]);

const INTERNAL_CORE_META_KEYS = new Set<string>([
  'quality_audit_meta',
  'manual_import_meta',
  'manual_edit_meta'
]);

const MAX_CONTEXT_LINES = 8;
const DEFAULT_MAX_LINT_ISSUES = 12;

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function cleanText(val: unknown, maxLen = 180): string {
  const s = String(val ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  return s.length > maxLen ? `${s.slice(0, maxLen - 1).trim()}…` : s;
}

function deepCloneSanitized(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => deepCloneSanitized(item, depth + 1));
  }
  const source = value as Record<string, unknown>;
  const cloned: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(source)) {
    if (key.startsWith('_ui')) continue;
    if (depth === 0 && key === 'core' && isPlainObject(val)) {
      const cleanCore: Record<string, unknown> = {};
      for (const [coreKey, coreVal] of Object.entries(val)) {
        if (INTERNAL_CORE_META_KEYS.has(coreKey) || coreKey.startsWith('_ui')) {
          continue;
        }
        cleanCore[coreKey] = deepCloneSanitized(coreVal, depth + 2);
      }
      cloned.core = cleanCore;
      continue;
    }
    cloned[key] = deepCloneSanitized(val, depth + 1);
  }
  return cloned;
}

/**
 * Loại bỏ sạch các khóa metadata nội bộ (`core.quality_audit_meta`,
 * `core.manual_import_meta`, `core.manual_edit_meta` và các khóa `_ui*`)
 * khỏi bản sao JSON kết quả Agent mà tuyệt đối không mutate object gốc.
 */
export function sanitizeAgentResultForAiEdit(result: unknown): unknown {
  return deepCloneSanitized(result, 0);
}

/**
 * Xác định chế độ `REPURPOSE` hay `MIGRATE` cho bước 9 (`adapter`)
 * dựa theo tham số truyền vào hoặc tự suy luận an toàn từ `currentResult`.
 */
export function resolveAdapterModeForPrompt(
  explicitMode?: 'REPURPOSE' | 'MIGRATE',
  currentResult?: unknown
): 'REPURPOSE' | 'MIGRATE' {
  if (explicitMode === 'REPURPOSE' || explicitMode === 'MIGRATE') {
    return explicitMode;
  }
  if (isPlainObject(currentResult)) {
    const core = isPlainObject(currentResult.core) ? currentResult.core : null;
    const rawMode = String(core?.mode ?? '')
      .trim()
      .toUpperCase();
    if (rawMode === 'REPURPOSE' || rawMode === 'MIGRATE') {
      return rawMode;
    }
    const platform = isPlainObject(currentResult.platform) ? currentResult.platform : null;
    if (platform && isPlainObject(platform.adapted_content) && !isPlainObject(platform.handoff_package)) {
      return 'REPURPOSE';
    }
  }
  return 'MIGRATE';
}

/**
 * Trích gọn dòng thông số thực từ `EffectiveVideoDurationPolicy`.
 * - Chỉ trả về chuỗi khi `policy.isExplicit === true` VÀ `!isNonVideoFormat`.
 * - In đầy đủ: `labelVi`, `minSec–maxSec`, `recommendedShotsMin–recommendedShotsMax`,
 *   `dialogueWordsMin–dialogueWordsMax`, và ghi chú tách 2–3 phần ngắn dùng chung
 *   `CHAR_xx`/`LOC_xx` khi `shouldRecommendMultiPart === true`.
 */
export function formatEffectiveDurationGuardrail(
  policy: EffectiveVideoDurationPolicy | null | undefined,
  isNonVideoFormat = false
): string | null {
  if (!policy || !policy.isExplicit || isNonVideoFormat) {
    return null;
  }

  const details: string[] = [];
  if (typeof policy.minSec === 'number' && typeof policy.maxSec === 'number') {
    details.push(`${policy.minSec}–${policy.maxSec} giây`);
  } else if (typeof policy.targetSec === 'number') {
    details.push(`~${policy.targetSec} giây`);
  }

  if (
    typeof policy.recommendedShotsMin === 'number' &&
    typeof policy.recommendedShotsMax === 'number'
  ) {
    details.push(`gợi ý ${policy.recommendedShotsMin}–${policy.recommendedShotsMax} shot`);
  }

  if (
    typeof policy.dialogueWordsMin === 'number' &&
    typeof policy.dialogueWordsMax === 'number'
  ) {
    details.push(`${policy.dialogueWordsMin}–${policy.dialogueWordsMax} từ tiếng Việt`);
  }

  if (policy.shouldRecommendMultiPart) {
    details.push(
      'khuyến nghị tách thành 2–3 phần ngắn nối tiếp dùng chung CHAR_xx/LOC_xx đã khóa'
    );
  }

  const label = cleanText(policy.labelVi, 60) || 'Tùy chỉnh';
  if (details.length === 0) {
    return label;
  }
  return `${label} (${details.join('; ')})`;
}

/**
 * Xây dựng danh sách ngữ cảnh chỉ-đọc gọn nhẹ (tối đa 8 dòng, tuyệt đối không nhồi contextXml).
 */
export function buildCompactAgentContextLines(params: AgentOutputAiEditPromptParams): string[] {
  const lines: string[] = [];
  const ch = params.channelContext;
  const item = params.itemContext;

  const channelName = cleanText(ch?.name, 80);
  const platformName = cleanText(ch?.platformName, 60);
  if (params.agentId === 'adapter') {
    const targetPlatform = cleanText(params.targetPlatformName, 60);
    const mode = resolveAdapterModeForPrompt(params.adapterMode, params.currentResult);
    const parts: string[] = [];
    if (channelName) parts.push(`Kênh: ${channelName}`);
    if (platformName && targetPlatform) {
      parts.push(`Nền tảng: ${platformName} → ${targetPlatform}`);
    } else if (platformName) {
      parts.push(`Nền tảng nguồn: ${platformName}`);
    } else if (targetPlatform) {
      parts.push(`Nền tảng đích: ${targetPlatform}`);
    }
    parts.push(`Chế độ: ${mode}`);
    if (parts.length > 0) {
      lines.push(`- ${parts.join(' | ')}`);
    }
  } else if (channelName || platformName) {
    const parts: string[] = [];
    if (channelName) parts.push(`Kênh: ${channelName}`);
    if (platformName) parts.push(`Nền tảng: ${platformName}`);
    lines.push(`- ${parts.join(' | ')}`);
  }

  const niche = cleanText(ch?.niche, 140);
  if (niche) {
    lines.push(`- Ngách: ${niche}`);
  }

  if (item) {
    const itemParts: string[] = [];
    const title = cleanText(item.title, 120);
    const formatId = cleanText(item.formatId, 50);
    const goal = cleanText(item.goal, 40);
    if (title) itemParts.push(`Bài nội dung: ${title}`);
    if (formatId) itemParts.push(`Định dạng: ${formatId}`);
    if (goal) itemParts.push(`Mục tiêu: ${goal}`);
    if (itemParts.length > 0) {
      lines.push(`- ${itemParts.join(' | ')}`);
    }
  }

  const rawGenre = item?.contentGenre ?? ch?.contentGenre;
  if (rawGenre) {
    const normalizedGenre = normalizeContentGenreId(rawGenre);
    if (normalizedGenre) {
      const preset = CONTENT_GENRE_PRESETS[normalizedGenre];
      lines.push(`- Thể loại: ${preset.shortLabelVi} (${preset.id})`);
    }
  }

  const tone = cleanText(ch?.tone, 120);
  if (tone) {
    lines.push(`- Giọng điệu: ${tone}`);
  }

  if (DURATION_RELEVANT_AGENT_IDS.has(params.agentId)) {
    const durationSummary = formatEffectiveDurationGuardrail(
      params.targetDurationPolicy,
      params.isNonVideoFormat
    );
    if (durationSummary) {
      lines.push(`- Thời lượng mục tiêu hiệu lực: ${durationSummary}`);
    }
  }

  return lines.slice(0, MAX_CONTEXT_LINES);
}

/**
 * Format các lỗi/cảnh báo Linter hiện hành cho Bước 6a (`image_gen`) / 6b (`video_gen`).
 * - Sắp xếp `ERROR` trước `WARNING`.
 * - Định dạng chuẩn từng dòng: `- [SEVERITY] [CODE] (path): <message>`.
 * - Trả về `null` nếu không có issue nào.
 */
export function formatLintIssuesForAiEditPrompt(
  lintIssues?: ProductionLintIssue[] | null,
  maxItems = DEFAULT_MAX_LINT_ISSUES
): string | null {
  if (!Array.isArray(lintIssues) || lintIssues.length === 0) {
    return null;
  }

  const sorted = [...lintIssues].sort((a, b) => {
    const aRank = a.severity === 'ERROR' ? 0 : 1;
    const bRank = b.severity === 'ERROR' ? 0 : 1;
    return aRank - bRank;
  });

  const limit = Math.max(1, maxItems);
  const shown = sorted.slice(0, limit);
  const overflowCount = sorted.length - shown.length;

  const lines: string[] = [
    'CÁC LỖI / CẢNH BÁO KIỂM ĐỊNH CHẤT LƯỢNG ĐANG TỒN TẠI (ưu tiên sửa triệt để các mục [ERROR], vẫn giữ nguyên các shot không bị lỗi):'
  ];

  for (const issue of shown) {
    const severity = issue.severity === 'ERROR' ? 'ERROR' : 'WARNING';
    const code = cleanText(issue.code, 80) || 'UNKNOWN_CODE';
    const pathText = cleanText(issue.path || issue.shotCode, 120) || 'root';
    const message = cleanText(issue.messageVi, 320);
    lines.push(`- [${severity}] [${code}] (${pathText}): ${message}`);
  }

  if (overflowCount > 0) {
    lines.push(`- ... và ${overflowCount} cảnh báo khác.`);
  }

  return lines.join('\n');
}

/**
 * Danh sách ràng buộc chuyên biệt theo từng `AgentId` để JSON sửa xong
 * vượt qua 100% kiểm định của `parseAndValidateImportedAgentJson`.
 */
export function buildAgentSpecificGuardrails(
  agentId: AgentId,
  options?: {
    adapterMode?: 'REPURPOSE' | 'MIGRATE';
    durationSummary?: string | null;
  }
): string[] {
  const durationSuffix = options?.durationSummary
    ? ` và khớp thời lượng mục tiêu hiệu lực (${options.durationSummary})`
    : '';

  switch (agentId) {
    case 'research':
      return [
        'Giữ đủ `core.niche_summary`, `core.audience_pain_points[]`, `core.content_angles[]` (mỗi góc gồm `title`, `why_it_works`, `suggested_format_id`), `platform.competitors[]`, `platform.format_trends[]`, `sources[]`.'
      ];
    case 'strategy':
      return [
        'Giữ đủ `core.pillars[]`, `platform.profile_setup`, `platform.format_mix[]`, và lộ trình `platform.roadmap.{d30,d60,d90}`.'
      ];
    case 'planner':
      return [
        '`platform.calendar[]` bắt buộc không rỗng; mỗi mục có `day` là số nguyên trong `1..366`, `topic` không rỗng, `goal` thuộc `tiếp cận | giữ chân | chuyển đổi`, và giữ `content_genre` thuộc enum hợp lệ của kênh.' +
          (options?.durationSummary
            ? ` Căn nhịp ý tưởng phù hợp thời lượng mục tiêu hiệu lực (${options.durationSummary}).`
            : '')
      ];
    case 'script':
      return [
        'Giữ `core.script_mode` thuộc `dialogue_screenplay | narrator_voiceover | hybrid` và `core.content_genre` hợp lệ; giữ đủ `platform.script.{hook,problem,main,climax,cta}`.',
        'Nếu `core.script_mode = "dialogue_screenplay"`, `platform.dialogue_lines[]` bắt buộc không rỗng (`scene_no >= 1`, `speaker_code` dạng `CHAR_01`, `line_vi` không rỗng)' +
          `${durationSuffix}.`
      ];
    case 'packaging':
      return [
        'Giữ đủ cấu trúc danh sách tiêu đề/hook, mô tả ảnh bìa (thumbnail/cover), caption và hashtag đúng tên key hiện có của nền tảng.'
      ];
    case 'production':
      return [
        'Giữ đủ `platform.shot_list[]` (mỗi shot có `scene`, `visual`, `audio_or_dialogue`), `on_screen_text`, `aspect_ratio_and_length`, `music_notes`, `tools`, `checklist`, `batch_plan`' +
          `${durationSuffix}.`
      ];
    case 'image_gen':
      return [
        'Giữ đồng bộ mã nhân vật `CHAR_xx` giữa `core.cast_sheet[]` với `characters_present`, và mã bối cảnh `LOC_xx` giữa `core.scene_bible[]` với `location_id`.',
        '`platform.aspect_ratio` thuộc `9:16 | 16:9 | 1:1 | 4:5`; `platform.cover_image.base_prompt_en` và mọi `platform.scene_images[].base_prompt_en` viết tiếng Anh sắc nét không rỗng; giữ hợp lệ `shot_code`, `camera_angle`, `text_position`, `is_scene_anchor`' +
          `${durationSuffix}.`
      ];
    case 'video_gen':
      return [
        'Khóa khớp 1:1 `shot_code`, `scene`, `location_id`, `characters_present` với Bước 6a (`image_gen`).',
        '`platform.voiceover.voice_preset` thuộc `Puck | Charon | Kore | Fenrir | Aoede`.',
        '`speech_mode` thuộc `on_camera_lipsync | off_camera_voiceover | silent`; khớp `duration_sec` với tốc độ đọc tự nhiên của `spoken_line_vi`' +
          `${durationSuffix}.`,
        '`motion_prompt_en` viết tiếng Anh điện ảnh, rõ chuyển động máy quay & chủ thể.'
      ];
    case 'video_edit':
      return [
        'Giữ khớp `shot_code` với Bước 6b (`video_gen`); bảo toàn đúng enum của `visual_source_preference`, `camera_effect`, `transition_in`, `caption_position`, `sfx_cue` trong `platform.timeline_cuts[]` cùng `platform.master_specs` và `platform.caption_styling`' +
          `${durationSuffix}.`
      ];
    case 'qa':
      return [
        'Mọi điểm `platform.scores.{positioning,appeal,honesty,originality,policy}` và `platform.total` bắt buộc là số `0..10`; `platform.pass` là boolean.',
        '`platform.issues[].severity` thuộc `high | medium | low`; `platform.agent_to_redo` thuộc `"" | script | packaging | production | image_gen | video_gen | video_edit | strategy`.'
      ];
    case 'post_publisher':
      return [
        'Giữ nguyên cấu trúc tiêu đề, caption/description, hashtag, khung giờ đăng và checklist đăng bài đúng tên key hiện có của nền tảng.'
      ];
    case 'analytics':
      return [
        'Giữ nguyên cấu trúc đánh giá chỉ số, chẩn đoán nguyên nhân và danh sách đề xuất tối ưu cho chu kỳ tiếp theo đúng tên key hiện có.'
      ];
    case 'adapter': {
      const mode = options?.adapterMode ?? 'MIGRATE';
      if (mode === 'REPURPOSE') {
        return [
          'Khóa chặt chế độ `REPURPOSE`: bắt buộc giữ nhánh `platform.adapted_content` (và `core.mode: "REPURPOSE"` nếu có), tuyệt đối KHÔNG chuyển sang cấu trúc `MIGRATE` (`handoff_package` / `plan30`).'
        ];
      }
      return [
        'Khóa chặt chế độ `MIGRATE`: bắt buộc giữ nhánh `platform.handoff_package` và `platform.plan30[]` không rỗng (và `core.mode: "MIGRATE"` nếu có), tuyệt đối KHÔNG chuyển sang cấu trúc `REPURPOSE` (`adapted_content`).'
      ];
    }
    default:
      return ['Giữ nguyên cấu trúc trường hiện có của bước Agent này.'];
  }
}

/**
 * Tạo trọn gói Prompt gọn (tiết kiệm token) + JSON kết quả hiện tại của Agent
 * để đưa sang AI ngoài tinh chỉnh rồi dán ngược FULL JSON vào nút Import JSON của app.
 */
export function buildAgentOutputAiEditPrompt(params: AgentOutputAiEditPromptParams): string {
  const stepLabel = cleanText(params.agentLabelVi, 100) || AGENT_STEP_LABELS_VI[params.agentId];
  const resolvedAdapterMode =
    params.agentId === 'adapter'
      ? resolveAdapterModeForPrompt(params.adapterMode, params.currentResult)
      : undefined;

  const durationSummary = DURATION_RELEVANT_AGENT_IDS.has(params.agentId)
    ? formatEffectiveDurationGuardrail(params.targetDurationPolicy, params.isNonVideoFormat)
    : null;

  const contextLines = buildCompactAgentContextLines({
    ...params,
    adapterMode: resolvedAdapterMode
  });
  const lintBlock = formatLintIssuesForAiEditPrompt(params.lintIssues);
  const guardrails = buildAgentSpecificGuardrails(params.agentId, {
    adapterMode: resolvedAdapterMode,
    durationSummary
  });

  const sanitizedResult = sanitizeAgentResultForAiEdit(params.currentResult);
  const jsonText = JSON.stringify(sanitizedResult, null, 2);

  const sections: string[] = [
    `Bạn là Chuyên gia Chỉnh sửa JSON cho bước [${stepLabel}] (\`${params.agentId}\`) của hệ thống sản xuất nội dung Channel Studio. Hãy chỉnh sửa JSON kết quả hiện tại bên dưới theo yêu cầu của tôi ở cuối tin nhắn.`
  ];

  if (contextLines.length > 0) {
    sections.push(
      [
        'Ngữ cảnh tham khảo (chỉ-đọc, KHÔNG tự thêm vào JSON nếu schema gốc không có):',
        ...contextLines
      ].join('\n')
    );
  }

  if (lintBlock) {
    sections.push(lintBlock);
  }

  const ruleLines: string[] = [
    'QUY TẮC BẮT BUỘC ĐỂ NHẬP LẠI APP THÀNH CÔNG (IMPORT JSON):',
    '1. BẮT BUỘC trả về TOÀN BỘ JSON ĐẦY ĐỦ (FULL JSON) gồm đủ 5 khóa gốc `core`, `platform`, `assumptions`, `verify_next`, `sources` — TUYỆT ĐỐI KHÔNG trả về bản vá từng phần hay dùng `...` để lược bỏ.',
    '2. Giữ nguyên 100% tên khóa (key) và kiểu dữ liệu (object/array/number/boolean/string) như JSON hiện tại; giữ nguyên các phần tôi không yêu cầu sửa.',
    '3. Không chèn chuỗi base64 media (`data:image/...`, `data:video/...`, `data:audio/...`) và không thêm metadata nội bộ (`quality_audit_meta`, `manual_import_meta`, `manual_edit_meta`).',
    `4. Ràng buộc riêng của bước \`${params.agentId}\`:`,
    ...guardrails.map((line) => `   - ${line}`),
    '5. Chỉ trả về DUY NHẤT 1 khối mã ```json ... ``` hợp lệ, không kèm giải thích thừa ngoài khối mã.'
  ];
  sections.push(ruleLines.join('\n'));

  sections.push(
    [`JSON hiện tại của bước [${stepLabel}]:`, '```json', jsonText, '```'].join('\n')
  );

  sections.push('Yêu cầu chỉnh sửa của tôi: [NHẬP YÊU CẦU TẠI ĐÂY]');

  return sections.join('\n\n');
}

/**
 * Sao chép chuỗi vào clipboard an toàn cả trong môi trường iframe bị hạn chế Clipboard API.
 * Trả về `true` nếu sao chép thành công, `false` nếu cả Clipboard API lẫn fallback đều thất bại.
 */
export async function copyTextToClipboardSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback sang textarea khi chạy trong iframe hoặc không đủ quyền clipboard
    }
  }

  if (typeof document === 'undefined' || !document.body) {
    return false;
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();

  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  } finally {
    document.body.removeChild(textarea);
  }
  return copied;
}
