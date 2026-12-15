import { FIREBASE_BUDGET_CONSTANTS, getFirebaseOptimizationFlags } from '../../config/firebase.config';
import { normalizeContentGenreId } from '../../config/contentGenres.config';
import {
  normalizeVideoDurationPreset,
  parseCustomDurationSecOrUndefined
} from '../../config/durationPresets';
import {
  AgentConfigOverride,
  AgentId,
  AgentOutput,
  CalendarItem,
  Channel,
  MetricEntry,
  OutputStatus,
  PipelineStateSummary,
  PipelineStepSummaryItem,
  PlatformProfile,
  SCHEMA_VERSION,
  UpstreamVersionMap,
  WinningItem
} from '../../types/domain';
import {
  createDefaultChannelProfile,
  deduplicateChannelCalendarItems,
  reconcileCalendarItemsWithPlannerOutput
} from '../../utils/contextBuilder';

/**
 * Bản đồ các bước đầu nguồn trực tiếp và gián tiếp của mỗi Agent (Mục 3.2)
 */
export const UPSTREAM_DEPENDENCIES_BY_AGENT: Record<AgentId, AgentId[]> = {
  research: [],
  strategy: ['research'],
  planner: ['research', 'strategy'],
  script: ['research', 'strategy', 'planner'],
  packaging: ['research', 'strategy', 'planner', 'script'],
  production: ['research', 'strategy', 'planner', 'script', 'packaging'],
  image_gen: ['research', 'strategy', 'planner', 'script', 'packaging', 'production'],
  video_gen: ['research', 'strategy', 'planner', 'script', 'packaging', 'production', 'image_gen'],
  video_edit: ['research', 'strategy', 'planner', 'script', 'packaging', 'production', 'image_gen', 'video_gen'],
  qa: ['research', 'strategy', 'planner', 'script', 'packaging', 'production', 'image_gen', 'video_gen', 'video_edit'],
  post_publisher: ['research', 'strategy', 'planner', 'script', 'packaging', 'production', 'image_gen', 'video_gen', 'video_edit', 'qa'],
  analytics: ['research', 'strategy', 'planner'],
  adapter: ['research', 'strategy', 'script']
};

/**
 * Tính bản đồ phiên bản đã duyệt của các bước đầu nguồn tại thời điểm tạo/duyệt một bước (Mục 3.2)
 */
export function computeOutputBasedOnVersions(
  agentId: AgentId,
  itemIdOrApprovedOutputs?: string | null | AgentOutput[],
  maybeApprovedOutputs?: AgentOutput[]
): UpstreamVersionMap {
  const candidateOutputs = Array.isArray(itemIdOrApprovedOutputs)
    ? itemIdOrApprovedOutputs
    : maybeApprovedOutputs || [];
  const itemId = Array.isArray(itemIdOrApprovedOutputs) ? null : itemIdOrApprovedOutputs ?? null;
  const upstreams = UPSTREAM_DEPENDENCIES_BY_AGENT[agentId] || [];
  const basedOn: UpstreamVersionMap = {};
  for (const upAgent of upstreams) {
    const isUpChannelLevel =
      upAgent === 'research' || upAgent === 'strategy' || upAgent === 'planner';
    const scoped = candidateOutputs
      .filter(
        (o) =>
          o.agentId === upAgent &&
          (isUpChannelLevel
            ? (o.itemId ?? null) === null
            : (o.itemId ?? null) === itemId)
      )
      .sort((a, b) => b.version - a.version);
    const latestApproved = scoped.find((o) => o.status === 'approved');
    const latestPreviouslyApproved =
      latestApproved || scoped.find((o) => o.status === 'stale' || Boolean(o.approvedAt));
    if (latestPreviouslyApproved) {
      basedOn[upAgent] = latestPreviouslyApproved.version;
    }
  }
  return basedOn;
}

/**
 * Tính trạng thái hiệu lực của một AgentOutput lúc đọc dựa trên basedOn và platformIdAtCreation (Mục 3.2).
 * Không cần ghi đè hàng loạt tài liệu phụ thuộc khi duyệt lại một bước đầu nguồn hoặc đổi platformId.
 */
