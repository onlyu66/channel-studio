import {
  AgentId,
  AgentManualImportMeta,
  AgentOutput,
  AgentResultPayload,
  CalendarItem,
  ChannelCharacter,
  ChannelLocation,
  GroundingSource,
  UpstreamVersionMap
} from '../types/domain';
import {
  AgentJsonSchemaNode,
  getAgentOutputSchemaDescriptor
} from '../config/agentOutputSchemas';
import { DEFAULT_AGENTS_CONFIG } from '../config/agents.config';
import {
  computeOutputBasedOnVersions,
  UPSTREAM_DEPENDENCIES_BY_AGENT
} from '../lib/data/schemas';
import {
  getDependentAgentsToMarkStale,
  normalizeLegacyAgentResultAliases
} from './contextBuilder';
import { normalizeAndValidateExternalUrl } from './groundingSources';
import { normalizeSpeakerCodeInput } from './scriptManualEditor';
import { normalizeLocationCode } from './sceneConsistencyEngine';
import { buildAgentStepKey } from './activeAgentRuns';
import { AGENT_SHORT_LABEL_VI } from './agentSyncNoticeHelper';
import {
  ProductionAgentStep,
  autoPatchProductionJson,
  lintProductionJson
} from './productionJsonQualityLinter';

export type ImportJsonIssueCode =
  | 'SYNTAX_ERROR'
  | 'MISSING_REQUIRED_FIELD'
  | 'TYPE_MISMATCH'
  | 'INVALID_ENUM'
  | 'EMPTY_REQUIRED_ARRAY'
  | 'ADAPTER_MODE_MISMATCH'
  | 'DOMAIN_INVARIANT'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNKNOWN_CHARACTER_CODE'
  | 'UNKNOWN_LOCATION_CODE'
  | 'IMAGE_VIDEO_SHOT_DRIFT'
  | 'UNAPPROVED_UPSTREAM'
  | 'QUALITY_AUDIT_ERROR'
  | 'QUALITY_AUDIT_WARNING';

export interface ImportJsonValidationIssue {
  /** Đường dẫn trường chuẩn, vd: "platform.dialogue_lines[2].line_vi" */
  path: string;
  severity: 'error' | 'warning';
  code: ImportJsonIssueCode;
  messageVi: string;
}

export interface ImportJsonMetricDelta {
  labelVi: string;
  before: string | number;
  after: string | number;
}

export interface ImportJsonPreviewSummary {
  agentId: AgentId;
  willOverwriteExisting: boolean;
  previousVersion: number | null;
  nextVersion: number;
  payloadBytes: number;
  metrics: ImportJsonMetricDelta[];
  affectedDownstreamSteps: AgentId[];
  summaryVi: string;
}

export interface ImportJsonParseResult {
  ok: boolean;
  /** Chuỗi JSON sau khi đã bóc BOM & markdown fences để hỗ trợ Prettify */
  cleanedJsonText: string;
  normalizedPayload: AgentResultPayload | null;
  errors: ImportJsonValidationIssue[];
  warnings: ImportJsonValidationIssue[];
  preview: ImportJsonPreviewSummary | null;
  autoFilledDefaults: string[];
}

export interface ImportAgentOutputParams {
  agentId: AgentId;
  itemId: string | null;
  item?: CalendarItem | null;
  adapterMode?: 'REPURPOSE' | 'MIGRATE';
  normalizedResult: AgentResultPayload;
  importMeta: AgentManualImportMeta;
  /** true: lưu & duyệt ngay (kích hoạt stale bước sau tức thì); false: lưu awaiting_approval chờ duyệt */
  approveImmediately: boolean;
  userNote?: string;
}

export interface ParseImportedAgentJsonOptions {
  rawText: string;
  agentId: AgentId;
  itemId?: string | null;
  adapterMode?: 'REPURPOSE' | 'MIGRATE';
  existingOutput?: AgentOutput | null;
  allChannelOutputs?: AgentOutput[];
  channelCharacters?: ChannelCharacter[];
  channelLocations?: ChannelLocation[];
}

export interface ActiveRunImportGuardResult {
  blocked: boolean;
  requiresConfirmation: boolean;
  runningStepKeys: string[];
  messageVi: string | null;
}

export interface DefaultApprovePolicyResult {
  defaultApproveImmediately: boolean;
  isPlannerOverwriteRisk: boolean;
  plannerWarningVi: string | null;
}

const CHANNEL_LEVEL_AGENTS: ReadonlySet<AgentId> = new Set([
  'research',
  'strategy',
  'planner',
  'analytics',
  'adapter'
]);

/** Ngưỡng bảo vệ Firestore (giới hạn cứng 1 MiB / document, state/pipeline nhúng 5 bước cấp kênh) */
export const IMPORT_PAYLOAD_LIMITS = {
  HARD_BLOCK_BYTES: 800 * 1024,
  PIPELINE_STATE_HARD_BLOCK_BYTES: 900 * 1024,
  ITEM_WARN_BYTES: 350 * 1024,
  CHANNEL_WARN_BYTES: 200 * 1024
} as const;

const BASE64_MEDIA_DATA_URL_RE = /data:(?:image|video|audio)\/[a-zA-Z0-9.+-]+;base64,/i;

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function getUtf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

/**
 * Bước 1: Bóc UTF-8 BOM (`\uFEFF`), chuẩn hóa NFC tiếng Việt, bóc markdown fence (```` ```json ... ``` ````)
 * kể cả khi người dùng copy kèm lời dẫn từ chat AI.
 */
export function stripJsonBomAndMarkdownFences(rawText: string): string {
  if (!rawText) return '';
  let text = rawText.replace(/^\uFEFF/, '');
  if (typeof text.normalize === 'function') {
    text = text.normalize('NFC');
  }
  text = text.trim();
  if (!text) return '';

  // 1a. Khớp trường hợp toàn chuỗi được bọc trong ```json ... ```
  const fullFenceMatch = text.match(/^```(?:json|jsonc)?\s*([\s\S]*?)\s*```$/i);
  if (fullFenceMatch) {
    return fullFenceMatch[1].trim();
  }

  // 1b. Khớp trường hợp có lời dẫn/chú thích bên ngoài code fence ```json ... ```
  const embeddedFenceMatch = text.match(/```(?:json|jsonc)?\s*([\s\S]*?)\s*```/i);
  if (embeddedFenceMatch && embeddedFenceMatch[1].trim().startsWith('{')) {
    return embeddedFenceMatch[1].trim();
  }

  // 1c. Fallback: nếu có chữ dẫn quanh object JSON mà không có fence, cắt từ '{' đầu đến '}' cuối
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace > 0 && lastBrace > firstBrace) {
    const candidate = text.slice(firstBrace, lastBrace + 1).trim();
    if (candidate.startsWith('{') && candidate.endsWith('}')) {
      return candidate;
    }
  }

  return text;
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
      return `Lỗi cú pháp JSON tại dòng ${lineNo}, cột ${colNo}: ${rawMsg}`;
    }
  }
  const lineColMatch = rawMsg.match(/line\s+(\d+)\s+column\s+(\d+)/i);
  if (lineColMatch) {
    return `Lỗi cú pháp JSON tại dòng ${lineColMatch[1]}, cột ${lineColMatch[2]}: ${rawMsg}`;
  }
  return `Lỗi cú pháp JSON không hợp lệ: ${rawMsg}`;
}

/**
 * Bóc BOM/markdown fences rồi định dạng thụt lề 2 khoảng trắng cho nút "Định dạng JSON (Prettify)".
 */
export function prettifyRawAgentJson(
  rawText: string
): { ok: true; formatted: string } | { ok: false; errorVi: string } {
  const cleaned = stripJsonBomAndMarkdownFences(rawText);
  if (!cleaned) {
    return { ok: false, errorVi: 'Vui lòng dán hoặc tải lên nội dung JSON trước khi định dạng.' };
  }
  try {
    const parsed = JSON.parse(cleaned);
    return { ok: true, formatted: JSON.stringify(parsed, null, 2) };
  } catch (err) {
    return { ok: false, errorVi: formatJsonSyntaxErrorVi(err, cleaned) };
  }
}

function describeExpectedTypeVi(type: AgentJsonSchemaNode['type']): string {
  switch (type) {
    case 'OBJECT':
      return 'đối tượng (Object)';
    case 'ARRAY':
      return 'mảng (Array)';
    case 'STRING':
      return 'chuỗi (string)';
    case 'NUMBER':
      return 'số (number)';
    case 'BOOLEAN':
      return 'logic đúng/sai (boolean)';
  }
}

function describeActualTypeVi(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (Array.isArray(value)) return 'mảng (Array)';
  switch (typeof value) {
    case 'string':
      return 'chuỗi (string)';
    case 'number':
      return Number.isFinite(value) ? 'số (number)' : 'NaN/Infinity';
    case 'boolean':
      return 'logic (boolean)';
    case 'object':
      return 'đối tượng (Object)';
    default:
      return typeof value;
  }
}

/**
 * Bước 5: Duyệt đệ quy lược đồ `AgentJsonSchemaNode` phía client.
 * - Chấp nhận các khóa phụ (extra keys) không nằm trong `properties`.
 * - Báo toàn bộ lỗi theo đường dẫn trường chuẩn tiếng Việt (vd: `platform.dialogue_lines[2].line_vi`).
 */
