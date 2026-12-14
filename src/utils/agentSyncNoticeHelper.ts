import {
  AgentId,
  AgentManualImportMeta,
  AgentOutput,
  Channel,
  MetricEntry,
  UpstreamVersionMap
} from '../types/domain';
import {
  computeOutputBasedOnVersions,
  UPSTREAM_DEPENDENCIES_BY_AGENT
} from '../lib/data/schemas';
import { extractScriptManualEditMeta, ScriptManualEditMeta } from './scriptManualEditor';
import type {
  ItemScriptSyncStatus,
  OutdatedMediaAssetInfo
} from './pipelineConsistencyAuditor';

export const AGENT_SHORT_LABEL_VI: Record<AgentId, string> = {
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

export interface UpstreamChangeReason {
  agentId: AgentId;
  labelVi: string;
  currentVersion: number;
  previousVersion: number | null;
  isManualScriptEdit?: boolean;
  manualScriptSummaryVi?: string;
  isManualJsonImport?: boolean;
  manualImportSummaryVi?: string;
}

export interface AgentUpstreamSyncState {
  needsSync: boolean;
  /** True khi nguyên nhân bao gồm Kịch bản (Bước 4) thay đổi */
  includesScriptChange: boolean;
  /** True khi nguyên nhân là Bước 4 được chỉnh sửa thủ công */
  isManualScriptEdit: boolean;
  /** True khi nguyên nhân ưu tiên đến từ việc người dùng Import JSON thủ công */
  isManualJsonImport?: boolean;
  /** True khi kênh đã đổi sang nền tảng khác sau khi bản này được tạo */
  platformChanged: boolean;
  /** True khi có bản chụp số liệu mới (chỉ dùng cho 8. Analytics) */
  hasNewerMetrics: boolean;
  /** Danh sách chính xác các bước đầu nguồn đã lên phiên bản mới hơn */
  changedUpstreams: UpstreamChangeReason[];
  /** Nhãn nguồn đổi ưu tiên (gần bước hiện tại nhất trong chuỗi phụ thuộc) */
  primarySourceAgentId: AgentId | null;
  /** Tiêu đề cảnh báo ngắn gọn cho banner */
  headlineVi: string;
  /** Mô tả chi tiết nguồn nào thay đổi từ vX -> vY */
  detailVi: string;
  /** Nhãn ngắn cho Step Rail / badge */
  shortBadgeVi: string;
  /** Nhãn nút bấm đồng bộ */
  buttonLabelVi: string;
  /** Ghi chú gợi ý điền sẵn vào khung "Làm lại kèm ghi chú" */
  suggestedSyncNoteVi: string;
}

/**
 * Đọc metadata nguồn gốc Import JSON từ `result.core.manual_import_meta` hoặc tiền tố `[Import JSON]` trong `notes`.
 * Tương thích ngược 100% với toàn bộ bản ghi Firestore cũ (trả `null` nếu không có).
 */
export function extractAgentManualImportMeta(
  output: Partial<Pick<AgentOutput, 'notes' | 'result' | 'createdAt' | 'approvedAt' | 'version'>> | undefined | null
): AgentManualImportMeta | null {
  if (!output) return null;
  const rawCore = output.result?.core;
  if (rawCore && typeof rawCore === 'object' && !Array.isArray(rawCore)) {
    const rawMeta = (rawCore as Record<string, unknown>).manual_import_meta;
    if (rawMeta && typeof rawMeta === 'object' && !Array.isArray(rawMeta)) {
      const m = rawMeta as Record<string, unknown>;
      if (m.importedManualJson === true) {
        return {
          importedManualJson: true,
          importedAt: String(m.importedAt || output.approvedAt || output.createdAt || ''),
          sourceMethod: m.sourceMethod === 'file_upload' ? 'file_upload' : 'paste',
          ...(typeof m.fileName === 'string' && m.fileName.trim() ? { fileName: m.fileName.trim() } : {}),
          previousVersion:
            typeof m.previousVersion === 'number' && Number.isFinite(m.previousVersion)
              ? m.previousVersion
              : null,
          summaryVi: String(m.summaryVi || 'Đã nạp dữ liệu JSON thủ công.')
        };
      }
    }
  }
  if (typeof output.notes === 'string' && output.notes.trim().startsWith('[Import JSON]')) {
    const cleanSummary = output.notes.replace(/^\[Import JSON\]\s*/i, '').trim();
    return {
      importedManualJson: true,
      importedAt: String(output.approvedAt || output.createdAt || ''),
      sourceMethod: 'paste',
      previousVersion:
        typeof output.version === 'number' && output.version > 1 ? output.version - 1 : null,
      summaryVi: cleanSummary || 'Đã nạp dữ liệu JSON thủ công.'
    };
  }
  return null;
}

function parseTimestampMs(iso?: string | null): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function getLatestApprovedScopedOutput(
  channelOutputs: AgentOutput[],
  agentId: AgentId,
  itemId: string | null
): AgentOutput | undefined {
  const isChannelLevel =
    agentId === 'research' || agentId === 'strategy' || agentId === 'planner';
  return channelOutputs
    .filter(
      (o) =>
        o.agentId === agentId &&
        o.status === 'approved' &&
        (isChannelLevel ? (o.itemId ?? null) === null : (o.itemId ?? null) === (itemId ?? null))
    )
    .sort((a, b) => b.version - a.version)[0];
}

/**
 * Xác định chính xác nguyên nhân cần đồng bộ cho một AgentOutput bất kỳ (1 → 9).
 * Giải quyết triệt để lỗi:
 * - Không đổ lỗi oan cho Bước 4 (Script) khi Bước 5/6/6a/6b/6c/7 hoặc Strategy thay đổi.
 * - Không bỏ sót cảnh báo khi Bước trước đổi làm bản nháp/đã duyệt trở nên lỗi thời.
 * - Không dùng timestamp đè lên `basedOn` đã chứng minh khớp phiên bản.
 */
export function computeAgentUpstreamSyncState(params: {
  output?: AgentOutput | null;
  channel: Pick<Channel, 'id' | 'platformId'>;
  channelOutputs: AgentOutput[];
  itemId?: string | null;
  /** Chế độ Adapter (MIGRATE chỉ phụ thuộc Research/Strategy; REPURPOSE phụ thuộc thêm Script của bài nguồn) */
  adapterMode?: 'MIGRATE' | 'REPURPOSE';
  /** Danh sách số liệu (chỉ dùng cho 8. Analytics) */
  metricEntries?: MetricEntry[];
}): AgentUpstreamSyncState {
  const {
    output,
    channel,
    channelOutputs,
    itemId = null,
    adapterMode,
    metricEntries = []
  } = params;

  const cleanState: AgentUpstreamSyncState = {
    needsSync: false,
    includesScriptChange: false,
    isManualScriptEdit: false,
    isManualJsonImport: false,
    platformChanged: false,
    hasNewerMetrics: false,
    changedUpstreams: [],
    primarySourceAgentId: null,
    headlineVi: '',
    detailVi: '',
    shortBadgeVi: '',
    buttonLabelVi: '',
    suggestedSyncNoteVi: ''
  };

  if (!output) return cleanState;

  const scopedItemId = itemId ?? output.itemId ?? null;
  const rawUpstreams = UPSTREAM_DEPENDENCIES_BY_AGENT[output.agentId] || [];
  const upstreams =
    output.agentId === 'adapter' && adapterMode === 'MIGRATE'
      ? rawUpstreams.filter((u) => u !== 'script')
      : rawUpstreams;

  const platformChanged = Boolean(
    !output.inherited &&
      output.platformIdAtCreation &&
      channel.platformId &&
      output.platformIdAtCreation !== channel.platformId
  );

  const outputTimeMs = parseTimestampMs(output.approvedAt || output.createdAt);
  const changedUpstreams: UpstreamChangeReason[] = [];

  for (const upAgent of upstreams) {
    // Nếu là bước item-level (4..7) mà không có itemId cụ thể (vd Adapter MIGRATE) thì bỏ qua
    const isUpChannelLevel =
      upAgent === 'research' || upAgent === 'strategy' || upAgent === 'planner';
    if (!isUpChannelLevel && !scopedItemId) continue;

    const latestUp = getLatestApprovedScopedOutput(
      channelOutputs,
      upAgent,
      isUpChannelLevel ? null : scopedItemId
    );
    if (!latestUp) continue;

    const recordedVer =
      output.basedOn && typeof output.basedOn[upAgent] === 'number'
        ? (output.basedOn[upAgent] as number)
        : null;

    let isUpNewer = false;
    if (recordedVer !== null) {
      isUpNewer = latestUp.version > recordedVer;
    } else {
      const upTimeMs = parseTimestampMs(latestUp.approvedAt || latestUp.createdAt);
      if (upTimeMs > 0 && outputTimeMs > 0 && upTimeMs > outputTimeMs) {
        isUpNewer = true;
      }
    }

    if (isUpNewer) {
      let scriptMeta: ScriptManualEditMeta | null = null;
      if (upAgent === 'script') {
        scriptMeta = extractScriptManualEditMeta(latestUp);
      }
      const importMeta = extractAgentManualImportMeta(latestUp);
      changedUpstreams.push({
        agentId: upAgent,
        labelVi: AGENT_SHORT_LABEL_VI[upAgent],
        currentVersion: latestUp.version,
        previousVersion: recordedVer,
        isManualScriptEdit: Boolean(scriptMeta),
        manualScriptSummaryVi: scriptMeta?.summaryVi,
        isManualJsonImport: Boolean(importMeta),
        manualImportSummaryVi: importMeta?.summaryVi
      });
    }
  }

  let hasNewerMetrics = false;
  if (output.agentId === 'analytics' && metricEntries.length > 0 && outputTimeMs > 0) {
    const latestMetricMs = metricEntries.reduce((maxMs, m) => {
      const t = parseTimestampMs(m.createdAt);
      return t > maxMs ? t : maxMs;
    }, 0);
    if (latestMetricMs > outputTimeMs) {
      hasNewerMetrics = true;
    }
  }

  const isExplicitlyStaleWithoutDetail =
    output.status === 'stale' &&
    changedUpstreams.length === 0 &&
    !platformChanged &&
    !hasNewerMetrics;

  const needsSync =
    changedUpstreams.length > 0 ||
    platformChanged ||
    hasNewerMetrics ||
    isExplicitlyStaleWithoutDetail;

  if (!needsSync) return cleanState;

  // Chọn nguồn chính gần bước hiện tại nhất (cuối danh sách UPSTREAM_DEPENDENCIES_BY_AGENT)
  // Ưu tiên nếu Script vừa sửa thủ công khi bước nằm trong tuyến 5 -> 7b / Adapter
  const manualScriptChange = changedUpstreams.find(
    (c) => c.agentId === 'script' && c.isManualScriptEdit
  );
  const primaryChange =
    manualScriptChange ||
    (changedUpstreams.length > 0 ? changedUpstreams[changedUpstreams.length - 1] : null);

  const includesScriptChange = changedUpstreams.some((c) => c.agentId === 'script');
  const isManualScriptEdit = Boolean(manualScriptChange);
  const isManualJsonImport = Boolean(primaryChange?.isManualJsonImport);

  const changedSummaryList = changedUpstreams
    .map((c) =>
      c.previousVersion !== null
        ? `${c.labelVi} (v${c.previousVersion} → v${c.currentVersion})`
        : `${c.labelVi} (v${c.currentVersion})`
    )
    .join(', ');

  let headlineVi = '';
  let detailVi = '';
  let buttonLabelVi = 'Đồng bộ lại bước này';
  let suggestedSyncNoteVi = '';
  const targetLabel = AGENT_SHORT_LABEL_VI[output.agentId];

  if (isManualScriptEdit && manualScriptChange) {
    headlineVi = `Kịch bản đã sửa đổi (v${manualScriptChange.currentVersion}) — Yêu cầu đồng bộ lại`;
    detailVi = `${
      manualScriptChange.manualScriptSummaryVi ||
      `4. Script đã được chỉnh sửa thủ công lên v${manualScriptChange.currentVersion}.`
    } Hãy chạy đồng bộ lại ${targetLabel} để tránh lệch nội dung.`;
    buttonLabelVi = `Đồng bộ lại theo Kịch bản v${manualScriptChange.currentVersion}`;
    suggestedSyncNoteVi = `Đồng bộ lại ${targetLabel} theo 4. Script v${manualScriptChange.currentVersion} vừa chỉnh sửa thủ công (${
      manualScriptChange.manualScriptSummaryVi || 'cập nhật toàn bộ lời thoại & nội dung liên quan'
    }).`;
  } else if (changedUpstreams.length > 0 && primaryChange) {
    headlineVi =
      changedUpstreams.length === 1
        ? primaryChange.isManualJsonImport
          ? `${primaryChange.labelVi} vừa được Import JSON lên v${primaryChange.currentVersion} — Cần đồng bộ lại ${targetLabel}`
          : `${primaryChange.labelVi} đã lên v${primaryChange.currentVersion} — Cần đồng bộ lại ${targetLabel}`
        : `${changedUpstreams.length} bước trước đã cập nhật — Cần đồng bộ lại ${targetLabel}`;
    const platformSuffix = platformChanged
      ? ' Ngoài ra, nền tảng đích của kênh cũng đã thay đổi.'
      : '';
    const metricSuffix = hasNewerMetrics
      ? ' Ngoài ra, kênh đã có thêm bản chụp số liệu mới.'
      : '';
    const importPrefix = primaryChange.isManualJsonImport
      ? `${primaryChange.labelVi} vừa được cập nhật qua Import JSON (${primaryChange.manualImportSummaryVi || `v${primaryChange.currentVersion}`}). `
      : '';
    detailVi = `${importPrefix}Dữ liệu đầu nguồn đã thay đổi: ${changedSummaryList}. Bản ${targetLabel} v${output.version} hiện đang bám dữ liệu cũ.${platformSuffix}${metricSuffix}`;
    buttonLabelVi = `Đồng bộ theo ${primaryChange.labelVi} v${primaryChange.currentVersion}`;
    suggestedSyncNoteVi = primaryChange.isManualJsonImport
      ? `Đồng bộ lại ${targetLabel} bám sát bản Import JSON mới nhất của ${changedSummaryList}, đảm bảo thống nhất 100% nội dung và thông số.`
      : `Đồng bộ lại ${targetLabel} bám sát phiên bản mới nhất của ${changedSummaryList}, đảm bảo thống nhất 100% nội dung và thông số.`;
  } else if (platformChanged) {
    headlineVi = `Nền tảng kênh đã thay đổi — Cần đồng bộ lại ${targetLabel}`;
    detailVi = `Bản ${targetLabel} v${output.version} được tạo cho nền tảng "${output.platformIdAtCreation}" nhưng kênh hiện dùng "${channel.platformId}".`;
    buttonLabelVi = 'Đồng bộ lại theo nền tảng mới';
    suggestedSyncNoteVi = `Cập nhật lại ${targetLabel} phù hợp chuẩn định dạng, tỷ lệ khung hình và chính sách của nền tảng mới (${channel.platformId}).`;
  } else if (hasNewerMetrics) {
    headlineVi = 'Đã có bản chụp số liệu mới — Nên chạy lại 8. Analytics';
    detailVi = `Báo cáo Analytics v${output.version} được tạo trước khi bạn thêm số liệu mới. Hãy chạy lại để cập nhật chẩn đoán và khuyến nghị.`;
    buttonLabelVi = 'Phân tích lại theo số liệu mới';
    suggestedSyncNoteVi =
      'Cập nhật phân tích hiệu suất và đề xuất hành động dựa trên các bản chụp số liệu mới nhất vừa ghi nhận.';
  } else {
    headlineVi = `Bước trước đã cập nhật — Dữ liệu ${targetLabel} có thể đã lỗi thời`;
    detailVi = `Bản ${targetLabel} v${output.version} được đánh dấu cần đồng bộ lại. Bạn nên chạy cập nhật hoặc duyệt lại sau khi kiểm tra.`;
    buttonLabelVi = 'Đồng bộ lại bước này';
    suggestedSyncNoteVi = `Kiểm tra và đồng bộ lại ${targetLabel} khớp hoàn toàn với dữ liệu đã duyệt mới nhất của các bước trước.`;
  }

  return {
    needsSync: true,
    includesScriptChange,
    isManualScriptEdit,
    isManualJsonImport,
    platformChanged,
    hasNewerMetrics,
    changedUpstreams,
    primarySourceAgentId: primaryChange?.agentId || null,
    headlineVi,
    detailVi,
    shortBadgeVi: 'Cần đồng bộ lại',
    buttonLabelVi,
    suggestedSyncNoteVi
  };
}

/**
 * Quyết định danh sách bản ghi bị đánh dấu `stale` khi duyệt 1 phiên bản mới,
 * và làm mới `basedOn` / `platformIdAtCreation` khi người dùng chủ động duyệt lại bản `stale`.
 */
export function resolveApprovalSyncUpdate(params: {
  targetOutput: AgentOutput;
  channelApprovedBefore: AgentOutput[];
  activePlatformId?: string;
}): {
  resolvedBasedOn: UpstreamVersionMap;
  resolvedPlatformIdAtCreation: string;
} {
  const { targetOutput, channelApprovedBefore, activePlatformId } = params;
  const freshBasedOn = computeOutputBasedOnVersions(
    targetOutput.agentId,
    targetOutput.itemId ?? null,
    channelApprovedBefore
  );

  // Khi người dùng chủ động bấm "Duyệt" trên bản đang bị đánh dấu `stale` (tức xác nhận giữ lại
  // bản này với bối cảnh mới nhất thay vì chạy lại), phải làm mới `basedOn` và `platformIdAtCreation`
  // để không bị read-time staleness lập tức lật ngược về `stale`.
  const shouldRefreshMetadata =
    targetOutput.status === 'stale' ||
    !targetOutput.basedOn ||
    Object.keys(targetOutput.basedOn).length === 0;

  return {
    resolvedBasedOn: shouldRefreshMetadata ? freshBasedOn : targetOutput.basedOn!,
    resolvedPlatformIdAtCreation:
      targetOutput.status === 'stale' && activePlatformId
        ? activePlatformId
        : targetOutput.platformIdAtCreation || activePlatformId || 'default'
  };
}

/**
 * Kiểm tra xem 1 output khác có thuộc phạm vi bị ảnh hưởng khi duyệt `targetOutput` hay không.
 * - Duyệt bước cấp kênh (`itemId === null`, ví dụ 1. Research / 2. Strategy / 3. Planner):
 *   ảnh hưởng cả các bước phụ thuộc cấp kênh LẪN các bước cấp mục lịch (`itemId !== null`).
 * - Duyệt bước cấp mục lịch (`itemId !== null`, ví dụ 4. Script → 7. QA):
 *   ảnh hưởng các bước phụ thuộc cùng `itemId` (bao gồm cả Adapter REPURPOSE của mục đó).
 */
export function isOutputInApprovalStaleScope(
  candidate: Pick<AgentOutput, 'channelId' | 'itemId' | 'agentId' | 'status'>,
  targetOutput: Pick<AgentOutput, 'channelId' | 'itemId'>,
  dependentAgents: AgentId[]
): boolean {
  if (candidate.channelId !== targetOutput.channelId) return false;
  if (candidate.status !== 'approved') return false;
  if (!dependentAgents.includes(candidate.agentId)) return false;

  const targetItemId = targetOutput.itemId ?? null;
  const candidateItemId = candidate.itemId ?? null;
  if (targetItemId === null) {
    return true;
  }
  return candidateItemId === targetItemId;
}

export type MediaStudioStepAgentId =
  | 'image_gen'
  | 'video_gen'
  | 'video_edit'
  | 'post_publisher';

export interface MediaStudioSyncBannerState {
  show: boolean;
  mode: 'none' | 'viewing_old_version' | 'step_only' | 'step_and_media' | 'media_only';
  headlineVi: string;
  detailVi: string;
  affectedAssetLabels: string[];
  showResyncAgentButton: boolean;
  resyncButtonLabelVi: string;
  suggestedSyncNoteVi: string;
}

export function formatOutdatedMediaAssetLabelVi(asset: OutdatedMediaAssetInfo): string {
  const slot = String(asset.slotKey || '').trim();
  const lower = slot.toLowerCase();
  if (lower === 'cover_image' || lower === 'cover') return 'Ảnh bìa (Cover)';
  if (lower === 'master_voiceover' || lower === 'voiceover_wav') return 'Giọng thoại chính';
  if (lower === 'background_music' || lower === 'bgm') return 'Nhạc nền';
  if (lower === 'subtitles_srt') return 'Phụ đề .SRT';
  if (lower === 'assembly_manifest') return 'Bảng dựng Timeline';
  if (lower.includes('final')) return 'Video dựng cuối';
  const sceneMatch = /^scene[_-]?(\d+)(?:[_-]?([a-z0-9]+))?$/i.exec(slot);
  if (sceneMatch) {
    const suffix = sceneMatch[2] ? ` (${sceneMatch[2].toUpperCase()})` : '';
    return `Cảnh ${sceneMatch[1]}${suffix}`;
  }
  return asset.fileName || slot || 'Tệp media';
}

export function getRelevantOutdatedMediaAssetsForStep(
  activeAgentId: MediaStudioStepAgentId,
  outdatedMediaAssets: OutdatedMediaAssetInfo[]
): OutdatedMediaAssetInfo[] {
  if (!outdatedMediaAssets || outdatedMediaAssets.length === 0) return [];
  if (activeAgentId === 'image_gen') {
    return outdatedMediaAssets.filter((a) => a.kind === 'image');
  }
  if (activeAgentId === 'video_gen') {
    return outdatedMediaAssets.filter(
      (a) => a.kind === 'voice' || a.kind === 'music' || a.kind === 'video'
    );
  }
  if (activeAgentId === 'video_edit') {
    return outdatedMediaAssets.filter((a) => a.kind === 'edit');
  }
  if (activeAgentId === 'post_publisher') {
    return outdatedMediaAssets;
  }
  return [];
}

function summarizeAssetLabelsVi(labels: string[]): string {
  const unique = Array.from(new Set(labels.filter(Boolean)));
  if (unique.length === 0) return '';
  if (unique.length <= 3) return unique.join(', ');
  return `${unique.slice(0, 3).join(', ')} và ${unique.length - 3} tệp khác`;
}

/**
 * Quyết định chính xác có hiển thị cảnh báo đồng bộ trong Xưởng Media (6a/6b/6c/7b) hay không,
 * tách bạch hoàn toàn 4 trạng thái để tránh báo sai, báo trùng hoặc bắt chạy lại agent không cần thiết:
 * 1. Đang xem bản cũ trong khi bản mới nhất của bước đã khớp Kịch bản mới (`viewing_old_version`).
 * 2. Bản bước hiện tại lỗi thời và CHƯA có tệp media cũ (`step_only` — không vu oan cho ảnh/CleanFrame chưa tạo).
 * 3. Cả bản bước hiện tại LẪN tệp media đều lỗi thời (`step_and_media`).
 * 4. Bản bước hiện tại ĐÃ KHỚP Kịch bản mới, chỉ còn tệp media tạo trước đó (`media_only` — không hiện nút chạy lại agent!).
 */
export function resolveMediaStudioSyncBannerState(params: {
  activeAgentId: MediaStudioStepAgentId;
  activeOutput: AgentOutput | null;
  allItemOutputs: AgentOutput[];
  scriptSyncStatus: ItemScriptSyncStatus;
  suppressStepResyncBanner?: boolean;
}): MediaStudioSyncBannerState {
  const {
    activeAgentId,
    activeOutput,
    allItemOutputs,
    scriptSyncStatus,
    suppressStepResyncBanner = false
  } = params;

  const hidden: MediaStudioSyncBannerState = {
    show: false,
    mode: 'none',
    headlineVi: '',
    detailVi: '',
    affectedAssetLabels: [],
    showResyncAgentButton: false,
    resyncButtonLabelVi: 'Đồng bộ lại bước này',
    suggestedSyncNoteVi: scriptSyncStatus.suggestedSyncNoteVi || ''
  };

  if (suppressStepResyncBanner) {
    return hidden;
  }

  const latestScriptVer = scriptSyncStatus.latestScriptVersion;
  if (latestScriptVer <= 0) {
    return hidden;
  }

  const stepLabel = AGENT_SHORT_LABEL_VI[activeAgentId];
  const latestVersionForStep = allItemOutputs
    .filter((o) => o.agentId === activeAgentId)
    .sort((a, b) => b.version - a.version)[0];

  const isLatestStepOutdated = scriptSyncStatus.outdatedSteps.includes(activeAgentId);
  const relevantOutdatedAssets = getRelevantOutdatedMediaAssetsForStep(
    activeAgentId,
    scriptSyncStatus.outdatedMediaAssets || []
  );
  const affectedAssetLabels = relevantOutdatedAssets.map(formatOutdatedMediaAssetLabelVi);
  const assetListText = summarizeAssetLabelsVi(affectedAssetLabels);

  // Trường hợp người dùng chủ động mở xem lại phiên bản lịch sử cũ (vd v1) trong khi bản mới nhất (vd v2) ĐÃ đồng bộ với Kịch bản mới
  const isViewingOlderHistoryVersion = Boolean(
    activeOutput &&
      latestVersionForStep &&
      activeOutput.version < latestVersionForStep.version &&
      !isLatestStepOutdated &&
      typeof activeOutput.basedOn?.script === 'number' &&
      activeOutput.basedOn.script < latestScriptVer
  );

  if (isViewingOlderHistoryVersion && activeOutput && latestVersionForStep) {
    const mediaExtra =
      relevantOutdatedAssets.length > 0
        ? ` Ngoài ra còn ${relevantOutdatedAssets.length} tệp media cũ (${assetListText}) cần tạo lại.`
        : '';
    return {
      show: true,
      mode: 'viewing_old_version',
      headlineVi: `Đang xem bản cũ v${activeOutput.version} — Bản ${stepLabel} v${latestVersionForStep.version} đã khớp Kịch bản v${latestScriptVer}`,
      detailVi: `Bản v${activeOutput.version} bám Kịch bản v${activeOutput.basedOn?.script}. Hãy chuyển sang phiên bản mới nhất v${latestVersionForStep.version} (không cần chạy lại ${stepLabel}).${mediaExtra}`,
      affectedAssetLabels,
      showResyncAgentButton: false,
      resyncButtonLabelVi: '',
      suggestedSyncNoteVi: scriptSyncStatus.suggestedSyncNoteVi
    };
  }

  if (!isLatestStepOutdated && relevantOutdatedAssets.length === 0) {
    return hidden;
  }

  const isManualEdit = Boolean(scriptSyncStatus.scriptEditMeta);
  const editPrefix = scriptSyncStatus.scriptEditMeta?.summaryVi
    ? `${scriptSyncStatus.scriptEditMeta.summaryVi} `
    : '';

  // Trường hợp CHỈ bản step (6a/6b/6c/7b) lỗi thời, chưa có tệp media cũ nào trong Xưởng Media
  if (isLatestStepOutdated && relevantOutdatedAssets.length === 0) {
    const headlineVi = isManualEdit
      ? `Kịch bản vừa chỉnh sửa lên v${latestScriptVer} — Cần đồng bộ lại ${stepLabel}`
      : `Kịch bản đã cập nhật lên v${latestScriptVer} — Cần đồng bộ lại ${stepLabel}`;

    const stepOnlyDetailByAgent: Record<MediaStudioStepAgentId, string> = {
      image_gen:
        'Bản 6a hiện đang bám Kịch bản cũ. Hãy chạy lại 6a để cập nhật danh sách cảnh quay, mã nhân vật (CHAR_XX) và chữ ảnh bìa trước khi tạo ảnh trong Xưởng Media.',
      video_gen:
        'Bản 6b hiện đang bám Kịch bản cũ. Hãy chạy lại 6b để cập nhật lời thoại Phonic TTS, nhạc nền và kịch bản clip trước khi tạo âm thanh/video.',
      video_edit:
        'Bản 6c hiện đang bám Kịch bản cũ. Hãy chạy lại 6c để cập nhật bảng cắt dựng, phụ đề .SRT và khung giờ timeline trước khi xuất bản dựng cuối.',
      post_publisher:
        'Bản 7b hiện đang bám Kịch bản cũ. Hãy chạy đồng bộ lại 7b để cập nhật nội dung bài đăng, hook và CTA trước khi đăng tải.'
    };

    return {
      show: true,
      mode: 'step_only',
      headlineVi,
      detailVi: `${editPrefix}${stepOnlyDetailByAgent[activeAgentId]}`,
      affectedAssetLabels: [],
      showResyncAgentButton: true,
      resyncButtonLabelVi: 'Đồng bộ lại bước này',
      suggestedSyncNoteVi: scriptSyncStatus.suggestedSyncNoteVi
    };
  }

  // Trường hợp CẢ bản step LẪN tệp media đã tạo trước đó đều cũ hơn Kịch bản mới
  if (isLatestStepOutdated && relevantOutdatedAssets.length > 0) {
    const count = relevantOutdatedAssets.length;
    const headlineVi = isManualEdit
      ? `Kịch bản vừa chỉnh sửa lên v${latestScriptVer} — Cần đồng bộ lại ${stepLabel} & ${count} tệp Media`
      : `Kịch bản đã cập nhật lên v${latestScriptVer} — Cần đồng bộ lại ${stepLabel} & ${count} tệp Media`;

    const bothDetailByAgent: Record<MediaStudioStepAgentId, string> = {
      image_gen: `Cảnh quay, mã nhân vật (CHAR_XX) hoặc chữ ảnh bìa có thể đã lệch so với Kịch bản v${latestScriptVer}. Hãy chạy lại 6a và tạo lại ${count} khung ảnh cũ (${assetListText}).`,
      video_gen: `Lời thoại Phonic TTS, nhạc nền hoặc clip cảnh có thể đang bám Kịch bản cũ. Hãy chạy lại 6b và tạo lại ${count} tệp âm thanh/video cũ (${assetListText}).`,
      video_edit: `Bảng cắt dựng, phụ đề .SRT và timeline 6c có thể đã lệch nhịp Kịch bản v${latestScriptVer}. Hãy chạy lại 6c và xuất lại ${count} tệp dựng cũ (${assetListText}).`,
      post_publisher: `Nội dung bài đăng 7b và ${count} tệp Media (${assetListText}) đều được tạo trước Kịch bản v${latestScriptVer}. Hãy đồng bộ lại 7b và cập nhật lại media bị ảnh hưởng trước khi đăng.`
    };

    return {
      show: true,
      mode: 'step_and_media',
      headlineVi,
      detailVi: `${editPrefix}${bothDetailByAgent[activeAgentId]}`,
      affectedAssetLabels,
      showResyncAgentButton: true,
      resyncButtonLabelVi: 'Đồng bộ lại bước này',
      suggestedSyncNoteVi: scriptSyncStatus.suggestedSyncNoteVi
    };
  }

  // Trường hợp Bản step ĐÃ KHỚP Kịch bản mới — CHỈ còn tệp media cũ tạo trước khi Kịch bản cập nhật
  const count = relevantOutdatedAssets.length;
  const mediaOnlyHeadlineByAgent: Record<MediaStudioStepAgentId, string> = {
    image_gen: `${stepLabel} đã khớp Kịch bản v${latestScriptVer} — Còn ${count} ảnh cũ cần tạo lại`,
    video_gen: `${stepLabel} đã khớp Kịch bản v${latestScriptVer} — Còn ${count} tệp âm thanh/video cũ cần tạo lại`,
    video_edit: `${stepLabel} đã khớp Kịch bản v${latestScriptVer} — Còn ${count} tệp dựng/phụ đề cũ cần xuất lại`,
    post_publisher: `${stepLabel} đã khớp Kịch bản v${latestScriptVer} — Còn ${count} tệp Media (6a–6c) tạo từ Kịch bản cũ`
  };

  const mediaOnlyDetailByAgent: Record<MediaStudioStepAgentId, string> = {
    image_gen: `Bước 6a đã đồng bộ theo Kịch bản v${latestScriptVer} (không cần chạy lại agent 6a). Chỉ cần tạo lại ${count} khung ảnh tạo trước đó: ${assetListText}.`,
    video_gen: `Bước 6b đã đồng bộ theo Kịch bản v${latestScriptVer} (không cần chạy lại agent 6b). Chỉ cần tạo lại ${count} tệp âm thanh/video tạo trước đó: ${assetListText}.`,
    video_edit: `Bước 6c đã đồng bộ theo Kịch bản v${latestScriptVer} (không cần chạy lại agent 6c). Chỉ cần xuất lại ${count} tệp dựng/phụ đề tạo trước đó: ${assetListText}.`,
    post_publisher: `Nội dung bài đăng 7b đã đồng bộ theo Kịch bản v${latestScriptVer} (không cần chạy lại 7b), nhưng còn ${count} tệp Media từ các bước trước (${assetListText}) chưa được tạo lại.`
  };

  return {
    show: true,
    mode: 'media_only',
    headlineVi: mediaOnlyHeadlineByAgent[activeAgentId],
    detailVi: `${editPrefix}${mediaOnlyDetailByAgent[activeAgentId]}`,
    affectedAssetLabels,
    showResyncAgentButton: false,
    resyncButtonLabelVi: '',
    suggestedSyncNoteVi: scriptSyncStatus.suggestedSyncNoteVi
  };
}

