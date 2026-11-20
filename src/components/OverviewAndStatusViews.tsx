import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wrench,
  Zap
} from 'lucide-react';
import {
  DIAGNOSTIC_LOGS_COLLECTION,
  FirestoreDailyMetricsSnapshot,
  FirestoreDataAuditReport,
  FirestoreDiagnosticLogEntry,
  auditFirestoreData,
  clearFirestoreDiagnosticLogs,
  getFirebaseOptimizationFlags,
  getFirestoreDiagnosticLogs,
  getFirestoreMetricsSnapshot,
  loadPersistedDiagnosticLogs,
  resetFirestoreSessionMetrics,
  setFirebaseBaselineMode,
  setFirebaseOptimizationFlags,
  simulateFirestoreBudgetUsageForTest,
  subscribeFirebaseOptimizationFlags,
  subscribeFirestoreDiagnosticLogs,
  subscribeFirestoreMetrics
} from '../firebase';
import { FirebaseOptimizationFlags } from '../config/firebase.config';
import {
  DEFAULT_AGENTS_CONFIG,
  getDisplayModelLabel,
  getEffectiveAgentConfig
} from '../config/agents.config';
import { MODEL_FLASH, MODEL_PRO } from '../config/models.config';
import {
  APP_VERSION,
  AgentConfigOverride,
  AgentId,
  AgentOutput,
  CalendarItem,
  Channel,
  MetricEntry,
  PlatformProfile,
  SCHEMA_VERSION,
  SystemStatusResponse
} from '../types/domain';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import {
  buildChannelSearchOptions,
  computeGeminiDailyQuotaSummary,
  computeNextRecommendedStep,
  computeSevenDayDailyRunStats,
  formatDateTimeVN,
  getLatestOutputForAgent,
  mergeSevenDayAgentStatsWithOutputs
} from '../utils/contextBuilder';
import { AsyncAutocomplete } from './AsyncAutocomplete';
import { ThreeAgentsVerificationRunner } from './ThreeAgentsVerificationRunner';
import {
  DiagnosticLogsView,
  LogsDiagnosticLast20Viewer,
  evaluateSuspiciousLogEntry,
  formatDiagnosticEntryForClipboard
} from './DiagnosticLogsView';

export {
  DiagnosticLogsView,
  LogsDiagnosticLast20Viewer,
  evaluateSuspiciousLogEntry,
  formatDiagnosticEntryForClipboard
};