function validateAgainstSchemaNode(
  value: unknown,
  node: AgentJsonSchemaNode,
  path: string,
  errors: ImportJsonValidationIssue[]
): void {
  const displayPath = path || 'root';

  if (value === null || value === undefined) {
    errors.push({
      path: displayPath,
      severity: 'error',
      code: 'MISSING_REQUIRED_FIELD',
      messageVi: `${displayPath} bị thiếu hoặc rỗng (cần kiểu ${describeExpectedTypeVi(node.type)}).`
    });
    return;
  }

  switch (node.type) {
    case 'STRING': {
      if (typeof value !== 'string') {
        errors.push({
          path: displayPath,
          severity: 'error',
          code: 'TYPE_MISMATCH',
          messageVi: `${displayPath} phải là ${describeExpectedTypeVi('STRING')}, đang nhận ${describeActualTypeVi(value)}.`
        });
        return;
      }
      if (node.enum && node.enum.length > 0 && !node.enum.includes(value)) {
        errors.push({
          path: displayPath,
          severity: 'error',
          code: 'INVALID_ENUM',
          messageVi: `${displayPath} có giá trị "${value}" không hợp lệ (chỉ chấp nhận: ${node.enum.map((v) => `"${v}"`).join(', ')}).`
        });
      }
      return;
    }

    case 'NUMBER': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        errors.push({
          path: displayPath,
          severity: 'error',
          code: 'TYPE_MISMATCH',
          messageVi: `${displayPath} phải là ${describeExpectedTypeVi('NUMBER')}, đang nhận ${describeActualTypeVi(value)}.`
        });
      }
      return;
    }

    case 'BOOLEAN': {
      if (typeof value !== 'boolean') {
        errors.push({
          path: displayPath,
          severity: 'error',
          code: 'TYPE_MISMATCH',
          messageVi: `${displayPath} phải là ${describeExpectedTypeVi('BOOLEAN')}, đang nhận ${describeActualTypeVi(value)}.`
        });
      }
      return;
    }

    case 'ARRAY': {
      if (!Array.isArray(value)) {
        errors.push({
          path: displayPath,
          severity: 'error',
          code: 'TYPE_MISMATCH',
          messageVi: `${displayPath} phải là ${describeExpectedTypeVi('ARRAY')}, đang nhận ${describeActualTypeVi(value)}.`
        });
        return;
      }
      if (node.items) {
        for (let i = 0; i < value.length; i += 1) {
          validateAgainstSchemaNode(value[i], node.items, `${displayPath}[${i}]`, errors);
        }
      }
      return;
    }

    case 'OBJECT': {
      if (!isPlainObject(value)) {
        errors.push({
          path: displayPath,
          severity: 'error',
          code: 'TYPE_MISMATCH',
          messageVi: `${displayPath} phải là ${describeExpectedTypeVi('OBJECT')}, đang nhận ${describeActualTypeVi(value)}.`
        });
        return;
      }

      const requiredSet = new Set(node.required || []);
      for (const reqKey of requiredSet) {
        const childPath = path ? `${path}.${reqKey}` : reqKey;
        if (!(reqKey in value) || value[reqKey] === undefined || value[reqKey] === null) {
          const propNode = node.properties?.[reqKey];
          const typeSuffix = propNode ? ` (kiểu ${describeExpectedTypeVi(propNode.type)})` : '';
          errors.push({
            path: childPath,
            severity: 'error',
            code: 'MISSING_REQUIRED_FIELD',
            messageVi: `${childPath} bị thiếu${typeSuffix}.`
          });
        }
      }

      if (node.properties) {
        for (const [propKey, propSchema] of Object.entries(node.properties)) {
          if (!(propKey in value) || value[propKey] === undefined || value[propKey] === null) {
            continue;
          }
          const childPath = path ? `${path}.${propKey}` : propKey;
          validateAgainstSchemaNode(value[propKey], propSchema, childPath, errors);
        }
      }
      return;
    }
  }
}

function normalizeSourcesList(rawSources: unknown): GroundingSource[] {
  if (!Array.isArray(rawSources)) return [];
  return rawSources
    .filter((s) => isPlainObject(s))
    .map((s) => {
      const item = s as Record<string, unknown>;
      const rawUrl = String(item.url || item.uri || '').trim();
      const check = normalizeAndValidateExternalUrl(rawUrl);
      if (!check.valid) return null;
      return {
        title: String(item.title || check.domain || check.normalizedUrl),
        url: check.normalizedUrl,
        domain: check.domain
      } as GroundingSource;
    })
    .filter((s): s is GroundingSource => s !== null);
}

function containsBase64MediaDataUrl(value: unknown, currentPath = ''): string | null {
  if (typeof value === 'string') {
    return BASE64_MEDIA_DATA_URL_RE.test(value) ? currentPath || 'root' : null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const found = containsBase64MediaDataUrl(value[i], `${currentPath}[${i}]`);
      if (found) return found;
    }
    return null;
  }
  if (isPlainObject(value)) {
    for (const [k, v] of Object.entries(value)) {
      const nextPath = currentPath ? `${currentPath}.${k}` : k;
      const found = containsBase64MediaDataUrl(v, nextPath);
      if (found) return found;
    }
  }
  return null;
}

function normalizeShotKeyForComparison(rawShotCode: unknown, rawShotId: unknown, sceneNum: number): string {
  const candidate = String(rawShotCode || rawShotId || '').trim().toUpperCase();
  if (candidate) return candidate;
  return `${Math.max(1, Math.round(sceneNum || 1))}A`;
}

function isNarratorLikeCode(raw: string): boolean {
  const upper = normalizeSpeakerCodeInput(raw);
  return (
    !upper ||
    upper === 'NARRATOR' ||
    upper === 'HOST' ||
    upper === 'VOICEOVER' ||
    upper === 'OFF_CAMERA' ||
    upper === 'NONE'
  );
}

function extractNormalizedCharSet(codes: unknown): string[] {
  if (!Array.isArray(codes)) return [];
  const set = new Set<string>();
  for (const raw of codes) {
    const str = String(raw ?? '').trim();
    if (!str) continue;
    const norm = normalizeSpeakerCodeInput(str);
    if (norm && !isNarratorLikeCode(norm)) {
      set.add(norm);
    }
  }
  return Array.from(set).sort();
}

/**
 * Kiểm tra lệch nhánh `adapter` (`REPURPOSE` vs `MIGRATE`) so với tab đang chọn.
 */
function checkAdapterBranchConsistency(
  coreObj: Record<string, unknown>,
  platformObj: Record<string, unknown>,
  expectedMode: 'REPURPOSE' | 'MIGRATE' | undefined,
  errors: ImportJsonValidationIssue[]
): void {
  if (!expectedMode) return;

  const declaredMode = String(coreObj.mode || '').trim().toUpperCase();
  const hasRepurposePayload = isPlainObject(platformObj.adapted_content);
  const hasMigratePayload =
    isPlainObject(platformObj.handoff_package) ||
    (Array.isArray(platformObj.plan30) && platformObj.plan30.length > 0) ||
    (typeof platformObj.audience_bridge === 'string' && platformObj.audience_bridge.trim().length > 0);

  if (expectedMode === 'REPURPOSE') {
    if ((declaredMode === 'MIGRATE' || hasMigratePayload) && !hasRepurposePayload) {
      errors.push({
        path: 'platform.adapted_content',
        severity: 'error',
        code: 'ADAPTER_MODE_MISMATCH',
        messageVi:
          'JSON dán vào thuộc chế độ MIGRATE (chứa platform.handoff_package / plan30), không khớp tab đang chọn là REPURPOSE. Hãy chuyển tab sang MIGRATE hoặc dùng JSON mẫu REPURPOSE.'
      });
      return;
    }
    if (!hasRepurposePayload) {
      errors.push({
        path: 'platform.adapted_content',
        severity: 'error',
        code: 'MISSING_REQUIRED_FIELD',
        messageVi:
          'Chế độ REPURPOSE bắt buộc phải có đối tượng platform.adapted_content (chứa hooks, script, on_screen_captions, caption_options).'
      });
      return;
    }
    if (!coreObj.mode) {
      coreObj.mode = 'REPURPOSE';
    }
  } else if (expectedMode === 'MIGRATE') {
    if ((declaredMode === 'REPURPOSE' || hasRepurposePayload) && !hasMigratePayload) {
      errors.push({
        path: 'platform.handoff_package',
        severity: 'error',
        code: 'ADAPTER_MODE_MISMATCH',
        messageVi:
          'JSON dán vào thuộc chế độ REPURPOSE (chứa platform.adapted_content), không khớp tab đang chọn là MIGRATE. Hãy chuyển tab sang REPURPOSE hoặc dùng JSON mẫu MIGRATE.'
      });
      return;
    }
    if (!isPlainObject(platformObj.handoff_package)) {
      errors.push({
        path: 'platform.handoff_package',
        severity: 'error',
        code: 'MISSING_REQUIRED_FIELD',
        messageVi: 'Chế độ MIGRATE bắt buộc phải có đối tượng platform.handoff_package.'
      });
    }
    if (!Array.isArray(platformObj.plan30) || platformObj.plan30.length === 0) {
      errors.push({
        path: 'platform.plan30',
        severity: 'error',
        code: 'EMPTY_REQUIRED_ARRAY',
        messageVi: 'Chế độ MIGRATE bắt buộc phải có mảng platform.plan30 với ít nhất 1 mục.'
      });
    }
    if (!coreObj.mode) {
      coreObj.mode = 'MIGRATE';
    }
  }
}