export function computeEffectiveOutputStatus(
  paramsOrOutput:
    | {
        output: AgentOutput;
        channelPlatformId?: string;
        currentChannelPlatformId?: string;
        currentApprovedByAgent?: Partial<
          Record<AgentId, { version: number; approvedAt?: string | null }>
        >;
        allChannelOutputs?: AgentOutput[];
      }
    | AgentOutput,
  maybeAllChannelOutputs?: AgentOutput[],
  maybeChannelPlatformId?: string
): OutputStatus {
  const isDirectOutput = 'agentId' in paramsOrOutput && 'version' in paramsOrOutput;
  const output: AgentOutput = isDirectOutput
    ? (paramsOrOutput as AgentOutput)
    : (paramsOrOutput as { output: AgentOutput }).output;
  const channelPlatformId: string | undefined = isDirectOutput
    ? maybeChannelPlatformId
    : (paramsOrOutput as { channelPlatformId?: string; currentChannelPlatformId?: string })
        .channelPlatformId ||
      (paramsOrOutput as { channelPlatformId?: string; currentChannelPlatformId?: string })
        .currentChannelPlatformId;
  const allChannelOutputs: AgentOutput[] | undefined = isDirectOutput
    ? maybeAllChannelOutputs
    : (paramsOrOutput as { allChannelOutputs?: AgentOutput[] }).allChannelOutputs;

  let currentApprovedByAgent: Partial<
    Record<AgentId, { version: number; approvedAt?: string | null }>
  > =
    !isDirectOutput &&
    (paramsOrOutput as {
      currentApprovedByAgent?: Partial<
        Record<AgentId, { version: number; approvedAt?: string | null }>
      >;
    }).currentApprovedByAgent
      ? (paramsOrOutput as {
          currentApprovedByAgent: Partial<
            Record<AgentId, { version: number; approvedAt?: string | null }>
          >;
        }).currentApprovedByAgent
      : {};

  if (allChannelOutputs && Object.keys(currentApprovedByAgent).length === 0) {
    currentApprovedByAgent = {};
    for (const candidate of allChannelOutputs) {
      if (candidate.status !== 'approved') continue;
      if (candidate.itemId !== null && candidate.itemId !== output.itemId) continue;
      const prev = currentApprovedByAgent[candidate.agentId];
      if (!prev || candidate.version > prev.version) {
        currentApprovedByAgent[candidate.agentId] = {
          version: candidate.version,
          approvedAt: candidate.approvedAt
        };
      }
    }
  }

  if (output.status !== 'approved') {
    return output.status;
  }

  const flags = getFirebaseOptimizationFlags();
  if (!flags.enableReadTimeStaleness) {
    return output.status;
  }

  // 1. Nếu kênh đã đổi sang nền tảng khác sau khi bước này được tạo (trừ kết quả kế thừa lớp lõi)
  if (
    !output.inherited &&
    output.platformIdAtCreation &&
    channelPlatformId &&
    output.platformIdAtCreation !== channelPlatformId
  ) {
    return 'stale';
  }

  // 2. So sánh với phiên bản đã duyệt hiện tại của các bước đầu nguồn
  const upstreams = UPSTREAM_DEPENDENCIES_BY_AGENT[output.agentId] || [];
  for (const upAgent of upstreams) {
    const currentUp = currentApprovedByAgent[upAgent];
    if (!currentUp) continue;

    if (output.basedOn && typeof output.basedOn[upAgent] === 'number') {
      if (currentUp.version > (output.basedOn[upAgent] as number)) {
        return 'stale';
      }
    } else {
      const outTime = output.approvedAt || output.createdAt;
      const upTime = currentUp.approvedAt;
      if (outTime && upTime && upTime > outTime) {
        return 'stale';
      }
    }
  }

  return 'approved';
}

/**
 * Áp dụng tính trạng thái lỗi thời lúc đọc (read-time staleness) cho danh sách AgentOutput của một kênh
 */
