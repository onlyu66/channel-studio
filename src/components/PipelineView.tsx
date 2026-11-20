import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Code,
  Copy,
  Eye,
  FileText,
  History,
  Image as ImageIcon,
  Loader2,
  Lock,
  Play,
  RefreshCw,
  Sparkles,
  Video,
  X
} from 'lucide-react';
import { DEFAULT_AGENTS_CONFIG } from '../config/agents.config';
import {
  AgentId,
  AgentOutput,
  Channel,
  PlatformProfile
} from '../types/domain';
import {
  AgentProcessingProgress,
  buildAgentContextXml,
  canRunAgentStep,
  computeAgentProcessingProgress,
  formatDateTimeVN,
  getContentTypeBadgeMeta,
  inspectAgentOutputVideoSupport,
  resolvePipelineContentMediaSummary,
  VIDEO_ONLY_FEATURE_TOOLTIP_VI
} from '../utils/contextBuilder';
import { UniversalOutputViewer } from './UniversalOutputViewer';
import { AgentOutputUsageGuide } from './AgentOutputUsageGuide';
import { ChannelDriveStructureBanner } from './ChannelDriveStructureBanner';
import { computeEffectiveOutputStatus } from '../lib/data/schemas';
import { setFirestoreActiveOperation } from '../utils/firestoreMetrics';
import { hasValidDriveToken } from '../services/googleDriveService';
import { reconcileChannelDriveAssets } from '../services/driveUploadQueue';

interface PipelineViewProps {
  channel?: Channel;
  platformProfile?: PlatformProfile;
  outputs: AgentOutput[];
  runningAgents: Record<string, boolean>;
  agentErrors: Record<string, { message: string; retryable: boolean } | null>;
  onRunAgent: (agentId: AgentId, notes: string) => Promise<void>;
  onCancelAgent?: (agentId: AgentId, itemId?: string | null) => void;
  onApproveOutput: (output: AgentOutput) => Promise<void>;
  onSyncPlannerToCalendar?: (plannerOutput: AgentOutput) => Promise<void>;
  onRebuildPipelineState?: () => Promise<void>;
  onLoadVersionHistory?: (agentId: AgentId, itemId?: string | null) => Promise<void>;
  onNavigateTab?: (tab: string) => void;
}

const GD1_ACTIVE_AGENTS: AgentId[] = ['research', 'strategy', 'planner'];
const GD2_PREVIEW_AGENTS: AgentId[] = [
  'script',
  'packaging',
  'production',
  'image_gen',
  'video_gen',
  'video_edit',
  'qa',
  'post_publisher',
  'analytics',
  'adapter'
];

function getStatusText(status?: AgentOutput['status'], isRunning?: boolean): {
  label: string;
  colorClass: string;
} {
  if (isRunning) {
    return { label: 'Đang xử lý AI...', colorClass: 'text-blue-700 font-semibold' };
  }
  switch (status) {
    case 'approved':
      return { label: 'Đã duyệt', colorClass: 'text-emerald-700 font-semibold' };
    case 'awaiting_approval':
      return { label: 'Chờ duyệt', colorClass: 'text-amber-700 font-semibold' };
    case 'stale':
      return { label: 'Có thể lỗi thời (Stale)', colorClass: 'text-orange-700 font-semibold' };
    case 'draft':
      return { label: 'Bản nháp', colorClass: 'text-slate-600' };
    default:
      return { label: 'Chưa chạy', colorClass: 'text-slate-500' };
  }
}