/**
 * Rà soát các bất biến nghiệp vụ (chặn crash UI ở UniversalOutputViewer / CleanFrameStudioPanel / PhonicStudioPanel).
 */
function runDomainInvariants(
  agentId: AgentId,
  coreObj: Record<string, unknown>,
  platformObj: Record<string, unknown>,
  errors: ImportJsonValidationIssue[]
): void {
  if (agentId === 'planner') {
    const calendar = platformObj.calendar;
    if (Array.isArray(calendar)) {
      if (calendar.length === 0) {
        errors.push({
          path: 'platform.calendar',
          severity: 'error',
          code: 'EMPTY_REQUIRED_ARRAY',
          messageVi: 'platform.calendar không được để trống (cần ít nhất 1 mục lịch).'
        });
      }
      calendar.forEach((row, idx) => {
        if (!isPlainObject(row)) return;
        const day = row.day;
        if (typeof day === 'number' && (!Number.isFinite(day) || day < 1 || day > 366)) {
          errors.push({
            path: `platform.calendar[${idx}].day`,
            severity: 'error',
            code: 'DOMAIN_INVARIANT',
            messageVi: `platform.calendar[${idx}].day phải nằm trong khoảng 1–366 (hiện tại: ${day}).`
          });
        }
        if (typeof row.topic === 'string' && !row.topic.trim()) {
          errors.push({
            path: `platform.calendar[${idx}].topic`,
            severity: 'error',
            code: 'DOMAIN_INVARIANT',
            messageVi: `platform.calendar[${idx}].topic không được để chuỗi rỗng.`
          });
        }
      });
    }
  } else if (agentId === 'script') {
    const scriptMode = String(coreObj.script_mode || '');
    const dialogueLines = platformObj.dialogue_lines;
    if (scriptMode === 'dialogue_screenplay') {
      if (!Array.isArray(dialogueLines) || dialogueLines.length === 0) {
        errors.push({
          path: 'platform.dialogue_lines',
          severity: 'error',
          code: 'EMPTY_REQUIRED_ARRAY',
          messageVi:
            'Khi core.script_mode là "dialogue_screenplay", bắt buộc phải có mảng platform.dialogue_lines với ít nhất 1 dòng thoại.'
        });
      }
    }
    if (Array.isArray(dialogueLines)) {
      dialogueLines.forEach((row, idx) => {
        if (!isPlainObject(row)) return;
        const isSilentBeat =
          String(row.speaker_code || '').trim().toUpperCase() === 'SILENT';
        if (isSilentBeat) {
          if (typeof row.stage_direction !== 'string' || !row.stage_direction.trim()) {
            errors.push({
              path: `platform.dialogue_lines[${idx}].stage_direction`,
              severity: 'error',
              code: 'DOMAIN_INVARIANT',
              messageVi: `platform.dialogue_lines[${idx}] là beat hành động câm (SILENT) nên cần có stage_direction mô tả hành động.`
            });
          }
        } else if (typeof row.line_vi === 'string' && !row.line_vi.trim()) {
          errors.push({
            path: `platform.dialogue_lines[${idx}].line_vi`,
            severity: 'error',
            code: 'DOMAIN_INVARIANT',
            messageVi: `platform.dialogue_lines[${idx}].line_vi không được để trống.`
          });
        }
        if (typeof row.scene_no === 'number' && row.scene_no < 1) {
          errors.push({
            path: `platform.dialogue_lines[${idx}].scene_no`,
            severity: 'error',
            code: 'DOMAIN_INVARIANT',
            messageVi: `platform.dialogue_lines[${idx}].scene_no phải là số >= 1.`
          });
        }
      });
    }
  } else if (agentId === 'image_gen') {
    const cover = platformObj.cover_image;
    if (isPlainObject(cover) && typeof cover.base_prompt_en === 'string' && !cover.base_prompt_en.trim()) {
      errors.push({
        path: 'platform.cover_image.base_prompt_en',
        severity: 'error',
        code: 'DOMAIN_INVARIANT',
        messageVi: 'platform.cover_image.base_prompt_en không được để trống.'
      });
    }
    const scenes = platformObj.scene_images;
    if (Array.isArray(scenes)) {
      if (scenes.length === 0) {
        errors.push({
          path: 'platform.scene_images',
          severity: 'error',
          code: 'EMPTY_REQUIRED_ARRAY',
          messageVi: 'platform.scene_images phải có ít nhất 1 cảnh để CleanFrame Studio hiển thị.'
        });
      }
      scenes.forEach((row, idx) => {
        if (!isPlainObject(row)) return;
        if (typeof row.scene === 'number' && row.scene < 1) {
          errors.push({
            path: `platform.scene_images[${idx}].scene`,
            severity: 'error',
            code: 'DOMAIN_INVARIANT',
            messageVi: `platform.scene_images[${idx}].scene phải >= 1.`
          });
        }
        if (typeof row.base_prompt_en === 'string' && !row.base_prompt_en.trim()) {
          errors.push({
            path: `platform.scene_images[${idx}].base_prompt_en`,
            severity: 'error',
            code: 'DOMAIN_INVARIANT',
            messageVi: `platform.scene_images[${idx}].base_prompt_en không được để trống.`
          });
        }
      });
    }
  } else if (agentId === 'video_gen') {
    const clips = platformObj.scene_clips;
    if (Array.isArray(clips) && clips.length === 0) {
      errors.push({
        path: 'platform.scene_clips',
        severity: 'error',
        code: 'EMPTY_REQUIRED_ARRAY',
        messageVi: 'platform.scene_clips phải có ít nhất 1 cảnh clip.'
      });
    }
  } else if (agentId === 'qa') {
    const scores = platformObj.scores;
    if (isPlainObject(scores)) {
      for (const k of ['positioning', 'appeal', 'honesty', 'originality', 'policy']) {
        const val = scores[k];
        if (typeof val === 'number' && (val < 0 || val > 10)) {
          errors.push({
            path: `platform.scores.${k}`,
            severity: 'error',
            code: 'DOMAIN_INVARIANT',
            messageVi: `platform.scores.${k} phải nằm trong thang điểm 0–10 (hiện tại: ${val}).`
          });
        }
      }
    }
    const total = platformObj.total;
    if (typeof total === 'number' && (total < 0 || total > 10)) {
      errors.push({
        path: 'platform.total',
        severity: 'error',
        code: 'DOMAIN_INVARIANT',
        messageVi: `platform.total phải nằm trong thang điểm 0–10 (hiện tại: ${total}).`
      });
    }
  }
}

/**
 * Quét mã nhân vật (`CHAR_xx`) và bối cảnh (`LOC_xx`) trong JSON import đối chiếu với Bible kênh hiện tại.
 * Trả về cảnh báo không chặn (non-blocking warning).
 */