export function applyReadTimeStalenessToOutputs(
  outputs: AgentOutput[],
  channelOrPlatformId?: Channel | string | null
): AgentOutput[] {
  const flags = getFirebaseOptimizationFlags();
  if (!flags.enableReadTimeStaleness) {
    return outputs;
  }

  // Nhóm theo channelId
  const byChannel = new Map<string, AgentOutput[]>();
  for (const o of outputs) {
    const arr = byChannel.get(o.channelId) || [];
    arr.push(o);
    byChannel.set(o.channelId, arr);
  }

  return outputs.map((o) => {
    if (o.status !== 'approved') return o;
    const channelOuts = byChannel.get(o.channelId) || [];
    const currentApprovedByAgent: Partial<
      Record<AgentId, { version: number; approvedAt?: string | null }>
    > = {};

    for (const candidate of channelOuts) {
      if (candidate.status !== 'approved') continue;
      // Chỉ xét bước cấp kênh hoặc cùng mục lịch
      if (candidate.itemId !== null && candidate.itemId !== o.itemId) continue;
      const prev = currentApprovedByAgent[candidate.agentId];
      if (!prev || candidate.version > prev.version) {
        currentApprovedByAgent[candidate.agentId] = {
          version: candidate.version,
          approvedAt: candidate.approvedAt
        };
      }
    }

    const resolvedPlatformId =
      typeof channelOrPlatformId === 'string'
        ? channelOrPlatformId
        : channelOrPlatformId && channelOrPlatformId.id === o.channelId
          ? channelOrPlatformId.platformId
          : undefined;

    const effectiveStatus = computeEffectiveOutputStatus({
      output: o,
      channelPlatformId: resolvedPlatformId,
      currentApprovedByAgent
    });

    if (effectiveStatus !== o.status) {
      return { ...o, status: effectiveStatus };
    }
    return o;
  });
}

/**
 * Xây dựng tài liệu tóm tắt channels/{id}/state/pipeline từ danh sách outputs, items, winning, metrics (Mục 3.1)
 */
export function buildPipelineStateSummary(params: {
  ownerId: string;
  channelId: string;
  platformId?: string;
  outputs: AgentOutput[];
  items?: CalendarItem[];
  winningCount?: number;
  metricsCount?: number;
}): PipelineStateSummary {
  const {
    ownerId,
    channelId,
    platformId = 'default',
    outputs,
    items = []
  } = params;
  const channelLevelOutputs = outputs.filter(
    (o) => o.channelId === channelId && (o.itemId ?? null) === null
  );

  const steps: Partial<Record<AgentId, PipelineStepSummaryItem>> = {};
  const channelAgents: AgentId[] = ['research', 'strategy', 'planner', 'analytics', 'adapter'];

  for (const agentId of channelAgents) {
    const forAgent = channelLevelOutputs
      .filter((o) => o.agentId === agentId)
      .sort((a, b) => b.version - a.version);
    const chosen = forAgent.find((o) => o.status === 'approved') || forAgent[0];
    if (chosen) {
      steps[agentId] = {
        outputId: chosen.id,
        agentId: chosen.agentId,
        version: chosen.version,
        status: chosen.status,
        approvedAt: chosen.approvedAt,
        createdAt: chosen.createdAt,
        inputHash: chosen.inputHash,
        basedOn: chosen.basedOn,
        platformIdAtCreation: chosen.platformIdAtCreation,
        notes: chosen.notes,
        result: chosen.result
      };
    }
  }

  const migratedItems = items
    .filter((i) => i.channelId === channelId)
    .map((i) => migrateCalendarItemInMemory(i as Record<string, any>, ownerId));

  // Chỉ đối soát thụ động với Planner khi bản Planner đã được duyệt hoặc kênh chưa có mục lịch nào
  const plannerForPassiveReconcile =
    steps.planner?.result &&
    (steps.planner.status === 'approved' || migratedItems.length === 0)
      ? {
          version: steps.planner.version,
          result: steps.planner.result,
          createdAt: steps.planner.createdAt,
          approvedAt: steps.planner.approvedAt,
          platformIdAtCreation: steps.planner.platformIdAtCreation || platformId
        }
      : null;

  const chItems = reconcileCalendarItemsWithPlannerOutput({
    existingItems: migratedItems,
    plannerOutput: plannerForPassiveReconcile,
    ownerId,
    channelId,
    defaultFormatId: 'standard'
  }).items;

  const calendarSummary = chItems.slice(0, FIREBASE_BUDGET_CONSTANTS.CALENDAR_PAGE_LIMIT);
  const calendarCounts = {
    idea: chItems.filter((i) => i.status === 'idea').length,
    in_progress: chItems.filter((i) => i.status === 'in_progress').length,
    ready: chItems.filter((i) => i.status === 'ready').length,
    published: chItems.filter((i) => i.status === 'published').length,
    total: chItems.length
  };

  return {
    id: 'pipeline',
    ownerId,
    channelId,
    platformId,
    schemaVersion: SCHEMA_VERSION,
    steps,
    calendarSummary,
    calendarCounts,
    winningCount: params.winningCount ?? 0,
    metricsCount: params.metricsCount ?? 0,
    updatedAt: new Date().toISOString()
  };
}

