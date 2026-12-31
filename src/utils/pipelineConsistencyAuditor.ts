import {
  AgentId,
  AgentOutput,
  CalendarItem,
  Channel,
  ChannelCharacter,
  ChannelLocation,
  DriveMediaAsset,
  PlatformProfile
} from '../types/domain';
import { resolveEffectiveContentGenre } from '../config/contentGenres.config';
import { resolvePlatformPolicyConstraint } from '../config/platformPolicies.config';
import {
  extractScriptManualEditMeta,
  normalizeSpeakerCodeInput,
  ScriptManualEditMeta
} from './scriptManualEditor';
import { computeAgentUpstreamSyncState } from './agentSyncNoticeHelper';

export type ConsistencyFindingSeverity = 'error' | 'warning';

export interface PipelineConsistencyFinding {
  id: string;
  ruleCode: string;
  severity: ConsistencyFindingSeverity;
  sourceStep: AgentId;
  targetStep: AgentId;
  pairLabelVi: string;
  titleVi: string;
  detailVi: string;
  suggestedFixNoteVi: string;
  /** Cờ đánh dấu phát hiện bắt nguồn từ việc Kịch bản (Bước 4) vừa thay đổi/chỉnh sửa */
  isScriptSyncRequired?: boolean;
}

export interface PipelineConsistencyReport {
  scope: 'channel' | 'item';
  totalChecks: number;
  passedChecks: number;
  findings: PipelineConsistencyFinding[];
  errorCount: number;
  warningCount: number;
  findingsByTargetStep: Partial<Record<AgentId, PipelineConsistencyFinding[]>>;
  scriptSyncBanner?: {
    latestScriptVersion: number;
    isManualEdit: boolean;
    editedSummaryVi: string;
    outdatedSteps: AgentId[];
    outdatedMediaKinds: Array<'image' | 'voice' | 'music' | 'video' | 'edit'>;
    suggestedSyncNoteVi: string;
  } | null;
}

export interface OutdatedMediaAssetInfo {
  id: string;
  slotKey: string;
  fileName: string;
  kind: 'image' | 'voice' | 'music' | 'video' | 'edit';
  agentId: AgentId;
}

export interface ItemScriptSyncStatus {
  needsSync: boolean;
  latestScriptVersion: number;
  scriptUpdatedAt: string | null;
  scriptEditMeta: ScriptManualEditMeta | null;
  outdatedSteps: AgentId[];
  outdatedMediaKinds: Array<'image' | 'voice' | 'music' | 'video' | 'edit'>;
  outdatedMediaAssetsCount: number;
  outdatedMediaAssets: OutdatedMediaAssetInfo[];
  summaryVi: string;
  suggestedSyncNoteVi: string;
}

const STEP_SHORT_LABEL_VI: Record<AgentId, string> = {
  research: '1. Research',
  strategy: '2. Strategy',
  planner: '3. Planner',
  script: '4. Script',
  packaging: '5. Packaging',
  production: '6. Production',
  image_gen: '6a. Ảnh & Canvas',
  video_gen: '6b. Video & Audio',
  video_edit: '6c. Edit Video',
  qa: '7. QA',
  post_publisher: '7b. Bài đăng',
  analytics: '8. Analytics',
  adapter: '9. Adapter'
};

const SCRIPT_DEPENDENT_STEPS: AgentId[] = [
  'packaging',
  'production',
  'image_gen',
  'video_gen',
  'video_edit',
  'qa',
  'post_publisher'
];


function getLatestApprovedOutput(
  outputs: AgentOutput[],
  agentId: AgentId,
  itemId: string | null
): AgentOutput | undefined {
  return outputs
    .filter(
      (o) =>
        o.agentId === agentId &&
        o.status === 'approved' &&
        (o.itemId ?? null) === (itemId ?? null)
    )
    .sort((a, b) => b.version - a.version)[0];
}

function getLatestVersionOutput(
  outputs: AgentOutput[],
  agentId: AgentId,
  itemId: string | null
): AgentOutput | undefined {
  return outputs
    .filter((o) => o.agentId === agentId && (o.itemId ?? null) === (itemId ?? null))
    .sort((a, b) => b.version - a.version)[0];
}