function checkCharacterAndLocationBibleWarnings(
  coreObj: Record<string, unknown>,
  platformObj: Record<string, unknown>,
  channelCharacters: ChannelCharacter[],
  channelLocations: ChannelLocation[],
  warnings: ImportJsonValidationIssue[]
): void {
  const knownCharCodes = new Set(
    channelCharacters.map((c) => normalizeSpeakerCodeInput(c.code)).filter(Boolean)
  );
  const knownLocCodes = new Set(
    channelLocations.map((l) => normalizeLocationCode(l.code)).filter(Boolean)
  );

  const referencedChars = new Map<string, string>(); // code -> firstPath
  const referencedLocs = new Map<string, string>(); // code -> firstPath

  const recordChar = (raw: unknown, path: string) => {
    const str = String(raw ?? '').trim();
    if (!str) return;
    const norm = normalizeSpeakerCodeInput(str);
    if (!/^CHAR_\d+$/.test(norm)) return;
    if (!referencedChars.has(norm)) referencedChars.set(norm, path);
  };

  const recordLoc = (raw: unknown, path: string) => {
    const str = String(raw ?? '').trim();
    if (!str) return;
    const upper = str.toUpperCase();
    if (!/^LOC[_-]?\d+$/i.test(upper)) return;
    const norm = normalizeLocationCode(upper);
    if (!referencedLocs.has(norm)) referencedLocs.set(norm, path);
  };

  if (Array.isArray(platformObj.dialogue_lines)) {
    platformObj.dialogue_lines.forEach((row, idx) => {
      if (isPlainObject(row)) {
        recordChar(row.speaker_code, `platform.dialogue_lines[${idx}].speaker_code`);
      }
    });
  }
  if (Array.isArray(coreObj.cast_sheet)) {
    coreObj.cast_sheet.forEach((row, idx) => {
      if (isPlainObject(row)) {
        recordChar(row.code, `core.cast_sheet[${idx}].code`);
      }
    });
  }
  if (Array.isArray(coreObj.scene_bible)) {
    coreObj.scene_bible.forEach((row, idx) => {
      if (isPlainObject(row)) {
        recordLoc(row.id ?? row.location_id, `core.scene_bible[${idx}].id`);
      }
    });
  }
  if (isPlainObject(platformObj.cover_image)) {
    const cover = platformObj.cover_image;
    recordLoc(cover.location_id, 'platform.cover_image.location_id');
    if (Array.isArray(cover.characters_present)) {
      cover.characters_present.forEach((c, idx) =>
        recordChar(c, `platform.cover_image.characters_present[${idx}]`)
      );
    }
  }
  if (Array.isArray(platformObj.scene_images)) {
    platformObj.scene_images.forEach((row, idx) => {
      if (!isPlainObject(row)) return;
      recordLoc(row.location_id, `platform.scene_images[${idx}].location_id`);
      if (Array.isArray(row.characters_present)) {
        row.characters_present.forEach((c, cIdx) =>
          recordChar(c, `platform.scene_images[${idx}].characters_present[${cIdx}]`)
        );
      }
    });
  }
  if (Array.isArray(platformObj.scene_clips)) {
    platformObj.scene_clips.forEach((row, idx) => {
      if (!isPlainObject(row)) return;
      recordLoc(row.location_id, `platform.scene_clips[${idx}].location_id`);
      recordChar(row.speaker_code, `platform.scene_clips[${idx}].speaker_code`);
      if (Array.isArray(row.characters_present)) {
        row.characters_present.forEach((c, cIdx) =>
          recordChar(c, `platform.scene_clips[${idx}].characters_present[${cIdx}]`)
        );
      }
    });
  }

  const missingChars = Array.from(referencedChars.entries()).filter(
    ([code]) => !knownCharCodes.has(code)
  );
  if (missingChars.length > 0) {
    const codesList = missingChars.map(([c]) => c).join(', ');
    warnings.push({
      path: missingChars[0][1],
      severity: 'warning',
      code: 'UNKNOWN_CHARACTER_CODE',
      messageVi:
        knownCharCodes.size > 0
          ? `Mã nhân vật chưa có trong Character Bible của kênh: ${codesList} (Bible hiện có: ${Array.from(knownCharCodes).join(', ')}).`
          : `JSON có sử dụng mã nhân vật (${codesList}) nhưng kênh chưa khai báo Character Bible — bạn vẫn có thể áp dụng và đồng bộ nhân vật sau.`
    });
  }

  const missingLocs = Array.from(referencedLocs.entries()).filter(
    ([code]) => !knownLocCodes.has(code)
  );
  if (missingLocs.length > 0) {
    const codesList = missingLocs.map(([l]) => l).join(', ');
    warnings.push({
      path: missingLocs[0][1],
      severity: 'warning',
      code: 'UNKNOWN_LOCATION_CODE',
      messageVi:
        knownLocCodes.size > 0
          ? `Mã bối cảnh chưa có trong Location Bible của kênh: ${codesList} (Bible hiện có: ${Array.from(knownLocCodes).join(', ')}).`
          : `JSON có sử dụng mã bối cảnh (${codesList}) nhưng kênh chưa khai báo Location Bible — bạn vẫn có thể áp dụng và đồng bộ bối cảnh sau.`
    });
  }
}

/**
 * Đặc tả chi tiết `IMAGE_VIDEO_SHOT_DRIFT`:
 * Đối chiếu JSON `video_gen` (6b) đang nhập với bản `image_gen` (6a) đang approved (hoặc mới nhất)
 * của cùng mục lịch theo đúng 3 quy tắc:
 * 1) Số lượng cảnh/shot
 * 2) Mã `scene` / `shot_code` (kể cả alias `shot_id`) thiếu hoặc dư
 * 3) Danh sách `characters_present` (kèm `speaker_code` không phải NARRATOR) trên từng shot khớp mã.
 */
export function checkImageVideoShotDriftWarnings(params: {
  videoPlatform: Record<string, unknown>;
  itemId: string | null;
  allChannelOutputs: AgentOutput[];
}): ImportJsonValidationIssue[] {
  const { videoPlatform, itemId, allChannelOutputs } = params;
  if (!itemId) return [];

  const imageGenCandidates = allChannelOutputs
    .filter((o) => o.agentId === 'image_gen' && (o.itemId ?? null) === itemId)
    .sort((a, b) => b.version - a.version);
  const referenceImageOutput =
    imageGenCandidates.find((o) => o.status === 'approved') || imageGenCandidates[0];
  if (!referenceImageOutput) return [];

  const rawImageScenes = referenceImageOutput.result?.platform?.scene_images;
  const rawVideoClips = videoPlatform.scene_clips;
  if (!Array.isArray(rawImageScenes) || !Array.isArray(rawVideoClips)) return [];

  const warnings: ImportJsonValidationIssue[] = [];

  if (rawVideoClips.length !== rawImageScenes.length) {
    warnings.push({
      path: 'platform.scene_clips',
      severity: 'warning',
      code: 'IMAGE_VIDEO_SHOT_DRIFT',
      messageVi: `Số cảnh trong JSON 6b (${rawVideoClips.length} cảnh) không khớp với 6a đang duyệt (${rawImageScenes.length} cảnh).`
    });
  }

  const imageShotMap = new Map<string, { scene: number; chars: string[] }>();
  const imageShotKeys: string[] = [];
  rawImageScenes.forEach((raw, idx) => {
    if (!isPlainObject(raw)) return;
    const sceneNum = Number(raw.scene) || idx + 1;
    const shotKey = normalizeShotKeyForComparison(raw.shot_code, raw.shot_id, sceneNum);
    imageShotKeys.push(shotKey);
    imageShotMap.set(shotKey, {
      scene: sceneNum,
      chars: extractNormalizedCharSet(raw.characters_present)
    });
  });

  const videoShotMap = new Map<string, { idx: number; scene: number; chars: string[] }>();
  const extraShotKeys: string[] = [];
  rawVideoClips.forEach((raw, idx) => {
    if (!isPlainObject(raw)) return;
    const sceneNum = Number(raw.scene) || idx + 1;
    const shotKey = normalizeShotKeyForComparison(raw.shot_code, raw.shot_id, sceneNum);
    const charCandidates: unknown[] = Array.isArray(raw.characters_present)
      ? [...raw.characters_present]
      : [];
    if (typeof raw.speaker_code === 'string' && !isNarratorLikeCode(raw.speaker_code)) {
      charCandidates.push(raw.speaker_code);
    }
    const chars = extractNormalizedCharSet(charCandidates);
    videoShotMap.set(shotKey, { idx, scene: sceneNum, chars });
    if (!imageShotMap.has(shotKey)) {
      extraShotKeys.push(shotKey);
    }
  });

  const missingShotKeys = imageShotKeys.filter((key) => !videoShotMap.has(key));
  if (missingShotKeys.length > 0) {
    warnings.push({
      path: 'platform.scene_clips',
      severity: 'warning',
      code: 'IMAGE_VIDEO_SHOT_DRIFT',
      messageVi: `Thiếu clip 6b cho các cảnh đã có ở 6a: ${missingShotKeys.join(', ')}.`
    });
  }
  if (extraShotKeys.length > 0) {
    warnings.push({
      path: 'platform.scene_clips',
      severity: 'warning',
      code: 'IMAGE_VIDEO_SHOT_DRIFT',
      messageVi: `JSON 6b có mã cảnh chưa tồn tại ở 6a: ${extraShotKeys.join(', ')} (6a hiện có: ${imageShotKeys.join(', ')}).`
    });
  }

  for (const [shotKey, imgInfo] of imageShotMap.entries()) {
    const vidInfo = videoShotMap.get(shotKey);
    if (!vidInfo) continue;
    if (imgInfo.chars.length > 0 && vidInfo.chars.length > 0) {
      const sameLength = imgInfo.chars.length === vidInfo.chars.length;
      const sameItems = sameLength && imgInfo.chars.every((c, i) => c === vidInfo.chars[i]);
      if (!sameItems) {
        warnings.push({
          path: `platform.scene_clips[${vidInfo.idx}].characters_present`,
          severity: 'warning',
          code: 'IMAGE_VIDEO_SHOT_DRIFT',
          messageVi: `Cảnh ${shotKey} lệch nhân vật giữa 6a (${imgInfo.chars.join(', ')}) và 6b (${vidInfo.chars.join(', ')}).`
        });
      }
    }
  }

  return warnings;
}

/**
 * Cảnh báo vàng không chặn khi bước đầu nguồn trực tiếp của `agentId` chưa có bản duyệt.
 */