/**
 * Chuyển đổi tài liệu tóm tắt PipelineStateSummary thành các AgentOutput cấp kênh để UI hiển thị tức thì
 * chỉ với 1 lần đọc tài liệu state/pipeline (Mục 3.1)
 */
export function extractOutputsFromPipelineStateSummary(
  summaryOrResult:
    | PipelineStateSummary
    | { summary: PipelineStateSummary; outputs: AgentOutput[]; items?: CalendarItem[] },
  channelPlatformId?: string
): AgentOutput[] {
  if (summaryOrResult && 'summary' in summaryOrResult && Array.isArray(summaryOrResult.outputs)) {
    return applyReadTimeStalenessToOutputs(
      summaryOrResult.outputs,
      channelPlatformId || summaryOrResult.summary.platformId
    );
  }
  const summary = summaryOrResult as PipelineStateSummary;
  const list: AgentOutput[] = [];
  if (!summary || !summary.steps) return list;

  for (const key of Object.keys(summary.steps) as AgentId[]) {
    const item = summary.steps[key];
    if (!item || !item.result) continue;
    list.push({
      id: item.outputId,
      ownerId: summary.ownerId,
      channelId: summary.channelId,
      agentId: item.agentId,
      itemId: null,
      version: item.version,
      status: item.status,
      inherited: false,
      notes: item.notes || '',
      inputHash: item.inputHash,
      basedOn: item.basedOn,
      platformIdAtCreation: item.platformIdAtCreation || summary.platformId,
      schemaVersion: summary.schemaVersion || SCHEMA_VERSION,
      result: item.result,
      createdAt: item.createdAt,
      approvedAt: item.approvedAt
    });
  }
  return applyReadTimeStalenessToOutputs(list, channelPlatformId || summary.platformId);
}

/**
 * Trích xuất danh sách CalendarItem tóm tắt từ tài liệu state/pipeline (Mục 3.1)
 */
export function extractItemsFromPipelineStateSummary(
  summaryOrResult:
    | PipelineStateSummary
    | { summary: PipelineStateSummary; outputs?: AgentOutput[]; items?: CalendarItem[] },
  fallbackOwnerId?: string
): CalendarItem[] {
  if (
    summaryOrResult &&
    'summary' in summaryOrResult &&
    Array.isArray(summaryOrResult.items) &&
    summaryOrResult.items.length > 0
  ) {
    return deduplicateChannelCalendarItems(summaryOrResult.items).items;
  }
  const summary = (
    summaryOrResult && 'summary' in summaryOrResult ? summaryOrResult.summary : summaryOrResult
  ) as PipelineStateSummary | undefined;
  if (!summary) return [];
  const ownerId = fallbackOwnerId || summary.ownerId;

  const existingSummaryItems = Array.isArray(summary.calendarSummary)
    ? summary.calendarSummary.map((raw) =>
        migrateCalendarItemInMemory(raw as Record<string, any>, ownerId)
      )
    : [];

  const plannerStep = summary.steps?.planner;
  const plannerForPassiveReconcile =
    plannerStep?.result &&
    (plannerStep.status === 'approved' || existingSummaryItems.length === 0)
      ? {
          version: plannerStep.version,
          result: plannerStep.result,
          createdAt: plannerStep.createdAt,
          approvedAt: plannerStep.approvedAt,
          platformIdAtCreation: plannerStep.platformIdAtCreation || summary.platformId
        }
      : null;

  return reconcileCalendarItemsWithPlannerOutput({
    existingItems: existingSummaryItems,
    plannerOutput: plannerForPassiveReconcile,
    ownerId,
    channelId: summary.channelId,
    defaultFormatId: 'standard'
  }).items;
}

/**
 * Di trú lười (Lazy Migration) trong bộ nhớ khi đọc tài liệu cũ chưa có schemaVersion (Mục 1e & 3.8).
 * KHÔNG ghi lại hàng loạt khi đọc; chỉ gắn schemaVersion mới khi người dùng lưu tài liệu đó.
 */