function ContentTypeBadge({
  category,
  testId
}: {
  category: 'video' | 'image' | 'text';
  testId?: string;
}) {
  const meta = getContentTypeBadgeMeta(category);
  const styleClass =
    category === 'video'
      ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
      : category === 'image'
      ? 'bg-purple-50 text-purple-800 border-purple-200'
      : 'bg-slate-100 text-slate-700 border-slate-300';

  return (
    <span
      data-testid={testId}
      title={meta.descriptionVi}
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border shrink-0 ${styleClass}`}
    >
      {category === 'video' ? (
        <Video className="w-3 h-3 text-indigo-600 shrink-0" />
      ) : category === 'image' ? (
        <ImageIcon className="w-3 h-3 text-purple-600 shrink-0" />
      ) : (
        <FileText className="w-3 h-3 text-slate-600 shrink-0" />
      )}
      <span>{meta.labelVi}</span>
    </span>
  );
}

function AgentProcessingIndicator({
  agentName,
  platformName,
  progress,
  nextVersion
}: {
  agentName: string;
  platformName: string;
  progress: AgentProcessingProgress;
  nextVersion: number;
}) {
  const activeStage = progress.stages[progress.activeStageIndex] || progress.stages[0];

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      data-testid={`processing-state-${progress.agentId}`}
      className="p-4 bg-blue-50/40 border border-blue-200 rounded-xl space-y-4"
    >
      {/* Thanh tiến trình & Trạng thái thời gian thực */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-blue-600 text-white shrink-0">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            </span>
            <div>
              <div className="text-xs font-semibold text-slate-900">
                Đang tạo phiên bản v{nextVersion} cho {agentName}
              </div>
              <div className="text-[11px] text-blue-800">
                {activeStage.label}: {activeStage.detail}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs tabular-nums">
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-blue-200 text-slate-700 font-medium">
              <Clock className="w-3.5 h-3.5 text-blue-600" />
              <span>{progress.formattedElapsed}</span>
            </span>
            <span
              data-testid={`processing-percent-${progress.agentId}`}
              className="px-2.5 py-1 rounded-md bg-blue-600 text-white font-semibold"
            >
              {progress.percent}%
            </span>
          </div>
        </div>

        {/* Thanh progress bar trực quan */}
        <div
          role="progressbar"
          aria-label={`Tiến trình xử lý ${agentName}`}
          aria-valuenow={progress.percent}
          aria-valuemin={0}
          aria-valuemax={100}
          className="w-full h-2 bg-blue-100 rounded-full overflow-hidden"
        >
          <div
            data-testid={`progress-bar-fill-${progress.agentId}`}
            className={`h-full bg-blue-600 rounded-full transition-all duration-500 ease-out animate-pulse ${progress.widthClass}`}
          />
        </div>
      </div>

      {/* 4 Giai đoạn xử lý của Agent */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
        {progress.stages.map((stage) => {
          const isCompleted = stage.status === 'completed';
          const isActive = stage.status === 'active';
          return (
            <div
              key={stage.id}
              className={`p-2.5 rounded-lg border text-xs transition-colors ${
                isActive
                  ? 'bg-white border-blue-300 text-slate-900 shadow-xs'
                  : isCompleted
                  ? 'bg-emerald-50/60 border-emerald-200 text-emerald-950'
                  : 'bg-white/60 border-slate-200 text-slate-400'
              }`}
            >
              <div className="flex items-center gap-1.5 font-semibold">
                {isCompleted ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                ) : isActive ? (
                  <RefreshCw className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                )}
                <span className="truncate">{stage.label}</span>
              </div>
              <p className="text-[11px] mt-1 leading-snug opacity-85 line-clamp-2">
                {stage.detail}
              </p>
            </div>
          );
        })}
      </div>

      {/* Khung xương (Skeleton Loader) mô phỏng cấu trúc đầu ra Lớp Core & Lớp Nền tảng */}
      <div
        data-testid={`skeleton-loader-${progress.agentId}`}
        className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1"
      >
        <div className="p-3.5 bg-white border border-slate-200 rounded-lg space-y-2.5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <span className="text-xs font-semibold text-slate-700">
              Lớp Core — Tài sản chiến lược dùng lại
            </span>
            <span className="text-[11px] text-blue-600 font-medium animate-pulse">
              Đang tổng hợp ({progress.expectedCoreFields.length} mục)...
            </span>
          </div>
          <div className="space-y-2">
            {progress.expectedCoreFields.map((field) => (
              <div
                key={field.key}
                className="p-2.5 bg-slate-50 border border-slate-100 rounded-md space-y-1.5 animate-pulse"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-600">{field.label}</span>
                  <span className="h-2 w-12 bg-slate-200 rounded" />
                </div>
                <div className="h-2.5 w-5/6 bg-slate-200 rounded" />
                <div className="h-2.5 w-2/3 bg-slate-200/70 rounded" />
              </div>
            ))}
          </div>
        </div>

        <div className="p-3.5 bg-white border border-slate-200 rounded-lg space-y-2.5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <span className="text-xs font-semibold text-slate-700">
              Lớp Nền tảng — Thiết lập riêng cho {platformName}
            </span>
            <span className="text-[11px] text-blue-600 font-medium animate-pulse">
              Đang chuẩn hóa ({progress.expectedPlatformFields.length} mục)...
            </span>
          </div>
          <div className="space-y-2">
            {progress.expectedPlatformFields.map((field) => (
              <div
                key={field.key}
                className="p-2.5 bg-slate-50 border border-slate-100 rounded-md space-y-1.5 animate-pulse"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-600">{field.label}</span>
                  <span className="h-2 w-14 bg-slate-200 rounded" />
                </div>
                <div className="h-2.5 w-4/5 bg-slate-200 rounded" />
                <div className="h-2.5 w-3/5 bg-slate-200/70 rounded" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function AgentExecutionButton({
  agentId,
  isRunning,
  disabled,
  progress,
  onClick,
  ariaLabel,
  testId,
  idleLabel,
  runningLabel,
  variant = 'primary',
  idleIcon = 'play'
}: {
  agentId: AgentId;
  isRunning: boolean;
  disabled?: boolean;
  progress: AgentProcessingProgress;
  onClick: () => void;
  ariaLabel?: string;
  testId?: string;
  idleLabel: string;
  runningLabel?: string;
  variant?: 'primary' | 'redo' | 'stale' | 'retry';
  idleIcon?: 'play' | 'refresh' | 'lock';
}) {
  const idleVariantClasses: Record<'primary' | 'redo' | 'stale' | 'retry', string> = {
    primary:
      'px-4 py-2 text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 disabled:text-slate-500 rounded-lg',
    redo:
      'px-3.5 py-2 text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:text-slate-500 rounded-lg',
    stale:
      'px-3 py-1.5 text-white bg-orange-600 hover:bg-orange-700 disabled:bg-slate-300 disabled:text-slate-500 rounded-lg',
    retry:
      'px-3.5 py-1.5 text-white bg-red-600 hover:bg-red-700 disabled:bg-slate-300 disabled:text-slate-500 rounded-lg'
  };

  const baseTestId = testId || `run-button-${agentId}`;

  return (
    <button
      type="button"
      disabled={Boolean(disabled) || isRunning}
      aria-busy={isRunning}
      data-running={isRunning ? 'true' : 'false'}
      data-testid={baseTestId}
      onClick={onClick}
      aria-label={ariaLabel}
      className={`relative overflow-hidden inline-flex items-center justify-center gap-2 text-xs font-semibold transition-all w-full sm:w-auto min-h-[44px] sm:min-h-[36px] whitespace-normal sm:whitespace-nowrap text-left sm:text-center leading-snug shrink-0 ${
        isRunning
          ? 'sm:min-w-[225px] px-4 py-2 bg-blue-50 text-blue-900 border border-blue-300 rounded-lg shadow-xs cursor-wait'
          : idleVariantClasses[variant]
      }`}
    >
      {isRunning && (
        <>
          {/* Lớp phủ Indeterminate Skeleton Loader nhấp nháy trên nền nút thực thi */}
          <span
            aria-hidden="true"
            data-testid={`${baseTestId}-skeleton`}
            className="absolute inset-0 bg-blue-100/60 animate-pulse pointer-events-none"
          />
          {/* Lớp phủ tiến trình mở rộng theo phần trăm bên trong nút thực thi */}
          <span
            aria-hidden="true"
            data-testid={`${baseTestId}-progress-overlay`}
            className={`absolute inset-y-0 left-0 bg-blue-500/15 transition-all duration-500 ease-out pointer-events-none ${progress.widthClass}`}
          />
          {/* Thanh Progress Bar dọc cạnh dưới của nút thực thi */}
          <span
            role="progressbar"
            aria-label={`Tiến trình nút thực thi ${agentId}`}
            aria-valuenow={progress.percent}
            aria-valuemin={0}
            aria-valuemax={100}
            data-testid={`${baseTestId}-progress-bar`}
            className="absolute bottom-0 inset-x-0 h-1 bg-blue-200/90 pointer-events-none"
          >
            <span
              className={`block h-full bg-blue-600 transition-all duration-500 ease-out animate-pulse ${progress.widthClass}`}
            />
          </span>
        </>
      )}

      <span className="relative z-10 inline-flex items-center gap-1.5 tabular-nums">
        {isRunning ? (
          <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />
        ) : idleIcon === 'lock' ? (
          <Lock className="w-3.5 h-3.5 shrink-0" />
        ) : idleIcon === 'refresh' ? (
          <RefreshCw className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <Play className="w-3.5 h-3.5 shrink-0" />
        )}
        <span>
          {isRunning
            ? runningLabel || `Đang chạy (${progress.percent}%) · ${progress.formattedElapsed}`
            : idleLabel}
        </span>
      </span>
    </button>
  );
}

export function PipelineView({
  channel,
  platformProfile,
  outputs,
  runningAgents,
  agentErrors,
  onRunAgent,
  onCancelAgent,
  onApproveOutput,
  onSyncPlannerToCalendar,
  onRebuildPipelineState,
  onLoadVersionHistory,
  onNavigateTab
}: PipelineViewProps) {
  const [selectedVersionMap, setSelectedVersionMap] = useState<Record<string, number>>({});
  const [expandedVersionHistoryMap, setExpandedVersionHistoryMap] = useState<Record<string, boolean>>({});
  const [loadingVersionHistoryMap, setLoadingVersionHistoryMap] = useState<Record<string, boolean>>({});
  const [redoNotesMap, setRedoNotesMap] = useState<Record<string, string>>({});
  const [showRedoInputMap, setShowRedoInputMap] = useState<Record<string, boolean>>({});
  const [showJsonMap, setShowJsonMap] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [elapsedSecondsMap, setElapsedSecondsMap] = useState<Record<string, number>>({});
  const [approvingAgentId, setApprovingAgentId] = useState<AgentId | null>(null);
  const [syncingPlanner, setSyncingPlanner] = useState(false);
  const [rebuildingState, setRebuildingState] = useState(false);
  const [syncFeedbackBanner, setSyncFeedbackBanner] = useState<string | null>(null);
  const [contextModalData, setContextModalData] = useState<{
    title: string;
    contextXml: string;
  } | null>(null);
  const [activeStepTab, setActiveStepTab] = useState<'all' | AgentId>('research');
  const [showQuickNavSection, setShowQuickNavSection] = useState<boolean>(false);
  const runningBaseVersionRef = React.useRef<Record<string, number>>({});
  const prevLatestVersionRef = React.useRef<Record<string, number>>({});

  const rawChannelOutputs = useMemo(
    () =>
      channel
        ? outputs.filter((o) => o.channelId === channel.id && o.itemId === null)
        : [],
    [outputs, channel]
  );

  const channelOutputs = useMemo(
    () =>
      channel
        ? rawChannelOutputs.map((o) => ({
            ...o,
            status: computeEffectiveOutputStatus({
              output: o,
              allChannelOutputs: rawChannelOutputs,
              currentChannelPlatformId: channel.platformId
            })
          }))
        : [],
    [rawChannelOutputs, channel]
  );

  const latestVersionByAgent = useMemo(() => {
    const map: Record<string, number> = {};
    for (const id of GD1_ACTIVE_AGENTS) {
      const vers = channelOutputs.filter((o) => o.agentId === id);
      map[id] = vers.length > 0 ? Math.max(...vers.map((v) => v.version)) : 0;
    }
    return map;
  }, [channelOutputs]);

  // Tự động chọn phiên bản mới nhất vừa được sinh ra và cập nhật mốc version lúc bắt đầu chạy
  useEffect(() => {
    for (const id of GD1_ACTIVE_AGENTS) {
      const curVer = latestVersionByAgent[id] || 0;
      const prevVer = prevLatestVersionRef.current[id] || 0;
      if (curVer > prevVer) {
        setSelectedVersionMap((prev) => ({ ...prev, [id]: curVer }));
      }
      prevLatestVersionRef.current[id] = curVer;

      if (runningAgents[id]) {
        if (runningBaseVersionRef.current[id] === undefined) {
          runningBaseVersionRef.current[id] = curVer;
        }
      } else {
        delete runningBaseVersionRef.current[id];
      }
    }
  }, [latestVersionByAgent, runningAgents]);

  const simulatedRunningMap = useMemo(() => {
    if (typeof window === 'undefined') return {} as Record<string, boolean>;
    const raw = new URLSearchParams(window.location.search).get('simulateRunning');
    if (!raw) return {} as Record<string, boolean>;
    const map: Record<string, boolean> = {};
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((id) => {
        map[id] = true;
      });
    return map;
  }, []);

  const effectiveRunningAgents = useMemo(() => {
    const merged: Record<string, boolean> = { ...simulatedRunningMap, ...runningAgents };
    for (const id of GD1_ACTIVE_AGENTS) {
      if (simulatedRunningMap[id]) {
        merged[id] = true;
        continue;
      }
      if (merged[id]) {
        const startVer = runningBaseVersionRef.current[id];
        const curVer = latestVersionByAgent[id] || 0;
        // Nếu phiên bản mới đã được render ra outputs thì ngắt ngay trạng thái loading
        if (startVer !== undefined && curVer > startVer) {
          merged[id] = false;
        }
      }
    }
    return merged;
  }, [simulatedRunningMap, runningAgents, latestVersionByAgent]);

  const hasAnyRunning = GD1_ACTIVE_AGENTS.some((id) => Boolean(effectiveRunningAgents[id]));

  useEffect(() => {
    // Khởi tạo hoặc reset bộ đếm thời gian khi trạng thái chạy của từng Agent thay đổi
    setElapsedSecondsMap((prev) => {
      const next = { ...prev };
      for (const id of GD1_ACTIVE_AGENTS) {
        if (!effectiveRunningAgents[id]) {
          delete next[id];
        } else if (next[id] === undefined) {
          next[id] = 0;
        }
      }
      return next;
    });
  }, [effectiveRunningAgents]);

  useEffect(() => {
    if (!hasAnyRunning) return;
    const timer = window.setInterval(() => {
      setElapsedSecondsMap((prev) => {
        const next = { ...prev };
        for (const id of GD1_ACTIVE_AGENTS) {
          if (effectiveRunningAgents[id]) {
            next[id] = (next[id] || 0) + 1;
          }
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasAnyRunning, effectiveRunningAgents]);

  if (!channel || !platformProfile) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
        <p className="text-sm text-slate-600">
          Vui lòng chọn hoặc tạo một kênh trước khi vận hành Pipeline.
        </p>
      </div>
    );
  }

  const handleTriggerLoadVersionHistory = async (agentId: AgentId) => {
    setFirestoreActiveOperation('8. Mở lịch sử phiên bản của một bước');
    if (!onLoadVersionHistory || loadingVersionHistoryMap[agentId]) return;
    setLoadingVersionHistoryMap((prev) => ({ ...prev, [agentId]: true }));
    try {
      await onLoadVersionHistory(agentId, null);
    } finally {
      setLoadingVersionHistoryMap((prev) => ({ ...prev, [agentId]: false }));
    }
  };

  const openContextPreview = (agentId: AgentId, displayedOutput?: AgentOutput) => {
    const notes = redoNotesMap[agentId] || displayedOutput?.notes || '';
    const built = buildAgentContextXml({
      agentId,
      channel,
      platformProfile,
      approvedOutputs: channelOutputs.filter((o) => o.status === 'approved'),
      notes
    });
    setContextModalData({
      title: `Ngữ cảnh gửi cho ${DEFAULT_AGENTS_CONFIG[agentId].name}`,
      contextXml: displayedOutput?.contextSent || built.contextXml
    });
  };

  const openLiveContextPreview = (agentId: AgentId) => {
    const notes = redoNotesMap[agentId] || '';
    const built = buildAgentContextXml({
      agentId,
      channel,
      platformProfile,
      approvedOutputs: channelOutputs.filter((o) => o.status === 'approved'),
      notes
    });
    setContextModalData({
      title: `Ngữ cảnh sẽ gửi cho lần chạy kế tiếp — ${DEFAULT_AGENTS_CONFIG[agentId].name}`,
      contextXml: built.contextXml
    });
  };

  const pipelineMediaSummary = resolvePipelineContentMediaSummary({
    outputs: channelOutputs,
    platformProfile
  });

  return (
    <div className="space-y-3">
      {/* Tiêu đề Pipeline + Thanh Stepper Ngang 3 Bước (Research -> Strategy -> Planner) */}
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-slate-900">
                Pipeline Điều phối Kênh: {channel.name}
              </h2>
              <span
                data-testid="pipeline-media-summary-badge"
                className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium border ${
                  pipelineMediaSummary.hasVideoContent
                    ? 'bg-blue-50 text-blue-800 border-blue-200'
                    : 'bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                {pipelineMediaSummary.summaryBadgeVi}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Nền tảng: <strong className="text-slate-800">{platformProfile.name}</strong> · Loại kênh:{' '}
              <strong className="text-slate-800">{channel.channelType}</strong> · Chọn từng bước bên dưới để làm việc gọn trên một màn hình mà không cần cuộn trang dài.
            </p>
          </div>

          {onRebuildPipelineState && (
            <button
              type="button"
              disabled={rebuildingState}
              data-testid="rebuild-pipeline-state-btn"
              onClick={async () => {
                setRebuildingState(true);
                try {
                  await onRebuildPipelineState();
                  let driveSuffix = '';
                  if (hasValidDriveToken()) {
                    const recon = await reconcileChannelDriveAssets({
                      channelId: channel.id,
                      force: true
                    });
                    if (recon.deletedCount > 0) {
                      driveSuffix = ` · Phát hiện ${recon.deletedCount} tệp đã xóa trên Google Drive (đã cập nhật về Chờ đồng bộ).`;
                    }
                  }
                  setSyncFeedbackBanner(
                    `Đã đồng bộ lại tài liệu trạng thái (state/pipeline) từ outputs và items${driveSuffix}`
                  );
                  window.setTimeout(() => setSyncFeedbackBanner(null), 4500);
                } finally {
                  setRebuildingState(false);
                }
              }}
              className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[34px] text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 border border-slate-300 rounded-lg transition-colors whitespace-normal sm:whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${rebuildingState ? 'animate-spin' : ''}`} />
              <span>{rebuildingState ? 'Đang đồng bộ trạng thái...' : 'Đồng bộ lại trạng thái'}</span>
            </button>
          )}
        </div>

        {/* Thanh Stepper Ngang chuyển nhanh giữa 3 bước GĐ1 hoặc xem tất cả */}
        <div
          data-testid="pipeline-horizontal-stepper"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-1.5 p-1 bg-slate-100 rounded-lg"
        >
          {GD1_ACTIVE_AGENTS.map((agId) => {
            const cfg = DEFAULT_AGENTS_CONFIG[agId];
            const vers = channelOutputs
              .filter((o) => o.agentId === agId)
              .sort((a, b) => b.version - a.version);
            const latest = vers[0];
            const isRun = Boolean(effectiveRunningAgents[agId]);
            const isTabSelected = activeStepTab === agId;
            return (
              <button
                key={agId}
                type="button"
                data-testid={`pipeline-step-tab-${agId}`}
                onClick={() => setActiveStepTab(agId)}
                className={`flex items-center justify-between gap-2 px-3 py-2 min-h-[42px] sm:min-h-[38px] rounded-md text-xs font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  isTabSelected
                    ? 'bg-slate-900 text-white shadow-2xs'
                    : 'bg-white/80 text-slate-700 hover:bg-white'
                }`}
              >
                <span className="truncate">{cfg.name}</span>
                <span
                  className={`inline-flex items-center gap-1 text-[11px] font-mono tabular-nums font-medium shrink-0 ${
                    isRun
                      ? isTabSelected
                        ? 'text-blue-200'
                        : 'text-blue-700'
                      : latest?.status === 'approved'
                        ? isTabSelected
                          ? 'text-emerald-300'
                          : 'text-emerald-700'
                        : latest
                          ? isTabSelected
                            ? 'text-amber-300'
                            : 'text-amber-700'
                          : isTabSelected
                            ? 'text-slate-300'
                            : 'text-slate-500'
                  }`}
                >
                  {isRun
                    ? 'Đang chạy...'
                    : latest?.status === 'approved'
                      ? `v${latest.version} ✓ Đã duyệt`
                      : latest
                        ? `v${latest.version} · Chờ duyệt`
                        : 'Chưa chạy'}
                </span>
              </button>
            );
          })}
          <button
            type="button"
            data-testid="pipeline-step-tab-all"
            onClick={() => setActiveStepTab('all')}
            className={`px-3 py-2 min-h-[42px] sm:min-h-[38px] rounded-md text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
              activeStepTab === 'all'
                ? 'bg-slate-900 text-white shadow-2xs'
                : 'bg-white/60 text-slate-600 hover:bg-white'
            }`}
          >
            Xem cả 3 bước
          </button>
        </div>
      </div>

      {/* Thanh hiển thị Cấu trúc Thư mục Google Drive hiện tại của Kênh đang chọn */}
      <ChannelDriveStructureBanner channel={channel} viewContext="pipeline" />

      {syncFeedbackBanner && (
        <div
          data-testid="pipeline-sync-feedback-banner"
          className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="flex items-center gap-1.5 font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{syncFeedbackBanner}</span>
          </span>
          {onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab('calendar')}
              className="font-semibold text-emerald-800 hover:text-emerald-950 underline whitespace-nowrap"
            >
              Mở Lịch nội dung 30 ngày →
            </button>
          )}
        </div>
      )}

      {/* Giai đoạn A (GĐ1): Research -> Strategy -> Planner */}
      <div className="space-y-4">
        {GD1_ACTIVE_AGENTS.map((agentId) => {
          const cfg = DEFAULT_AGENTS_CONFIG[agentId];
          const versions = channelOutputs
            .filter((o) => o.agentId === agentId)
            .sort((a, b) => b.version - a.version);
          const latestVersion = versions[0];
          const selectedVerNum = selectedVersionMap[agentId] || latestVersion?.version;
          const displayedOutput =
            versions.find((v) => v.version === selectedVerNum) || latestVersion;

          const isRunning = Boolean(effectiveRunningAgents[agentId]);
          const elapsedSecs = elapsedSecondsMap[agentId] || 0;
          const processingProgress = computeAgentProcessingProgress(agentId, elapsedSecs);
          const nextVersionNum = (latestVersion?.version || 0) + 1;
          const lockCheck = canRunAgentStep(agentId, channelOutputs, null);
          const statusMeta = getStatusText(displayedOutput?.status, isRunning);
          const errObj = agentErrors[agentId];
          const redoNotes = redoNotesMap[agentId] || '';
          const showRedo = Boolean(showRedoInputMap[agentId]);
          const showRawJson = Boolean(showJsonMap[agentId]);

          const isHiddenByStepTab = activeStepTab !== 'all' && activeStepTab !== agentId;

          return (
            <article
              key={agentId}
              data-testid={`step-card-${agentId}`}
              className={`${isHiddenByStepTab ? 'hidden' : ''} bg-white border rounded-xl p-4 space-y-3.5 transition-colors ${
                isRunning ? 'border-blue-300 ring-1 ring-blue-100' : 'border-slate-200'
              }`}
            >
              {/* Header của thẻ bước */}
              {(() => {
                const stepSupport = inspectAgentOutputVideoSupport({
                  output: displayedOutput,
                  agentId,
                  channelOutputs,
                  platformProfile
                });
                const result = {
                  ...(displayedOutput?.result || {}),
                  type: displayedOutput?.result?.type ?? stepSupport.outputCategory
                };
                const isVideoDisabled = result.type !== 'video';
                const videoTooltip = isVideoDisabled
                  ? 'Tính năng này chỉ khả dụng cho các nội dung định dạng video'
                  : 'Mở bước Render Video / Xuất Audio/Video';

                return (
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-slate-900">{cfg.name}</h3>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className={`text-xs ${statusMeta.colorClass}`} data-testid={`status-${agentId}`}>
                          {statusMeta.label}
                        </span>
                        {displayedOutput?.inherited && (
                          <>
                            <span aria-hidden="true" className="text-slate-300">·</span>
                            <span className="text-xs text-blue-700">Đã duyệt (kế thừa)</span>
                          </>
                        )}
                        {displayedOutput && (
                          <>
                            <span aria-hidden="true" className="text-slate-300">·</span>
                            <span className="text-xs text-slate-500 tabular-nums">
                              Phiên bản v{displayedOutput.version} ({formatDateTimeVN(displayedOutput.createdAt)})
                            </span>
                          </>
                        )}
                        {result.type !== 'video' && (
                          <span
                            data-testid={`step-no-video-badge-${agentId}`}
                            title={VIDEO_ONLY_FEATURE_TOOLTIP_VI}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-300"
                          >
                            <AlertCircle className="w-3 h-3 text-amber-600 shrink-0" />
                            <span>Không hỗ trợ video</span>
                          </span>
                        )}
                      </div>

                      {/* Nhãn nhỏ (badge) hiển thị loại nội dung ('Văn bản', 'Ảnh', 'Video') phía dưới tiêu đề mỗi kết quả agent */}
                      <div className="flex flex-wrap items-center gap-2">
                        <ContentTypeBadge
                          category={result.type}
                          testId={`content-type-badge-${agentId}`}
                        />
                        <p className="text-xs text-slate-500">{cfg.shortDescription}</p>
                      </div>
                    </div>

                    {/* Nhóm nút điều khiển chính */}
                    <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                      <span
                        className={result.type !== 'video' ? 'hidden xl:inline-flex' : 'inline-flex'}
                        title={videoTooltip}
                      >
                        <button
                          type="button"
                          disabled={result.type !== 'video'}
                          data-testid={`step-render-video-btn-${agentId}`}
                          title={videoTooltip}
                          onClick={() => onNavigateTab?.('calendar')}
                          className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-h-[44px] sm:min-h-[32px] text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:bg-slate-100 disabled:text-slate-400 disabled:border-slate-200 disabled:cursor-not-allowed rounded-lg whitespace-nowrap shrink-0"
                        >
                          <Play className="w-3.5 h-3.5 shrink-0" />
                          <span>Render Video</span>
                        </button>
                      </span>
                      <span
                        className={result.type !== 'video' ? 'hidden xl:inline-flex' : 'inline-flex'}
                        title={videoTooltip}
                      >
                        <button
                          type="button"
                          disabled={result.type !== 'video'}
                          data-testid={`step-export-audio-video-btn-${agentId}`}
                          title={videoTooltip}
                          onClick={() => onNavigateTab?.('calendar')}
                          className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-h-[44px] sm:min-h-[32px] text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:bg-slate-100 disabled:text-slate-400 disabled:border-slate-200 disabled:cursor-not-allowed rounded-lg whitespace-nowrap shrink-0"
                        >
                          <Play className="w-3.5 h-3.5 shrink-0" />
                          <span>Xuất Audio/Video</span>
                        </button>
                      </span>

                      <button
                        type="button"
                        onClick={() => openLiveContextPreview(agentId)}
                        aria-label={`Xem ngữ cảnh đã gửi của ${cfg.name}`}
                        className="flex-1 sm:flex-initial justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[32px] text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-normal sm:whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      >
                        <Eye className="w-3.5 h-3.5 shrink-0" />
                        <span>Xem ngữ cảnh đã gửi</span>
                      </button>

                      {versions.length > 0 && (
                        <button
                          type="button"
                          disabled={isRunning}
                          onClick={() =>
                            setShowRedoInputMap((prev) => ({ ...prev, [agentId]: !prev[agentId] }))
                          }
                          aria-label={`Làm lại kèm ghi chú cho ${cfg.name}`}
                          className="flex-1 sm:flex-initial justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[32px] text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg transition-colors whitespace-normal sm:whitespace-nowrap shrink-0"
                        >
                          <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                          <span>Làm lại kèm ghi chú</span>
                        </button>
                      )}

                      <AgentExecutionButton
                        agentId={agentId}
                        isRunning={isRunning}
                        disabled={!lockCheck.allowed}
                        progress={processingProgress}
                        onClick={() => onRunAgent(agentId, redoNotes)}
                        ariaLabel={`Chạy ${cfg.name}`}
                        testId={`run-button-${agentId}`}
                        idleLabel={versions.length > 0 ? 'Chạy phiên bản mới' : 'Chạy Agent'}
                        idleIcon={!lockCheck.allowed ? 'lock' : 'play'}
                        variant="primary"
                      />

                      {isRunning && onCancelAgent && (
                        <button
                          type="button"
                          data-testid={`cancel-button-${agentId}`}
                          onClick={() => onCancelAgent(agentId, null)}
                          className="w-full sm:w-auto justify-center inline-flex items-center gap-1 px-3 py-2 min-h-[44px] sm:min-h-[36px] text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                        >
                          <X className="w-3.5 h-3.5 shrink-0" />
                          <span>Hủy</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Hướng dẫn sử dụng Output trực quan, gọn gàng ngay trong từng bước */}
              <AgentOutputUsageGuide
                agentId={agentId}
                hasOutput={Boolean(displayedOutput)}
                isApproved={displayedOutput?.status === 'approved'}
                onEnsureVisualView={() =>
                  setShowJsonMap((prev) => (prev[agentId] ? { ...prev, [agentId]: false } : prev))
                }
              />

              {/* Thông báo khóa thứ tự nếu bước trước chưa duyệt */}
              {!lockCheck.allowed && !isRunning && (
                <div
                  data-testid={`lock-notice-${agentId}`}
                  className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex items-center gap-2 text-xs text-slate-600"
                >
                  <Lock className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>{lockCheck.reason}</span>
                </div>
              )}

              {/* Cảnh báo Có thể lỗi thời (stale) */}
              {displayedOutput?.status === 'stale' && (
                <div className="p-3 bg-orange-50 border border-orange-200 rounded-lg flex items-center justify-between gap-3 text-xs text-orange-900">
                  <span>
                    <strong>Có thể lỗi thời:</strong> Bước phụ thuộc phía trước hoặc nền tảng kênh đã thay đổi. Bạn nên chạy lại hoặc duyệt lại bước này.
                  </span>
                  <AgentExecutionButton
                    agentId={agentId}
                    isRunning={isRunning}
                    disabled={!lockCheck.allowed}
                    progress={processingProgress}
                    onClick={() => onRunAgent(agentId, redoNotes)}
                    testId={`stale-run-button-${agentId}`}
                    idleLabel="Chạy cập nhật ngay"
                    idleIcon="refresh"
                    variant="stale"
                  />
                </div>
              )}

              {/* Hiển thị trạng thái đang xử lý (Progress Bar + 4 Giai đoạn + Skeleton Loader) khi Agent đang chạy */}
              {isRunning && (
                <AgentProcessingIndicator
                  agentName={cfg.name}
                  platformName={platformProfile.name}
                  progress={processingProgress}
                  nextVersion={nextVersionNum}
                />
              )}

              {/* Ô nhập ghi chú khi chạy hoặc Làm lại kèm ghi chú */}
              {(showRedo || versions.length === 0) && lockCheck.allowed && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                  <label
                    htmlFor={`notes-${agentId}`}
                    className="block text-xs font-medium text-slate-700"
                  >
                    Ghi chú / Yêu cầu bổ sung cho lần chạy này (sẽ được đưa vào thẻ &lt;task&gt; trong ngữ cảnh):
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      id={`notes-${agentId}`}
                      type="text"
                      disabled={isRunning}
                      placeholder="Ví dụ: Tập trung vào phân khúc người mới bắt đầu, ưu tiên định dạng ngắn..."
                      value={redoNotes}
                      onChange={(e) =>
                        setRedoNotesMap((prev) => ({ ...prev, [agentId]: e.target.value }))
                      }
                      className="flex-1 px-3 py-2 text-xs bg-white border border-slate-300 disabled:bg-slate-100 disabled:text-slate-500 rounded-lg"
                    />
                    {versions.length > 0 && (
                      <AgentExecutionButton
                        agentId={agentId}
                        isRunning={isRunning}
                        disabled={!lockCheck.allowed}
                        progress={processingProgress}
                        onClick={() => onRunAgent(agentId, redoNotes)}
                        testId={`redo-run-button-${agentId}`}
                        idleLabel={`Xác nhận Làm lại (Tạo v${(latestVersion?.version || 0) + 1})`}
                        idleIcon="refresh"
                        variant="redo"
                      />
                    )}
                  </div>
                </div>
              )}

              {/* Hiển thị lỗi tiếng Việt rõ ràng + nút Thử lại (Mục 12, T12, T13) */}
              {errObj && (
                <div
                  data-testid={`error-banner-${agentId}`}
                  className="p-4 bg-red-50 border border-red-200 rounded-lg flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-2.5 text-xs text-red-900">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold">Không thể hoàn tất lượt chạy Agent</div>
                      <div className="mt-0.5">{errObj.message}</div>
                    </div>
                  </div>
                  <AgentExecutionButton
                    agentId={agentId}
                    isRunning={isRunning}
                    disabled={!lockCheck.allowed}
                    progress={processingProgress}
                    onClick={() => onRunAgent(agentId, redoNotes)}
                    testId={`retry-run-button-${agentId}`}
                    idleLabel="Thử lại"
                    idleIcon="refresh"
                    variant="retry"
                  />
                </div>
              )}

              {/* Thanh công cụ phiên bản & Duyệt khi đã có kết quả */}
              {displayedOutput && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg">
                    {/* Tiêu đề Kết quả Agent + Nhãn loại nội dung ('Văn bản', 'Ảnh', 'Video') phía dưới tiêu đề + Bộ chọn lịch sử phiên bản */}
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-semibold text-slate-900">
                          Kết quả {cfg.name} (v{displayedOutput.version})
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <button
                          type="button"
                          onClick={() => {
                            setExpandedVersionHistoryMap((prev) => ({
                              ...prev,
                              [agentId]: !prev[agentId]
                            }));
                            void handleTriggerLoadVersionHistory(agentId);
                          }}
                          className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-slate-900"
                        >
                          <History className="w-3.5 h-3.5 text-slate-500" />
                          <span>Lịch sử phiên bản ({versions.length}):</span>
                        </button>
                        <div className="flex flex-wrap items-center gap-1">
                          {(expandedVersionHistoryMap[agentId] ? versions : versions.slice(0, 5)).map(
                            (ver) => (
                              <button
                                key={ver.id}
                                type="button"
                                onClick={() => {
                                  setFirestoreActiveOperation('8. Mở lịch sử phiên bản của một bước');
                                  setSelectedVersionMap((prev) => ({
                                    ...prev,
                                    [agentId]: ver.version
                                  }));
                                }}
                                aria-label={`Xem phiên bản v${ver.version} của ${cfg.name}`}
                                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors tabular-nums ${
                                  displayedOutput.version === ver.version
                                    ? 'bg-slate-900 text-white'
                                    : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                v{ver.version}
                                {ver.status === 'approved' ? ' (Đã duyệt)' : ''}
                              </button>
                            )
                          )}
                          {(versions.length > 5 || onLoadVersionHistory) && (
                            <button
                              type="button"
                              onClick={() => {
                                setExpandedVersionHistoryMap((prev) => ({
                                  ...prev,
                                  [agentId]: !prev[agentId]
                                }));
                                void handleTriggerLoadVersionHistory(agentId);
                              }}
                              className="px-2 py-1 text-[11px] font-medium text-blue-700 hover:underline"
                            >
                              {loadingVersionHistoryMap[agentId]
                                ? 'Đang tải...'
                                : expandedVersionHistoryMap[agentId]
                                ? 'Thu gọn'
                                : versions.length > 5
                                ? `+${versions.length - 5} phiên bản cũ`
                                : 'Tải lịch sử'}
                            </button>
                          )}
                        </div>
                        {displayedOutput.notes && (
                          <span className="text-slate-600">
                            · Ghi chú: <em>"{displayedOutput.notes}"</em>
                          </span>
                        )}
                      </div>

                      {(() => {
                        const videoSupport = inspectAgentOutputVideoSupport({
                          output: displayedOutput,
                          agentId,
                          channelOutputs,
                          platformProfile
                        });
                        const result = {
                          ...displayedOutput.result,
                          type: displayedOutput.result.type ?? videoSupport.outputCategory
                        };
                        return (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <ContentTypeBadge
                              category={result.type}
                              testId={`output-content-type-badge-${agentId}`}
                            />
                            {result.type !== 'video' && (
                              <span
                                data-testid={`no-video-support-badge-${agentId}`}
                                title="Tính năng này chỉ khả dụng cho các nội dung định dạng video"
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-300"
                              >
                                <AlertCircle className="w-3 h-3 text-amber-600 shrink-0" />
                                <span>{videoSupport.warningBadgeVi}</span>
                              </span>
                            )}
                          </div>
                        );
                      })()}
                    </div>

                    {/* Nút Xem JSON, Copy, Xem ngữ cảnh của bản này, Render Video & Xuất Audio/Video (disabled={result.type !== 'video'}), Duyệt và chuyển bước */}
                    <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto">
                      {(() => {
                        const videoSupport = inspectAgentOutputVideoSupport({
                          output: displayedOutput,
                          channelOutputs,
                          platformProfile
                        });
                        const result = {
                          ...displayedOutput.result,
                          type: displayedOutput.result.type ?? videoSupport.outputCategory
                        };
                        const isVideoDisabled = result.type !== 'video';
                        const tooltipText = isVideoDisabled
                          ? 'Tính năng này chỉ khả dụng cho các nội dung định dạng video'
                          : 'Mở bước Render Video cho đầu ra này';
                        return (
                          <>
                            <span className={result.type !== 'video' ? 'hidden xl:inline-flex' : 'inline-flex'} title={tooltipText}>
                              <button
                                type="button"
                                disabled={result.type !== 'video'}
                                data-testid={`render-video-btn-${agentId}`}
                                title={tooltipText}
                                onClick={() => onNavigateTab?.('calendar')}
                                className="w-full sm:w-auto justify-center inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[44px] sm:min-h-[34px] text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:bg-slate-100 disabled:text-slate-400 disabled:border-slate-200 disabled:cursor-not-allowed rounded-lg whitespace-nowrap shrink-0"
                              >
                                <Play className="w-3.5 h-3.5 shrink-0" />
                                <span>Render Video</span>
                              </button>
                            </span>
                            <span className={result.type !== 'video' ? 'hidden xl:inline-flex' : 'inline-flex'} title={tooltipText}>
                              <button
                                type="button"
                                disabled={result.type !== 'video'}
                                data-testid={`export-audio-video-btn-${agentId}`}
                                title={tooltipText}
                                onClick={() => onNavigateTab?.('calendar')}
                                className="w-full sm:w-auto justify-center inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[44px] sm:min-h-[34px] text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:bg-slate-100 disabled:text-slate-400 disabled:border-slate-200 disabled:cursor-not-allowed rounded-lg whitespace-nowrap shrink-0"
                              >
                                <Play className="w-3.5 h-3.5 shrink-0" />
                                <span>Xuất Audio/Video</span>
                              </button>
                            </span>
                          </>
                        );
                      })()}

                      <button
                        type="button"
                        onClick={() => openContextPreview(agentId, displayedOutput)}
                        className="w-full sm:w-auto justify-center inline-flex items-center px-2.5 py-1.5 min-h-[44px] sm:min-h-[34px] text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg whitespace-normal sm:whitespace-nowrap text-center leading-snug shrink-0"
                      >
                        Ngữ cảnh bản v{displayedOutput.version}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setShowJsonMap((prev) => ({ ...prev, [agentId]: !prev[agentId] }))
                        }
                        className="w-full sm:w-auto justify-center inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[44px] sm:min-h-[34px] text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg whitespace-normal sm:whitespace-nowrap shrink-0"
                      >
                        <Code className="w-3.5 h-3.5 shrink-0" />
                        <span>{showRawJson ? 'Ẩn JSON' : 'Xem JSON'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(
                            JSON.stringify(displayedOutput.result, null, 2)
                          );
                          setCopiedId(displayedOutput.id);
                          setTimeout(() => setCopiedId(null), 1500);
                        }}
                        className="col-span-2 sm:col-span-1 w-full sm:w-auto justify-center inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[44px] sm:min-h-[34px] text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg whitespace-normal sm:whitespace-nowrap shrink-0"
                      >
                        {copiedId === displayedOutput.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        ) : (
                          <Copy className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>Copy JSON</span>
                      </button>

                      {displayedOutput.status !== 'approved' ? (
                        <button
                          type="button"
                          disabled={approvingAgentId === agentId || syncingPlanner}
                          data-testid={`approve-button-${agentId}`}
                          onClick={async () => {
                            setApprovingAgentId(agentId);
                            try {
                              await onApproveOutput(displayedOutput);
                              if (agentId === 'planner') {
                                setSyncFeedbackBanner(
                                  `Đã duyệt Kế hoạch 30 ngày (v${displayedOutput.version}) và đồng bộ 30 mục sang Lịch nội dung!`
                                );
                                window.setTimeout(() => setSyncFeedbackBanner(null), 5000);
                              }
                            } finally {
                              setApprovingAgentId(null);
                            }
                          }}
                          aria-label={`Duyệt và chuyển bước cho ${cfg.name}`}
                          className="col-span-2 sm:col-span-1 w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[44px] sm:min-h-[36px] text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg transition-colors whitespace-normal sm:whitespace-nowrap text-left sm:text-center leading-snug shrink-0"
                        >
                          {approvingAgentId === agentId ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span>
                            {approvingAgentId === agentId
                              ? 'Đang duyệt & đồng bộ...'
                              : agentId === 'planner'
                              ? 'Duyệt & Đưa vào Lịch 30 ngày'
                              : 'Duyệt và chuyển bước'}
                          </span>
                        </button>
                      ) : (
                        <span
                          data-testid={`approved-badge-${agentId}`}
                          className="col-span-2 sm:col-span-1 w-full sm:w-auto justify-center inline-flex items-center gap-1 px-3 py-1.5 min-h-[40px] sm:min-h-[34px] text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg whitespace-nowrap shrink-0"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Đã duyệt</span>
                        </span>
                      )}

                      {agentId === 'planner' && onSyncPlannerToCalendar && (
                        <button
                          type="button"
                          disabled={syncingPlanner || approvingAgentId === 'planner'}
                          data-testid="sync-planner-to-calendar-btn"
                          onClick={async () => {
                            setSyncingPlanner(true);
                            try {
                              await onSyncPlannerToCalendar(displayedOutput);
                              onNavigateTab?.('calendar');
                            } finally {
                              setSyncingPlanner(false);
                            }
                          }}
                          className="col-span-2 sm:col-span-1 w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[36px] text-xs font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 disabled:opacity-60 border border-blue-200 rounded-lg transition-colors whitespace-normal sm:whitespace-nowrap text-left sm:text-center leading-snug shrink-0"
                        >
                          {syncingPlanner && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
                          <span>
                            {syncingPlanner
                              ? 'Đang đồng bộ 30 mục...'
                              : 'Đồng bộ 30 mục sang Lịch nội dung →'}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Trình hiển thị JSON thô (nếu bật) hoặc Trình hiển thị chung hiển thị tự nhiên theo trang */}
                  {showRawJson ? (
                    <pre className="p-4 bg-slate-900 text-slate-100 text-xs rounded-lg overflow-x-auto font-mono">
                      {JSON.stringify(displayedOutput.result, null, 2)}
                    </pre>
                  ) : (
                    <UniversalOutputViewer
                      result={displayedOutput.result}
                      platformName={platformProfile.name}
                    />
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>

      {/* Điều hướng nhanh sang các không gian làm việc Giai đoạn B, C, D (Thu gọn thành Accordion mặc định để không rối mắt) */}
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-800">
              Chuyển nhanh sang Agent Giai đoạn B · C · D ({GD2_PREVIEW_AGENTS.length} Agent)
            </span>
            <span className="hidden sm:inline text-[11px] text-slate-500">
              · Kịch bản, Đóng gói, Ảnh/Canvas, Video/Audio, QA, Xuất bản, Analytics & Chuyển đổi
            </span>
          </div>
          <button
            type="button"
            data-testid="toggle-pipeline-quick-nav-btn"
            aria-expanded={showQuickNavSection}
            onClick={() => setShowQuickNavSection((prev) => !prev)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] sm:min-h-[32px] text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <span>{showQuickNavSection ? 'Thu gọn danh sách' : 'Mở danh sách 10 Agent'}</span>
            {showQuickNavSection ? (
              <ChevronUp className="w-3.5 h-3.5 text-slate-600" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-slate-600" />
            )}
          </button>
        </div>

        {showQuickNavSection && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-2 border-t border-slate-100">
            {GD2_PREVIEW_AGENTS.map((id) => {
              const c = DEFAULT_AGENTS_CONFIG[id];
              const targetTab =
                id === 'analytics'
                  ? 'analytics'
                  : id === 'adapter'
                  ? 'convert'
                  : 'calendar';
              const isVideoButtonDisabled =
                (id === 'video_gen' || id === 'video_edit') && !pipelineMediaSummary.hasVideoContent;
              const navSupport = inspectAgentOutputVideoSupport({
                agentId: id,
                channelOutputs,
                platformProfile
              });
              return (
                <button
                  key={id}
                  type="button"
                  disabled={isVideoButtonDisabled}
                  data-testid={`pipeline-quick-nav-${id}`}
                  onClick={() => onNavigateTab?.(targetTab)}
                  title={
                    isVideoButtonDisabled
                      ? 'Tính năng này chỉ khả dụng cho các nội dung định dạng video'
                      : c.shortDescription
                  }
                  className="flex flex-col items-start justify-between gap-1.5 p-2.5 min-h-[44px] text-left text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 disabled:bg-slate-100 disabled:text-slate-400 disabled:border-slate-200 disabled:cursor-not-allowed border border-slate-200 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <span className="w-full flex items-center justify-between gap-1.5 font-semibold text-slate-900">
                    <span className="truncate">{c.name}</span>
                    {isVideoButtonDisabled ? (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                        Không hỗ trợ video
                      </span>
                    ) : (
                      <span className="text-blue-600 font-semibold shrink-0">→</span>
                    )}
                  </span>
                  <div className="flex items-center justify-between w-full gap-2">
                    <ContentTypeBadge
                      category={navSupport.outputCategory}
                      testId={`quick-nav-content-type-badge-${id}`}
                    />
                    <span className="text-[11px] text-slate-500 truncate">{c.shortDescription}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal Xem ngữ cảnh đã gửi (Mục 8 & T3) */}
      {contextModalData && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={contextModalData.title}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full max-h-[85vh] flex flex-col shadow-xl">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">{contextModalData.title}</h3>
                <p className="text-xs text-slate-500">
                  Chỉ chứa &lt;channel_profile&gt;, &lt;platform_profile&gt;, &lt;approved_context&gt; và &lt;task&gt;. Tuyệt đối không chứa khóa API hay lịch sử hội thoại.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setContextModalData(null)}
                aria-label="Đóng cửa sổ ngữ cảnh"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto flex-1">
              <pre
                data-testid="context-xml-preview"
                className="p-4 bg-slate-900 text-slate-100 text-xs rounded-lg overflow-x-auto whitespace-pre-wrap font-mono leading-relaxed"
              >
                {contextModalData.contextXml}
              </pre>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-between">
              <span className="text-xs text-slate-500 tabular-nums">
                Độ dài: {contextModalData.contextXml.length} ký tự
              </span>
              <button
                type="button"
                onClick={() => setContextModalData(null)}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