function checkUnapprovedUpstreamWarnings(
  agentId: AgentId,
  itemId: string | null,
  allChannelOutputs: AgentOutput[],
  warnings: ImportJsonValidationIssue[]
): void {
  const directDeps = DEFAULT_AGENTS_CONFIG[agentId]?.dependencies || [];
  if (directDeps.length === 0) return;

  const missingLabels: string[] = [];
  for (const dep of directDeps) {
    const isChannelDep = dep === 'research' || dep === 'strategy' || dep === 'planner';
    if (!isChannelDep && !itemId) continue;
    const hasApproved = allChannelOutputs.some(
      (o) =>
        o.agentId === dep &&
        o.status === 'approved' &&
        (isChannelDep ? (o.itemId ?? null) === null : (o.itemId ?? null) === itemId)
    );
    if (!hasApproved) {
      missingLabels.push(AGENT_SHORT_LABEL_VI[dep]);
    }
  }

  if (missingLabels.length > 0) {
    warnings.push({
      path: 'root',
      severity: 'warning',
      code: 'UNAPPROVED_UPSTREAM',
      messageVi: `Bước đầu nguồn chưa được duyệt (${missingLabels.join(', ')}). Bạn vẫn có thể Import JSON ngay bây giờ; nếu về sau duyệt bổ sung các bước trước, hệ thống sẽ tự nhắc đồng bộ.`
    });
  }
}

function getArrayLen(obj: Record<string, unknown> | undefined, key: string): number {
  const val = obj?.[key];
  return Array.isArray(val) ? val.length : 0;
}

/**
 * Xây dựng bản tóm tắt so sánh trước/sau (Preview Diff) theo từng Agent.
 */
export function buildImportPreviewSummary(params: {
  agentId: AgentId;
  itemId?: string | null;
  existingOutput?: AgentOutput | null;
  allChannelOutputs?: AgentOutput[];
  nextResult: AgentResultPayload;
  payloadBytes: number;
}): ImportJsonPreviewSummary {
  const {
    agentId,
    itemId = null,
    existingOutput = null,
    allChannelOutputs = [],
    nextResult,
    payloadBytes
  } = params;

  const scopedVersions = allChannelOutputs.filter(
    (o) => o.agentId === agentId && (o.itemId ?? null) === (itemId ?? null)
  );
  const maxExistingVer = scopedVersions.reduce(
    (max, o) => (o.version > max ? o.version : max),
    existingOutput?.version ?? 0
  );
  const previousVersion = maxExistingVer > 0 ? maxExistingVer : null;
  const nextVersion = maxExistingVer + 1;

  const prevCore = existingOutput?.result?.core;
  const prevPlat = existingOutput?.result?.platform;
  const nextCore = nextResult.core;
  const nextPlat = nextResult.platform;

  const metrics: ImportJsonMetricDelta[] = [];
  switch (agentId) {
    case 'research':
      metrics.push(
        { labelVi: 'Nỗi đau khán giả', before: getArrayLen(prevCore, 'audience_pain_points'), after: getArrayLen(nextCore, 'audience_pain_points') },
        { labelVi: 'Góc tiếp cận', before: getArrayLen(prevCore, 'content_angles'), after: getArrayLen(nextCore, 'content_angles') },
        { labelVi: 'Đối thủ phân tích', before: getArrayLen(prevPlat, 'competitors'), after: getArrayLen(nextPlat, 'competitors') }
      );
      break;
    case 'strategy':
      metrics.push(
        { labelVi: 'Trụ cột nội dung', before: getArrayLen(prevCore, 'pillars'), after: getArrayLen(nextCore, 'pillars') },
        { labelVi: 'Định dạng kết hợp', before: getArrayLen(prevPlat, 'format_mix'), after: getArrayLen(nextPlat, 'format_mix') }
      );
      break;
    case 'planner':
      metrics.push(
        { labelVi: 'Ý tưởng cốt lõi', before: getArrayLen(prevCore, 'ideas'), after: getArrayLen(nextCore, 'ideas') },
        { labelVi: 'Số ngày trên lịch', before: getArrayLen(prevPlat, 'calendar'), after: getArrayLen(nextPlat, 'calendar') }
      );
      break;
    case 'script':
      metrics.push(
        { labelVi: 'Chế độ thoại', before: String(prevCore?.script_mode || '—'), after: String(nextCore.script_mode || '—') },
        { labelVi: 'Phương án Hook', before: getArrayLen(prevPlat, 'hooks'), after: getArrayLen(nextPlat, 'hooks') },
        { labelVi: 'Dòng thoại nhân vật', before: getArrayLen(prevPlat, 'dialogue_lines'), after: getArrayLen(nextPlat, 'dialogue_lines') },
        { labelVi: 'Phụ đề màn hình', before: getArrayLen(prevPlat, 'on_screen_captions'), after: getArrayLen(nextPlat, 'on_screen_captions') }
      );
      break;
    case 'packaging':
      metrics.push(
        { labelVi: 'Phương án Caption', before: getArrayLen(prevPlat, 'caption_options'), after: getArrayLen(nextPlat, 'caption_options') },
        { labelVi: 'Hashtag / Từ khóa', before: getArrayLen(prevPlat, 'hashtags_or_keywords'), after: getArrayLen(nextPlat, 'hashtags_or_keywords') }
      );
      break;
    case 'production':
      metrics.push(
        { labelVi: 'Số dòng Shot List', before: getArrayLen(prevPlat, 'shot_list'), after: getArrayLen(nextPlat, 'shot_list') },
        { labelVi: 'Checklist sản xuất', before: getArrayLen(prevPlat, 'checklist'), after: getArrayLen(nextPlat, 'checklist') }
      );
      break;
    case 'image_gen':
      metrics.push(
        { labelVi: 'Nhân vật (Cast Sheet)', before: getArrayLen(prevCore, 'cast_sheet'), after: getArrayLen(nextCore, 'cast_sheet') },
        { labelVi: 'Bối cảnh (Scene Bible)', before: getArrayLen(prevCore, 'scene_bible'), after: getArrayLen(nextCore, 'scene_bible') },
        { labelVi: 'Số cảnh Storyboard', before: getArrayLen(prevPlat, 'scene_images'), after: getArrayLen(nextPlat, 'scene_images') }
      );
      break;
    case 'video_gen': {
      const prevDur = Array.isArray(prevPlat?.scene_clips)
        ? (prevPlat.scene_clips as Array<Record<string, unknown>>).reduce(
            (s, c) => s + (Number(c.duration_sec) || 0),
            0
          )
        : 0;
      const nextDur = Array.isArray(nextPlat.scene_clips)
        ? (nextPlat.scene_clips as Array<Record<string, unknown>>).reduce(
            (s, c) => s + (Number(c.duration_sec) || 0),
            0
          )
        : 0;
      metrics.push(
        { labelVi: 'Số cảnh Clip', before: getArrayLen(prevPlat, 'scene_clips'), after: getArrayLen(nextPlat, 'scene_clips') },
        { labelVi: 'Tổng thời lượng (giây)', before: prevDur, after: nextDur }
      );
      break;
    }
    case 'video_edit':
      metrics.push(
        { labelVi: 'Số lát cắt Timeline', before: getArrayLen(prevPlat, 'timeline_cuts'), after: getArrayLen(nextPlat, 'timeline_cuts') },
        { labelVi: 'Tỷ lệ khung hình', before: String((prevPlat?.master_specs as Record<string, unknown> | undefined)?.aspect_ratio || '—'), after: String((nextPlat.master_specs as Record<string, unknown> | undefined)?.aspect_ratio || '—') }
      );
      break;
    case 'qa':
      metrics.push(
        { labelVi: 'Điểm tổng QA', before: prevPlat?.total !== undefined ? String(prevPlat.total) : '—', after: String(nextPlat.total ?? '—') },
        { labelVi: 'Kết quả duyệt', before: prevPlat?.pass === undefined ? '—' : prevPlat.pass ? 'Đạt' : 'Cần sửa', after: nextPlat.pass ? 'Đạt' : 'Cần sửa' },
        { labelVi: 'Số vấn đề phát hiện', before: getArrayLen(prevPlat, 'issues'), after: getArrayLen(nextPlat, 'issues') }
      );
      break;
    case 'post_publisher':
      metrics.push(
        { labelVi: 'Số Hashtag chốt', before: getArrayLen(prevPlat, 'hashtags'), after: getArrayLen(nextPlat, 'hashtags') },
        { labelVi: 'Mục kiểm tra trước đăng', before: getArrayLen(prevPlat, 'pre_publish_checks'), after: getArrayLen(nextPlat, 'pre_publish_checks') }
      );
      break;
    case 'analytics':
      metrics.push(
        { labelVi: 'Quy luật thắng', before: getArrayLen(prevCore, 'winning_patterns'), after: getArrayLen(nextCore, 'winning_patterns') },
        { labelVi: 'Thử nghiệm ưu tiên', before: getArrayLen(prevPlat, 'top3_changes'), after: getArrayLen(nextPlat, 'top3_changes') }
      );
      break;
    case 'adapter':
      metrics.push(
        { labelVi: 'Bảng đối chiếu thay đổi', before: getArrayLen(prevPlat, 'changes_table'), after: getArrayLen(nextPlat, 'changes_table') },
        { labelVi: 'Kế hoạch 30 ngày (MIGRATE)', before: getArrayLen(prevPlat, 'plan30'), after: getArrayLen(nextPlat, 'plan30') }
      );
      break;
  }

  const affectedDownstreamSteps = getDependentAgentsToMarkStale(agentId);
  const deltaSummary = metrics.map((m) => `${m.labelVi}: ${m.after}`).join(' · ');
  const versionSummary =
    previousVersion !== null
      ? `Nâng v${previousVersion} → v${nextVersion}`
      : `Tạo mới v${nextVersion}`;

  return {
    agentId,
    willOverwriteExisting: previousVersion !== null,
    previousVersion,
    nextVersion,
    payloadBytes,
    metrics,
    affectedDownstreamSteps,
    summaryVi: `${versionSummary}${deltaSummary ? ` (${deltaSummary})` : ''}`
  };
}