export function migrateChannelInMemory(raw: Record<string, any>, fallbackOwnerId: string): Channel {
  const defaultProfile = createDefaultChannelProfile();
  const rawProfile = raw.profile && typeof raw.profile === 'object' ? raw.profile : {};
  const nowIso = new Date().toISOString();
  const normalizedChannelGenre = normalizeContentGenreId(rawProfile.contentGenre);
  const normalizedChannelDurationPreset = normalizeVideoDurationPreset(
    rawProfile.targetDurationPreset
  );
  const normalizedChannelDurationCustomSec =
    normalizedChannelDurationPreset === 'custom'
      ? parseCustomDurationSecOrUndefined(rawProfile.targetDurationCustomSec)
      : undefined;
  const {
    targetDurationPreset: _dropRawPreset,
    targetDurationCustomSec: _dropRawCustomSec,
    ...restRawProfile
  } = rawProfile;

  return {
    id: String(raw.id || ''),
    ownerId: String(raw.ownerId || fallbackOwnerId),
    name: String(raw.name || 'Kênh chưa đặt tên').slice(0, 200),
    platformId: String(raw.platformId || 'default'),
    channelType: String(raw.channelType || 'Kênh tiêu chuẩn'),
    status: raw.status === 'archived' ? 'archived' : 'active',
    ...(raw.parentChannelId ? { parentChannelId: String(raw.parentChannelId) } : {}),
    profile: {
      ...defaultProfile,
      ...restRawProfile,
      ...(normalizedChannelGenre ? { contentGenre: normalizedChannelGenre } : {}),
      ...(typeof rawProfile.contentGenreNotes === 'string'
        ? { contentGenreNotes: rawProfile.contentGenreNotes.slice(0, 600) }
        : {}),
      ...(normalizedChannelDurationPreset
        ? { targetDurationPreset: normalizedChannelDurationPreset }
        : {}),
      ...(normalizedChannelDurationCustomSec !== undefined
        ? { targetDurationCustomSec: normalizedChannelDurationCustomSec }
        : {}),
      resources: {
        ...defaultProfile.resources,
        ...(rawProfile.resources || {})
      },
      scaleConditions: {
        ...defaultProfile.scaleConditions,
        ...(rawProfile.scaleConditions || {})
      },
      competitors: Array.isArray(rawProfile.competitors) ? rawProfile.competitors : []
    },
    schemaVersion: typeof raw.schemaVersion === 'number' ? raw.schemaVersion : SCHEMA_VERSION,
    createdAt: String(raw.createdAt || nowIso),
    updatedAt: String(raw.updatedAt || raw.createdAt || nowIso)
  };
}

export function migrateAgentOutputInMemory(
  raw: Record<string, any>,
  fallbackOwnerId: string
): AgentOutput {
  const nowIso = new Date().toISOString();
  const resultObj = raw.result && typeof raw.result === 'object' ? raw.result : {};
  return {
    id: String(raw.id || ''),
    ownerId: String(raw.ownerId || fallbackOwnerId),
    channelId: String(raw.channelId || ''),
    agentId: (raw.agentId as AgentId) || 'research',
    itemId: raw.itemId ? String(raw.itemId) : null,
    version: Number(raw.version) || 1,
    status: (['draft', 'awaiting_approval', 'approved', 'stale'].includes(raw.status)
      ? raw.status
      : 'awaiting_approval') as OutputStatus,
    inherited: Boolean(raw.inherited),
    notes: String(raw.notes || ''),
    ...(raw.contextSent ? { contextSent: String(raw.contextSent) } : {}),
    ...(raw.inputHash ? { inputHash: String(raw.inputHash) } : {}),
    ...(raw.basedOn && typeof raw.basedOn === 'object' ? { basedOn: raw.basedOn } : {}),
    ...(raw.platformIdAtCreation
      ? { platformIdAtCreation: String(raw.platformIdAtCreation) }
      : {}),
    schemaVersion: typeof raw.schemaVersion === 'number' ? raw.schemaVersion : SCHEMA_VERSION,
    result: {
      ...resultObj,
      core: resultObj.core && typeof resultObj.core === 'object' ? resultObj.core : {},
      platform:
        resultObj.platform && typeof resultObj.platform === 'object' ? resultObj.platform : {},
      assumptions: Array.isArray(resultObj.assumptions) ? resultObj.assumptions : [],
      verify_next: Array.isArray(resultObj.verify_next) ? resultObj.verify_next : [],
      sources: Array.isArray(resultObj.sources) ? resultObj.sources : []
    },
    createdAt: String(raw.createdAt || nowIso),
    approvedAt: raw.approvedAt ? String(raw.approvedAt) : null
  };
}