export function OverviewView({
  channel,
  platformProfile,
  outputs,
  items,
  metrics,
  onNavigateTab
}: {
  channel?: Channel;
  platformProfile?: PlatformProfile;
  outputs: AgentOutput[];
  items: CalendarItem[];
  metrics: MetricEntry[];
  onNavigateTab: (tab: string) => void;
}) {
  const allChannelOutputs = channel
    ? outputs.filter((o) => o.channelId === channel.id)
    : [];
  const channelOutputs = allChannelOutputs.filter((o) => o.itemId === null);
  const channelItems = channel ? items.filter((i) => i.channelId === channel.id) : [];
  const channelMetrics = channel ? metrics.filter((m) => m.channelId === channel.id) : [];

  const nextStep = computeNextRecommendedStep({
    channel,
    outputs: channelOutputs,
    items: channelItems,
    metrics: channelMetrics
  });

  const researchOut = getLatestOutputForAgent(channelOutputs, 'research', null);
  const strategyOut = getLatestOutputForAgent(channelOutputs, 'strategy', null);
  const plannerOut = getLatestOutputForAgent(channelOutputs, 'planner', null);

  const recentChannelOutputs = useMemo(() => {
    return [...allChannelOutputs]
      .sort((a, b) => {
        const ta = Date.parse(a.approvedAt || a.createdAt || '') || 0;
        const tb = Date.parse(b.approvedAt || b.createdAt || '') || 0;
        return tb - ta;
      })
      .slice(0, 5);
  }, [allChannelOutputs]);

  const approvedOutputsCount = allChannelOutputs.filter((o) => o.status === 'approved').length;
  const awaitingOutputsCount = allChannelOutputs.filter(
    (o) => o.status === 'awaiting_approval'
  ).length;

  return (
    <div className="space-y-6">
      {/* Bước tiếp theo đề xuất (Tính theo luật, không gọi Gemini - Mục 7) */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-medium text-blue-700">
            Bước tiếp theo đề xuất (Tính tự động theo luật trạng thái)
          </div>
          <h2 className="text-lg font-semibold text-slate-900">{nextStep.title}</h2>
          <p className="text-sm text-slate-600">{nextStep.description}</p>
        </div>
        <button
          type="button"
          onClick={() => onNavigateTab(nextStep.targetTab)}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <span>Thực hiện ngay</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </section>

      {/* Tiến độ Pipeline của kênh */}
      {channel && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Tiến độ Pipeline Kênh: {channel.name}
              </h3>
              <p className="text-xs text-slate-500">
                Nền tảng: {platformProfile?.name || channel.platformId} · Loại kênh: {channel.channelType}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('pipeline')}
              className="text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap shrink-0"
            >
              Mở Pipeline chi tiết →
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <button
              type="button"
              onClick={() => onNavigateTab('pipeline')}
              className="text-left p-4 bg-slate-50 hover:bg-slate-100/80 border border-slate-200 rounded-lg space-y-1 transition-colors"
            >
              <div className="text-xs text-slate-500">Bước 1 · Research Agent</div>
              <div className="text-sm font-semibold text-slate-900 tabular-nums">
                {researchOut
                  ? `${researchOut.status === 'approved' ? 'Đã duyệt' : 'Chờ duyệt'} (v${researchOut.version})`
                  : 'Chưa chạy'}
              </div>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('pipeline')}
              className="text-left p-4 bg-slate-50 hover:bg-slate-100/80 border border-slate-200 rounded-lg space-y-1 transition-colors"
            >
              <div className="text-xs text-slate-500">Bước 2 · Strategy Agent</div>
              <div className="text-sm font-semibold text-slate-900 tabular-nums">
                {strategyOut
                  ? `${
                      strategyOut.status === 'approved'
                        ? 'Đã duyệt'
                        : strategyOut.status === 'stale'
                        ? 'Có thể lỗi thời'
                        : 'Chờ duyệt'
                    } (v${strategyOut.version})`
                  : 'Chưa chạy'}
              </div>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('pipeline')}
              className="text-left p-4 bg-slate-50 hover:bg-slate-100/80 border border-slate-200 rounded-lg space-y-1 transition-colors"
            >
              <div className="text-xs text-slate-500">Bước 3 · Planner Agent</div>
              <div className="text-sm font-semibold text-slate-900 tabular-nums">
                {plannerOut
                  ? `${
                      plannerOut.status === 'approved'
                        ? 'Đã duyệt'
                        : plannerOut.status === 'stale'
                        ? 'Có thể lỗi thời'
                        : 'Chờ duyệt'
                    } (v${plannerOut.version})`
                  : 'Chưa chạy'}
              </div>
            </button>
          </div>

          {/* Số mục lịch theo trạng thái */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
            <button
              type="button"
              onClick={() => onNavigateTab('calendar')}
              className="text-left p-3.5 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors"
            >
              <div className="text-xl font-bold text-slate-900 tabular-nums">
                {channelItems.filter((i) => i.status === 'idea').length}
              </div>
              <div className="text-xs text-slate-500">Mục lịch: Ý tưởng (Idea)</div>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('calendar')}
              className="text-left p-3.5 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors"
            >
              <div className="text-xl font-bold text-slate-900 tabular-nums">
                {channelItems.filter((i) => i.status === 'in_progress').length}
              </div>
              <div className="text-xs text-slate-500">Đang sản xuất</div>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('calendar')}
              className="text-left p-3.5 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors"
            >
              <div className="text-xl font-bold text-slate-900 tabular-nums">
                {channelItems.filter((i) => i.status === 'ready').length}
              </div>
              <div className="text-xs text-slate-500">Sẵn sàng đăng</div>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('calendar')}
              className="text-left p-3.5 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors"
            >
              <div className="text-xl font-bold text-slate-900 tabular-nums">
                {channelItems.filter((i) => i.status === 'published').length}
              </div>
              <div className="text-xs text-slate-500">Đã đăng</div>
            </button>
          </div>
        </section>
      )}

      {/* Bảng hoạt động & Bản ghi Agent gần đây của kênh */}
      {channel && (
        <section
          data-testid="overview-recent-outputs-section"
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Hoạt động & Bản ghi Agent Gần đây ({allChannelOutputs.length} bản ghi)
              </h3>
              <p className="text-xs text-slate-500">
                Đã duyệt: <strong className="tabular-nums">{approvedOutputsCount}</strong> · Chờ duyệt:{' '}
                <strong className="tabular-nums">{awaitingOutputsCount}</strong> · Số kỳ Analytics:{' '}
                <strong className="tabular-nums">{channelMetrics.length}</strong>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigateTab('status')}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
              >
                Xem hạn mức & Tình trạng
              </button>
            </div>
          </div>

          {recentChannelOutputs.length === 0 ? (
            <div
              data-testid="overview-empty-outputs-state"
              className="p-4 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-3"
            >
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-slate-800">
                  Chưa có bản ghi kết quả Agent nào cho kênh này
                </div>
                <p className="text-xs text-slate-500">
                  Khi bạn chạy và duyệt các bước Research, Strategy, Planner hoặc Sản xuất nội dung, lịch sử phiên bản và trạng thái duyệt sẽ hiển thị tại đây.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('pipeline')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
              >
                <span>Chạy Agent đầu tiên</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <>
              {/* Thẻ dọc trên Mobile (< 768px) */}
              <div data-testid="overview-recent-outputs-mobile-cards" className="md:hidden space-y-2.5">
                {recentChannelOutputs.map((out) => {
                  const matchedItem = out.itemId
                    ? channelItems.find((i) => i.id === out.itemId)
                    : null;
                  const agentCfg = DEFAULT_AGENTS_CONFIG[out.agentId];
                  const statusLabel =
                    out.status === 'approved'
                      ? 'Đã duyệt'
                      : out.status === 'stale'
                      ? 'Có thể lỗi thời'
                      : 'Chờ duyệt';
                  const statusColor =
                    out.status === 'approved'
                      ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                      : out.status === 'stale'
                      ? 'text-amber-800 bg-amber-50 border-amber-200'
                      : 'text-blue-800 bg-blue-50 border-blue-200';
                  return (
                    <div
                      key={`card_${out.id}`}
                      className="border border-slate-200 rounded-xl p-3.5 bg-white space-y-2 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="font-semibold text-slate-900">
                          {agentCfg?.name || out.agentId}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="font-mono font-semibold text-slate-700 px-1.5 py-0.5 bg-slate-100 rounded tabular-nums">
                            v{out.version}
                          </span>
                          <span
                            className={`inline-block px-2 py-0.5 text-[11px] font-medium rounded border whitespace-nowrap ${statusColor}`}
                          >
                            {statusLabel}
                          </span>
                        </div>
                      </div>
                      <div className="text-slate-600 [overflow-wrap:anywhere]">
                        <span className="text-slate-400">Phạm vi: </span>
                        {matchedItem
                          ? `Ngày ${matchedItem.day}: ${matchedItem.topic}`
                          : 'Cấp Kênh (Pipeline)'}
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                        <span className="font-mono text-[11px] tabular-nums text-slate-500">
                          {formatDateTimeVN(out.approvedAt || out.createdAt)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onNavigateTab(out.itemId ? 'calendar' : 'pipeline')
                          }
                          className="min-h-[44px] px-3.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <span>Mở xem →</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Bảng chuẩn trên Tablet & Desktop (>= 768px) */}
              <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full min-w-[680px] text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap sticky-col-th">Agent</th>
                      <th className="py-2.5 px-3 font-semibold min-w-[200px]">Phạm vi</th>
                      <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Phiên bản</th>
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Trạng thái</th>
                      <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Cập nhật lúc</th>
                      <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {recentChannelOutputs.map((out) => {
                      const matchedItem = out.itemId
                        ? channelItems.find((i) => i.id === out.itemId)
                        : null;
                      const agentCfg = DEFAULT_AGENTS_CONFIG[out.agentId];
                      const statusLabel =
                        out.status === 'approved'
                          ? 'Đã duyệt'
                          : out.status === 'stale'
                          ? 'Có thể lỗi thời'
                          : 'Chờ duyệt';
                      const statusColor =
                        out.status === 'approved'
                          ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                          : out.status === 'stale'
                          ? 'text-amber-800 bg-amber-50 border-amber-200'
                          : 'text-blue-800 bg-blue-50 border-blue-200';
                      return (
                        <tr key={out.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap sticky-col-td">
                            {agentCfg?.name || out.agentId}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 min-w-[200px] max-w-xs truncate">
                            {matchedItem
                              ? `Ngày ${matchedItem.day}: ${matchedItem.topic}`
                              : 'Cấp Kênh (Pipeline)'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                            v{out.version}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`inline-block px-2 py-0.5 text-[11px] font-medium rounded border whitespace-nowrap ${statusColor}`}
                            >
                              {statusLabel}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {formatDateTimeVN(out.approvedAt || out.createdAt)}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() =>
                                onNavigateTab(out.itemId ? 'calendar' : 'pipeline')
                              }
                              className="text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap"
                            >
                              Mở →
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}

export function AgentSettingsView({
  agentConfigs,
  economyMode = false,
  onToggleEconomyMode,
  onSaveAgentConfig,
  onResetAgentConfig,
  statusData = null,
  outputs = [],
  onNavigateTab
}: {
  agentConfigs: AgentConfigOverride[];
  economyMode?: boolean;
  onToggleEconomyMode?: (enabled: boolean) => Promise<void>;
  onSaveAgentConfig: (cfg: Omit<AgentConfigOverride, 'ownerId' | 'updatedAt'>) => Promise<void>;
  onResetAgentConfig: (agentId: AgentId) => Promise<void>;
  statusData?: SystemStatusResponse | null;
  outputs?: AgentOutput[];
  onNavigateTab?: (tab: string) => void;
}) {
  const allIds = Object.keys(DEFAULT_AGENTS_CONFIG) as AgentId[];
  const [selectedAgentId, setSelectedAgentId] = useState<AgentId>('research');
  const override = agentConfigs.find((a) => a.id === selectedAgentId);
  const effective = getEffectiveAgentConfig(selectedAgentId, override, { economyMode });

  const quotaSummary = useMemo(
    () =>
      computeGeminiDailyQuotaSummary({
        statusData,
        fallbackOutputs: outputs,
        economyMode
      }),
    [statusData, outputs, economyMode]
  );

  const [sysInstruction, setSysInstruction] = useState(effective.systemInstruction);
  const [modelChoice, setModelChoice] = useState<'MODEL_PRO' | 'MODEL_FLASH'>(effective.modelKey);
  const [temperature, setTemperature] = useState<number>(effective.temperature);
  const [searchEnabled, setSearchEnabled] = useState<boolean>(effective.search);
  const [thinkingLevel, setThinkingLevel] = useState<'minimal' | 'low' | 'medium' | 'high'>(
    effective.thinkingLevel
  );
  const [savedNotice, setSavedNotice] = useState('');

  React.useEffect(() => {
    const ov = agentConfigs.find((a) => a.id === selectedAgentId);
    const eff = getEffectiveAgentConfig(selectedAgentId, ov, { economyMode });
    setSysInstruction(eff.systemInstruction);
    setModelChoice(eff.modelKey);
    setTemperature(eff.temperature);
    setSearchEnabled(eff.search);
    setThinkingLevel(eff.thinkingLevel);
  }, [selectedAgentId, agentConfigs, economyMode]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveAgentConfig({
      id: selectedAgentId,
      systemInstruction: sysInstruction,
      model: modelChoice,
      temperature: Math.max(0, Math.min(1, Number(temperature) || 0)),
      search: searchEnabled,
      thinkingLevel
    });
    setSavedNotice('Đã lưu cấu hình Agent');
    setTimeout(() => setSavedNotice(''), 2000);
  };

  const handleReset = async () => {
    await onResetAgentConfig(selectedAgentId);
    setSavedNotice('Đã khôi phục cấu hình mặc định');
    setTimeout(() => setSavedNotice(''), 2000);
  };

  return (
    <div className="space-y-4">
      {/* Thẻ chỉ báo trực quan Hạn mức API Gemini hằng ngày (DAILY_RUN_LIMIT) */}
      <div
        data-testid="settings-gemini-quota-card"
        data-quota-level={quotaSummary.level}
        className={`p-4 rounded-xl border space-y-3 transition-colors ${
          quotaSummary.level === 'critical'
            ? 'bg-rose-50/90 border-rose-300 text-rose-950'
            : quotaSummary.level === 'warning'
              ? 'bg-amber-50/90 border-amber-300 text-amber-950'
              : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Activity
                className={`w-4 h-4 shrink-0 ${
                  quotaSummary.level === 'critical'
                    ? 'text-rose-600'
                    : quotaSummary.level === 'warning'
                      ? 'text-amber-600'
                      : 'text-emerald-600'
                }`}
              />
              <h3 className="text-xs font-bold uppercase tracking-wider">
                Hạn mức gọi API Gemini hôm nay (DAILY_RUN_LIMIT)
              </h3>
              <span
                data-testid="settings-gemini-quota-badge"
                className={`px-2 py-0.5 text-[11px] font-semibold rounded-md border ${
                  quotaSummary.level === 'critical'
                    ? 'bg-rose-100 text-rose-900 border-rose-300'
                    : quotaSummary.level === 'warning'
                      ? 'bg-amber-100 text-amber-900 border-amber-300'
                      : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                }`}
              >
                {quotaSummary.labelVi} ({quotaSummary.usagePct}%)
              </span>
            </div>
            <p
              data-testid="settings-gemini-quota-recommendation"
              className={`text-xs ${
                quotaSummary.level === 'critical'
                  ? 'text-rose-900 font-medium'
                  : quotaSummary.level === 'warning'
                    ? 'text-amber-900'
                    : 'text-slate-600'
              }`}
            >
              {quotaSummary.recommendationVi}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onToggleEconomyMode && !economyMode && quotaSummary.level !== 'healthy' && (
              <button
                type="button"
                data-testid="settings-quota-enable-economy-btn"
                onClick={() => void onToggleEconomyMode(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-lg transition-colors"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>Bật ngay Chế độ tiết kiệm</span>
              </button>
            )}
            {onNavigateTab && (
              <button
                type="button"
                data-testid="settings-quota-open-status-btn"
                onClick={() => onNavigateTab('status')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors"
              >
                <span>Xem biểu đồ 7 ngày</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Thanh tiến độ trực quan */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-mono tabular-nums">
            <span data-testid="settings-gemini-quota-used-text" className="font-semibold">
              Đã gọi hôm nay: {quotaSummary.usedToday} / {quotaSummary.dailyRunLimit} lượt
            </span>
            <span data-testid="settings-gemini-quota-remaining-text" className="font-semibold">
              Còn lại: {quotaSummary.remainingToday} lượt ({100 - Math.min(100, quotaSummary.usagePct)}%)
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Mức sử dụng hạn mức API Gemini hôm nay"
            aria-valuemin={0}
            aria-valuemax={quotaSummary.dailyRunLimit}
            aria-valuenow={quotaSummary.usedToday}
            className="w-full h-2.5 bg-slate-200/80 rounded-full overflow-hidden border border-slate-300/60"
          >
            <div
              data-testid="settings-gemini-quota-progress-fill"
              style={{ width: `${quotaSummary.barWidthPct}%` }}
              className={`h-full transition-all duration-300 ${
                quotaSummary.level === 'critical'
                  ? 'bg-rose-600'
                  : quotaSummary.level === 'warning'
                    ? 'bg-amber-500'
                    : 'bg-emerald-600'
              }`}
            />
          </div>
        </div>

        {/* Hàng chỉ số chi tiết */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
          <div className="p-2.5 rounded-lg bg-white/80 border border-slate-200/80">
            <div className="text-[11px] text-slate-500">Đã dùng hôm nay</div>
            <div
              data-testid="settings-quota-stat-used"
              className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5"
            >
              {quotaSummary.usedToday} / {quotaSummary.dailyRunLimit}
            </div>
          </div>
          <div className="p-2.5 rounded-lg bg-white/80 border border-slate-200/80">
            <div className="text-[11px] text-slate-500">Lượt gọi còn lại</div>
            <div
              data-testid="settings-quota-stat-remaining"
              className={`text-sm font-bold font-mono tabular-nums mt-0.5 ${
                quotaSummary.level === 'critical'
                  ? 'text-rose-700'
                  : quotaSummary.level === 'warning'
                    ? 'text-amber-700'
                    : 'text-emerald-700'
              }`}
            >
              {quotaSummary.remainingToday} lượt
            </div>
          </div>
          <div className="p-2.5 rounded-lg bg-white/80 border border-slate-200/80">
            <div className="text-[11px] text-slate-500">Tiết kiệm nhờ Cache hôm nay</div>
            <div
              data-testid="settings-quota-stat-reused"
              className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5"
            >
              {quotaSummary.reusedToday} lượt
            </div>
          </div>
          <div className="p-2.5 rounded-lg bg-white/80 border border-slate-200/80">
            <div className="text-[11px] text-slate-500">Tổng 7 ngày gần nhất</div>
            <div
              data-testid="settings-quota-stat-7d"
              className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5"
            >
              {quotaSummary.sevenDayTotalRuns} lượt gọi
            </div>
          </div>
        </div>
      </div>

      {/* Thanh công tắc Chế độ tiết kiệm toàn cục (Mục 4: mặc định TẮT) */}
      <div
        data-testid="economy-mode-bar"
        className={`p-4 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
          economyMode
            ? 'bg-amber-50 border-amber-300 text-amber-950'
            : 'bg-white border-slate-200 text-slate-800'
        }`}
      >
        <div className="space-y-0.5">
          <div className="text-xs font-semibold flex items-center gap-2">
            <Zap className={`w-4 h-4 ${economyMode ? 'text-amber-700' : 'text-slate-500'}`} />
            <span>Chế độ tiết kiệm toàn cục (Economy Mode — Mặc định TẮT)</span>
          </div>
          {economyMode ? (
            <p className="text-xs font-semibold text-amber-900" data-testid="economy-mode-warning">
              Chế độ tiết kiệm đang BẬT: có thể giảm chất lượng (Dùng MODEL_FLASH cho mọi agent trừ Strategy & QA, mức suy nghĩ thấp, chỉ bật Search cho Research).
            </p>
          ) : (
            <p className="text-xs text-slate-500">
              Khi bật: ghi đè lúc chạy sang MODEL_FLASH (trừ Strategy và QA), hạ mức suy nghĩ xuống Thấp và chỉ giữ Search cho Research.
            </p>
          )}
        </div>
        {onToggleEconomyMode && (
          <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer shrink-0">
            <input
              type="checkbox"
              data-testid="toggle-economy-mode"
              checked={economyMode}
              onChange={(e) => void onToggleEconomyMode(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300"
            />
            <span>{economyMode ? 'Đang BẬT Chế độ tiết kiệm' : 'Bật Chế độ tiết kiệm'}</span>
          </label>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {allIds.map((id) => {
            const ov = agentConfigs.find((a) => a.id === id);
            const eff = getEffectiveAgentConfig(id, ov, { economyMode });
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSelectedAgentId(id)}
                className={`w-full text-left p-3.5 flex items-center justify-between gap-2 transition-colors ${
                  selectedAgentId === id ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 truncate">{eff.name}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {eff.modelKey} · Suy nghĩ: {eff.thinkingLevel.toUpperCase()} · Search{' '}
                    {eff.search ? 'BẬT' : 'TẮT'}
                  </div>
                </div>
                <span
                  className={`text-[11px] font-medium shrink-0 ${
                    eff.isModified ? 'text-blue-700' : 'text-slate-400'
                  }`}
                >
                  {eff.isModified ? 'Đã sửa' : 'Mặc định'}
                </span>
              </button>
            );
          })}
        </div>

        <form
          onSubmit={handleSave}
          className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">{effective.name}</h2>
              <p className="text-xs text-slate-500">
                Trạng thái: <strong>{effective.isModified ? 'Đã sửa' : 'Mặc định'}</strong> · Giới hạn đầu ra:{' '}
                <code>{effective.maxOutputTokens}</code> tokens
              </p>
            </div>
            <div className="flex items-center gap-2">
              {savedNotice && <span className="text-xs text-emerald-700 font-medium">{savedNotice}</span>}
              {effective.isModified && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Khôi phục mặc định</span>
                </button>
              )}
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Lưu cài đặt</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
            <div className="min-w-0">
              <label htmlFor="agent-model-select" className="block text-xs font-medium text-slate-700 mb-1">
                Mô hình (models.config)
              </label>
              <select
                id="agent-model-select"
                value={modelChoice}
                onChange={(e) =>
                  setModelChoice(e.target.value === 'MODEL_FLASH' ? 'MODEL_FLASH' : 'MODEL_PRO')
                }
                className="w-full min-h-[42px] sm:min-h-[36px] min-w-0 max-w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 truncate"
              >
                <option value="MODEL_PRO">{getDisplayModelLabel('MODEL_PRO')}</option>
                <option value="MODEL_FLASH">{getDisplayModelLabel('MODEL_FLASH')}</option>
              </select>
            </div>

            <div className="min-w-0">
              <label htmlFor="agent-thinking-select" className="block text-xs font-medium text-slate-700 mb-1">
                Mức suy nghĩ (Thinking)
              </label>
              <select
                id="agent-thinking-select"
                value={thinkingLevel}
                onChange={(e) =>
                  setThinkingLevel(e.target.value as 'minimal' | 'low' | 'medium' | 'high')
                }
                className="w-full min-h-[42px] sm:min-h-[36px] min-w-0 max-w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 truncate"
              >
                <option value="minimal">Thấp nhất (Minimal)</option>
                <option value="low">Thấp (Low)</option>
                <option value="medium">Vừa (Medium)</option>
                <option value="high">Cao (High)</option>
              </select>
            </div>

            <div className="min-w-0">
              <label htmlFor="agent-temp-input" className="block text-xs font-medium text-slate-700 mb-1">
                Nhiệt độ (0.0 – 1.0)
              </label>
              <input
                id="agent-temp-input"
                type="number"
                min={0}
                max={1}
                step={0.1}
                value={temperature}
                onChange={(e) => setTemperature(Number(e.target.value))}
                className="w-full min-h-[42px] sm:min-h-[36px] min-w-0 max-w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div className="min-w-0 flex items-center min-h-[36px]">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={searchEnabled}
                  onChange={(e) => setSearchEnabled(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 shrink-0"
                />
                <span>Bật Google Search</span>
              </label>
            </div>
          </div>

          <div>
            <label htmlFor="agent-sys-instruction" className="block text-xs font-medium text-slate-700 mb-1">
              System Instruction (Chỉ dẫn hệ thống):
            </label>
            <textarea
              id="agent-sys-instruction"
              rows={12}
              value={sysInstruction}
              onChange={(e) => setSysInstruction(e.target.value)}
              className="w-full p-3 text-xs bg-slate-50 border border-slate-300 rounded-lg leading-relaxed font-mono"
            />
          </div>
        </form>
      </div>
    </div>
  );
}

export function SystemStatusView({
  statusData,
  firestoreStatus,
  activeChannel,
  channels = [],
  outputs = [],
  onRepairChannelOwnership,
  onRefreshStatus,
  onPingGemini,
  onUpdateTestConfig
}: {
  statusData: SystemStatusResponse | null;
  firestoreStatus: { ok: boolean; message: string };
  activeChannel?: Channel;
  channels?: Channel[];
  outputs?: AgentOutput[];
  onRepairChannelOwnership?: (channelId: string) => Promise<void>;
  onRefreshStatus: () => Promise<void>;
  onPingGemini: () => Promise<{ ok: boolean; latencyMs?: number; error?: string }>;
  onUpdateTestConfig: (cfg: {
    dailyRunLimit?: number;
    dailyTokenLimit?: number;
    dailyTokenLimitEnabled?: boolean;
    simulateInvalidJson?: 'off' | 'once' | 'always';
    simulateTruncatedOutput?: 'off' | 'once' | 'always';
    baselineMode?: boolean;
    economyMode?: boolean;
    optimizationFlags?: Record<string, boolean>;
    resetUsage?: boolean;
    resetCircuitBreaker?: boolean;
  }) => Promise<void>;
}) {
  const [pingState, setPingState] = useState<{
    loading: boolean;
    message: string;
    ok?: boolean;
  }>({ loading: false, message: '' });

  const [copiedUsageTable, setCopiedUsageTable] = useState(false);
  const [copiedFirestoreTable, setCopiedFirestoreTable] = useState(false);

  const [firestoreMetrics, setFirestoreMetrics] = useState<FirestoreDailyMetricsSnapshot>(() =>
    getFirestoreMetricsSnapshot()
  );
  const [firebaseFlags, setFirebaseFlags] = useState<FirebaseOptimizationFlags>(() =>
    getFirebaseOptimizationFlags()
  );

  const [diagnosticLogs, setDiagnosticLogs] = useState<FirestoreDiagnosticLogEntry[]>(() =>
    getFirestoreDiagnosticLogs()
  );
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [copiedLogId, setCopiedLogId] = useState<string | null>(null);
  const [filterStatus, setFilterStatus] = useState<'all' | 'error' | 'success' | 'pending'>('all');

  const [auditChannelId, setAuditChannelId] = useState<string>(
    activeChannel?.id || channels[0]?.id || 'ch_initial_1'
  );
  const [auditReport, setAuditReport] = useState<FirestoreDataAuditReport | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [showRawAuditJson, setShowRawAuditJson] = useState(false);
  const [repairLoading, setRepairLoading] = useState(false);
  const [repairNotice, setRepairNotice] = useState('');

  const channelFallbackOptions = useMemo(() => {
    if (channels.length === 0) {
      return [
        {
          value: 'ch_initial_1',
          label: 'ch_initial_1 (Mặc định)',
          sublabel: 'Kênh khởi tạo mặc định',
          badge: 'Mặc định'
        }
      ];
    }
    return buildChannelSearchOptions(channels);
  }, [channels]);

  useEffect(() => {
    if (activeChannel?.id && !channels.some((c) => c.id === auditChannelId)) {
      setAuditChannelId(activeChannel.id);
    }
  }, [activeChannel, channels, auditChannelId]);

  // Mục 5: Bỏ tự động gọi auditFirestoreData trong useEffect khi mở tab / lưu dữ liệu; chỉ chạy khi người dùng bấm nút Kiểm toán
  const handleRunOwnershipAudit = async (targetId?: string) => {
    const channelIdToAudit = targetId || auditChannelId || activeChannel?.id || 'ch_initial_1';
    setAuditLoading(true);
    try {
      const report = await auditFirestoreData({
        channelId: channelIdToAudit,
        inMemoryChannels: channels,
        inMemoryOutputs: outputs
      });
      setAuditReport(report);
    } finally {
      setAuditLoading(false);
    }
  };

  const handleRepairOwnership = async () => {
    if (!onRepairChannelOwnership) return;
    setRepairLoading(true);
    setRepairNotice('');
    try {
      await onRepairChannelOwnership(auditChannelId);
      await handleRunOwnershipAudit(auditChannelId);
      setRepairNotice('Đã chuẩn hóa & đồng bộ ownerId cho Kênh và toàn bộ Output thành công.');
      setTimeout(() => setRepairNotice(''), 4000);
    } catch (err) {
      setRepairNotice(
        `Lỗi khi đồng bộ: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setRepairLoading(false);
    }
  };

  useEffect(() => {
    const unsubscribeLogs = subscribeFirestoreDiagnosticLogs((logs) => {
      setDiagnosticLogs(Array.isArray(logs) ? logs : getFirestoreDiagnosticLogs());
    });
    const unsubscribeMetrics = subscribeFirestoreMetrics((snap) => {
      setFirestoreMetrics(snap);
    });
    const unsubscribeFlags = subscribeFirebaseOptimizationFlags((flags) => {
      setFirebaseFlags(flags);
    });
    return () => {
      unsubscribeLogs();
      unsubscribeMetrics();
      unsubscribeFlags();
    };
  }, []);

  const safeDiagnosticLogs = Array.isArray(diagnosticLogs) ? diagnosticLogs : [];
  const filteredLogs = safeDiagnosticLogs.filter((entry) =>
    filterStatus === 'all' ? true : entry.status === filterStatus
  );

  const handleCopyLogEntry = async (entry: FirestoreDiagnosticLogEntry) => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(entry, null, 2));
      setCopiedLogId(entry.id);
      setTimeout(() => setCopiedLogId(null), 2000);
    } catch {
      // Fallback if clipboard fails
    }
  };

  const sevenDayStats = useMemo(
    () =>
      mergeSevenDayAgentStatsWithOutputs({
        serverStats: statusData?.sevenDayAgentStats,
        fallbackOutputs: outputs
      }),
    [statusData?.sevenDayAgentStats, outputs]
  );

  const handleCopySevenDayStats = async () => {
    const stats = sevenDayStats;
    const header =
      '| Agent | Lượt chạy | Tái sử dụng | Token vào TB | Token ra TB | Thinking TB | Tỷ lệ Cache | Trễ Trung vị (ms) | Trễ p95 (ms) | Tỷ lệ lỗi | Thử lại | Truy vấn Search | Ước tính chi phí |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|';
    const rows = stats.map(
      (s) =>
        `| ${s.agentId} | ${s.runs} | ${s.reusedCount} | ${s.avgPromptTokens} | ${s.avgOutputTokens} | ${s.avgThoughtsTokens} | ${s.cacheHitLabel} | ${s.medianLatencyMs} | ${s.p95LatencyMs} | ${s.errorRatePct}% | ${s.totalRetries} | ${s.totalSearchQueries} | ${s.estimatedCostLabel} |`
    );
    const md = [header, ...rows].join('\n');
    try {
      await navigator.clipboard.writeText(md);
      setCopiedUsageTable(true);
      setTimeout(() => setCopiedUsageTable(false), 2000);
    } catch {
      // ignore
    }
  };

  const handleCopyFirestoreTable = async () => {
    const header =
      '| Thao tác / Màn hình | Đọc (Reads) | Ghi (Writes) | Xóa (Deletes) | Cập nhật Realtime | Cache Hits |\n|---|---|---|---|---|---|';
    const rows = firestoreMetrics.byOperation.map(
      (op) =>
        `| ${op.label} (${op.screen}) | ${op.reads} | ${op.writes} | ${op.deletes} | ${op.realtimeUpdates} | ${op.cacheHits} |`
    );
    const summaryRow = `| **TỔNG PHIÊN HIỆN TẠI** | **${firestoreMetrics.sessionReads}** | **${firestoreMetrics.sessionWrites}** | **${firestoreMetrics.sessionDeletes}** | **${firestoreMetrics.sessionRealtimeUpdates}** | **${firestoreMetrics.sessionCacheHits}** |`;
    const md = [header, ...rows, summaryRow].join('\n');
    try {
      await navigator.clipboard.writeText(md);
      setCopiedFirestoreTable(true);
      setTimeout(() => setCopiedFirestoreTable(false), 2000);
    } catch {
      // ignore
    }
  };

  const handlePing = async () => {
    setPingState({ loading: true, message: 'Đang kiểm tra kết nối Gemini...' });
    const res = await onPingGemini();
    if (res.ok) {
      setPingState({
        loading: false,
        ok: true,
        message: `Kết nối Gemini thành công (${res.latencyMs}ms)`
      });
    } else {
      setPingState({
        loading: false,
        ok: false,
        message: res.error || 'Lỗi kết nối Gemini'
      });
    }
  };

  const optFlags = statusData?.optimizationFlags || {};
  const dailyRunLimitValue = statusData?.dailyRunLimit || 30;

  const sevenDayDailyRuns = useMemo(() => {
    return computeSevenDayDailyRunStats({
      serverDailyRuns: statusData?.sevenDayDailyRuns,
      todayUserRunsOverride: statusData?.userDailyRuns,
      dailyRunLimit: dailyRunLimitValue,
      fallbackOutputs: outputs
    });
  }, [
    statusData?.sevenDayDailyRuns,
    statusData?.dailyRunLimit,
    statusData?.userDailyRuns,
    dailyRunLimitValue,
    outputs
  ]);

  const todayRunBar =
    sevenDayDailyRuns.find((d) => d.isToday) ||
    sevenDayDailyRuns[sevenDayDailyRuns.length - 1];
  const totalSevenDayRuns = sevenDayDailyRuns.reduce((sum, d) => sum + d.runs, 0);
  const effectiveUserDailyRuns = Math.max(
    statusData?.userDailyRuns || 0,
    todayRunBar?.userRuns ?? todayRunBar?.runs ?? 0
  );

  return (
    <div className="space-y-6">
      {/* Cảnh báo Chế độ tiết kiệm hoặc Cảnh báo 80% DAILY_TOKEN_LIMIT */}
      {statusData?.economyMode && (
        <div
          data-testid="status-economy-warning"
          className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs font-semibold text-amber-950 flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
          <span>Chế độ tiết kiệm đang BẬT: có thể giảm chất lượng</span>
        </div>
      )}

      {statusData?.dailyTokenWarning80Pct && (
        <div
          data-testid="daily-token-warning-banner"
          className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs font-semibold text-amber-950 flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
          <span>
            Cảnh báo giới hạn Token ngày: Bạn đã sử dụng{' '}
            {(statusData.userDailyTokens || 0).toLocaleString('vi-VN')} /{' '}
            {(statusData.dailyTokenLimit || 500000).toLocaleString('vi-VN')} token (≥ 80% hạn mức ngày). Hệ thống sẽ chặn khi đạt 100%.
          </span>
        </div>
      )}

      {/* Thông tin cấu hình & Trạng thái hệ thống (Mục 13 & Mục 1) */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
              <Activity className="w-5 h-5 text-slate-700" />
              <span>Tình trạng Hệ thống & Giới hạn Chi phí</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Phiên bản ứng dụng: <code>{statusData?.appVersion || APP_VERSION}</code> · Phiên bản cấu trúc dữ liệu (schemaVersion):{' '}
              <code>{statusData?.schemaVersion || SCHEMA_VERSION}</code>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="top-audit-ownership-btn"
              onClick={() => handleRunOwnershipAudit(auditChannelId)}
              disabled={auditLoading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>
                {auditLoading ? 'Đang kiểm toán...' : 'Kiểm toán Quyền sở hữu (Audit Ownership)'}
              </span>
            </button>
            <button
              type="button"
              onClick={handlePing}
              disabled={pingState.loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>
                {pingState.loading ? 'Đang kiểm tra...' : 'Kiểm tra kết nối Gemini'}
              </span>
            </button>
            <button
              type="button"
              onClick={onRefreshStatus}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              Làm mới
            </button>
          </div>
        </div>

        {pingState.message && (
          <div
            className={`p-3 rounded-lg border text-xs font-medium flex items-center gap-2 ${
              pingState.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{pingState.message}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
            <div className="text-xs text-slate-500">Model từ models.config</div>
            <div className="text-xs font-mono font-semibold text-slate-900">
              PRO: {statusData?.modelPro || MODEL_PRO}
            </div>
            <div className="text-xs font-mono font-semibold text-slate-900">
              FLASH: {statusData?.modelFlash || MODEL_FLASH}
            </div>
          </div>

          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
            <div className="text-xs text-slate-500">Số lượt chạy hôm nay (Của tôi)</div>
            <div
              data-testid="user-daily-runs"
              className="text-xl font-bold text-slate-900 tabular-nums"
            >
              {`${effectiveUserDailyRuns} / ${dailyRunLimitValue}`}
            </div>
            <div className="text-[11px] text-slate-500">
              Giới hạn phút: {statusData?.rateLimitPerMinute || 6} lượt/phút
            </div>
          </div>

          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
            <div className="text-xs text-slate-500">Token trong ngày (DAILY_TOKEN_LIMIT)</div>
            <div
              data-testid="user-daily-tokens"
              className="text-base font-bold text-slate-900 tabular-nums"
            >
              {(statusData?.userDailyTokens || 0).toLocaleString('vi-VN')} /{' '}
              {(statusData?.dailyTokenLimit || 500000).toLocaleString('vi-VN')}
            </div>
            <div className="text-[11px] text-slate-500">
              Trạng thái:{' '}
              <strong>
                {statusData?.dailyTokenLimitEnabled ? 'Đang BẬT (Chặn ở 100%)' : 'Mặc định TẮT'}
              </strong>
            </div>
          </div>

          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
            <div className="text-xs text-slate-500">Hàng đợi & Cầu chì (Mục 6)</div>
            <div className="text-xs font-semibold text-slate-900 tabular-nums">
              Đang chạy: {statusData?.activeConcurrentCalls || 0} / {statusData?.maxConcurrentCalls || 3} · Đang chờ: {statusData?.queuedCalls || 0}
            </div>
            <div className="text-[11px] text-slate-500">
              Cầu chì:{' '}
              {statusData?.circuitBreakerOpenUntil
                ? `Tạm ngưng đến ${formatDateTimeVN(statusData.circuitBreakerOpenUntil)}`
                : 'Hoạt động bình thường'}
            </div>
          </div>

          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
            <div className="text-xs text-slate-500">Trạng thái Firestore</div>
            <div className="text-xs font-semibold text-slate-900">{firestoreStatus.message}</div>
            <div className="text-[11px] text-slate-500">
              Timeout Agent: {(statusData?.agentTimeoutMs || 90000) / 1000}s
            </div>
          </div>
        </div>

        {/* Biểu đồ cột Recharts theo dõi số lượt gọi Gemini API thực tế trong 7 ngày gần nhất so với hạn mức DAILY_RUN_LIMIT */}
        <div
          data-testid="seven-day-daily-runs-chart-card"
          className="p-4 bg-slate-50/80 border border-slate-200 rounded-xl space-y-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900 flex items-center gap-1.5">
                <Activity className="w-4 h-4 text-blue-600 shrink-0" />
                <span>
                  Lượt gọi Gemini API Thực tế 7 Ngày Gần nhất (Theo dõi Hạn mức DAILY_RUN_LIMIT)
                </span>
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Biểu đồ cột thống kê số lượt gọi Gemini API thực tế mỗi ngày (không tính lượt tái sử dụng cache) so với ngưỡng <code>DAILY_RUN_LIMIT</code> ({dailyRunLimitValue} lượt/ngày).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span
                data-testid="daily-run-chart-today-badge"
                className={`px-2.5 py-1 rounded-md font-semibold border tabular-nums ${
                  (todayRunBar?.runs || 0) >= dailyRunLimitValue
                    ? 'bg-rose-50 text-rose-800 border-rose-200'
                    : (todayRunBar?.usagePct || 0) >= 80
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-blue-50 text-blue-800 border-blue-200'
                }`}
              >
                Hôm nay: {todayRunBar?.runs ?? 0} / {dailyRunLimitValue} lượt (
                {todayRunBar?.usagePct ?? 0}%)
              </span>
              <span
                data-testid="daily-run-chart-total-7d-badge"
                className="px-2.5 py-1 rounded-md font-medium bg-white text-slate-700 border border-slate-200 tabular-nums"
              >
                Tổng 7 ngày: <strong>{totalSevenDayRuns}</strong> lượt
              </span>
              <span className="px-2.5 py-1 rounded-md font-medium bg-white text-emerald-800 border border-emerald-200 tabular-nums">
                Còn lại hôm nay: <strong>{todayRunBar?.remainingRuns ?? dailyRunLimitValue}</strong> lượt
              </span>
            </div>
          </div>

          <div
            data-testid="seven-day-daily-runs-recharts-container"
            className="w-full h-44 bg-white border border-slate-200/80 rounded-lg p-2"
          >
            <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={140}>
              <BarChart
                data={sevenDayDailyRuns}
                margin={{ top: 14, right: 16, left: -14, bottom: 2 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="shortLabel"
                  tick={{ fontSize: 11, fill: '#475569' }}
                  stroke="#cbd5e1"
                />
                <YAxis
                  domain={[
                    0,
                    (dataMax: number) =>
                      Math.max(dailyRunLimitValue + 2, Number(dataMax) || 0, 5)
                  ]}
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: '#475569' }}
                  stroke="#cbd5e1"
                />
                <Tooltip
                  formatter={(value: unknown) => {
                    const runsVal = Number(value) || 0;
                    const pct = Math.round((runsVal / Math.max(1, dailyRunLimitValue)) * 100);
                    return [
                      `${runsVal} / ${dailyRunLimitValue} lượt (${pct}% DAILY_RUN_LIMIT)`,
                      'Lượt gọi Gemini API thực tế'
                    ];
                  }}
                  labelFormatter={(label: unknown, payload: readonly any[]) => {
                    const pt = payload?.[0]?.payload;
                    if (!pt) return String(label || '');
                    return `Ngày ${pt.dateId}${pt.isToday ? ' (Hôm nay)' : ''} · Còn lại: ${pt.remainingRuns} lượt`;
                  }}
                  contentStyle={{
                    fontSize: '12px',
                    borderRadius: '8px',
                    borderColor: '#cbd5e1'
                  }}
                />
                <ReferenceLine
                  y={dailyRunLimitValue}
                  stroke="#dc2626"
                  strokeDasharray="4 4"
                  label={{
                    value: `DAILY_RUN_LIMIT (${dailyRunLimitValue})`,
                    position: 'insideTopRight',
                    fill: '#dc2626',
                    fontSize: 10,
                    fontWeight: 600
                  }}
                />
                <Bar
                  dataKey="runs"
                  name="Lượt gọi Gemini API thực tế"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={38}
                >
                  {sevenDayDailyRuns.map((entry) => {
                    const fillColor =
                      entry.runs >= entry.dailyRunLimit
                        ? '#e11d48'
                        : entry.usagePct >= 80
                          ? '#d97706'
                          : entry.isToday
                            ? '#2563eb'
                            : '#10b981';
                    return <Cell key={entry.dateId} fill={fillColor} />;
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-7 gap-1.5">
            {sevenDayDailyRuns.map((d) => (
              <div
                key={d.dateId}
                data-testid={`daily-run-chip-${d.dateId}`}
                className={`px-2 py-1 rounded border text-[11px] flex items-center justify-between gap-1 tabular-nums ${
                  d.isToday
                    ? 'bg-blue-50/80 border-blue-200 text-blue-950 font-semibold'
                    : 'bg-white border-slate-200 text-slate-700'
                }`}
              >
                <span>{d.isToday ? `${d.dayLabel} (Nay)` : d.dayLabel}</span>
                <span className="font-mono font-bold">
                  {d.runs}/{d.dailyRunLimit}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Bảng Đo lường 7 ngày theo Agent (Mục 1 & O11) */}
      <section
        data-testid="seven-day-usage-table-section"
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Bảng Đo lường 7 ngày theo Agent (usage/&#123;yyyy-mm-dd&#125;)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Chỉ ghi số liệu đo lường trên server (tuyệt đối không lưu nội dung prompt, kết quả hay khóa API). Ước tính chi phí luôn tính theo giá KHÔNG cache từ <code>pricing.config</code>.
            </p>
          </div>
          <button
            type="button"
            data-testid="copy-usage-table-btn"
            onClick={() => void handleCopySevenDayStats()}
            className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>{copiedUsageTable ? 'Đã chép bảng Markdown' : 'Sao chép bảng Tình trạng'}</span>
          </button>
        </div>

        <div className="md:hidden flex items-center justify-between text-[11px] text-slate-500">
          <span>↔ Vuốt ngang để xem đủ 11 cột số liệu</span>
          <span className="font-mono text-slate-400">Đã ghim cột Agent</span>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table
            data-testid="seven-day-usage-table"
            className="w-full min-w-[860px] text-left border-collapse text-xs"
          >
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <th className="py-2.5 px-2 font-semibold whitespace-nowrap sticky-col-th">Agent</th>
                <th className="py-2.5 px-2 font-semibold text-right whitespace-nowrap">Số lượt</th>
                <th className="py-2.5 px-2 font-semibold text-right whitespace-nowrap">Token vào TB</th>
                <th className="py-2.5 px-2 font-semibold text-right whitespace-nowrap">Token ra TB</th>
                <th className="py-2.5 px-2 font-semibold text-right whitespace-nowrap">Thinking TB</th>
                <th className="py-2.5 px-2 font-semibold whitespace-nowrap">Tỷ lệ Cache</th>
                <th className="py-2.5 px-2 font-semibold text-right whitespace-nowrap">Trễ TB / p95</th>
                <th className="py-2.5 px-2 font-semibold text-right whitespace-nowrap">Tỷ lệ lỗi</th>
                <th className="py-2.5 px-2 font-semibold text-right whitespace-nowrap">Thử lại</th>
                <th className="py-2.5 px-2 font-semibold text-right whitespace-nowrap">Search</th>
                <th className="py-2.5 px-2 font-semibold whitespace-nowrap">Chi phí ước tính</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sevenDayStats.map((row) => (
                <tr key={row.agentId} data-testid={`usage-row-${row.agentId}`} className="hover:bg-slate-50/70 transition-colors">
                  <td className="py-2 px-2 font-mono font-semibold text-slate-900 whitespace-nowrap sticky-col-td">
                    {row.agentId}
                  </td>
                  <td className="py-2 px-2 text-right tabular-nums text-slate-800 whitespace-nowrap">
                    {row.runs}
                    {row.reusedCount > 0 && (
                      <span className="text-[11px] text-emerald-700 ml-1">
                        (+{row.reusedCount} dùng lại)
                      </span>
                    )}
                  </td>
                  <td className="py-2 px-2 text-right tabular-nums text-slate-800 whitespace-nowrap">
                    {row.avgPromptTokens.toLocaleString('vi-VN')}
                  </td>
                  <td className="py-2 px-2 text-right tabular-nums text-slate-800 whitespace-nowrap">
                    {row.avgOutputTokens.toLocaleString('vi-VN')}
                  </td>
                  <td className="py-2 px-2 text-right tabular-nums text-slate-800 whitespace-nowrap">
                    {row.avgThoughtsTokens.toLocaleString('vi-VN')}
                  </td>
                  <td
                    data-testid={`cache-label-${row.agentId}`}
                    className="py-2 px-2 text-slate-700 whitespace-nowrap"
                  >
                    {row.cacheHitLabel}
                  </td>
                  <td className="py-2 px-2 text-right tabular-nums text-slate-700 whitespace-nowrap">
                    {row.medianLatencyMs}ms / {row.p95LatencyMs}ms
                  </td>
                  <td className="py-2 px-2 text-right tabular-nums text-slate-700 whitespace-nowrap">
                    {row.errorRatePct}%
                  </td>
                  <td className="py-2 px-2 text-right tabular-nums text-slate-700 whitespace-nowrap">
                    {row.totalRetries}
                  </td>
                  <td className="py-2 px-2 text-right tabular-nums text-slate-700 whitespace-nowrap">
                    {row.totalSearchQueries}
                  </td>
                  <td
                    data-testid={`cost-label-${row.agentId}`}
                    className="py-2 px-2 font-medium text-slate-700 whitespace-nowrap"
                  >
                    {row.estimatedCostLabel}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Công tắc tối ưu hóa (optimization.config) */}
      <section
        data-testid="optimization-switches-section"
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Công tắc Tối ưu hóa Gemini API (<code>optimization.config</code>)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Mỗi tối ưu (Mục 2–6) có công tắc độc lập. Có thể chuyển nhanh giữa Chế độ Đo Baseline (tắt tối ưu) và Chế độ Tối ưu (bật mặc định).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="enable-baseline-mode-btn"
              onClick={() =>
                void onUpdateTestConfig({
                  baselineMode: true,
                  dailyRunLimit: 50
                })
              }
              className="px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 rounded-lg"
            >
              Chế độ Đo BASELINE (Tắt Mục 2-6 & Nâng hạn mức 50 lượt)
            </button>
            <button
              type="button"
              data-testid="enable-optimized-mode-btn"
              onClick={() =>
                void onUpdateTestConfig({
                  baselineMode: false,
                  dailyRunLimit: 30
                })
              }
              className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
            >
              Chế độ TỐI ƯU (Bật mặc định Mục 2-6 & Hạn mức 30 lượt)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
          {[
            { key: 'enableContextProjection', label: 'Mục 2: Thu gọn ngữ cảnh (Context Projection)' },
            { key: 'enablePromptPrefixOrdering', label: 'Mục 3: Sắp xếp tiền tố Cache cố định' },
            { key: 'enableCanonicalCompactJson', label: 'Mục 2 & 3: JSON chuẩn hóa thu gọn (Byte-stable)' },
            { key: 'enableModelThinkingRouting', label: 'Mục 4: Ánh xạ tham số Thinking theo model' },
            { key: 'enableMaxTokensRetry', label: 'Mục 4: Tự tăng 1.5x khi bị cắt MAX_TOKENS' },
            { key: 'enableEconomyMode', label: 'Mục 4: Chế độ tiết kiệm (Mặc định TẮT)' },
            { key: 'enableDuplicateLock', label: 'Mục 5: Khóa chống bấm đúp & gọi trùng' },
            { key: 'enableResultReuse', label: 'Mục 5: Tái sử dụng kết quả cùng inputHash' },
            { key: 'enableLocalJsonRepair', label: 'Mục 5: Sửa JSON lỗi cục bộ trước khi gọi lại' },
            { key: 'enableQaSearchDefaultOff', label: 'Mục 5a: Tắt Search mặc định ở bước QA' },
            { key: 'enableSearchCache7d', label: 'Mục 5b: Cache Search 7 ngày (Research/Adapter)' },
            { key: 'enableSearchCapInstruction', label: 'Mục 5c: Giới hạn tối đa 6 truy vấn Search' },
            { key: 'enableSelectiveRetry', label: 'Mục 6: Chỉ retry lỗi tạm thời (429/5xx/Timeout)' },
            { key: 'enableConcurrencyQueue', label: 'Mục 6: Hàng đợi tối đa 3 lệnh gọi đồng thời' },
            { key: 'enableCircuitBreaker', label: 'Mục 6: Cầu chì ngắt 60s khi 5 lệnh lỗi liên tiếp' },
            { key: 'enableDailyTokenLimit', label: 'Mục 1: Giới hạn DAILY_TOKEN_LIMIT (Mặc định TẮT)' }
          ].map((item) => {
            const isChecked = Boolean(optFlags[item.key]);
            return (
              <label
                key={item.key}
                className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer"
              >
                <span className="text-slate-800 font-medium">{item.label}</span>
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={(e) =>
                    void onUpdateTestConfig({
                      optimizationFlags: { [item.key]: e.target.checked }
                    })
                  }
                  className="w-4 h-4 rounded border-slate-300 shrink-0"
                />
              </label>
            );
          })}
        </div>
      </section>

      {/* Mục 2 (Firebase): Đo lường & Ngân sách Firestore (ước tính từ app này) */}
      <section
        data-testid="firestore-metrics-section"
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Database className="w-4 h-4 text-blue-700" />
              <span>Firestore (ước tính từ app này) · Múi giờ Pacific ({firestoreMetrics.pacificDateId})</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Đếm số lần đọc, ghi, xóa và cập nhật realtime từ trình duyệt này (bỏ qua kết quả đọc từ bộ nhớ đệm <code>fromCache = true</code>). Gom theo ngày theo múi giờ <code>America/Los_Angeles</code> (giờ reset hạn mức miễn phí của Firestore).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="copy-firestore-table-btn"
              onClick={() => void handleCopyFirestoreTable()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{copiedFirestoreTable ? 'Đã chép bảng Firestore' : 'Sao chép bảng Firestore'}</span>
            </button>
            <button
              type="button"
              data-testid="reset-firestore-session-btn"
              onClick={() => resetFirestoreSessionMetrics({ resetDaily: false })}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Đặt lại bộ đếm phiên</span>
            </button>
          </div>
        </div>

        {/* Cảnh báo ngân sách 70% / 90% */}
        {firestoreMetrics.isCritical90Pct ? (
          <div
            data-testid="firestore-budget-critical-banner"
            className="p-3.5 rounded-xl bg-red-50 border border-red-300 text-xs font-semibold text-red-950 flex items-center gap-2"
          >
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
            <span>
              Cảnh báo ngân sách Firestore (≥ 90%): Đọc {firestoreMetrics.readUsagePct}% ({firestoreMetrics.dailyReads.toLocaleString('vi-VN')}/{firestoreMetrics.readBudgetLimit.toLocaleString('vi-VN')}) · Ghi {firestoreMetrics.writeUsagePct}% ({firestoreMetrics.dailyWrites.toLocaleString('vi-VN')}/{firestoreMetrics.writeBudgetLimit.toLocaleString('vi-VN')}). Hệ thống đã TẠM DỪNG tự động lưu nháp — chỉ lưu khi bạn bấm nút Lưu thủ công.
            </span>
          </div>
        ) : firestoreMetrics.isWarning70Pct ? (
          <div
            data-testid="firestore-budget-warning-banner"
            className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-xs font-semibold text-amber-950 flex items-center gap-2"
          >
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              Cảnh báo ngân sách Firestore (≥ 70%): Mức sử dụng ước tính trong ngày đạt Đọc {firestoreMetrics.readUsagePct}% · Ghi {firestoreMetrics.writeUsagePct}% so với hạn mức gói miễn phí tham chiếu.
            </span>
          </div>
        ) : null}

        {/* Thẻ số liệu tổng hợp Ngày (Pacific) & Phiên */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
            <div className="text-slate-500">Đọc (Reads) · Phiên / Ngày</div>
            <div
              data-testid="firestore-reads-counter"
              className="text-base font-bold text-slate-900 tabular-nums"
            >
              {firestoreMetrics.sessionReads.toLocaleString('vi-VN')} /{' '}
              {firestoreMetrics.dailyReads.toLocaleString('vi-VN')}
            </div>
            <div className="text-[11px] text-slate-500">
              Ngân sách ngày: {firestoreMetrics.readUsagePct}% ({firestoreMetrics.readBudgetLimit.toLocaleString('vi-VN')})
            </div>
          </div>

          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
            <div className="text-slate-500">Ghi (Writes) · Phiên / Ngày</div>
            <div
              data-testid="firestore-writes-counter"
              className="text-base font-bold text-slate-900 tabular-nums"
            >
              {firestoreMetrics.sessionWrites.toLocaleString('vi-VN')} /{' '}
              {firestoreMetrics.dailyWrites.toLocaleString('vi-VN')}
            </div>
            <div className="text-[11px] text-slate-500">
              Ngân sách ngày: {firestoreMetrics.writeUsagePct}% ({firestoreMetrics.writeBudgetLimit.toLocaleString('vi-VN')})
            </div>
          </div>

          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
            <div className="text-slate-500">Xóa (Deletes) · Phiên / Ngày</div>
            <div
              data-testid="firestore-deletes-counter"
              className="text-base font-bold text-slate-900 tabular-nums"
            >
              {firestoreMetrics.sessionDeletes.toLocaleString('vi-VN')} /{' '}
              {firestoreMetrics.dailyDeletes.toLocaleString('vi-VN')}
            </div>
            <div className="text-[11px] text-slate-500">
              Hạn mức tham chiếu: {firestoreMetrics.deleteBudgetLimit.toLocaleString('vi-VN')}
            </div>
          </div>

          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
            <div className="text-slate-500">Realtime & Bộ nhớ đệm</div>
            <div
              data-testid="firestore-realtime-counter"
              className="text-base font-bold text-slate-900 tabular-nums"
            >
              RT: {firestoreMetrics.sessionRealtimeUpdates} · Cache: {firestoreMetrics.sessionCacheHits}
            </div>
            <div className="text-[11px] text-slate-500">
              Bỏ qua <code>fromCache = true</code> khi tính phí
            </div>
          </div>

          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
            <div className="text-slate-500">Listener đang mở (Tối đa 2)</div>
            <div
              data-testid="firestore-listeners-counter"
              className="text-base font-bold text-slate-900 tabular-nums"
            >
              {firestoreMetrics.activeListenersCount} / 2
            </div>
            <div
              className="text-[11px] text-slate-500 truncate"
              title={firestoreMetrics.activeListenerPaths.join(', ') || 'Không có listener'}
            >
              {firestoreMetrics.activeListenerPaths.length > 0
                ? firestoreMetrics.activeListenerPaths.join(', ')
                : '0 listener đang mở'}
            </div>
          </div>
        </div>

        {/* Bảng thống kê đọc/ghi/realtime theo từng thao tác / màn hình */}
        <div className="md:hidden flex items-center justify-between text-[11px] text-slate-500">
          <span>↔ Vuốt ngang để xem đầy đủ 6 cột số liệu</span>
          <span className="font-mono text-slate-400">Đã ghim cột đầu</span>
        </div>
        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table
            data-testid="firestore-operations-table"
            className="w-full min-w-[640px] text-left border-collapse text-xs"
          >
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <th className="py-2 px-3 font-semibold min-w-[200px] sticky-col-th">Thao tác / Màn hình</th>
                <th className="py-2 px-3 font-semibold text-right whitespace-nowrap">Đọc (Reads)</th>
                <th className="py-2 px-3 font-semibold text-right whitespace-nowrap">Ghi (Writes)</th>
                <th className="py-2 px-3 font-semibold text-right whitespace-nowrap">Xóa (Deletes)</th>
                <th className="py-2 px-3 font-semibold text-right whitespace-nowrap">Cập nhật Realtime</th>
                <th className="py-2 px-3 font-semibold text-right whitespace-nowrap">Cache Hits (0 phí)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {firestoreMetrics.byOperation.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-3 px-3 text-slate-500 text-center">
                    Chưa có thao tác đọc/ghi Firestore nào trong phiên này.
                  </td>
                </tr>
              ) : (
                firestoreMetrics.byOperation.map((op) => (
                  <tr key={op.operationKey} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-2 px-3 font-medium text-slate-900 min-w-[200px] sticky-col-td">
                      <span>{op.label}</span>{' '}
                      <span className="text-[11px] font-mono text-slate-500">({op.screen})</span>
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums text-slate-800 whitespace-nowrap">{op.reads}</td>
                    <td className="py-2 px-3 text-right tabular-nums text-slate-800 whitespace-nowrap">{op.writes}</td>
                    <td className="py-2 px-3 text-right tabular-nums text-slate-800 whitespace-nowrap">{op.deletes}</td>
                    <td className="py-2 px-3 text-right tabular-nums text-slate-700 whitespace-nowrap">
                      {op.realtimeUpdates}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums text-emerald-700 font-medium whitespace-nowrap">
                      {op.cacheHits}
                    </td>
                  </tr>
                ))
              )}
              <tr className="bg-slate-50 font-semibold border-t border-slate-200">
                <td className="py-2 px-3 text-slate-900 whitespace-nowrap sticky-col-th">Tổng cộng phiên hiện tại</td>
                <td className="py-2 px-3 text-right tabular-nums text-slate-900 whitespace-nowrap">
                  {firestoreMetrics.sessionReads}
                </td>
                <td className="py-2 px-3 text-right tabular-nums text-slate-900 whitespace-nowrap">
                  {firestoreMetrics.sessionWrites}
                </td>
                <td className="py-2 px-3 text-right tabular-nums text-slate-900 whitespace-nowrap">
                  {firestoreMetrics.sessionDeletes}
                </td>
                <td className="py-2 px-3 text-right tabular-nums text-slate-900 whitespace-nowrap">
                  {firestoreMetrics.sessionRealtimeUpdates}
                </td>
                <td className="py-2 px-3 text-right tabular-nums text-emerald-700 whitespace-nowrap">
                  {firestoreMetrics.sessionCacheHits}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Công tắc Tối ưu hóa Firebase (firebase.config) & Kiểm thử ngưỡng ngân sách */}
        <div className="pt-2 border-t border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-semibold text-slate-900">
                Công tắc Tối ưu hóa Firebase (<code>firebase.config</code> — Mặc định BẬT)
              </h4>
              <p className="text-[11px] text-slate-500">
                Có thể chuyển giữa Chế độ Đo BASELINE (tắt tối ưu hành vi) và Chế độ TỐI ƯU (bật mặc định) hoặc giả lập ngưỡng 70% / 90% ngân sách ngày.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="firebase-baseline-mode-btn"
                onClick={() => setFirebaseBaselineMode(true)}
                className="px-2.5 py-1.5 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 rounded-lg"
              >
                Chế độ BASELINE Firebase
              </button>
              <button
                type="button"
                data-testid="firebase-optimized-mode-btn"
                onClick={() => setFirebaseBaselineMode(false)}
                className="px-2.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
              >
                Chế độ TỐI ƯU Firebase (Mặc định)
              </button>
              <button
                type="button"
                data-testid="simulate-budget-75pct-btn"
                onClick={() => simulateFirestoreBudgetUsageForTest({ dailyReads: 37500 })}
                className="px-2.5 py-1.5 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-lg"
              >
                Thử ngưỡng 75%
              </button>
              <button
                type="button"
                data-testid="simulate-budget-92pct-btn"
                onClick={() => simulateFirestoreBudgetUsageForTest({ dailyReads: 46000 })}
                className="px-2.5 py-1.5 text-xs font-medium text-red-900 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg"
              >
                Thử ngưỡng 92% (Tạm dừng Auto-save)
              </button>
              <button
                type="button"
                data-testid="reset-daily-budget-btn"
                onClick={() => resetFirestoreSessionMetrics({ resetDaily: true })}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Reset Ngày & Phiên
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
            {[
              {
                key: 'enableSessionCache' as const,
                label: 'Mục 1c: Bộ nhớ đệm phiên (Hồ sơ kênh, Nền tảng, Agent)'
              },
              {
                key: 'enablePersistentLocalCache' as const,
                label: 'Mục 3.7: Persistent Local Cache (IndexedDB đa tab)'
              },
              {
                key: 'enablePipelineStateSummaryDoc' as const,
                label: 'Mục 3.1: Tài liệu tóm tắt channels/{id}/state/pipeline'
              },
              {
                key: 'enableReadTimeStaleness' as const,
                label: 'Mục 3.2: Tính trạng thái lỗi thời (stale) lúc đọc (basedOn)'
              },
              {
                key: 'enableBatchWrites' as const,
                label: 'Mục 3.3: Gộp lệnh ghi bằng writeBatch (Planner, Nhập JSON)'
              },
              {
                key: 'enableFormSaveDebounce' as const,
                label: 'Mục 3.4: Debounce 1.5s & chỉ ghi trường thực sự thay đổi'
              },
              {
                key: 'enableSelectiveListeners' as const,
                label: 'Mục 3.6: Giới hạn tối đa 2 Listener (Kênh & state/pipeline)'
              },
              {
                key: 'enableBudgetWarning' as const,
                label: 'Mục 2: Cảnh báo ngân sách 70% & tạm dừng Auto-save ở 90%'
              },
              {
                key: 'suppressDiagnosticWriteAmplification' as const,
                label: 'Mục 3.3: Tắt ghi log chẩn đoán nhân 3 trên Firestore'
              }
            ].map((item) => {
              const checked = Boolean(firebaseFlags[item.key]);
              return (
                <label
                  key={item.key}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer"
                >
                  <span className="text-slate-800 font-medium">{item.label}</span>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) =>
                      setFirebaseOptimizationFlags({ [item.key]: e.target.checked })
                    }
                    className="w-4 h-4 rounded border-slate-300 shrink-0"
                  />
                </label>
              );
            })}
          </div>
        </div>
      </section>

      {/* Thành phần DiagnosticLogsView hiển thị 20 bản ghi gần nhất từ bộ sưu tập Firestore 'logs_diagnostic' */}
      <DiagnosticLogsView liveLogs={safeDiagnosticLogs} />

      {/* Kiểm toán Cấu trúc Quyền sở hữu Kênh & Output (Channel & Output Ownership Audit) */}
      <section
        data-testid="channel-ownership-audit"
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-blue-700" />
              <span>
                Kiểm toán Cấu trúc Quyền sở hữu Kênh & Output (Đối chiếu ownerId)
              </span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              So sánh <code>ownerId</code> của Kênh cha (Channel) với <code>ownerId</code> của các Output trong subcollection (trên Firestore, Bộ nhớ và LocalStorage) để phát hiện dữ liệu <code>local</code> cũ gây lỗi quyền ghi.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto min-w-0">
            <AsyncAutocomplete
              id="audit-channel-autocomplete"
              ariaLabel="Chọn kênh mẫu để kiểm toán quyền sở hữu"
              entity="channels"
              value={auditChannelId}
              searchPlaceholder="Tìm kênh theo tên, ID, nền tảng..."
              fallbackOptions={channelFallbackOptions}
              dataVersion={channels.length}
              onChange={(val) => setAuditChannelId(val)}
              className="w-full sm:w-72 min-w-0 max-w-full"
            />

            <button
              type="button"
              data-testid="audit-ownership-btn"
              onClick={() => handleRunOwnershipAudit(auditChannelId)}
              disabled={auditLoading}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${auditLoading ? 'animate-spin' : ''}`} />
              <span>
                {auditLoading
                  ? 'Đang kiểm toán...'
                  : 'Kiểm toán Quyền sở hữu (Audit Ownership)'}
              </span>
            </button>

            {auditReport?.authUid && onRepairChannelOwnership && (
              <button
                type="button"
                onClick={handleRepairOwnership}
                disabled={repairLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg"
              >
                <Wrench className="w-3.5 h-3.5" />
                <span>
                  {repairLoading ? 'Đang đồng bộ...' : 'Đồng bộ & Chuẩn hóa ownerId'}
                </span>
              </button>
            )}
          </div>
        </div>

        {repairNotice && (
          <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-xs font-medium text-blue-900">
            {repairNotice}
          </div>
        )}

        {auditReport && (
          <div className="space-y-4">
            {/* Tóm tắt trạng thái khớp ownerId */}
            <div
              className={`p-3.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
                auditReport.hasMismatch
                  ? 'bg-amber-50 border-amber-300 text-amber-950'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-950'
              }`}
            >
              <div className="flex items-center gap-2 font-semibold">
                {auditReport.hasMismatch ? (
                  <>
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>
                      Phát hiện lệch cấu trúc quyền sở hữu hoặc dữ liệu cục bộ (local) chưa đồng bộ ({auditReport.issues.length} cảnh báo)
                    </span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>
                      Cấu trúc ownerId đồng nhất 100%: Kênh cha ({auditReport.channelId}) và {auditReport.totalOutputsAudited} Output đều khớp với người dùng hiện tại.
                    </span>
                  </>
                )}
              </div>
              <span className="text-[11px] opacity-80 tabular-nums">
                Kiểm toán lúc: {formatDateTimeVN(auditReport.timestamp)}
              </span>
            </div>

            {/* Bảng thông tin Kênh cha */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
                <div className="text-slate-500">Người dùng xác thực (Auth User)</div>
                <div className="font-mono font-semibold text-slate-900 break-all">
                  UID: {auditReport.authUid || 'Chưa đăng nhập (Chế độ cục bộ)'}
                </div>
                <div className="text-[11px] text-slate-500">
                  Email: {auditReport.authEmail || 'N/A'}
                </div>
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
                <div className="text-slate-500">
                  Kênh cha: <strong>{auditReport.channelName}</strong> (<code>{auditReport.channelId}</code>)
                </div>
                <div className="font-mono text-[11px] text-slate-800 space-y-0.5">
                  <div>
                    Firestore ownerId:{' '}
                    <strong className={auditReport.channelFirestoreOwnerId === auditReport.authUid ? 'text-emerald-700' : 'text-amber-700'}>
                      {auditReport.channelFirestoreOwnerId ?? '(Chưa có trên Firestore)'}
                    </strong>
                  </div>
                  <div>
                    Memory ownerId: <strong>{auditReport.channelMemoryOwnerId ?? 'null'}</strong>
                  </div>
                  <div>
                    LocalStorage ownerId:{' '}
                    <strong className={auditReport.channelLocalStorageOwnerId === 'local' && auditReport.authUid ? 'text-amber-700' : ''}>
                      {auditReport.channelLocalStorageOwnerId ?? 'null'}
                    </strong>
                  </div>
                </div>
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
                <div className="text-slate-500">Subcollection Outputs của Kênh</div>
                <div className="font-semibold text-slate-900">
                  Tổng số Output kiểm toán: {auditReport.totalOutputsAudited}
                </div>
                <div className="text-[11px] text-slate-600">
                  Lệch ownerId: <strong>{auditReport.mismatchedOutputsCount}</strong> · Dữ liệu local cũ: <strong>{auditReport.staleLocalOutputsCount}</strong>
                </div>
                <div className="text-[11px] font-mono text-slate-500 truncate" title={auditReport.outputsCollectionPath}>
                  Path: {auditReport.outputsCollectionPath}
                </div>
              </div>
            </div>

            {/* Báo cáo Tóm tắt Trực quan các Tài liệu bị Lệch ownerId (Mismatched Documents Highlighted for Correction) */}
            {Array.isArray(auditReport.mismatches) && auditReport.mismatches.length > 0 && (
              <div
                data-testid="ownership-mismatch-summary"
                className="p-4 bg-red-50/70 border-2 border-red-300 rounded-xl space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
                    <h4 className="text-xs font-bold text-red-950">
                      Báo cáo Tài liệu Lệch ownerId Cần Khắc phục ({auditReport.mismatches.length} tài liệu)
                    </h4>
                  </div>
                  {auditReport.authUid && onRepairChannelOwnership && (
                    <button
                      type="button"
                      onClick={handleRepairOwnership}
                      disabled={repairLoading}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-50 rounded-lg"
                    >
                      <Wrench className="w-3.5 h-3.5" />
                      <span>
                        {repairLoading
                          ? 'Đang sửa...'
                          : 'Sửa & Chuẩn hóa Tất cả Tài liệu Lệch'}
                      </span>
                    </button>
                  )}
                </div>

                <div className="md:hidden text-[11px] text-red-800">
                  ↔ Vuốt ngang để đối chiếu đường dẫn &amp; UID
                </div>
                <div className="overflow-x-auto bg-white border border-red-200 rounded-xl">
                  <table className="w-full min-w-[820px] text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-red-100/60 border-b border-red-200 text-red-950">
                        <th className="py-2 px-3 font-semibold whitespace-nowrap sticky left-0 z-10 bg-red-100 shadow-[1px_0_0_0_#fecaca]">Loại / ID</th>
                        <th className="py-2 px-3 font-semibold whitespace-nowrap">Nguồn</th>
                        <th className="py-2 px-3 font-semibold min-w-[260px]">Đường dẫn (Path)</th>
                        <th className="py-2 px-3 font-semibold whitespace-nowrap">ownerId Hiện tại (Lệch)</th>
                        <th className="py-2 px-3 font-semibold whitespace-nowrap">UID Chuẩn (Expected)</th>
                        <th className="py-2 px-3 font-semibold whitespace-nowrap">Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-red-100">
                      {auditReport.mismatches.map((mm, idx) => (
                        <tr key={`${mm.docId}_${mm.source}_${idx}`} className="bg-red-50/40">
                          <td className="py-2 px-3 font-mono font-semibold text-red-950 whitespace-nowrap sticky left-0 z-10 bg-red-50 shadow-[1px_0_0_0_#fee2e2]">
                            <span className="uppercase text-[10px] px-1.5 py-0.5 rounded bg-red-200 text-red-900 mr-1.5">
                              {mm.docType}
                            </span>
                            {mm.docId}
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-700 whitespace-nowrap">{mm.source}</td>
                          <td className="py-2 px-3 font-mono text-[11px] text-slate-800 min-w-[260px] break-all">
                            {mm.path}
                          </td>
                          <td className="py-2 px-3 font-mono font-bold text-red-700 whitespace-nowrap">
                            {mm.actualOwnerId ?? '(chưa tồn tại)'}
                          </td>
                          <td className="py-2 px-3 font-mono font-semibold text-emerald-800 whitespace-nowrap">
                            {mm.expectedUid ?? 'N/A'}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <span className="inline-flex items-center px-2 py-0.5 rounded bg-red-100 border border-red-300 text-red-900 text-[11px] font-semibold">
                              {mm.isLeakedLocalState
                                ? 'Rò rỉ trạng thái local'
                                : 'Lệch ownerId'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Danh sách cảnh báo chi tiết nếu có */}
            {Array.isArray(auditReport.issues) && auditReport.issues.length > 0 && (
              <div className="p-3.5 bg-amber-50/70 border border-amber-200 rounded-lg space-y-1.5">
                <div className="text-xs font-semibold text-amber-900">
                  Chi tiết chẩn đoán cấu trúc quyền sở hữu:
                </div>
                <ul className="list-disc list-inside text-xs text-amber-900 space-y-1 font-mono">
                  {auditReport.issues.map((iss, idx) => (
                    <li key={idx}>{iss}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Bảng đối chiếu từng Output trong subcollection */}
            {auditReport.outputs.length === 0 ? (
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-500">
                Kênh <code>{auditReport.channelId}</code> hiện chưa có Output nào trong subcollection <code>outputs</code>.
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="md:hidden text-[11px] text-slate-500">
                  ↔ Vuốt ngang để đối chiếu quyền sở hữu từng Output
                </div>
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full min-w-[760px] text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-2 px-3 font-medium whitespace-nowrap sticky-col-th">Output ID</th>
                        <th className="py-2 px-3 font-medium whitespace-nowrap">Agent / Ver</th>
                        <th className="py-2 px-3 font-medium whitespace-nowrap">Nguồn lưu trữ</th>
                        <th className="py-2 px-3 font-medium whitespace-nowrap">ownerId (Firestore)</th>
                        <th className="py-2 px-3 font-medium whitespace-nowrap">ownerId (Memory / Local)</th>
                        <th className="py-2 px-3 font-medium whitespace-nowrap">Khớp Kênh cha &amp; Auth</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {auditReport.outputs.map((item) => {
                        const isOk =
                          item.matchesParentOwner &&
                          item.matchesAuthUid &&
                          item.matchesChannelId &&
                          !item.hasStaleLocalOwner;
                        return (
                          <tr key={item.outputId} className={isOk ? 'hover:bg-slate-50/70' : 'bg-amber-50/40'}>
                            <td className="py-2 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap sticky-col-td">
                              {item.outputId}
                            </td>
                            <td className="py-2 px-3 text-slate-700 whitespace-nowrap">
                              <span className="font-mono">{item.agentId}</span> · v{item.version}
                            </td>
                            <td className="py-2 px-3 text-slate-600 font-mono text-[11px] whitespace-nowrap">
                              {item.sources.join(', ')}
                            </td>
                            <td className="py-2 px-3 font-mono text-slate-800 whitespace-nowrap">
                              {item.firestoreOwnerId || '(chưa lưu)'}
                            </td>
                            <td className="py-2 px-3 font-mono text-slate-700 whitespace-nowrap">
                              Mem: {item.memoryOwnerId || '-'} / Loc: {item.localStorageOwnerId || '-'}
                            </td>
                            <td className="py-2 px-3 whitespace-nowrap">
                              {isOk ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold">
                                  Khớp 100%
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 text-[11px] font-semibold">
                                  Cần đồng bộ
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Nút xem đối tượng báo cáo JSON đầy đủ từ auditFirestoreData */}
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowRawAuditJson((prev) => !prev)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline"
              >
                <span>
                  {showRawAuditJson
                    ? 'Ẩn đối tượng báo cáo auditFirestoreData (JSON)'
                    : 'Xem đối tượng báo cáo auditFirestoreData (JSON)'}
                </span>
                {showRawAuditJson ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
              {showRawAuditJson && (
                <pre className="mt-2 p-3 bg-slate-900 text-slate-100 rounded-lg text-[11px] font-mono overflow-x-auto max-h-80 leading-relaxed">
                  {JSON.stringify(auditReport, null, 2)}
                </pre>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Nhật ký Chẩn đoán Ghi Firestore (Firestore Write Diagnostic Logs) */}
      <section
        data-testid="firestore-diagnostic-logs"
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Database className="w-4 h-4 text-blue-700" />
              <span>
                Nhật ký Chẩn đoán Ghi Firestore ({DIAGNOSTIC_LOGS_COLLECTION}) ({filteredLogs.length}/{safeDiagnosticLogs.length})
              </span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Chặn trước mọi thao tác ghi để chụp lại đường dẫn (path), UID người dùng, mã băm (payloadHash) và lưu vào bộ sưu tập ẩn <code>{DIAGNOSTIC_LOGS_COLLECTION}</code> trên Firestore.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadPersistedDiagnosticLogs()}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Tải từ {DIAGNOSTIC_LOGS_COLLECTION}</span>
            </button>
            <select
              aria-label="Lọc trạng thái nhật ký Firestore"
              value={filterStatus}
              onChange={(e) =>
                setFilterStatus(
                  e.target.value as 'all' | 'error' | 'success' | 'pending'
                )
              }
              className="w-full sm:w-auto min-h-[40px] sm:min-h-[34px] min-w-0 max-w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900 truncate"
            >
              <option value="all">Tất cả trạng thái ({safeDiagnosticLogs.length})</option>
              <option value="error">
                Chỉ lỗi ({safeDiagnosticLogs.filter((l) => l.status === 'error').length})
              </option>
              <option value="success">
                Thành công ({safeDiagnosticLogs.filter((l) => l.status === 'success').length})
              </option>
              <option value="pending">
                Đang xử lý ({safeDiagnosticLogs.filter((l) => l.status === 'pending').length})
              </option>
            </select>

            {safeDiagnosticLogs.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  clearFirestoreDiagnosticLogs();
                  setExpandedLogId(null);
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa nhật ký</span>
              </button>
            )}
          </div>
        </div>

        {filteredLogs.length === 0 ? (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-500">
            Chưa có thao tác ghi Firestore nào được ghi nhận trong bộ lọc hiện tại. Khi bạn tạo/cập nhật kênh, chạy Agent, hoặc lưu cấu hình, đường dẫn, mã băm (payloadHash) và bản ghi <code>{DIAGNOSTIC_LOGS_COLLECTION}</code> sẽ hiển thị trực tiếp tại đây.
          </div>
        ) : (
          <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1">
            {filteredLogs.map((log) => {
              const isExpanded = expandedLogId === log.id;
              const statusColor =
                log.status === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : log.status === 'error'
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : 'bg-amber-50 border-amber-200 text-amber-800';
              const statusLabel =
                log.status === 'success'
                  ? 'Thành công'
                  : log.status === 'error'
                  ? 'Lỗi ghi'
                  : 'Đang ghi';

              const uidMismatch =
                Boolean(log.authUid && log.pathUid && log.authUid !== log.pathUid) ||
                Boolean(
                  log.authUid &&
                    log.payloadOwnerId &&
                    log.authUid !== log.payloadOwnerId
                );

              return (
                <div
                  key={log.id}
                  className={`border rounded-lg p-3.5 transition-colors ${
                    log.status === 'error' || uidMismatch
                      ? 'border-red-300 bg-red-50/30'
                      : 'border-slate-200 bg-slate-50/60'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${statusColor}`}
                        >
                          {statusLabel}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-200/80 text-slate-800 font-mono text-[11px] font-semibold uppercase">
                          {log.operation}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-800 font-mono text-[11px]">
                          Hash: {log.payloadHash}
                        </span>
                        {log.persistedToFirestore && (
                          <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono text-[10px]">
                            Đã lưu logs_diagnostic
                          </span>
                        )}
                        <span className="text-slate-500 tabular-nums">
                          {formatDateTimeVN(log.timestamp)}
                        </span>
                      </div>

                      <div className="text-xs font-mono text-slate-900 break-all">
                        <span className="text-slate-500 select-none">Path: </span>
                        <span className="font-semibold">{log.path}</span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 font-mono">
                        <span>
                          auth.uid: <strong className="text-slate-900">{log.authUid || 'null'}</strong> ({log.authEmail || 'ẩn danh'})
                        </span>
                        <span>
                          pathUid: <strong className="text-slate-900">{log.pathUid || 'N/A'}</strong>
                        </span>
                        <span>
                          payload.ownerId:{' '}
                          <strong
                            className={
                              log.payloadOwnerId === 'local'
                                ? 'text-red-700'
                                : 'text-slate-900'
                            }
                          >
                            {log.payloadOwnerId || 'không có (partial/delete)'}
                          </strong>
                        </span>
                      </div>

                      {log.errorMessage && (
                        <div className="text-xs text-red-700 font-mono bg-red-100/70 border border-red-200 rounded p-2 mt-1 break-all">
                          Lỗi: {log.errorMessage}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopyLogEntry(log)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{copiedLogId === log.id ? 'Đã chép' : 'Chép JSON'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedLogId(isExpanded ? null : log.id)
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md"
                      >
                        <span>{isExpanded ? 'Ẩn Payload' : 'Xem Payload'}</span>
                        {isExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="mt-3 pt-2.5 border-t border-slate-200">
                      <div className="text-[11px] font-medium text-slate-500 mb-1">
                        Payload gửi lên Firestore (đã chuẩn hóa trước khi ghi):
                      </div>
                      <pre className="p-3 bg-slate-900 text-slate-100 rounded-lg text-[11px] font-mono overflow-x-auto max-h-80 leading-relaxed">
                        {JSON.stringify(log.payload, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Trung tâm Kiểm thử Toàn trình 12 Bước (Từ 1. Nghiên cứu Ngách đến 9. Chuyển đổi Đa nền tảng) */}
      <ThreeAgentsVerificationRunner activeChannel={activeChannel} channelOutputs={outputs} />

      {/* Bảng điều khiển Kiểm thử Nghiệm thu T12 & T13 (Dành cho Admin) */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-slate-700" />
          <h3 className="text-sm font-semibold text-slate-900">
            Công cụ Kiểm thử Nghiệm thu (T12 Giới hạn lượt chạy & T13 Giả lập JSON lỗi)
          </h3>
        </div>
        <p className="text-xs text-slate-500">
          Cho phép điều chỉnh nhanh <code>DAILY_RUN_LIMIT</code> hoặc bật giả lập JSON lỗi ở server để kiểm chứng trực tiếp mục T12 và T13.
        </p>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => onUpdateTestConfig({ dailyRunLimit: 2 })}
            className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg"
          >
            Đặt DAILY_RUN_LIMIT = 2 (Kiểm thử T12)
          </button>
          <button
            type="button"
            onClick={() => onUpdateTestConfig({ dailyRunLimit: 30, resetUsage: true })}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
          >
            Khôi phục DAILY_RUN_LIMIT = 30 & Reset bộ đếm
          </button>
          <button
            type="button"
            onClick={() => onUpdateTestConfig({ simulateInvalidJson: 'always' })}
            className="px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 rounded-lg"
          >
            Bật Giả lập JSON lỗi (Kiểm thử T13)
          </button>
          <button
            type="button"
            onClick={() => onUpdateTestConfig({ simulateInvalidJson: 'off' })}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
          >
            Tắt Giả lập JSON lỗi
          </button>
        </div>
      </section>

      {/* 10 lỗi gần nhất */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">
          10 Lỗi Gần nhất trên Server ({statusData?.recentErrors?.length || 0})
        </h3>
        {!statusData?.recentErrors || statusData.recentErrors.length === 0 ? (
          <p className="text-xs text-slate-500">Chưa ghi nhận lỗi nào trong phiên làm việc hiện tại.</p>
        ) : (
          <>
            {/* Thẻ dọc trên Mobile (< 768px) */}
            <div data-testid="recent-errors-mobile-cards" className="md:hidden space-y-2.5">
              {statusData.recentErrors.map((err) => (
                <div
                  key={`card_${err.id}`}
                  className="border border-red-200 bg-red-50/30 rounded-xl p-3.5 space-y-2 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-semibold text-slate-900 px-1.5 py-0.5 bg-white border border-slate-200 rounded">
                        {err.agentId}
                      </span>
                      <span className="font-mono font-semibold text-red-700 px-1.5 py-0.5 bg-red-100/80 border border-red-200 rounded">
                        {err.errorType}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                      {formatDateTimeVN(err.timestamp)}
                    </span>
                  </div>
                  <div className="text-slate-800 [overflow-wrap:anywhere] leading-relaxed">
                    {err.message}
                  </div>
                </div>
              ))}
            </div>

            {/* Bảng chuẩn trên Tablet & Desktop (>= 768px) */}
            <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full min-w-[640px] text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap sticky-col-th">Thời gian</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Agent</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Loại lỗi</th>
                    <th className="py-2.5 px-3 font-semibold min-w-[260px]">Thông báo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {statusData.recentErrors.map((err) => (
                    <tr key={err.id} className="hover:bg-slate-50/70">
                      <td className="py-2 px-3 text-slate-500 tabular-nums whitespace-nowrap align-top sticky-col-td">
                        {formatDateTimeVN(err.timestamp)}
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-800 whitespace-nowrap align-top">{err.agentId}</td>
                      <td className="py-2 px-3 font-mono text-red-700 whitespace-nowrap align-top">{err.errorType}</td>
                      <td className="py-2 px-3 text-slate-700 min-w-[260px] [overflow-wrap:anywhere] align-top">{err.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