/**
 * Pipeline 6 bước cố định để parse, chuẩn hóa và kiểm tra JSON Import cho mọi Agent:
 * 1. strip BOM & markdown fences
 * 2. JSON.parse & kiểm tra cấu trúc gốc (`core`, `platform` là Object)
 * 3. map legacy aliases (`normalizeLegacyAgentResultAliases`)
 * 4. auto-fill safe defaults (`assumptions`, `verify_next`, `sources`)
 * 5. deep schema validation (cho phép extra keys, lỗi field-path tiếng Việt, check lệch nhánh `adapter`)
 * 6. domain invariants & non-blocking warnings (`CHAR_xx`/`LOC_xx`, `IMAGE_VIDEO_SHOT_DRIFT`, `UNAPPROVED_UPSTREAM`, dung lượng Firestore)
 */
export function parseAndValidateImportedAgentJson(
  options: ParseImportedAgentJsonOptions
): ImportJsonParseResult {
  const {
    rawText,
    agentId,
    itemId = null,
    adapterMode,
    existingOutput = null,
    allChannelOutputs = [],
    channelCharacters = [],
    channelLocations = []
  } = options;

  const errors: ImportJsonValidationIssue[] = [];
  const warnings: ImportJsonValidationIssue[] = [];
  const autoFilledDefaults: string[] = [];

  // Bước 1: strip BOM & markdown fences
  const cleanedJsonText = stripJsonBomAndMarkdownFences(rawText);
  if (!cleanedJsonText) {
    errors.push({
      path: 'root',
      severity: 'error',
      code: 'SYNTAX_ERROR',
      messageVi: 'Nội dung JSON đang trống. Hãy dán JSON hoặc tải lên tệp .json.'
    });
    return {
      ok: false,
      cleanedJsonText,
      normalizedPayload: null,
      errors,
      warnings,
      preview: null,
      autoFilledDefaults
    };
  }

  // Bước 2: JSON.parse
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleanedJsonText);
  } catch (err) {
    errors.push({
      path: 'root',
      severity: 'error',
      code: 'SYNTAX_ERROR',
      messageVi: formatJsonSyntaxErrorVi(err, cleanedJsonText)
    });
    return {
      ok: false,
      cleanedJsonText,
      normalizedPayload: null,
      errors,
      warnings,
      preview: null,
      autoFilledDefaults
    };
  }

  if (!isPlainObject(parsed)) {
    errors.push({
      path: 'root',
      severity: 'error',
      code: 'TYPE_MISMATCH',
      messageVi: `Cấp gốc JSON phải là một đối tượng (Object), đang nhận ${describeActualTypeVi(parsed)}.`
    });
    return {
      ok: false,
      cleanedJsonText,
      normalizedPayload: null,
      errors,
      warnings,
      preview: null,
      autoFilledDefaults
    };
  }

  if (!isPlainObject(parsed.core)) {
    errors.push({
      path: 'core',
      severity: 'error',
      code: parsed.core === undefined ? 'MISSING_REQUIRED_FIELD' : 'TYPE_MISMATCH',
      messageVi: 'Thiếu hoặc sai kiểu trường bắt buộc "core" (phải là một đối tượng Object).'
    });
  }
  if (!isPlainObject(parsed.platform)) {
    errors.push({
      path: 'platform',
      severity: 'error',
      code: parsed.platform === undefined ? 'MISSING_REQUIRED_FIELD' : 'TYPE_MISMATCH',
      messageVi: 'Thiếu hoặc sai kiểu trường bắt buộc "platform" (phải là một đối tượng Object).'
    });
  }

  if (errors.length > 0) {
    return {
      ok: false,
      cleanedJsonText,
      normalizedPayload: null,
      errors,
      warnings,
      preview: null,
      autoFilledDefaults
    };
  }

  // Bước 3: map legacy aliases (dùng chung 1 nguồn với contextBuilder.ts)
  const { core: normalizedCore, platform: normalizedPlatform } = normalizeLegacyAgentResultAliases(
    agentId,
    parsed.core as Record<string, unknown>,
    parsed.platform as Record<string, unknown>
  );

  // Bước 4: auto-fill safe defaults cho các trường phụ không bắt buộc
  let assumptions: string[];
  if (parsed.assumptions === undefined || parsed.assumptions === null) {
    assumptions = [];
    autoFilledDefaults.push('assumptions: []');
  } else if (Array.isArray(parsed.assumptions)) {
    assumptions = parsed.assumptions.map((x) => String(x));
  } else {
    assumptions = [];
    errors.push({
      path: 'assumptions',
      severity: 'error',
      code: 'TYPE_MISMATCH',
      messageVi: `assumptions phải là mảng chuỗi (Array<string>), đang nhận ${describeActualTypeVi(parsed.assumptions)}.`
    });
  }

  let verify_next: string[];
  if (parsed.verify_next === undefined || parsed.verify_next === null) {
    verify_next = [];
    autoFilledDefaults.push('verify_next: []');
  } else if (Array.isArray(parsed.verify_next)) {
    verify_next = parsed.verify_next.map((x) => String(x));
  } else {
    verify_next = [];
    errors.push({
      path: 'verify_next',
      severity: 'error',
      code: 'TYPE_MISMATCH',
      messageVi: `verify_next phải là mảng chuỗi (Array<string>), đang nhận ${describeActualTypeVi(parsed.verify_next)}.`
    });
  }

  let sources: GroundingSource[];
  if (parsed.sources === undefined || parsed.sources === null) {
    sources = [];
    autoFilledDefaults.push('sources: []');
  } else if (Array.isArray(parsed.sources)) {
    sources = normalizeSourcesList(parsed.sources);
  } else {
    sources = [];
    errors.push({
      path: 'sources',
      severity: 'error',
      code: 'TYPE_MISMATCH',
      messageVi: `sources phải là mảng đối tượng nguồn (Array<{ title, url }>), đang nhận ${describeActualTypeVi(parsed.sources)}.`
    });
  }

  const normalizedPayload: AgentResultPayload = {
    ...(parsed.type === 'video' || parsed.type === 'image' || parsed.type === 'text'
      ? { type: parsed.type }
      : {}),
    core: normalizedCore,
    platform: normalizedPlatform,
    assumptions,
    verify_next,
    sources
  };

  // Bước 5: deep schema validation (trên payload đã qua Bước 3 & 4, chấp nhận key phụ)
  const schema = getAgentOutputSchemaDescriptor(agentId, adapterMode || 'standard');
  if (schema) {
    validateAgainstSchemaNode(normalizedPayload, schema, '', errors);
  }
  if (agentId === 'adapter') {
    checkAdapterBranchConsistency(normalizedCore, normalizedPlatform, adapterMode, errors);
  }

  // Bước 6: domain invariants & non-blocking warnings
  runDomainInvariants(agentId, normalizedCore, normalizedPlatform, errors);

  // Chặn chuỗi base64 ảnh/video/audio nhúng trực tiếp gây nổ Firestore
  const base64Path = containsBase64MediaDataUrl(normalizedPayload);
  if (base64Path) {
    errors.push({
      path: base64Path,
      severity: 'error',
      code: 'PAYLOAD_TOO_LARGE',
      messageVi: `Phát hiện dữ liệu nhị phân base64 tại "${base64Path}". Không được nhúng ảnh/video/audio base64 vào JSON kết quả Agent.`
    });
  }

  // Kiểm tra giới hạn dung lượng Firestore
  const payloadBytes = getUtf8ByteLength(JSON.stringify(normalizedPayload));
  const isChannelStep = CHANNEL_LEVEL_AGENTS.has(agentId) && !itemId;
  if (payloadBytes > IMPORT_PAYLOAD_LIMITS.HARD_BLOCK_BYTES) {
    errors.push({
      path: 'root',
      severity: 'error',
      code: 'PAYLOAD_TOO_LARGE',
      messageVi: `Dung lượng JSON (${formatBytesCompact(payloadBytes)}) vượt ngưỡng an toàn Firestore (${formatBytesCompact(IMPORT_PAYLOAD_LIMITS.HARD_BLOCK_BYTES)}). Hãy rút gọn nội dung trước khi nạp.`
    });
  } else if (isChannelStep) {
    // Ước lượng tổng state/pipeline gồm các bước cấp kênh khác
    const otherChannelStepsBytes = allChannelOutputs
      .filter((o) => (o.itemId ?? null) === null && o.agentId !== agentId && o.status === 'approved')
      .reduce((acc, o) => acc + getUtf8ByteLength(JSON.stringify(o.result || {})), 0);
    if (otherChannelStepsBytes + payloadBytes > IMPORT_PAYLOAD_LIMITS.PIPELINE_STATE_HARD_BLOCK_BYTES) {
      errors.push({
        path: 'root',
        severity: 'error',
        code: 'PAYLOAD_TOO_LARGE',
        messageVi: `Tổng dung lượng dự kiến của state/pipeline (${formatBytesCompact(otherChannelStepsBytes + payloadBytes)}) vượt ngưỡng an toàn Firestore (${formatBytesCompact(IMPORT_PAYLOAD_LIMITS.PIPELINE_STATE_HARD_BLOCK_BYTES)}). Hãy rút gọn JSON trước khi nạp.`
      });
    } else if (payloadBytes > IMPORT_PAYLOAD_LIMITS.CHANNEL_WARN_BYTES) {
      warnings.push({
        path: 'root',
        severity: 'warning',
        code: 'PAYLOAD_TOO_LARGE',
        messageVi: `JSON bước cấp kênh khá lớn (${formatBytesCompact(payloadBytes)}). Khuyến nghị giữ dưới ${formatBytesCompact(IMPORT_PAYLOAD_LIMITS.CHANNEL_WARN_BYTES)} để tải trang nhanh.`
      });
    }
  } else if (payloadBytes > IMPORT_PAYLOAD_LIMITS.ITEM_WARN_BYTES) {
    warnings.push({
      path: 'root',
      severity: 'warning',
      code: 'PAYLOAD_TOO_LARGE',
      messageVi: `JSON có dung lượng khá lớn (${formatBytesCompact(payloadBytes)}). Bạn vẫn có thể áp dụng nhưng nên giữ gọn để tối ưu tốc độ lưu.`
    });
  }

  // Cảnh báo không chặn: CHAR_xx / LOC_xx với Bible kênh
  checkCharacterAndLocationBibleWarnings(
    normalizedCore,
    normalizedPlatform,
    channelCharacters,
    channelLocations,
    warnings
  );

  // Cảnh báo không chặn: IMAGE_VIDEO_SHOT_DRIFT (6a <-> 6b)
  if (agentId === 'video_gen') {
    const driftWarnings = checkImageVideoShotDriftWarnings({
      videoPlatform: normalizedPlatform,
      itemId,
      allChannelOutputs
    });
    warnings.push(...driftWarnings);
  }

  // Dùng chung bộ Auto-Patch (0 token) & Production Quality Linter cho 6a / 6b (không gọi LLM, không chặn áp dụng)
  let finalNormalizedPayload: AgentResultPayload = normalizedPayload;
  if (errors.length === 0 && (agentId === 'image_gen' || agentId === 'video_gen')) {
    const prodStep = agentId as ProductionAgentStep;
    const autoPatched = autoPatchProductionJson(prodStep, normalizedPayload);
    finalNormalizedPayload = autoPatched.patchedResult;
    if (autoPatched.autoPatchedNotes.length > 0) {
      autoFilledDefaults.push(...autoPatched.autoPatchedNotes);
    }

    let upstreamImageResult: AgentResultPayload | null = null;
    if (prodStep === 'video_gen' && itemId) {
      const imageCandidates = allChannelOutputs
        .filter((o) => o.agentId === 'image_gen' && (o.itemId ?? null) === itemId)
        .sort((a, b) => b.version - a.version);
      const refImage = imageCandidates.find((o) => o.status === 'approved') || imageCandidates[0];
      upstreamImageResult = refImage?.result ?? null;
    }

    const lintReport = lintProductionJson({
      agentId: prodStep,
      result: finalNormalizedPayload,
      upstreamImageResult
    });

    const hasExistingShotDriftWarn = warnings.some((w) => w.code === 'IMAGE_VIDEO_SHOT_DRIFT');
    for (const issue of lintReport.issues) {
      // Tránh lặp lại cảnh báo thiếu/dư cảnh hoặc lệch nhân vật đã có ở checkImageVideoShotDriftWarnings
      if (
        hasExistingShotDriftWarn &&
        issue.code === 'BLOCKING_DRIFT_6A_6B' &&
        /thiếu|không tồn tại|lệch nhân vật|chưa có/i.test(issue.messageVi)
      ) {
        continue;
      }
      const prefix =
        issue.severity === 'ERROR' ? '[Lỗi chất lượng Muse AI] ' : '[Gợi ý tối ưu Muse AI] ';
      warnings.push({
        path: issue.shotCode ? `Shot ${issue.shotCode}` : issue.path || 'root',
        severity: 'warning',
        code: issue.severity === 'ERROR' ? 'QUALITY_AUDIT_ERROR' : 'QUALITY_AUDIT_WARNING',
        messageVi: `${prefix}${issue.messageVi}`
      });
    }
  }

  // Cảnh báo không chặn: bước đầu nguồn chưa duyệt (bỏ qua khóa thứ tự an toàn)
  checkUnapprovedUpstreamWarnings(agentId, itemId, allChannelOutputs, warnings);

  const finalPayloadBytes =
    finalNormalizedPayload === normalizedPayload
      ? payloadBytes
      : getUtf8ByteLength(JSON.stringify(finalNormalizedPayload));

  const preview =
    errors.length === 0
      ? buildImportPreviewSummary({
          agentId,
          itemId,
          existingOutput,
          allChannelOutputs,
          nextResult: finalNormalizedPayload,
          payloadBytes: finalPayloadBytes
        })
      : null;

  return {
    ok: errors.length === 0,
    cleanedJsonText,
    normalizedPayload: errors.length === 0 ? finalNormalizedPayload : null,
    errors,
    warnings,
    preview,
    autoFilledDefaults
  };
}