export function migrateCalendarItemInMemory(
  raw: Record<string, any>,
  fallbackOwnerId: string
): CalendarItem {
  const nowIso = new Date().toISOString();
  const normalizedItemGenre = normalizeContentGenreId(raw.contentGenre);
  const normalizedItemDurationPreset = normalizeVideoDurationPreset(raw.targetDurationPreset);
  const normalizedItemDurationCustomSec =
    normalizedItemDurationPreset === 'custom'
      ? parseCustomDurationSecOrUndefined(raw.targetDurationCustomSec)
      : undefined;
  return {
    id: String(raw.id || ''),
    ownerId: String(raw.ownerId || fallbackOwnerId),
    channelId: String(raw.channelId || ''),
    day: Number(raw.day) || 1,
    topic: String(raw.topic || ''),
    formatId: String(raw.formatId || 'standard'),
    goal: String(raw.goal || 'tiếp cận'),
    pillar: String(raw.pillar || ''),
    ...(normalizedItemGenre && normalizedItemGenre !== 'auto_from_profile'
      ? { contentGenre: normalizedItemGenre }
      : {}),
    ...(normalizedItemDurationPreset
      ? { targetDurationPreset: normalizedItemDurationPreset }
      : {}),
    ...(normalizedItemDurationCustomSec !== undefined
      ? { targetDurationCustomSec: normalizedItemDurationCustomSec }
      : {}),
    origin:
      raw.origin === 'adapter'
        ? 'adapter'
        : raw.origin === 'manual'
          ? 'manual'
          : 'planner',
    status: (['idea', 'in_progress', 'ready', 'published'].includes(raw.status)
      ? raw.status
      : 'idea') as CalendarItem['status'],
    ...(raw.basedOn && typeof raw.basedOn === 'object' ? { basedOn: raw.basedOn } : {}),
    ...(raw.platformIdAtCreation
      ? { platformIdAtCreation: String(raw.platformIdAtCreation) }
      : {}),
    schemaVersion: typeof raw.schemaVersion === 'number' ? raw.schemaVersion : SCHEMA_VERSION,
    publishedAt: raw.publishedAt ? String(raw.publishedAt) : null,
    publishedUrl: raw.publishedUrl ? String(raw.publishedUrl) : null,
    createdAt: String(raw.createdAt || nowIso),
    updatedAt: String(raw.updatedAt || raw.createdAt || nowIso)
  };
}

/**
 * Kiểm tra những trường thực sự thay đổi của Channel trước khi ghi (Dirty Check - Mục 3.4).
 * Nếu trả về null nghĩa là KHÔNG có trường dữ liệu nào thay đổi -> bỏ qua lệnh ghi Firestore.
 */
export function computeChangedChannelFields(
  existing: Channel | undefined | null,
  updated: Channel
): Partial<Omit<Channel, 'id' | 'ownerId' | 'createdAt'>> | null {
  const nowIso = updated.updatedAt || new Date().toISOString();
  if (!existing) {
    return {
      name: updated.name,
      platformId: updated.platformId,
      channelType: updated.channelType,
      status: updated.status,
      profile: updated.profile,
      ...(updated.parentChannelId !== undefined
        ? { parentChannelId: updated.parentChannelId }
        : {}),
      schemaVersion: SCHEMA_VERSION,
      updatedAt: nowIso
    };
  }

  const diff: Partial<Omit<Channel, 'id' | 'ownerId' | 'createdAt'>> = {};
  let hasChanged = false;

  if (existing.name !== updated.name) {
    diff.name = updated.name;
    hasChanged = true;
  }
  if (existing.platformId !== updated.platformId) {
    diff.platformId = updated.platformId;
    hasChanged = true;
  }
  if (existing.channelType !== updated.channelType) {
    diff.channelType = updated.channelType;
    hasChanged = true;
  }
  if (existing.status !== updated.status) {
    diff.status = updated.status;
    hasChanged = true;
  }
  if (JSON.stringify(existing.profile) !== JSON.stringify(updated.profile)) {
    diff.profile = updated.profile;
    hasChanged = true;
  }
  if (
    updated.parentChannelId !== undefined &&
    existing.parentChannelId !== updated.parentChannelId
  ) {
    diff.parentChannelId = updated.parentChannelId;
    hasChanged = true;
  }

  if (!hasChanged) {
    return null;
  }

  diff.schemaVersion = SCHEMA_VERSION;
  diff.updatedAt = nowIso;
  return diff;
}

/**
 * Tính thời điểm hết hạn (expireAt) cho bản ghi tạm / log chẩn đoán (Mục 5)
 */
export function computeExpireAtIso(
  days = FIREBASE_BUDGET_CONSTANTS.DIAGNOSTIC_LOG_TTL_DAYS,
  nowMs = Date.now()
): string {
  return new Date(nowMs + days * 86_400_000).toISOString();
}