function normalizeVietnameseForCompare(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenOverlapRatio(a: string, b: string): number {
  const normA = normalizeVietnameseForCompare(a);
  const normB = normalizeVietnameseForCompare(b);
  if (!normA || !normB) return 0;
  if (normA === normB || normA.includes(normB) || normB.includes(normA)) return 1;
  const setA = new Set(normA.split(' ').filter((w) => w.length >= 2));
  const setB = new Set(normB.split(' ').filter((w) => w.length >= 2));
  if (setA.size === 0 || setB.size === 0) return 0;
  let shared = 0;
  for (const token of setA) {
    if (setB.has(token)) shared += 1;
  }
  return shared / Math.min(setA.size, setB.size);
}

function parseTimestampMs(iso?: string | null): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function buildReport(
  scope: 'channel' | 'item',
  totalChecks: number,
  findings: PipelineConsistencyFinding[],
  scriptSyncBanner: PipelineConsistencyReport['scriptSyncBanner'] = null
): PipelineConsistencyReport {
  const findingsByTargetStep: Partial<Record<AgentId, PipelineConsistencyFinding[]>> = {};
  let errorCount = 0;
  let warningCount = 0;
  const failedRuleCodes = new Set<string>();

  for (const f of findings) {
    if (f.severity === 'error') errorCount += 1;
    else warningCount += 1;
    failedRuleCodes.add(f.ruleCode);
    const arr = findingsByTargetStep[f.targetStep] || [];
    arr.push(f);
    findingsByTargetStep[f.targetStep] = arr;
  }

  const passedChecks = Math.max(0, totalChecks - failedRuleCodes.size);

  return {
    scope,
    totalChecks,
    passedChecks,
    findings,
    errorCount,
    warningCount,
    findingsByTargetStep,
    scriptSyncBanner
  };
}

/**
 * Kiểm tra xem một bước phía sau (5 -> 7b, hoặc 9. Adapter) đã lỗi thời SO VỚI PHIÊN BẢN KỊCH BẢN (Bước 4) mới nhất chưa.
 * - Nếu bản downstream có `basedOn.script`, chỉ so sánh trực tiếp theo số phiên bản (tránh lệch timestamp giả).
 * - KHÔNG tự động đổ lỗi cho Kịch bản chỉ vì `downstream.status === 'stale'` (vì có thể do Bước 5/6/6a/6b/6c/Strategy đổi).
 */
function isOutputOutdatedAgainstScript(
  downstream: AgentOutput,
  latestScript: AgentOutput
): boolean {
  if (downstream.basedOn && typeof downstream.basedOn.script === 'number') {
    return latestScript.version > downstream.basedOn.script;
  }
  const scriptEditMeta = extractScriptManualEditMeta(latestScript);
  const scriptTime = parseTimestampMs(
    scriptEditMeta?.editedAt || latestScript.createdAt || latestScript.approvedAt
  );
  const downTime = parseTimestampMs(downstream.createdAt || downstream.approvedAt);
  if (scriptTime > 0 && downTime > 0 && scriptTime > downTime) {
    return true;
  }
  return false;
}

function classifyMediaAssetKind(
  asset: DriveMediaAsset
): 'image' | 'voice' | 'music' | 'video' | 'edit' {
  const kind = asset.kind;
  const slotLower = String(asset.slotKey || '').toLowerCase();
  if (kind === 'image') return 'image';
  if (kind === 'audio') {
    if (
      slotLower.includes('music') ||
      slotLower.includes('bgm') ||
      slotLower.includes('lyria')
    ) {
      return 'music';
    }
    return 'voice';
  }
  if (kind === 'video') {
    if (asset.agentId === 'video_edit' || slotLower.includes('final')) {
      return 'edit';
    }
    return 'video';
  }
  if (kind === 'subtitle' || kind === 'manifest') {
    return 'edit';
  }
  return 'image';
}

/**
 * Tính trạng thái cần đồng bộ lại sau khi Kịch bản (Bước 4) được cập nhật/chỉnh sửa thủ công.
 * Dùng chung cho Step Rail, Banner Media Studio (6a/6b/6c/7b), Thẻ Lịch 30 ngày và Adapter.
 *
 * Nguyên tắc chống cảnh báo sai:
 * 1. Nguồn đối chiếu là bản 4. Script ĐÃ DUYỆT mới nhất (không bắt bước sau chạy lại theo bản nháp chưa duyệt).
 * 2. Với mỗi bước phía sau (5 → 7b), kiểm tra phiên bản mới nhất (`version` cao nhất) để khi người dùng
 *    đã chạy lại bước đó (kể cả đang `awaiting_approval` nhưng `basedOn.script === latestScript.version`)
 *    thì không còn bắt "Hãy chạy lại bước này" nữa.
 * 3. Với từng tài sản Media:
 *    - Chỉ xét tài sản thuộc đúng `item.id` (bỏ qua tài sản rỗng/cấp kênh).
 *    - Nếu `asset.outputId` trỏ tới bản output đã mang `basedOn.script >= latestScript.version` → coi là ĐÃ KHỚP.
 *    - Nếu `asset.outputId` trỏ tới bản output có `basedOn.script < latestScript.version` → coi là CŨ.
 *    - Nếu không có `outputId` khớp trong danh sách output, so sánh `max(updatedAt, createdAt)` của tài sản
 *      với mốc nội dung của Kịch bản (`editedAt || createdAt`, KHÔNG lấy mốc duyệt lại sau đó nếu nội dung không đổi).
 */
export function computeItemScriptSyncStatus(params: {
  item: Pick<CalendarItem, 'id' | 'channelId' | 'topic' | 'status'>;
  outputs: AgentOutput[];
  mediaAssets?: DriveMediaAsset[];
}): ItemScriptSyncStatus {
  const { item, outputs, mediaAssets = [] } = params;
  const itemOutputs = outputs.filter(
    (o) => o.channelId === item.channelId && (o.itemId ?? null) === item.id
  );
  const latestScript = getLatestApprovedOutput(itemOutputs, 'script', item.id);

  if (!latestScript) {
    return {
      needsSync: false,
      latestScriptVersion: 0,
      scriptUpdatedAt: null,
      scriptEditMeta: null,
      outdatedSteps: [],
      outdatedMediaKinds: [],
      outdatedMediaAssetsCount: 0,
      outdatedMediaAssets: [],
      summaryVi: '',
      suggestedSyncNoteVi: ''
    };
  }

  const scriptEditMeta = extractScriptManualEditMeta(latestScript);
  // Mốc thời điểm nội dung Kịch bản thay đổi thực sự (tránh kích hoạt giả khi người dùng chỉ bấm duyệt lại bản cũ)
  const scriptUpdatedAt =
    scriptEditMeta?.editedAt || latestScript.createdAt || latestScript.approvedAt || null;
  const scriptContentMs = parseTimestampMs(scriptUpdatedAt);

  const outdatedSteps: AgentId[] = [];
  for (const stepId of SCRIPT_DEPENDENT_STEPS) {
    const out = getLatestVersionOutput(itemOutputs, stepId, item.id);
    if (!out) continue;
    if (isOutputOutdatedAgainstScript(out, latestScript)) {
      outdatedSteps.push(stepId);
    }
  }

  const outputById = new Map<string, AgentOutput>();
  for (const out of itemOutputs) {
    outputById.set(out.id, out);
  }

  const outdatedMediaKindSet = new Set<'image' | 'voice' | 'music' | 'video' | 'edit'>();
  const outdatedMediaAssets: OutdatedMediaAssetInfo[] = [];

  for (const asset of mediaAssets) {
    if (!asset.itemId || asset.itemId !== item.id) continue;

    let isAssetOutdated = false;
    const linkedOutput = asset.outputId ? outputById.get(asset.outputId) : undefined;
    if (linkedOutput && linkedOutput.basedOn && typeof linkedOutput.basedOn.script === 'number') {
      isAssetOutdated = latestScript.version > linkedOutput.basedOn.script;
    } else if (scriptContentMs > 0) {
      const assetMs = Math.max(
        parseTimestampMs(asset.updatedAt),
        parseTimestampMs(asset.createdAt)
      );
      if (assetMs > 0 && assetMs < scriptContentMs) {
        isAssetOutdated = true;
      }
    }

    if (isAssetOutdated) {
      const classifiedKind = classifyMediaAssetKind(asset);
      outdatedMediaKindSet.add(classifiedKind);
      outdatedMediaAssets.push({
        id: asset.id,
        slotKey: asset.slotKey || asset.fileName || asset.id,
        fileName: asset.fileName || asset.slotKey || asset.id,
        kind: classifiedKind,
        agentId: asset.agentId
      });
    }
  }

  const outdatedMediaAssetsCount = outdatedMediaAssets.length;
  const outdatedMediaKinds = Array.from(outdatedMediaKindSet);
  const needsSync = outdatedSteps.length > 0 || outdatedMediaAssetsCount > 0;

  const baseReason = scriptEditMeta
    ? `Kịch bản vừa chỉnh sửa lên v${latestScript.version} (${scriptEditMeta.summaryVi})`
    : `Kịch bản đã cập nhật lên v${latestScript.version}`;

  const parts: string[] = [];
  if (outdatedSteps.length > 0) {
    parts.push(`${outdatedSteps.length} bước phía sau (${outdatedSteps.map((s) => STEP_SHORT_LABEL_VI[s]).join(', ')})`);
  }
  if (outdatedMediaAssetsCount > 0) {
    parts.push(`${outdatedMediaAssetsCount} tài sản Media đã tạo trước đó`);
  }

  const summaryVi = needsSync
    ? `${baseReason} — Cần đồng bộ lại ${parts.join(' và ')} để tránh sai sót dữ liệu.`
    : '';

  const suggestedSyncNoteVi =
    scriptEditMeta?.suggestedSyncNoteVi ||
    `Đồng bộ lại bước này theo Kịch bản Bước 4 phiên bản v${latestScript.version} mới nhất, đảm bảo lời thoại, nhân vật (CHAR_XX) và chữ hiển thị khớp 100%.`;

  return {
    needsSync,
    latestScriptVersion: latestScript.version,
    scriptUpdatedAt,
    scriptEditMeta,
    outdatedSteps,
    outdatedMediaKinds,
    outdatedMediaAssetsCount,
    outdatedMediaAssets,
    summaryVi,
    suggestedSyncNoteVi
  };
}

/**
 * Đối soát độ khớp cho tuyến Chiến lược Kênh (Bước 1. Research → 2. Strategy → 3. Planner & Lịch 30 ngày).
 * Quy tắc 1–3.
 */
export function auditChannelPipelineConsistency(params: {
  channel: Channel;
  platformProfile: PlatformProfile;
  outputs: AgentOutput[];
  items: CalendarItem[];
}): PipelineConsistencyReport {
  const { channel, platformProfile, outputs, items } = params;
  const channelOutputs = outputs.filter((o) => o.channelId === channel.id && (o.itemId ?? null) === null);
  // Đánh giá trên PHIÊN BẢN MỚI NHẤT (kể cả awaiting_approval vừa chạy lại kèm ghi chú sửa)
  // để các lưu ý màu vàng tắt ngay khi bản mới đã khắc phục xong, thay vì kẹt lại trên bản approved cũ.
  const researchOut = getLatestVersionOutput(channelOutputs, 'research', null);
  const strategyOut = getLatestVersionOutput(channelOutputs, 'strategy', null);
  const plannerOut = getLatestVersionOutput(channelOutputs, 'planner', null);

  const findings: PipelineConsistencyFinding[] = [];
  const totalChecks = 3;

  const validFormatIds = new Set(platformProfile.formats.map((f) => f.id));

  // Quy tắc 1: Strategy format_mix & roadmap vs nền tảng và Research
  if (strategyOut?.result) {
    const formatMix = Array.isArray(strategyOut.result.platform?.format_mix)
      ? (strategyOut.result.platform.format_mix as Array<Record<string, unknown>>)
      : [];
    const invalidFormats = formatMix
      .map((m) => String(m.format_id || '').trim())
      .filter((fid) => fid && validFormatIds.size > 0 && !validFormatIds.has(fid));

    const totalFormatRatio = formatMix.reduce((acc, m) => acc + (Number(m.ratio) || 0), 0);
    const pillars = Array.isArray(strategyOut.result.core?.pillars)
      ? (strategyOut.result.core.pillars as Array<Record<string, unknown>>)
      : [];
    const totalPillarRatio = pillars.reduce((acc, p) => acc + (Number(p.ratio) || 0), 0);

    if (invalidFormats.length > 0) {
      findings.push({
        id: 'R1_strategy_invalid_format',
        ruleCode: 'R1',
        severity: 'error',
        sourceStep: 'research',
        targetStep: 'strategy',
        pairLabelVi: '1. Research → 2. Strategy',
        titleVi: 'Mã định dạng trong Strategy không khớp hồ sơ nền tảng',
        detailVi: `format_mix chứa mã định dạng không tồn tại trên ${platformProfile.name}: ${invalidFormats.join(', ')}.`,
        suggestedFixNoteVi: `Sửa platform.format_mix chỉ sử dụng đúng format_id hợp lệ của ${platformProfile.name} (${Array.from(validFormatIds).join(', ')}), tổng ratio = 100%.`
      });
    } else if (
      (formatMix.length > 0 && Math.abs(totalFormatRatio - 100) > 2) ||
      (pillars.length > 0 && Math.abs(totalPillarRatio - 100) > 2)
    ) {
      findings.push({
        id: 'R1_strategy_ratio_sum',
        ruleCode: 'R1',
        severity: 'warning',
        sourceStep: 'research',
        targetStep: 'strategy',
        pairLabelVi: '1. Research → 2. Strategy',
        titleVi: 'Tổng tỷ trọng Trụ cột hoặc Định dạng chưa tròn 100%',
        detailVi: `Tổng pillars = ${totalPillarRatio}%, tổng format_mix = ${totalFormatRatio}% (cần cân bằng đúng 100%).`,
        suggestedFixNoteVi: 'Cân chỉnh lại tổng ratio của core.pillars = 100% và platform.format_mix = 100%, bám sát format_trends của Research.'
      });
    }
  }

  // Quy tắc 2: Planner 30 ngày & Calendar items vs Strategy pillars + platform formats
  if (plannerOut?.result && strategyOut?.result) {
    const strategyPillars = (
      Array.isArray(strategyOut.result.core?.pillars)
        ? (strategyOut.result.core.pillars as Array<Record<string, unknown>>)
        : []
    )
      .map((p) => normalizeVietnameseForCompare(String(p.name || '')))
      .filter(Boolean);

    const plannerCal = Array.isArray(plannerOut.result.platform?.calendar)
      ? (plannerOut.result.platform.calendar as Array<Record<string, unknown>>)
      : [];
    const plannerIdeas = Array.isArray(plannerOut.result.core?.ideas)
      ? (plannerOut.result.core.ideas as Array<Record<string, unknown>>)
      : [];

    const badFormatDays: number[] = [];
    for (const row of plannerCal) {
      const fid = String(row.format_id || '').trim();
      if (fid && validFormatIds.size > 0 && !validFormatIds.has(fid)) {
        badFormatDays.push(Number(row.day) || 0);
      }
    }

    const unmatchedPillars = new Set<string>();
    if (strategyPillars.length > 0) {
      for (const idea of plannerIdeas) {
        const rawPillar = String(idea.pillar || '').trim();
        const normP = normalizeVietnameseForCompare(rawPillar);
        if (!normP) continue;
        const matched = strategyPillars.some(
          (sp) => sp === normP || sp.includes(normP) || normP.includes(sp)
        );
        if (!matched) unmatchedPillars.add(rawPillar);
      }
    }

    if (badFormatDays.length > 0 || unmatchedPillars.size > 0) {
      const reasons: string[] = [];
      if (badFormatDays.length > 0) {
        reasons.push(`${badFormatDays.length} ngày dùng format_id sai nền tảng`);
      }
      if (unmatchedPillars.size > 0) {
        reasons.push(`trụ cột chưa khớp Strategy: ${Array.from(unmatchedPillars).slice(0, 3).join(', ')}`);
      }
      findings.push({
        id: 'R2_planner_strategy_drift',
        ruleCode: 'R2',
        severity: badFormatDays.length > 0 ? 'error' : 'warning',
        sourceStep: 'strategy',
        targetStep: 'planner',
        pairLabelVi: '2. Strategy → 3. Planner',
        titleVi: 'Lịch 30 ngày chưa khớp Trụ cột hoặc Định dạng ở Strategy',
        detailVi: `Phát hiện lệch ở Bước 3: ${reasons.join('; ')}.`,
        suggestedFixNoteVi: `Đồng bộ lại Bước 3 (Planner): dùng đúng tên trụ cột từ Strategy và chỉ dùng mã format_id hợp lệ (${Array.from(validFormatIds).join(', ')}).`
      });
    }
  }

  // Quy tắc 3: Lệch phiên bản / stale / đổi nền tảng trong chuỗi 1 → 2 → 3
  const channelItemsCount = items.filter((i) => i.channelId === channel.id).length;
  if (strategyOut) {
    const strategySync = computeAgentUpstreamSyncState({
      output: strategyOut,
      channel,
      channelOutputs,
      itemId: null
    });
    if (strategySync.needsSync) {
      const sourceStep = strategySync.primarySourceAgentId || 'research';
      findings.push({
        id: 'R3_strategy_stale_vs_upstream',
        ruleCode: 'R3',
        severity: 'warning',
        sourceStep,
        targetStep: 'strategy',
        pairLabelVi: strategySync.platformChanged && strategySync.changedUpstreams.length === 0
          ? 'Hồ sơ nền tảng → 2. Strategy'
          : `${STEP_SHORT_LABEL_VI[sourceStep]} → 2. Strategy`,
        titleVi: strategySync.headlineVi,
        detailVi: strategySync.detailVi,
        suggestedFixNoteVi: strategySync.suggestedSyncNoteVi
      });
    }
  }
  if (plannerOut) {
    const plannerSync = computeAgentUpstreamSyncState({
      output: plannerOut,
      channel,
      channelOutputs,
      itemId: null
    });
    if (plannerSync.needsSync) {
      const sourceStep = plannerSync.primarySourceAgentId || 'strategy';
      findings.push({
        id: 'R3_planner_stale_vs_upstream',
        ruleCode: 'R3',
        severity: 'warning',
        sourceStep,
        targetStep: 'planner',
        pairLabelVi: plannerSync.platformChanged && plannerSync.changedUpstreams.length === 0
          ? 'Hồ sơ nền tảng → 3. Planner'
          : `${STEP_SHORT_LABEL_VI[sourceStep]} → 3. Planner`,
        titleVi: plannerSync.headlineVi,
        detailVi: `${plannerSync.detailVi} (hiện có ${channelItemsCount} mục trên lịch).`,
        suggestedFixNoteVi: plannerSync.suggestedSyncNoteVi
      });
    }
  }

  return buildReport('channel', totalChecks, findings, null);
}

/**
 * Đối soát độ khớp toàn diện 11 quy tắc cho tuyến Sản xuất Bài (Bước 4. Script → 7b. Bài đăng).
 * Quy tắc 4–14.
 */
export function auditItemProductionConsistency(params: {
  channel: Channel;
  platformProfile: PlatformProfile;
  item: CalendarItem;
  outputs: AgentOutput[];
  channelCharacters?: ChannelCharacter[];
  channelLocations?: ChannelLocation[];
  mediaAssets?: DriveMediaAsset[];
}): PipelineConsistencyReport {
  const {
    channel,
    platformProfile,
    item,
    outputs,
    channelCharacters = [],
    mediaAssets = []
  } = params;

  const itemOutputs = outputs.filter(
    (o) => o.channelId === channel.id && (o.itemId ?? null) === item.id
  );

  // Đánh giá trên PHIÊN BẢN MỚI NHẤT (kể cả awaiting_approval vừa chạy lại kèm ghi chú sửa)
  // để các lưu ý màu vàng tắt ngay lập tức khi bản mới khắc phục xong vấn đề.
  const scriptOut = getLatestVersionOutput(itemOutputs, 'script', item.id);
  const packagingOut = getLatestVersionOutput(itemOutputs, 'packaging', item.id);
  const productionOut = getLatestVersionOutput(itemOutputs, 'production', item.id);
  const imageGenOut = getLatestVersionOutput(itemOutputs, 'image_gen', item.id);
  const videoGenOut = getLatestVersionOutput(itemOutputs, 'video_gen', item.id);
  const videoEditOut = getLatestVersionOutput(itemOutputs, 'video_edit', item.id);
  const qaOut = getLatestVersionOutput(itemOutputs, 'qa', item.id);
  const publisherOut = getLatestVersionOutput(itemOutputs, 'post_publisher', item.id);

  const findings: PipelineConsistencyFinding[] = [];
  const totalChecks = 11; // Rules R4..R14

  const effectiveGenre = resolveEffectiveContentGenre({ channel, calendarItem: item });

  // R4: Thể loại & script_mode ở Bước 4
  if (scriptOut?.result) {
    const core = (scriptOut.result.core || {}) as Record<string, unknown>;
    const platform = (scriptOut.result.platform || {}) as Record<string, unknown>;
    const scriptMode = String(core.script_mode || '');
    const scriptGenre = String(core.content_genre || '');
    const dialogueLines = Array.isArray(platform.dialogue_lines) ? platform.dialogue_lines : [];
    const voiceoverClean = String(platform.voiceover_clean || '').trim();

    if (
      (effectiveGenre.genreId === 'short_film_drama' || scriptMode === 'dialogue_screenplay') &&
      dialogueLines.length === 0
    ) {
      findings.push({
        id: 'R4_script_missing_dialogue_lines',
        ruleCode: 'R4',
        severity: 'error',
        sourceStep: 'script',
        targetStep: 'script',
        pairLabelVi: '4. Script · Thể loại & Thoại',
        titleVi: 'Kịch bản Phim ngắn/Thoại phân cảnh đang thiếu bảng dialogue_lines',
        detailVi: 'Bài thuộc chế độ thoại nhân vật nhưng platform.dialogue_lines đang trống, khiến 6a/6b không thể chia góc máy và giọng từng nhân vật.',
        suggestedFixNoteVi: 'Bổ sung đầy đủ platform.dialogue_lines (scene_no, speaker_code CHAR_XX, speaker_name, line_vi) và đặt core.script_mode = "dialogue_screenplay".'
      });
    } else if (!voiceoverClean) {
      findings.push({
        id: 'R4_script_missing_voiceover_clean',
        ruleCode: 'R4',
        severity: 'warning',
        sourceStep: 'script',
        targetStep: 'script',
        pairLabelVi: '4. Script · Lời đọc sạch',
        titleVi: 'Kịch bản đang thiếu bản lời đọc sạch (voiceover_clean)',
        detailVi: 'Trường platform.voiceover_clean trống có thể làm lệch lời đọc TTS ở Bước 6b.',
        suggestedFixNoteVi: 'Bấm "Chỉnh sửa kịch bản" → "Tổng hợp lại từ lời thoại / kịch bản" để điền đầy đủ voiceover_clean.'
      });
    } else if (
      effectiveGenre.genreId !== 'auto_from_profile' &&
      scriptGenre &&
      scriptGenre !== 'auto_from_profile' &&
      scriptGenre !== effectiveGenre.genreId
    ) {
      findings.push({
        id: 'R4_script_genre_mismatch',
        ruleCode: 'R4',
        severity: 'warning',
        sourceStep: 'script',
        targetStep: 'script',
        pairLabelVi: '4. Script · Thể loại bài',
        titleVi: 'Thể loại trong Kịch bản lệch với thể loại mục lịch',
        detailVi: `Kịch bản ghi "${scriptGenre}" trong khi mục lịch đang đặt thể loại "${effectiveGenre.preset.shortLabelVi}" (${effectiveGenre.genreId}).`,
        suggestedFixNoteVi: `Cập nhật lại Bước 4 theo đúng thể loại "${effectiveGenre.preset.shortLabelVi}" (${effectiveGenre.genreId}).`
      });
    }
  }

  // R5: Đồng nhất mã nhân vật CHAR_XX xuyên suốt Bước 4, 6a, 6b và Thư viện Nhân vật kênh
  const NON_CAST_SPEAKER_CODES = new Set(['NARRATOR', 'SILENT']);
  const knownCharCodes = new Set(
    channelCharacters
      .map((c) => normalizeSpeakerCodeInput(c.code))
      .filter((c) => !NON_CAST_SPEAKER_CODES.has(c))
  );
  const scriptSpeakerCodes = new Set<string>();
  if (scriptOut?.result && Array.isArray(scriptOut.result.platform?.dialogue_lines)) {
    for (const row of scriptOut.result.platform.dialogue_lines as Array<Record<string, unknown>>) {
      const code = normalizeSpeakerCodeInput(String(row.speaker_code || ''));
      if (code && !NON_CAST_SPEAKER_CODES.has(code)) scriptSpeakerCodes.add(code);
    }
  }
  const castSheetCodes = new Set<string>();
  if (imageGenOut?.result && Array.isArray(imageGenOut.result.core?.cast_sheet)) {
    for (const row of imageGenOut.result.core.cast_sheet as Array<Record<string, unknown>>) {
      const code = normalizeSpeakerCodeInput(String(row.code || ''));
      if (code && !NON_CAST_SPEAKER_CODES.has(code)) castSheetCodes.add(code);
    }
  }

  if (scriptSpeakerCodes.size > 0 && imageGenOut?.result) {
    const missingInCast = Array.from(scriptSpeakerCodes).filter((code) => !castSheetCodes.has(code));
    if (missingInCast.length > 0) {
      findings.push({
        id: 'R5_char_missing_in_6a_cast',
        ruleCode: 'R5',
        severity: 'error',
        sourceStep: 'script',
        targetStep: 'image_gen',
        pairLabelVi: '4. Script → 6a. Ảnh & Canvas',
        titleVi: 'Storyboard 6a thiếu nhân vật có thoại trong Kịch bản',
        detailVi: `Các mã nhân vật có lời thoại ở Bước 4 chưa xuất hiện trong core.cast_sheet của 6a: ${missingInCast.join(', ')}.`,
        suggestedFixNoteVi: `Đồng bộ lại 6a: bổ sung đầy đủ ${missingInCast.join(', ')} vào core.cast_sheet và gắn đúng vào characters_present ở các cảnh có thoại của họ.`
      });
    }
  }

  if (videoGenOut?.result && Array.isArray(videoGenOut.result.platform?.scene_clips)) {
    const validReferenceCodes = new Set<string>([
      ...knownCharCodes,
      ...scriptSpeakerCodes,
      ...castSheetCodes
    ]);
    const unknownClipSpeakers = new Set<string>();
    const lipsyncMismatches: string[] = [];

    for (const clip of videoGenOut.result.platform.scene_clips as Array<Record<string, unknown>>) {
      const shotLabel = String(clip.shot_code || `Cảnh ${clip.scene || '?'}`);
      const speechMode = String(clip.speech_mode || '').trim();
      const speakerCode = clip.speaker_code ? normalizeSpeakerCodeInput(String(clip.speaker_code)) : '';
      const charsPresent = Array.isArray(clip.characters_present)
        ? (clip.characters_present as unknown[]).map((c) => normalizeSpeakerCodeInput(String(c)))
        : [];

      if (speakerCode && !NON_CAST_SPEAKER_CODES.has(speakerCode) && validReferenceCodes.size > 0 && !validReferenceCodes.has(speakerCode)) {
        unknownClipSpeakers.add(`${shotLabel}:${speakerCode}`);
      }

      // R6: Mọi clip on_camera_lipsync phải có speaker_code nằm trong characters_present
      if (speechMode === 'on_camera_lipsync') {
        if (!speakerCode || NON_CAST_SPEAKER_CODES.has(speakerCode)) {
          lipsyncMismatches.push(`${shotLabel} (thiếu speaker_code)`);
        } else if (charsPresent.length > 0 && !charsPresent.includes(speakerCode)) {
          lipsyncMismatches.push(`${shotLabel} (${speakerCode} không có trong khung [${charsPresent.join(', ')}])`);
        }
      }
    }

    if (unknownClipSpeakers.size > 0) {
      findings.push({
        id: 'R5_video_gen_unknown_speaker',
        ruleCode: 'R5',
        severity: 'error',
        sourceStep: 'image_gen',
        targetStep: 'video_gen',
        pairLabelVi: '6a. Ảnh & Canvas → 6b. Video & Audio',
        titleVi: 'Mã nhân vật nói ở 6b không khớp Kịch bản / Cast Sheet',
        detailVi: `Phát hiện speaker_code lạ ở Bước 6b: ${Array.from(unknownClipSpeakers).slice(0, 4).join(', ')}.`,
        suggestedFixNoteVi: 'Sửa lại speaker_code trong 6b.scene_clips khớp đúng mã CHAR_XX từ Bước 4 (dialogue_lines) và Bước 6a (cast_sheet).'
      });
    }

    if (lipsyncMismatches.length > 0) {
      findings.push({
        id: 'R6_lipsync_speaker_not_in_frame',
        ruleCode: 'R6',
        severity: 'error',
        sourceStep: 'image_gen',
        targetStep: 'video_gen',
        pairLabelVi: '6a. Ảnh & Canvas → 6b. Video & Audio',
        titleVi: 'Lệch nhân vật nhép miệng (on_camera_lipsync) ở Bước 6b',
        detailVi: `Nhân vật được gán mở miệng thoại không xuất hiện trong khung hình: ${lipsyncMismatches.slice(0, 3).join('; ')}.`,
        suggestedFixNoteVi: `Chỉnh lại 6b.scene_clips cho ${lipsyncMismatches.slice(0, 3).join(', ')}: đảm bảo speaker_code luôn thuộc characters_present của đúng góc quay đó, hoặc chuyển sang "off_camera_voiceover" nếu người nói ở ngoài khung.`
      });
    }
  }

  // R7: Số shot / nhóm cảnh giữa 6. Production và 6a. Image Gen
  if (productionOut?.result && imageGenOut?.result) {
    const prodShotList = Array.isArray(productionOut.result.platform?.shot_list)
      ? (productionOut.result.platform.shot_list as Array<Record<string, unknown>>)
      : [];
    const sceneImages = Array.isArray(imageGenOut.result.platform?.scene_images)
      ? (imageGenOut.result.platform.scene_images as Array<Record<string, unknown>>)
      : [];

    const prodShotCount = prodShotList.length;
    const imgShotCount = sceneImages.length;

    const prodScenesSet = new Set<number>();
    let hasShotCodeInProd = false;
    for (const row of prodShotList) {
      const label = String(row?.scene || '');
      const scMatch = label.match(/(?:cảnh|canh|scene)\s*(\d+)/i);
      if (scMatch) {
        const scNum = Number(scMatch[1]);
        if (Number.isFinite(scNum) && scNum > 0) prodScenesSet.add(scNum);
      }
      if (/\b\d+[A-Z]\b/i.test(label)) {
        hasShotCodeInProd = true;
      }
    }

    const imgScenesSet = new Set<number>();
    for (const img of sceneImages) {
      const s = Number(img.scene);
      if (Number.isFinite(s) && s > 0) imgScenesSet.add(s);
    }

    const isProdShotLevel =
      hasShotCodeInProd ||
      (prodScenesSet.size > 0 && prodShotCount > prodScenesSet.size) ||
      Boolean(productionOut.result.core?.offline_generated_meta);

    if (prodShotCount > 0 && imgShotCount > 0) {
      if (isProdShotLevel) {
        if (Math.abs(prodShotCount - imgShotCount) >= 2) {
          findings.push({
            id: 'R7_scene_count_drift_6_6a',
            ruleCode: 'R7',
            severity: 'warning',
            sourceStep: 'production',
            targetStep: 'image_gen',
            pairLabelVi: '6. Production → 6a. Ảnh & Canvas',
            titleVi: 'Số shot ở 6a lệch đáng kể so với Danh sách shot Bước 6',
            detailVi: `Bước 6 chốt ${prodShotCount} shot nhưng Bước 6a chỉ triển khai ${imgShotCount} shot.`,
            suggestedFixNoteVi: `Đồng bộ lại 6a.scene_images khớp đủ ${prodShotCount} shot từ 6. Production.`
          });
        }
      } else if (prodScenesSet.size > 0 && imgScenesSet.size > 0 && Math.abs(prodScenesSet.size - imgScenesSet.size) >= 2) {
        findings.push({
          id: 'R7_scene_count_drift_6_6a',
          ruleCode: 'R7',
          severity: 'warning',
          sourceStep: 'production',
          targetStep: 'image_gen',
          pairLabelVi: '6. Production → 6a. Ảnh & Canvas',
          titleVi: 'Số cảnh ở 6a lệch đáng kể so với Khung cảnh Bước 6',
          detailVi: `Bước 6 chốt ${prodScenesSet.size} nhóm cảnh nhưng Bước 6a triển khai ${imgScenesSet.size} nhóm cảnh chính.`,
          suggestedFixNoteVi: `Đồng bộ lại 6a.scene_images phủ đủ toàn bộ ${prodScenesSet.size} nhóm cảnh chuẩn từ 6. Production (có thể chia thêm góc 1A/1B trong từng cảnh).`
        });
      }
    }
  }

  // R8: Khớp 1-1 danh sách (scene, shot_code) giữa 6a ↔ 6b ↔ 6c
  const extractShotKeys = (arr: unknown): string[] => {
    if (!Array.isArray(arr)) return [];
    return (arr as Array<Record<string, unknown>>).map((row, idx) => {
      const sc = Number(row.scene) || idx + 1;
      const code = String(row.shot_code || '').trim().toUpperCase();
      return code ? `${sc}:${code}` : `${sc}:${sc}A`;
    });
  };

  const shots6a = extractShotKeys(imageGenOut?.result?.platform?.scene_images);
  const shots6b = extractShotKeys(videoGenOut?.result?.platform?.scene_clips);
  const rawCuts6c = Array.isArray(videoEditOut?.result?.platform?.timeline_cuts)
    ? (videoEditOut!.result.platform.timeline_cuts as Array<Record<string, unknown>>)
    : [];

  if (shots6a.length > 0 && shots6b.length > 0) {
    const set6b = new Set(shots6b);
    const missingIn6b = shots6a.filter((k) => !set6b.has(k));
    if (missingIn6b.length > 0 || shots6a.length !== shots6b.length) {
      findings.push({
        id: 'R8_shot_code_drift_6a_6b',
        ruleCode: 'R8',
        severity: 'error',
        sourceStep: 'image_gen',
        targetStep: 'video_gen',
        pairLabelVi: '6a. Ảnh & Canvas → 6b. Video & Audio',
        titleVi: 'Danh sách mã góc quay (shot_code) ở 6b chưa khớp 1-1 với 6a',
        detailVi:
          missingIn6b.length > 0
            ? `6b thiếu mã góc quay từ 6a: ${missingIn6b.slice(0, 4).join(', ')} (${shots6b.length}/${shots6a.length} shot).`
            : `6a có ${shots6a.length} khung nhưng 6b có ${shots6b.length} clip.`,
        suggestedFixNoteVi: `Đồng bộ lại 6b.scene_clips sao chép đúng 1-1 toàn bộ cặp (scene, shot_code) từ 6a (${shots6a.join(', ')}).`
      });
    }
  }

  if (rawCuts6c.length > 0 && (shots6b.length > 0 || shots6a.length > 0)) {
    const referenceShots = shots6b.length > 0 ? shots6b : shots6a;
    const missingShotCodeField = rawCuts6c.some((c) => !String(c.shot_code || '').trim());
    const shots6c = extractShotKeys(rawCuts6c);
    const set6c = new Set(shots6c);
    const missingIn6c = referenceShots.filter((k) => !set6c.has(k));

    if (missingShotCodeField || missingIn6c.length > 0 || shots6c.length !== referenceShots.length) {
      findings.push({
        id: 'R8_shot_code_drift_6b_6c',
        ruleCode: 'R8',
        severity: missingIn6c.length > 0 ? 'error' : 'warning',
        sourceStep: shots6b.length > 0 ? 'video_gen' : 'image_gen',
        targetStep: 'video_edit',
        pairLabelVi: `${shots6b.length > 0 ? '6b. Video & Audio' : '6a. Ảnh & Canvas'} → 6c. Edit Video`,
        titleVi: 'Bảng cắt dựng 6c thiếu hoặc lệch mã shot_code',
        detailVi: missingShotCodeField
          ? `6c.timeline_cuts chưa gắn trường shot_code cho từng lát cắt (cần khớp ${referenceShots.length} shot từ bước trước).`
          : `6c thiếu mã góc quay: ${missingIn6c.slice(0, 4).join(', ')} (${shots6c.length}/${referenceShots.length} lát cắt).`,
        suggestedFixNoteVi: `Đồng bộ lại 6c.timeline_cuts gắn đầy đủ trường shot_code khớp 1-1 theo thứ tự: ${referenceShots.join(', ')}.`
      });
    }
  }

  // R9: Khớp cover_text Bước 5 với cover_image.overlay_text_vi Bước 6a
  if (packagingOut?.result && imageGenOut?.result) {
    const coverText5 = String(packagingOut.result.platform?.cover_text || '').trim();
    const coverObj = imageGenOut.result.platform?.cover_image as Record<string, unknown> | undefined;
    const coverText6a = String(coverObj?.overlay_text_vi || '').trim();
    if (coverText5 && coverText6a && tokenOverlapRatio(coverText5, coverText6a) < 0.5) {
      findings.push({
        id: 'R9_cover_text_drift_5_6a',
        ruleCode: 'R9',
        severity: 'warning',
        sourceStep: 'packaging',
        targetStep: 'image_gen',
        pairLabelVi: '5. Packaging → 6a. Ảnh & Canvas',
        titleVi: 'Chữ trên ảnh bìa ở 6a khác với cover_text đã chốt ở Bước 5',
        detailVi: `Bước 5 chốt "${coverText5}" nhưng 6a đang đặt "${coverText6a}".`,
        suggestedFixNoteVi: `Cập nhật cover_image.overlay_text_vi ở 6a bám sát chữ ảnh bìa chuẩn của Bước 5: "${coverText5}".`
      });
    }
  }

  // R10: Độ bám sát lời thoại spoken_line_vi ở 6b với Bước 4 (dialogue_lines / voiceover_clean)
  if (scriptOut?.result && videoGenOut?.result) {
    const scriptVoice = String(scriptOut.result.platform?.voiceover_clean || '').trim();
    const clips = Array.isArray(videoGenOut.result.platform?.scene_clips)
      ? (videoGenOut.result.platform.scene_clips as Array<Record<string, unknown>>)
      : [];
    const combinedClipSpeech = clips
      .map((c) => String(c.spoken_line_vi || '').trim())
      .filter(Boolean)
      .join(' ');
    if (scriptVoice.length >= 20 && combinedClipSpeech.length >= 20) {
      const overlap = tokenOverlapRatio(scriptVoice, combinedClipSpeech);
      if (overlap < 0.45) {
        findings.push({
          id: 'R10_spoken_line_drift_4_6b',
          ruleCode: 'R10',
          severity: 'warning',
          sourceStep: 'script',
          targetStep: 'video_gen',
          pairLabelVi: '4. Script → 6b. Video & Audio',
          titleVi: 'Lời thoại ở 6b đang lệch khá xa so với Kịch bản Bước 4',
          detailVi: `Độ trùng khớp từ khóa giữa voiceover_clean (Bước 4) và tổng spoken_line_vi (Bước 6b) chỉ đạt ${Math.round(overlap * 100)}%.`,
          suggestedFixNoteVi: 'Đồng bộ lại 6b.scene_clips và 6b.voiceover.clean_text_vi bám nguyên văn lời thoại và voiceover_clean mới nhất của Bước 4.'
        });
      }
    }
  }

  // R11: Bước 7 (QA) chưa đạt hoặc có required_fixes chưa được cập nhật trước khi chạy 7b
  if (qaOut?.result) {
    const qaPass = Boolean(qaOut.result.platform?.pass);
    const requiredFixes = Array.isArray(qaOut.result.platform?.required_fixes)
      ? (qaOut.result.platform.required_fixes as unknown[]).map((x) => String(x).trim()).filter(Boolean)
      : [];
    const agentToRedo = String(qaOut.result.platform?.agent_to_redo || '').trim() as AgentId | '';

    if (!qaPass && publisherOut) {
      const targetRedo: AgentId =
        agentToRedo && agentToRedo in STEP_SHORT_LABEL_VI ? agentToRedo : 'script';
      findings.push({
        id: 'R11_qa_failed_before_7b',
        ruleCode: 'R11',
        severity: 'error',
        sourceStep: 'qa',
        targetStep: targetRedo,
        pairLabelVi: '7. QA → 7b. Bài đăng',
        titleVi: 'Bài đăng 7b được tạo khi Bước 7 (QA) chưa Đạt',
        detailVi: `QA hiện đánh giá CHƯA ĐẠT${requiredFixes.length > 0 ? ` (${requiredFixes.length} mục bắt buộc sửa)` : ''}. Cần sửa ${STEP_SHORT_LABEL_VI[targetRedo]} và chạy lại QA + 7b.`,
        suggestedFixNoteVi:
          requiredFixes.length > 0
            ? `Sửa triệt để các lỗi QA yêu cầu: ${requiredFixes.join('; ')}.`
            : 'Chỉnh sửa lại nội dung để đạt chuẩn kiểm duyệt QA (>= 7.0 điểm, không tiêu chí nào < 5).'
      });
    } else if (publisherOut) {
      const latestApprovedQa = getLatestApprovedOutput(itemOutputs, 'qa', item.id);
      if (latestApprovedQa) {
        const recordedQaVer =
          publisherOut.basedOn && typeof publisherOut.basedOn.qa === 'number'
            ? publisherOut.basedOn.qa
            : null;
        const is7bOlderThanQa =
          recordedQaVer !== null
            ? latestApprovedQa.version > recordedQaVer
            : Boolean(
                latestApprovedQa.approvedAt &&
                  publisherOut.createdAt &&
                  parseTimestampMs(latestApprovedQa.approvedAt) >
                    parseTimestampMs(publisherOut.createdAt)
              );
        if (is7bOlderThanQa) {
          findings.push({
            id: 'R11_7b_older_than_qa',
            ruleCode: 'R11',
            severity: 'warning',
            sourceStep: 'qa',
            targetStep: 'post_publisher',
            pairLabelVi: '7. QA → 7b. Bài đăng',
            titleVi: 'Bản bài đăng 7b cũ hơn kết quả QA mới nhất',
            detailVi: `QA v${latestApprovedQa.version} được duyệt sau khi tạo 7b v${publisherOut.version}; các góp ý required_fixes mới chưa được tích hợp.`,
            suggestedFixNoteVi:
              requiredFixes.length > 0
                ? `Chạy lại 7b và áp dụng đầy đủ các góp ý từ QA v${latestApprovedQa.version}: ${requiredFixes.join('; ')}.`
                : `Chạy cập nhật lại 7b theo kết quả QA v${latestApprovedQa.version} mới nhất.`
          });
        }
      }
    }
  }

  // R12: Giới hạn ký tự & khung số hashtag của Bước 7b theo chính sách nền tảng
  if (publisherOut?.result) {
    const constraint = resolvePlatformPolicyConstraint(platformProfile.id || platformProfile.name);
    const finalCaption = String(publisherOut.result.platform?.final_caption || '').trim();
    const hashtags = Array.isArray(publisherOut.result.platform?.hashtags)
      ? (publisherOut.result.platform.hashtags as unknown[]).map((h) => String(h).trim()).filter(Boolean)
      : [];
    const totalChars = Array.from([finalCaption, hashtags.join(' ')].filter(Boolean).join('\n\n')).length;

    if (totalChars > constraint.maxCaptionChars) {
      findings.push({
        id: 'R12_7b_exceeds_char_limit',
        ruleCode: 'R12',
        severity: 'error',
        sourceStep: 'post_publisher',
        targetStep: 'post_publisher',
        pairLabelVi: '7b. Bài đăng · Chính sách nền tảng',
        titleVi: 'Bài đăng 7b vượt quá giới hạn ký tự nền tảng',
        detailVi: `Tổng độ dài ${totalChars.toLocaleString('vi-VN')} ký tự vượt mức tối đa ${constraint.maxCaptionChars.toLocaleString('vi-VN')} ký tự của ${constraint.nameVi}.`,
        suggestedFixNoteVi: `Rút gọn final_caption xuống gọn dưới ${constraint.maxCaptionChars} ký tự (tính cả 3–5 hashtag) cho ${constraint.nameVi}.`
      });
    } else if (
      hashtags.length > 0 &&
      (hashtags.length < constraint.recommendedHashtagsMin || hashtags.length > constraint.maxHashtags)
    ) {
      findings.push({
        id: 'R12_7b_hashtag_count',
        ruleCode: 'R12',
        severity: 'warning',
        sourceStep: 'post_publisher',
        targetStep: 'post_publisher',
        pairLabelVi: '7b. Bài đăng · Hashtag',
        titleVi: 'Số lượng hashtag chưa nằm trong khung khuyến nghị',
        detailVi: `Hiện có ${hashtags.length} hashtag (khuyến nghị ${constraint.recommendedHashtagsMin}–${constraint.recommendedHashtagsMax} thẻ, tối đa ${constraint.maxHashtags}).`,
        suggestedFixNoteVi: `Lọc lại đúng ${constraint.recommendedHashtagsMin}–${constraint.recommendedHashtagsMax} hashtag trọng tâm nhất cho ${constraint.nameVi}.`
      });
    }
  }

  // R13 & R14: Kịch bản (Bước 4) vừa sửa đổi / cập nhật → yêu cầu đồng bộ lại các bước 5→7b & Media Studio
  const syncStatus = computeItemScriptSyncStatus({
    item,
    outputs,
    mediaAssets
  });

  const scriptOutdatedStepSet = new Set<AgentId>(syncStatus.outdatedSteps);
  if (syncStatus.outdatedSteps.length > 0) {
    for (const stepId of syncStatus.outdatedSteps) {
      const stepOut = getLatestVersionOutput(itemOutputs, stepId, item.id);
      const prevScriptVer = stepOut?.basedOn?.script;
      findings.push({
        id: `R13_script_sync_${stepId}`,
        ruleCode: 'R13',
        severity: syncStatus.scriptEditMeta ? 'error' : 'warning',
        sourceStep: 'script',
        targetStep: stepId,
        pairLabelVi: `4. Script v${syncStatus.latestScriptVersion} → ${STEP_SHORT_LABEL_VI[stepId]}`,
        titleVi: syncStatus.scriptEditMeta
          ? `Kịch bản đã sửa thủ công — Cần đồng bộ lại ${STEP_SHORT_LABEL_VI[stepId]}`
          : `${STEP_SHORT_LABEL_VI[stepId]} đang bám bản Kịch bản cũ`,
        detailVi: `${
          syncStatus.scriptEditMeta
            ? syncStatus.scriptEditMeta.summaryVi
            : `Kịch bản đã lên v${syncStatus.latestScriptVersion}.`
        } Bước này hiện dựa trên ${prevScriptVer ? `Kịch bản v${prevScriptVer}` : 'phiên bản cũ trước đó'}.`,
        suggestedFixNoteVi: syncStatus.suggestedSyncNoteVi,
        isScriptSyncRequired: true
      });
    }
  }

  // Kiểm tra lệch phiên bản đầu nguồn cho MỌI cặp bước khác (1/2/3 → 4, 5 → 6 → 6a → 6b → 6c → 7 → 7b)
  // giúp không bỏ sót cảnh báo khi các bước không phải Script (ví dụ 6. Production, 5. Packaging, 6a, 2. Strategy) vừa cập nhật.
  const allChannelScopeOutputs = outputs.filter((o) => o.channelId === channel.id);
  const itemStepOutputsMap: Array<{ stepId: AgentId; out: AgentOutput | undefined }> = [
    { stepId: 'script', out: getLatestVersionOutput(itemOutputs, 'script', item.id) },
    { stepId: 'packaging', out: getLatestVersionOutput(itemOutputs, 'packaging', item.id) },
    { stepId: 'production', out: getLatestVersionOutput(itemOutputs, 'production', item.id) },
    { stepId: 'image_gen', out: getLatestVersionOutput(itemOutputs, 'image_gen', item.id) },
    { stepId: 'video_gen', out: getLatestVersionOutput(itemOutputs, 'video_gen', item.id) },
    { stepId: 'video_edit', out: getLatestVersionOutput(itemOutputs, 'video_edit', item.id) },
    { stepId: 'qa', out: getLatestVersionOutput(itemOutputs, 'qa', item.id) },
    { stepId: 'post_publisher', out: getLatestVersionOutput(itemOutputs, 'post_publisher', item.id) }
  ];
  for (const { stepId, out } of itemStepOutputsMap) {
    if (!out || scriptOutdatedStepSet.has(stepId)) continue;
    // Tránh trùng với R11_7b_older_than_qa nếu đã có cảnh báo QA → 7b
    const alreadyHasQaTo7b =
      stepId === 'post_publisher' &&
      findings.some((f) => f.id === 'R11_7b_older_than_qa');
    const upSync = computeAgentUpstreamSyncState({
      output: out,
      channel,
      channelOutputs: allChannelScopeOutputs,
      itemId: item.id
    });
    if (!upSync.needsSync) continue;
    if (
      alreadyHasQaTo7b &&
      upSync.changedUpstreams.length === 1 &&
      upSync.primarySourceAgentId === 'qa'
    ) {
      continue;
    }
    const sourceStep = upSync.primarySourceAgentId || 'script';
    findings.push({
      id: `R13_upstream_sync_${stepId}`,
      ruleCode: 'R13',
      severity: 'warning',
      sourceStep,
      targetStep: stepId,
      pairLabelVi:
        upSync.platformChanged && upSync.changedUpstreams.length === 0
          ? `Hồ sơ nền tảng → ${STEP_SHORT_LABEL_VI[stepId]}`
          : `${STEP_SHORT_LABEL_VI[sourceStep]} → ${STEP_SHORT_LABEL_VI[stepId]}`,
      titleVi: upSync.headlineVi,
      detailVi: upSync.detailVi,
      suggestedFixNoteVi: upSync.suggestedSyncNoteVi
    });
  }

  if (syncStatus.outdatedMediaAssetsCount > 0) {
    const kindLabels: Record<'image' | 'voice' | 'music' | 'video' | 'edit', string> = {
      image: 'Ảnh CleanFrame (6a)',
      voice: 'Giọng thoại Phonic TTS (6b)',
      music: 'Nhạc nền Lyria (6b)',
      video: 'Clip Video (6b)',
      edit: 'Bản dựng / Phụ đề .SRT (6c)'
    };
    const affectedLabels = syncStatus.outdatedMediaKinds.map((k) => kindLabels[k]).join(', ');
    const primaryMediaTarget: AgentId = syncStatus.outdatedMediaKinds.includes('voice') ||
      syncStatus.outdatedMediaKinds.includes('video')
      ? 'video_gen'
      : syncStatus.outdatedMediaKinds.includes('edit')
        ? 'video_edit'
        : 'image_gen';

    const isPrimaryStepOutdated = syncStatus.outdatedSteps.includes(primaryMediaTarget);
    findings.push({
      id: 'R14_media_assets_older_than_script',
      ruleCode: 'R14',
      severity: 'error',
      sourceStep: 'script',
      targetStep: primaryMediaTarget,
      pairLabelVi: `4. Script v${syncStatus.latestScriptVersion} → Media Studio`,
      titleVi: `${syncStatus.outdatedMediaAssetsCount} tài sản Media được tạo từ Kịch bản cũ`,
      detailVi: isPrimaryStepOutdated
        ? `Các tài sản sau có thể không còn khớp kịch bản v${syncStatus.latestScriptVersion}: ${affectedLabels}. Hãy đồng bộ lại bước tương ứng và tạo lại media.`
        : `Bước ${STEP_SHORT_LABEL_VI[primaryMediaTarget]} đã khớp kịch bản v${syncStatus.latestScriptVersion}, nhưng vẫn còn tài sản tạo trước đó (${affectedLabels}). Chỉ cần tạo lại media trong Xưởng Media (không cần chạy lại agent).`,
      suggestedFixNoteVi: isPrimaryStepOutdated ? syncStatus.suggestedSyncNoteVi : '',
      isScriptSyncRequired: true
    });
  }

  const scriptSyncBanner = syncStatus.needsSync
    ? {
        latestScriptVersion: syncStatus.latestScriptVersion,
        isManualEdit: Boolean(syncStatus.scriptEditMeta),
        editedSummaryVi:
          syncStatus.scriptEditMeta?.summaryVi ||
          `Kịch bản đã cập nhật lên phiên bản v${syncStatus.latestScriptVersion}.`,
        outdatedSteps: syncStatus.outdatedSteps,
        outdatedMediaKinds: syncStatus.outdatedMediaKinds,
        suggestedSyncNoteVi: syncStatus.suggestedSyncNoteVi
      }
    : null;

  return buildReport('item', totalChecks, findings, scriptSyncBanner);
}