function buildSampleFromSchemaNode(node: AgentJsonSchemaNode, fieldKey = ''): unknown {
  if (node.sampleValue !== undefined) {
    return node.sampleValue;
  }
  switch (node.type) {
    case 'STRING':
      if (node.enum && node.enum.length > 0) return node.enum[0];
      return fieldKey ? `Giá trị mẫu cho ${fieldKey}` : 'Giá trị mẫu';
    case 'NUMBER':
      return 1;
    case 'BOOLEAN':
      return true;
    case 'ARRAY': {
      if (fieldKey === 'assumptions' || fieldKey === 'verify_next' || fieldKey === 'sources' || fieldKey === 'missing_profile_info') {
        return [];
      }
      if (!node.items) return [];
      return [buildSampleFromSchemaNode(node.items, fieldKey)];
    }
    case 'OBJECT': {
      const out: Record<string, unknown> = {};
      if (node.properties) {
        const requiredSet = new Set(node.required || []);
        for (const [k, child] of Object.entries(node.properties)) {
          if (requiredSet.has(k) || k === 'summary' || k === 'dialogue_lines' || k === 'cast_sheet' || k === 'scene_bible') {
            out[k] = buildSampleFromSchemaNode(child, k);
          }
        }
      }
      return out;
    }
  }
}

/**
 * Sinh khung JSON chuẩn 100% khớp schema theo đúng `agentId` (và `adapterMode` nếu là bước 9)
 * để người dùng bấm "Copy JSON mẫu / Tải khung chuẩn".
 */
export function generateAgentJsonTemplate(
  agentId: AgentId,
  adapterMode: 'REPURPOSE' | 'MIGRATE' = 'REPURPOSE'
): Record<string, unknown> {
  const schema = getAgentOutputSchemaDescriptor(agentId, adapterMode);
  if (!schema) {
    return {
      core: {},
      platform: {},
      assumptions: [],
      verify_next: [],
      sources: []
    };
  }

  const generated = buildSampleFromSchemaNode(schema) as Record<string, unknown>;

  // Bổ sung đúng nhánh bắt buộc cho Adapter theo mode đang chọn
  if (agentId === 'adapter' && isPlainObject(generated.core) && isPlainObject(generated.platform)) {
    const platSchema = schema.properties?.platform;
    generated.core.mode = adapterMode;
    if (adapterMode === 'REPURPOSE' && platSchema?.properties?.adapted_content) {
      generated.platform.adapted_content = buildSampleFromSchemaNode(
        platSchema.properties.adapted_content,
        'adapted_content'
      );
      delete generated.platform.handoff_package;
      delete generated.platform.plan30;
      delete generated.platform.audience_bridge;
    } else if (adapterMode === 'MIGRATE') {
      if (platSchema?.properties?.handoff_package) {
        generated.platform.handoff_package = buildSampleFromSchemaNode(
          platSchema.properties.handoff_package,
          'handoff_package'
        );
      }
      if (platSchema?.properties?.plan30) {
        generated.platform.plan30 = buildSampleFromSchemaNode(
          platSchema.properties.plan30,
          'plan30'
        );
      }
      if (platSchema?.properties?.audience_bridge) {
        generated.platform.audience_bridge = buildSampleFromSchemaNode(
          platSchema.properties.audience_bridge,
          'audience_bridge'
        );
      }
      delete generated.platform.adapted_content;
    }
  }

  return generated;
}

export function generateAgentJsonTemplateString(
  agentId: AgentId,
  adapterMode: 'REPURPOSE' | 'MIGRATE' = 'REPURPOSE'
): string {
  return JSON.stringify(generateAgentJsonTemplate(agentId, adapterMode), null, 2);
}

/**
 * Sinh `inputHash` gọn, quyết định, dài <= 64 ký tự (khớp `firestore.rules` <= 128)
 * cho bản Import JSON để không trùng nhầm với cache LLM và không rỗng mơ hồ.
 */
export function computeManualImportInputHash(
  agentId: AgentId,
  normalizedResult: AgentResultPayload
): string {
  const serialized = JSON.stringify(normalizedResult);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < serialized.length; i += 1) {
    const ch = serialized.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `manual_import:${agentId}:${hex1}${hex2}`;
}

/**
 * Gắn metadata nguồn gốc `result.core.manual_import_meta` vào bản sao sạch của `AgentResultPayload`
 * (KHÔNG thêm field top-level lên `AgentOutput` để giữ 100% tương thích ngược với `firestore.rules`).
 */
export function attachManualImportMetaToResult(
  result: AgentResultPayload,
  meta: AgentManualImportMeta
): AgentResultPayload {
  return {
    ...result,
    core: {
      ...(result.core || {}),
      manual_import_meta: meta
    },
    platform: { ...(result.platform || {}) },
    assumptions: Array.isArray(result.assumptions) ? [...result.assumptions] : [],
    verify_next: Array.isArray(result.verify_next) ? [...result.verify_next] : [],
    sources: Array.isArray(result.sources) ? [...result.sources] : []
  };
}

/**
 * Tính trọn bộ metadata an toàn cho `AgentOutput` được tạo từ Import JSON:
 * - `basedOn`: chỉ ghi các bước đầu nguồn đã có bản duyệt (không ghi `null`/`0`), đảm bảo không stale ngược.
 * - `inputHash`: dạng `manual_import:<agentId>:<hex>`.
 * - `contextSent`: chuỗi rỗng `''`.
 * - `notes`: luôn bắt đầu bằng tiền tố `[Import JSON]`.
 */
export function buildManualImportOutputMetadata(params: {
  agentId: AgentId;
  itemId: string | null;
  allChannelOutputs: AgentOutput[];
  normalizedResult: AgentResultPayload;
  sourceMethod: 'paste' | 'file_upload';
  fileName?: string;
  summaryVi: string;
  userNote?: string;
  importedAtIso?: string;
}): {
  basedOn: UpstreamVersionMap;
  inputHash: string;
  contextSent: '';
  nextVersion: number;
  previousVersion: number | null;
  importMeta: AgentManualImportMeta;
  notes: string;
} {
  const {
    agentId,
    itemId,
    allChannelOutputs,
    normalizedResult,
    sourceMethod,
    fileName,
    summaryVi,
    userNote = '',
    importedAtIso = new Date().toISOString()
  } = params;

  const existingScoped = allChannelOutputs.filter(
    (o) => o.agentId === agentId && (o.itemId ?? null) === (itemId ?? null)
  );
  const maxExisting = existingScoped.reduce((m, o) => (o.version > m ? o.version : m), 0);
  const previousVersion = maxExisting > 0 ? maxExisting : null;
  const nextVersion = maxExisting + 1;

  const basedOn = computeOutputBasedOnVersions(agentId, itemId, allChannelOutputs);
  const inputHash = computeManualImportInputHash(agentId, normalizedResult);
  const importMeta: AgentManualImportMeta = {
    importedManualJson: true,
    importedAt: importedAtIso,
    sourceMethod,
    ...(fileName?.trim() ? { fileName: fileName.trim() } : {}),
    previousVersion,
    summaryVi
  };

  const trimmedNote = userNote.trim();
  const rawNote = trimmedNote
    ? `[Import JSON] ${summaryVi} · ${trimmedNote}`
    : `[Import JSON] ${summaryVi}`;
  const notes = rawNote.slice(0, 900);

  return {
    basedOn,
    inputHash,
    contextSent: '',
    nextVersion,
    previousVersion,
    importMeta,
    notes
  };
}

/**
 * Kiểm tra khóa tiến trình chạy ngầm (`activeAgentRuns`):
 * - Nếu chính bước mục tiêu đang chạy → chặn cứng (`blocked: true`).
 * - Nếu bước đầu nguồn hoặc bước phụ thuộc liên quan trong cùng phạm vi đang chạy → yêu cầu xác nhận (`requiresConfirmation: true`).
 */
export function evaluateActiveRunImportGuard(params: {
  agentId: AgentId;
  itemId: string | null;
  runningAgents: Record<string, boolean>;
}): ActiveRunImportGuardResult {
  const { agentId, itemId, runningAgents } = params;
  const targetKey = buildAgentStepKey(agentId, itemId);

  if (runningAgents[targetKey]) {
    return {
      blocked: true,
      requiresConfirmation: false,
      runningStepKeys: [targetKey],
      messageVi: `${AGENT_SHORT_LABEL_VI[agentId]} đang chạy ngầm. Vui lòng chờ hoàn tất hoặc bấm "Hủy" trước khi Import JSON để tránh ghi đè xung đột.`
    };
  }

  const relatedAgents = new Set<AgentId>([
    ...(UPSTREAM_DEPENDENCIES_BY_AGENT[agentId] || []),
    ...getDependentAgentsToMarkStale(agentId)
  ]);

  const runningRelatedKeys: string[] = [];
  const runningRelatedLabels: string[] = [];
  for (const rel of relatedAgents) {
    const isRelChannel = rel === 'research' || rel === 'strategy' || rel === 'planner';
    const relKey = buildAgentStepKey(rel, isRelChannel ? null : itemId);
    if (runningAgents[relKey]) {
      runningRelatedKeys.push(relKey);
      runningRelatedLabels.push(AGENT_SHORT_LABEL_VI[rel]);
    }
  }

  if (runningRelatedKeys.length > 0) {
    return {
      blocked: false,
      requiresConfirmation: true,
      runningStepKeys: runningRelatedKeys,
      messageVi: `Bước liên quan đang chạy ngầm (${runningRelatedLabels.join(', ')}). Nếu áp dụng JSON lúc này, kết quả chạy ngầm kia có thể bị lỗi thời ngay khi hoàn tất.`
    };
  }

  return {
    blocked: false,
    requiresConfirmation: false,
    runningStepKeys: [],
    messageVi: null
  };
}

/**
 * Chính sách mặc định cho checkbox "Duyệt & áp dụng ngay":
 * - Mặc định `true` cho mọi bước.
 * - Ngoại lệ an toàn cho `planner`: nếu kênh đã có mục lịch hoặc dữ liệu sản xuất/media hiện hữu
 *   → mặc định `false` và cung cấp cảnh báo đỏ rõ về tác động `clearItemsMediaAssetsForReplan`.
 */
export function resolveDefaultApproveImmediately(params: {
  agentId: AgentId;
  channelItemsCount: number;
  hasExistingItemOutputsOrMedia: boolean;
}): DefaultApprovePolicyResult {
  const { agentId, channelItemsCount, hasExistingItemOutputsOrMedia } = params;
  if (agentId === 'planner' && (channelItemsCount > 0 || hasExistingItemOutputsOrMedia)) {
    return {
      defaultApproveImmediately: false,
      isPlannerOverwriteRisk: true,
      plannerWarningVi:
        'Cảnh báo an toàn Planner: Kênh hiện đã có mục lịch hoặc dữ liệu sản xuất/media. Nếu chọn "Duyệt & áp dụng ngay", hệ thống sẽ đối soát lại lịch 30 ngày và có thể đặt lại trạng thái mục lịch bị đổi nội dung cũng như dọn tệp media cũ của các ngày bị thay thế (clearItemsMediaAssetsForReplan). Khuyến nghị lưu Chờ duyệt trước để kiểm tra kỹ.'
    };
  }

  return {
    defaultApproveImmediately: true,
    isPlannerOverwriteRisk: false,
    plannerWarningVi: null
  };
}

/**
 * Chọn các ID phiên bản chưa duyệt (draft / awaiting_approval / stale) vượt quá giới hạn
 * `maxUnapproved` (mặc định 5) của cùng `(channelId, agentId, itemId)` để dọn gọn trong
 * cùng writeBatch nguyên tử, luôn giữ lại bản đang được duyệt (`keepApprovedId`) và
 * `maxUnapproved` bản chưa duyệt mới nhất theo `version` giảm dần.
 */
export function selectExcessUnapprovedOutputIds(params: {
  outputs: Pick<AgentOutput, 'id' | 'channelId' | 'agentId' | 'itemId' | 'version' | 'status' | 'createdAt'>[];
  channelId: string;
  agentId: AgentId;
  itemId: string | null;
  keepApprovedId: string;
  maxUnapproved: number;
}): string[] {
  const { outputs, channelId, agentId, itemId, keepApprovedId, maxUnapproved } = params;
  const normalizedItemId = itemId ?? null;
  const limit = Math.max(0, Math.floor(maxUnapproved));

  const unapprovedCandidates = outputs
    .filter(
      (o) =>
        o.channelId === channelId &&
        o.agentId === agentId &&
        (o.itemId ?? null) === normalizedItemId &&
        o.id !== keepApprovedId &&
        o.status !== 'approved'
    )
    .sort((a, b) => {
      if (b.version !== a.version) return b.version - a.version;
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });

  return unapprovedCandidates.slice(limit).map((o) => o.id);
}

