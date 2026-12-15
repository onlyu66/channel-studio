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
  FileJson,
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
  CalendarItem,
  Channel,
  PlatformProfile
} from '../types/domain';
import {
  AgentProcessingProgress,
  buildAgentContextXml,
  canRunAgentStep,
  computeAgentProcessingProgress,
  computeElapsedSecondsFromStart,
  formatDateTimeVN,
  getContentTypeBadgeMeta,
  inspectAgentOutputVideoSupport,
  resolvePipelineContentMediaSummary
} from '../utils/contextBuilder';
import { UniversalOutputViewer } from './UniversalOutputViewer';
import { AgentOutputUsageGuide } from './AgentOutputUsageGuide';
import { ChannelDriveStructureBanner } from './ChannelDriveStructureBanner';
import { computeEffectiveOutputStatus } from '../lib/data/schemas';
import { setFirestoreActiveOperation } from '../utils/firestoreMetrics';
import { hasValidDriveToken } from '../services/googleDriveService';
import { reconcileChannelDriveAssets } from '../services/driveUploadQueue';
import { auditChannelPipelineConsistency } from '../utils/pipelineConsistencyAuditor';
import { PipelineConsistencyBanner } from './PipelineConsistencyBanner';
import {
  buildChannelScopedNoteKey,
  evaluateRedoNoteControlState,
  resolveContextPreviewDecision,
  resolveEffectiveRunNotes
} from '../utils/agentRevisionHelper';
import { computeAgentUpstreamSyncState } from '../utils/agentSyncNoticeHelper';
import {
  isNonVideoContentFormat,
  resolveEffectiveVideoDurationPolicy
} from '../config/durationPresets';
import {
  buildAgentOutputAiEditPrompt,
  copyTextToClipboardSafe
} from '../utils/agentJsonEditPromptHelper';

interface PipelineViewProps {
  channel?: Channel;
  platformProfile?: PlatformProfile;
  outputs: AgentOutput[];
  items?: CalendarItem[];
  runningAgents: Record<string, boolean>;
  runningAgentStartedAt?: Record<string, number>;
  activeStepTab?: 'all' | AgentId;
  onActiveStepTabChange?: (tab: 'all' | AgentId) => void;
  agentErrors: Record<string, { message: string; retryable: boolean } | null>;
  onRunAgent: (
    agentId: AgentId,
    notes: string,
    options?: { forceFresh?: boolean; baseVersion?: number }
  ) => Promise<void>;
  onCancelAgent?: (agentId: AgentId, itemId?: string | null) => void;
  onApproveOutput: (output: AgentOutput) => Promise<void>;
  onOpenImportJson?: (target: {
    agentId: AgentId;
    itemId?: string | null;
    item?: CalendarItem | null;
    adapterMode?: 'REPURPOSE' | 'MIGRATE';
    existingOutput?: AgentOutput | null;
  }) => void;
  onSyncPlannerToCalendar?: (plannerOutput: AgentOutput) => Promise<void>;
  onRebuildPipelineState?: () => Promise<void>;
  onLoadVersionHistory?: (agentId: AgentId, itemId?: string | null) => Promise<void>;
  onNavigateTab?: (tab: string) => void;
}

const GD1_ACTIVE_AGENTS: AgentId[] = ['research', 'strategy', 'planner'];
// Bộ nhớ mốc thời gian dự phòng ở cấp module cho trường hợp simulateRunning hoặc caller không truyền runningAgentStartedAt
const fallbackRunningStartedAtMap = new Map<string, number>();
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
      return { label: 'Chưa chạy', colorClass: 'text-slate-500 dark:text-[#8B98AB]' };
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
      ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 border-indigo-200 dark:border-indigo-500/35'
      : category === 'image'
      ? 'bg-purple-50 dark:bg-purple-500/15 text-purple-800 dark:text-purple-300 border-purple-200 dark:border-purple-500/35'
      : 'bg-slate-100 dark:bg-[#1F2631] text-slate-700 dark:text-slate-300 border-slate-300 dark:border-[#394457]';

  return (
    <span
      data-testid={testId}
      title={meta.descriptionVi}
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border shrink-0 ${styleClass}`}
    >
      {category === 'video' ? (
        <Video className="w-3 h-3 text-indigo-600 dark:text-indigo-400 shrink-0" />
      ) : category === 'image' ? (
        <ImageIcon className="w-3 h-3 text-purple-600 dark:text-purple-400 shrink-0" />
      ) : (
        <FileText className="w-3 h-3 text-slate-600 dark:text-slate-400 shrink-0" />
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
      className="p-4 bg-blue-50/40 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/35 rounded-xl space-y-4"
    >
      {/* Thanh tiến trình & Trạng thái thời gian thực */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-blue-600 text-white shrink-0">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            </span>
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Đang tạo phiên bản v{nextVersion} cho {agentName}
              </div>
              <div className="text-[11px] text-blue-800 dark:text-blue-300">
                {activeStage.label}: {activeStage.detail}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs tabular-nums">
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white dark:bg-[#161B22] border border-blue-200 dark:border-blue-500/35 text-slate-700 dark:text-slate-300 font-medium">
              <Clock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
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
          className="w-full h-2 bg-blue-100 dark:bg-blue-500/20 rounded-full overflow-hidden"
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
                  ? 'bg-white dark:bg-[#262F3F] border-blue-300 dark:border-blue-500/45 text-slate-900 dark:text-slate-100 shadow-xs'
                  : isCompleted
                  ? 'bg-emerald-50/60 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/35 text-emerald-950 dark:text-emerald-200'
                  : 'bg-white/60 dark:bg-[#161B22]/60 border-slate-200 dark:border-[#2A3240] text-slate-400 dark:text-slate-500'
              }`}
            >
              <div className="flex items-center gap-1.5 font-semibold">
                {isCompleted ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : isActive ? (
                  <RefreshCw className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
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
        <div className="p-3.5 bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-lg space-y-2.5">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-[#212836] pb-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Lớp Core — Tài sản chiến lược dùng lại
            </span>
            <span className="text-[11px] text-blue-600 dark:text-blue-400 font-medium animate-pulse">
              Đang tổng hợp ({progress.expectedCoreFields.length} mục)...
            </span>
          </div>
          <div className="space-y-2">
            {progress.expectedCoreFields.map((field) => (
              <div
                key={field.key}
                className="p-2.5 bg-slate-50 dark:bg-[#1C222D] border border-slate-100 dark:border-[#212836] rounded-md space-y-1.5 animate-pulse"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">{field.label}</span>
                  <span className="h-2 w-12 bg-slate-200 dark:bg-[#2A3240] rounded" />
                </div>
                <div className="h-2.5 w-5/6 bg-slate-200 dark:bg-[#2A3240] rounded" />
                <div className="h-2.5 w-2/3 bg-slate-200/70 dark:bg-[#2A3240]/70 rounded" />
              </div>
            ))}
          </div>
        </div>

        <div className="p-3.5 bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-lg space-y-2.5">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-[#212836] pb-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Lớp Nền tảng — Thiết lập riêng cho {platformName}
            </span>
            <span className="text-[11px] text-blue-600 dark:text-blue-400 font-medium animate-pulse">
              Đang chuẩn hóa ({progress.expectedPlatformFields.length} mục)...
            </span>
          </div>
          <div className="space-y-2">
            {progress.expectedPlatformFields.map((field) => (
              <div
                key={field.key}
                className="p-2.5 bg-slate-50 dark:bg-[#1C222D] border border-slate-100 dark:border-[#212836] rounded-md space-y-1.5 animate-pulse"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">{field.label}</span>
                  <span className="h-2 w-14 bg-slate-200 dark:bg-[#2A3240] rounded" />
                </div>
                <div className="h-2.5 w-4/5 bg-slate-200 dark:bg-[#2A3240] rounded" />
                <div className="h-2.5 w-3/5 bg-slate-200/70 dark:bg-[#2A3240]/70 rounded" />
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
      'px-4 py-2 text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 dark:disabled:bg-[#232B39] disabled:text-slate-500 dark:disabled:text-slate-500 rounded-lg cursor-pointer',
    redo:
      'px-3.5 py-2 text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 dark:disabled:bg-[#232B39] disabled:text-slate-500 dark:disabled:text-slate-500 rounded-lg',
    stale:
      'px-3 py-1.5 text-white bg-orange-600 hover:bg-orange-700 disabled:bg-slate-300 dark:disabled:bg-[#232B39] disabled:text-slate-500 dark:disabled:text-slate-500 rounded-lg',
    retry:
      'px-3.5 py-1.5 text-white bg-red-600 hover:bg-red-700 disabled:bg-slate-300 dark:disabled:bg-[#232B39] disabled:text-slate-500 dark:disabled:text-slate-500 rounded-lg'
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
          ? 'sm:min-w-[225px] px-4 py-2 bg-blue-50 dark:bg-blue-500/15 text-blue-900 dark:text-blue-200 border border-blue-300 dark:border-blue-500/45 rounded-lg shadow-xs cursor-wait'
          : idleVariantClasses[variant]
      }`}
    >
      {isRunning && (
        <>
          {/* Lớp phủ Indeterminate Skeleton Loader nhấp nháy trên nền nút thực thi */}
          <span
            aria-hidden="true"
            data-testid={`${baseTestId}-skeleton`}
            className="absolute inset-0 bg-blue-100/60 dark:bg-blue-500/20 animate-pulse pointer-events-none"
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
          <Loader2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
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
  items = [],
  runningAgents,
  runningAgentStartedAt,
  activeStepTab: controlledActiveStepTab,
  onActiveStepTabChange,
  agentErrors,
  onRunAgent,
  onCancelAgent,
  onApproveOutput,
  onOpenImportJson,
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
  const [copiedAiPromptId, setCopiedAiPromptId] = useState<string | null>(null);
  const [aiCopyError, setAiCopyError] = useState<string | null>(null);
  const copiedAiPromptTimerRef = React.useRef<number | null>(null);
  const aiCopyErrorTimerRef = React.useRef<number | null>(null);
  const [clockNowMs, setClockNowMs] = useState<number>(() => Date.now());
  const [approvingAgentId, setApprovingAgentId] = useState<AgentId | null>(null);
  const [syncingPlanner, setSyncingPlanner] = useState(false);
  const [rebuildingState, setRebuildingState] = useState(false);
  const [syncFeedbackBanner, setSyncFeedbackBanner] = useState<string | null>(null);
  const [contextModalData, setContextModalData] = useState<{
    title: string;
    contextXml: string;
  } | null>(null);
  const [localActiveStepTab, setLocalActiveStepTab] = useState<'all' | AgentId>('research');
  const activeStepTab = controlledActiveStepTab ?? localActiveStepTab;
  const setActiveStepTab = onActiveStepTabChange ?? setLocalActiveStepTab;
  const [showQuickNavSection, setShowQuickNavSection] = useState<boolean>(false);
  const runningBaseVersionRef = React.useRef<Record<string, number>>({});
  const prevLatestVersionRef = React.useRef<Record<string, number>>({});

  useEffect(() => {
    return () => {
      if (copiedAiPromptTimerRef.current) window.clearTimeout(copiedAiPromptTimerRef.current);
      if (aiCopyErrorTimerRef.current) window.clearTimeout(aiCopyErrorTimerRef.current);
    };
  }, []);

  const handleCopyAiEditPrompt = async (agentId: AgentId, output: AgentOutput) => {
    const isNonVideo = isNonVideoContentFormat(undefined, platformProfile);
    const durationPolicy =
      agentId === 'planner' && channel
        ? resolveEffectiveVideoDurationPolicy({
            channelPreset: channel.profile.targetDurationPreset,
            channelCustomSec: channel.profile.targetDurationCustomSec
          })
        : null;
    const promptText = buildAgentOutputAiEditPrompt({
      agentId,
      currentResult: output.result,
      channelContext: {
        name: channel?.name,
        platformName: platformProfile?.name,
        niche: channel?.profile?.niche,
        contentGenre: channel?.profile?.contentGenre,
        tone: channel?.profile?.tone
      },
      targetDurationPolicy: durationPolicy,
      isNonVideoFormat: isNonVideo
    });
    const ok = await copyTextToClipboardSafe(promptText);
    if (ok) {
      setAiCopyError(null);
      setCopiedAiPromptId(output.id);
      if (copiedAiPromptTimerRef.current) window.clearTimeout(copiedAiPromptTimerRef.current);
      copiedAiPromptTimerRef.current = window.setTimeout(() => {
        setCopiedAiPromptId(null);
      }, 2000);
    } else {
      setAiCopyError(
        'Không thể tự động sao chép prompt vào clipboard. Hãy cấp quyền clipboard hoặc mở "Xem JSON" để sao chép thủ công.'
      );
      if (aiCopyErrorTimerRef.current) window.clearTimeout(aiCopyErrorTimerRef.current);
      aiCopyErrorTimerRef.current = window.setTimeout(() => {
        setAiCopyError(null);
      }, 4000);
    }
  };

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

  // Tự động chọn phiên bản mới nhất vừa được sinh ra, dọn ghi chú làm lại đã dùng xong và cập nhật mốc version theo từng kênh
  useEffect(() => {
    const chId = channel?.id || 'none';
    for (const id of GD1_ACTIVE_AGENTS) {
      const scopedVerKey = `${chId}:${id}`;
      const noteKey = buildChannelScopedNoteKey(chId, id);
      const curVer = latestVersionByAgent[id] || 0;
      const prevVer = prevLatestVersionRef.current[scopedVerKey];
      if (prevVer !== undefined && curVer > prevVer) {
        setSelectedVersionMap((prev) => ({ ...prev, [id]: curVer }));
        // Phiên bản mới đã sinh thành công -> xóa nháp ghi chú và thu gọn hộp Làm lại kèm ghi chú
        setRedoNotesMap((prev) => {
          if (!prev[noteKey]) return prev;
          const next = { ...prev };
          delete next[noteKey];
          return next;
        });
        setShowRedoInputMap((prev) => {
          if (!prev[noteKey]) return prev;
          return { ...prev, [noteKey]: false };
        });
      }
      prevLatestVersionRef.current[scopedVerKey] = curVer;

      if (runningAgents[id]) {
        if (runningBaseVersionRef.current[id] === undefined) {
          runningBaseVersionRef.current[id] = curVer;
        }
      } else {
        delete runningBaseVersionRef.current[id];
      }
    }
  }, [channel?.id, latestVersionByAgent, runningAgents]);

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

  // Đồng bộ mốc thời gian dự phòng cho các agent đang chạy (kể cả simulateRunning) và dọn khi chạy xong
  useEffect(() => {
    const now = Date.now();
    for (const id of GD1_ACTIVE_AGENTS) {
      if (!effectiveRunningAgents[id]) {
        fallbackRunningStartedAtMap.delete(id);
      } else if (!runningAgentStartedAt?.[id] && !fallbackRunningStartedAtMap.has(id)) {
        fallbackRunningStartedAtMap.set(id, now);
      }
    }
    if (hasAnyRunning) {
      setClockNowMs(now);
    }
  }, [effectiveRunningAgents, runningAgentStartedAt, hasAnyRunning]);

  useEffect(() => {
    if (!hasAnyRunning) return;
    const timer = window.setInterval(() => {
      setClockNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasAnyRunning]);

  const channelConsistencyReport = useMemo(() => {
    if (!channel || !platformProfile) return null;
    return auditChannelPipelineConsistency({
      channel,
      platformProfile,
      outputs: channelOutputs,
      items
    });
  }, [channel, platformProfile, channelOutputs, items]);

  if (!channel || !platformProfile) {
    return (
      <div className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-8 text-center">
        <p className="text-sm text-slate-600 dark:text-slate-400">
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

  const openContextPreview = (
    agentId: AgentId,
    displayedOutput?: AgentOutput,
    forceLive = false
  ) => {
    const noteKey = buildChannelScopedNoteKey(channel.id, agentId);
    const hasVersions = channelOutputs.some((o) => o.agentId === agentId);
    const decision = resolveContextPreviewDecision({
      isRedoBoxVisible: Boolean(showRedoInputMap[noteKey]),
      isInitialRun: !hasVersions,
      draftNotes: redoNotesMap[noteKey] || '',
      displayedOutput
    });
    const useLive = forceLive || decision.mode === 'live_next_run';
    if (!useLive && displayedOutput?.contextSent) {
      setContextModalData({
        title: `Ngữ cảnh đã gửi (v${displayedOutput.version}) — ${DEFAULT_AGENTS_CONFIG[agentId].name}`,
        contextXml: displayedOutput.contextSent
      });
      return;
    }
    const effectiveNotes = useLive ? decision.effectiveNotes : '';
    const built = buildAgentContextXml({
      agentId,
      channel,
      platformProfile,
      approvedOutputs: channelOutputs.filter((o) => o.status === 'approved'),
      notes: effectiveNotes,
      previousOutput: effectiveNotes ? displayedOutput || null : null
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
      {channelConsistencyReport && channelOutputs.length > 0 && (
        <PipelineConsistencyBanner
          report={channelConsistencyReport}
          onJumpToStep={(stepId) => {
            setActiveStepTab(stepId);
          }}
          onApplyFixNote={(stepId, fixNoteVi) => {
            const noteKey = buildChannelScopedNoteKey(channel.id, stepId);
            setActiveStepTab(stepId);
            setRedoNotesMap((prev) => ({ ...prev, [noteKey]: fixNoteVi }));
            setShowRedoInputMap((prev) => ({ ...prev, [noteKey]: true }));
          }}
        />
      )}

      {/* Tiêu đề Pipeline + Thanh Stepper Ngang 3 Bước (Research -> Strategy -> Planner) */}
      <div className="bg-white dark:bg-[#161B22] border border-slate-200/90 dark:border-[#2A3240]/90 rounded-xl px-4 py-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 tracking-tight">
                Pipeline Điều phối · {channel.name}
              </h2>
              <span
                data-testid="pipeline-media-summary-badge"
                className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                  pipelineMediaSummary.hasVideoContent
                    ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-200/80 dark:border-blue-500/35'
                    : 'bg-slate-50 dark:bg-[#1C222D] text-slate-600 dark:text-slate-400 border-slate-200/80 dark:border-[#2A3240]/80'
                }`}
              >
                {pipelineMediaSummary.summaryBadgeVi}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-[#8B98AB] mt-0.5">
              {platformProfile.name} · {channel.channelType}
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
              className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[40px] sm:min-h-[34px] text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] hover:bg-slate-50 dark:hover:bg-[#1F2631] disabled:opacity-50 border border-slate-200/90 dark:border-[#2A3240]/90 rounded-lg transition-colors whitespace-normal sm:whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${rebuildingState ? 'animate-spin' : ''}`} />
              <span>{rebuildingState ? 'Đang đồng bộ trạng thái...' : 'Đồng bộ lại trạng thái'}</span>
            </button>
          )}
        </div>

        {/* Thanh Stepper Ngang chuyển nhanh giữa 3 bước GĐ1 hoặc xem tất cả */}
        <div
          data-testid="pipeline-horizontal-stepper"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-1 p-1 bg-slate-100/90 dark:bg-[#1F2631]/90 border border-slate-200/70 dark:border-[#2A3240]/70 rounded-lg"
        >
          {GD1_ACTIVE_AGENTS.map((agId) => {
            const cfg = DEFAULT_AGENTS_CONFIG[agId];
            const vers = channelOutputs
              .filter((o) => o.agentId === agId)
              .sort((a, b) => b.version - a.version);
            const latest = vers[0];
            const isRun = Boolean(effectiveRunningAgents[agId]);
            const isTabSelected = activeStepTab === agId;
            const tabSyncState = computeAgentUpstreamSyncState({
              output: latest,
              channel,
              channelOutputs,
              itemId: null
            });
            const isTabNeedsSync = Boolean(latest && (latest.status === 'stale' || tabSyncState.needsSync));
            return (
              <button
                key={agId}
                type="button"
                data-testid={`pipeline-step-tab-${agId}`}
                title={isTabNeedsSync ? tabSyncState.headlineVi : undefined}
                onClick={() => setActiveStepTab(agId)}
                className={`flex items-center justify-between gap-2 px-3 py-2 min-h-[40px] sm:min-h-[36px] rounded-md text-xs font-semibold transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                  isTabSelected
                    ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 shadow-2xs ring-1 ring-slate-200/90 dark:ring-[#394457]'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-white/60 dark:hover:bg-[#1F2631]/60'
                }`}
              >
                <span className="truncate">{cfg.name}</span>
                <span
                  className={`inline-flex items-center gap-1 text-[11px] font-mono tabular-nums font-medium shrink-0 ${
                    isRun
                      ? 'text-blue-600 dark:text-blue-400'
                      : isTabNeedsSync
                        ? 'text-orange-700 dark:text-orange-300'
                        : latest?.status === 'approved'
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : latest
                            ? 'text-amber-700 dark:text-amber-300'
                            : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {isRun
                    ? 'Đang chạy...'
                    : isTabNeedsSync && latest
                      ? `v${latest.version} · Cần đồng bộ`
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
            className={`px-3 py-2 min-h-[40px] sm:min-h-[36px] rounded-md text-xs font-medium transition-all whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
              activeStepTab === 'all'
                ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 font-semibold shadow-2xs ring-1 ring-slate-200/90 dark:ring-[#394457]'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-white/60 dark:hover:bg-[#1F2631]/60'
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
          className="p-2.5 bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/35 rounded-lg text-xs text-emerald-900 dark:text-emerald-200 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="flex items-center gap-1.5 font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>{syncFeedbackBanner}</span>
          </span>
          {onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab('calendar')}
              className="font-semibold text-emerald-800 dark:text-emerald-300 hover:text-emerald-950 dark:hover:text-emerald-200 underline whitespace-nowrap"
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
          const startedAtMs = isRunning
            ? runningAgentStartedAt?.[agentId] ??
              fallbackRunningStartedAtMap.get(agentId) ??
              (() => {
                const now = Date.now();
                fallbackRunningStartedAtMap.set(agentId, now);
                return now;
              })()
            : null;
          const elapsedSecs = isRunning
            ? computeElapsedSecondsFromStart(startedAtMs, clockNowMs)
            : 0;
          const processingProgress = computeAgentProcessingProgress(agentId, elapsedSecs);
          const nextVersionNum = (latestVersion?.version || 0) + 1;
          const lockCheck = canRunAgentStep(agentId, channelOutputs, null);
          const statusMeta = getStatusText(displayedOutput?.status, isRunning);
          const errObj = agentErrors[agentId];
          const noteKey = buildChannelScopedNoteKey(channel.id, agentId);
          const redoNotes = redoNotesMap[noteKey] || '';
          const showRedo = Boolean(showRedoInputMap[noteKey]);
          const effectiveRunNotes = resolveEffectiveRunNotes({
            isRedoBoxVisible: showRedo,
            isInitialRun: versions.length === 0,
            draftNotes: redoNotes
          });
          const redoControlState = evaluateRedoNoteControlState({
            hasVersions: versions.length > 0,
            lockAllowed: lockCheck.allowed,
            lockReason: lockCheck.reason,
            isRunning
          });
          const showRawJson = Boolean(showJsonMap[agentId]);

          const isHiddenByStepTab = activeStepTab !== 'all' && activeStepTab !== agentId;

          return (
            <article
              key={agentId}
              data-testid={`step-card-${agentId}`}
              className={`${isHiddenByStepTab ? 'hidden' : ''} bg-white dark:bg-[#161B22] border rounded-xl p-4 space-y-3.5 transition-colors ${
                isRunning ? 'border-blue-300 dark:border-blue-500/45 ring-1 ring-blue-100' : 'border-slate-200 dark:border-[#2A3240]'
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

                return (
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 dark:border-[#212836] pb-4">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">{cfg.name}</h3>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className={`text-xs ${statusMeta.colorClass}`} data-testid={`status-${agentId}`}>
                          {statusMeta.label}
                        </span>
                        {displayedOutput?.inherited && (
                          <>
                            <span aria-hidden="true" className="text-slate-300">·</span>
                            <span className="text-xs text-blue-700 dark:text-blue-300">Đã duyệt (kế thừa)</span>
                          </>
                        )}
                        {displayedOutput && (
                          <>
                            <span aria-hidden="true" className="text-slate-300">·</span>
                            <span className="text-xs text-slate-500 dark:text-[#8B98AB] tabular-nums">
                              Phiên bản v{displayedOutput.version} ({formatDateTimeVN(displayedOutput.createdAt)})
                            </span>
                          </>
                        )}
                      </div>

                      {/* Nhãn nhỏ (badge) hiển thị loại nội dung ('Văn bản', 'Ảnh', 'Video') phía dưới tiêu đề mỗi kết quả agent */}
                      <div className="flex flex-wrap items-center gap-2">
                        <ContentTypeBadge
                          category={result.type}
                          testId={`content-type-badge-${agentId}`}
                        />
                        <p className="text-xs text-slate-500 dark:text-[#8B98AB]">{cfg.shortDescription}</p>
                      </div>
                    </div>

                    {/* Nhóm nút điều khiển chính */}
                    <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                      <button
                        type="button"
                        onClick={() => openContextPreview(agentId, displayedOutput, true)}
                        aria-label={`Xem ngữ cảnh sẽ gửi của ${cfg.name}`}
                        className="flex-1 sm:flex-initial justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[32px] text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] rounded-lg transition-colors whitespace-normal sm:whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      >
                        <Eye className="w-3.5 h-3.5 shrink-0" />
                        <span>Xem ngữ cảnh sẽ gửi</span>
                      </button>

                      {onOpenImportJson && (
                        <button
                          type="button"
                          data-testid={`import-json-button-${agentId}`}
                          disabled={isRunning}
                          onClick={() =>
                            onOpenImportJson({
                              agentId,
                              itemId: null,
                              existingOutput: displayedOutput || null
                            })
                          }
                          aria-label={`Import JSON cho ${cfg.name}`}
                          title={
                            isRunning
                              ? 'Đang chạy ngầm — hãy chờ hoàn tất hoặc hủy trước khi Import JSON'
                              : `Nạp trực tiếp JSON chuẩn cho ${cfg.name} (không gọi AI)`
                          }
                          className="flex-1 sm:flex-initial justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[32px] text-xs font-medium text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 border border-indigo-200 dark:border-indigo-500/35 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-normal sm:whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                        >
                          <FileJson className="w-3.5 h-3.5 shrink-0" />
                          <span>Import JSON</span>
                        </button>
                      )}

                      {versions.length > 0 && (
                        <button
                          type="button"
                          data-testid={`toggle-redo-note-${agentId}`}
                          disabled={!redoControlState.canToggleRedo}
                          title={redoControlState.disabledReasonVi}
                          onClick={() =>
                            setShowRedoInputMap((prev) => ({ ...prev, [noteKey]: !prev[noteKey] }))
                          }
                          aria-expanded={showRedo}
                          aria-label={`Làm lại kèm ghi chú cho ${cfg.name}`}
                          className={`flex-1 sm:flex-initial justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[32px] text-xs font-medium disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-normal sm:whitespace-nowrap shrink-0 border ${
                            showRedo
                              ? 'bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 border-indigo-300 dark:border-indigo-500/50'
                              : 'text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] border-transparent'
                          }`}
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
                        onClick={() =>
                          onRunAgent(
                            agentId,
                            effectiveRunNotes,
                            effectiveRunNotes && displayedOutput
                              ? { baseVersion: displayedOutput.version }
                              : undefined
                          )
                        }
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
                          className="w-full sm:w-auto justify-center inline-flex items-center gap-1 px-3 py-2 min-h-[44px] sm:min-h-[36px] text-xs font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 hover:bg-red-100 dark:hover:bg-red-500/25 border border-red-200 dark:border-red-500/35 rounded-lg transition-colors whitespace-nowrap shrink-0"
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
                  className="p-3 bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-lg flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400"
                >
                  <Lock className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0" />
                  <span>{lockCheck.reason}</span>
                </div>
              )}

              {/* Cảnh báo cần đồng bộ khi bước trước hoặc nền tảng kênh vừa thay đổi */}
              {(() => {
                const stepSyncState = computeAgentUpstreamSyncState({
                  output: displayedOutput,
                  channel,
                  channelOutputs,
                  itemId: null
                });
                if (!stepSyncState.needsSync) return null;
                return (
                  <div
                    data-testid={`pipeline-sync-banner-${agentId}`}
                    className="p-3 bg-orange-50 dark:bg-orange-500/15 border border-orange-200 dark:border-orange-500/35 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-orange-900 dark:text-orange-200"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-semibold text-orange-950 dark:text-orange-100">
                        {stepSyncState.headlineVi}
                      </div>
                      <p className="text-[11px] text-orange-900/90 dark:text-orange-200/85 leading-relaxed">
                        {stepSyncState.detailVi}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {lockCheck.allowed && (
                        <button
                          type="button"
                          disabled={isRunning}
                          onClick={() => {
                            setRedoNotesMap((prev) => ({
                              ...prev,
                              [noteKey]: stepSyncState.suggestedSyncNoteVi
                            }));
                            setShowRedoInputMap((prev) => ({
                              ...prev,
                              [noteKey]: true
                            }));
                          }}
                          className="px-2.5 py-1.5 text-xs font-medium text-orange-900 dark:text-orange-100 bg-white dark:bg-[#161B22] hover:bg-orange-100/70 dark:hover:bg-orange-500/20 disabled:opacity-50 border border-orange-300/90 dark:border-orange-500/40 rounded-lg transition-colors whitespace-nowrap"
                        >
                          Điền ghi chú đồng bộ
                        </button>
                      )}
                      <AgentExecutionButton
                        agentId={agentId}
                        isRunning={isRunning}
                        disabled={!lockCheck.allowed}
                        progress={processingProgress}
                        onClick={() => {
                          const runNote = effectiveRunNotes || stepSyncState.suggestedSyncNoteVi;
                          onRunAgent(
                            agentId,
                            runNote,
                            displayedOutput ? { baseVersion: displayedOutput.version } : undefined
                          );
                        }}
                        testId={`stale-run-button-${agentId}`}
                        idleLabel="Chạy cập nhật ngay"
                        idleIcon="refresh"
                        variant="stale"
                      />
                    </div>
                  </div>
                );
              })()}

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
              {(showRedo || versions.length === 0) && (lockCheck.allowed || Boolean(redoNotes.trim())) && (
                <div
                  data-testid={`redo-note-panel-${agentId}`}
                  className="p-3.5 bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-lg space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor={`notes-${agentId}`}
                      className="text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      {versions.length > 0
                        ? `Ghi chú chỉnh sửa cho ${cfg.name} (ưu tiên thực hiện dựa trên v${displayedOutput?.version ?? latestVersion?.version}):`
                        : 'Ghi chú / Yêu cầu bổ sung cho lần chạy đầu tiên (đưa vào thẻ <task>):'}
                    </label>
                    <div className="flex items-center gap-2 text-[11px]">
                      {versions.length > 0 && displayedOutput && (
                        <span className="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-500/35 font-mono tabular-nums">
                          Bản gốc v{displayedOutput.version} → v{nextVersionNum}
                        </span>
                      )}
                      {redoNotes.trim() && (
                        <button
                          type="button"
                          disabled={isRunning}
                          onClick={() =>
                            setRedoNotesMap((prev) => ({ ...prev, [noteKey]: '' }))
                          }
                          className="text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 underline disabled:opacity-50"
                        >
                          Xóa ghi chú
                        </button>
                      )}
                      {versions.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setShowRedoInputMap((prev) => ({ ...prev, [noteKey]: false }))
                          }
                          className="text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                        >
                          Đóng
                        </button>
                      )}
                    </div>
                  </div>
                  {!lockCheck.allowed && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300">
                      Ghi chú sửa đã được nạp sẵn. Hãy duyệt các bước phụ thuộc phía trước để mở khóa nút Chạy lại.
                    </p>
                  )}
                  <textarea
                    id={`notes-${agentId}`}
                    rows={2}
                    disabled={isRunning || !lockCheck.allowed}
                    placeholder={
                      versions.length > 0
                        ? 'Ví dụ: Giữ lại các phần đã ổn ở bản trước, thay đối thủ #2 bằng kênh thực tế hơn, nhấn mạnh góc tiếp cận cho người mới... (Ctrl+Enter để chạy)'
                        : 'Ví dụ: Tập trung vào phân khúc người mới bắt đầu, ưu tiên định dạng ngắn...'
                    }
                    value={redoNotes}
                    onChange={(e) =>
                      setRedoNotesMap((prev) => ({ ...prev, [noteKey]: e.target.value }))
                    }
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && redoControlState.canSubmitRedo) {
                        e.preventDefault();
                        void onRunAgent(
                          agentId,
                          redoNotes.trim(),
                          displayedOutput ? { baseVersion: displayedOutput.version } : undefined
                        );
                      }
                    }}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] disabled:bg-slate-100 dark:disabled:bg-[#1B212C] disabled:text-slate-500 dark:disabled:text-slate-500 rounded-lg resize-y leading-relaxed"
                  />
                  {versions.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => openContextPreview(agentId, displayedOutput, true)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-400 hover:text-indigo-700 dark:hover:text-indigo-300"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Kiểm tra ngữ cảnh &amp; bản gốc v{displayedOutput?.version ?? latestVersion?.version} sẽ gửi</span>
                      </button>
                      <AgentExecutionButton
                        agentId={agentId}
                        isRunning={isRunning}
                        disabled={!redoControlState.canSubmitRedo}
                        progress={processingProgress}
                        onClick={() =>
                          onRunAgent(
                            agentId,
                            redoNotes.trim(),
                            displayedOutput ? { baseVersion: displayedOutput.version } : undefined
                          )
                        }
                        testId={`redo-run-button-${agentId}`}
                        idleLabel={`Xác nhận Làm lại (Tạo v${nextVersionNum})`}
                        idleIcon="refresh"
                        variant="redo"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Hiển thị lỗi tiếng Việt rõ ràng + nút Thử lại (Mục 12, T12, T13) */}
              {errObj && (
                <div
                  data-testid={`error-banner-${agentId}`}
                  className="p-4 bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/35 rounded-lg flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-2.5 text-xs text-red-900 dark:text-red-200 min-w-0 flex-1">
                    <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold">Không thể hoàn tất lượt chạy Agent</div>
                      <div className="mt-1 whitespace-pre-line break-words leading-relaxed">{errObj.message}</div>
                    </div>
                  </div>
                  <AgentExecutionButton
                    agentId={agentId}
                    isRunning={isRunning}
                    disabled={!lockCheck.allowed}
                    progress={processingProgress}
                    onClick={() =>
                      onRunAgent(
                        agentId,
                        effectiveRunNotes,
                        effectiveRunNotes && displayedOutput
                          ? { baseVersion: displayedOutput.version }
                          : undefined
                      )
                    }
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
                  <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-lg">
                    {/* Tiêu đề Kết quả Agent + Nhãn loại nội dung ('Văn bản', 'Ảnh', 'Video') phía dưới tiêu đề + Bộ chọn lịch sử phiên bản */}
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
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
                          className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100"
                        >
                          <History className="w-3.5 h-3.5 text-slate-500 dark:text-[#8B98AB]" />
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
                                    ? 'bg-blue-600 text-white shadow-2xs'
                                    : 'bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252E3D]'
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
                              className="px-2 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:underline"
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
                          <span className="text-slate-600 dark:text-slate-400">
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
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-500/45"
                              >
                                <AlertCircle className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                                <span>{videoSupport.warningBadgeVi}</span>
                              </span>
                            )}
                          </div>
                        );
                      })()}
                    </div>

                    {/* Nút Xem JSON, Copy, Xem ngữ cảnh của bản này, Duyệt và chuyển bước */}
                    <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto">
                      <button
                        type="button"
                        onClick={() => openContextPreview(agentId, displayedOutput)}
                        className="w-full sm:w-auto justify-center inline-flex items-center px-2.5 py-1.5 min-h-[44px] sm:min-h-[34px] text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] hover:bg-slate-100 dark:hover:bg-[#252E3D] rounded-lg whitespace-normal sm:whitespace-nowrap text-center leading-snug shrink-0"
                      >
                        Ngữ cảnh bản v{displayedOutput.version}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setShowJsonMap((prev) => ({ ...prev, [agentId]: !prev[agentId] }))
                        }
                        className="w-full sm:w-auto justify-center inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[44px] sm:min-h-[34px] text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] hover:bg-slate-100 dark:hover:bg-[#252E3D] rounded-lg whitespace-normal sm:whitespace-nowrap shrink-0"
                      >
                        <Code className="w-3.5 h-3.5 shrink-0" />
                        <span>{showRawJson ? 'Ẩn JSON' : 'Xem JSON'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await copyTextToClipboardSafe(
                            JSON.stringify(displayedOutput.result, null, 2)
                          );
                          if (ok) {
                            setCopiedId(displayedOutput.id);
                            setTimeout(() => setCopiedId(null), 1500);
                          }
                        }}
                        className="w-full sm:w-auto justify-center inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[44px] sm:min-h-[34px] text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] hover:bg-slate-100 dark:hover:bg-[#252E3D] rounded-lg whitespace-normal sm:whitespace-nowrap shrink-0"
                      >
                        {copiedId === displayedOutput.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        ) : (
                          <Copy className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>Copy JSON</span>
                      </button>

                      <button
                        type="button"
                        data-testid={`agent-copy-ai-edit-prompt-btn-${agentId}`}
                        onClick={() => void handleCopyAiEditPrompt(agentId, displayedOutput)}
                        title="Sao chép Prompt hướng dẫn + JSON hiện tại để gửi sang AI ngoài chỉnh sửa rồi dán lại vào Import JSON"
                        className={`w-full sm:w-auto justify-center inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[44px] sm:min-h-[34px] text-xs font-medium rounded-lg border transition-colors whitespace-normal sm:whitespace-nowrap shrink-0 ${
                          copiedAiPromptId === displayedOutput.id
                            ? 'text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 border-emerald-300 dark:border-emerald-500/40'
                            : 'text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 border-indigo-200 dark:border-indigo-500/35'
                        }`}
                      >
                        {copiedAiPromptId === displayedOutput.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>
                          {copiedAiPromptId === displayedOutput.id
                            ? 'Đã copy prompt'
                            : 'Copy cho AI sửa'}
                        </span>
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
                          className="col-span-2 sm:col-span-1 w-full sm:w-auto justify-center inline-flex items-center gap-1 px-3 py-1.5 min-h-[40px] sm:min-h-[34px] text-xs font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/35 rounded-lg whitespace-nowrap shrink-0"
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
                          className="col-span-2 sm:col-span-1 w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[36px] text-xs font-semibold text-blue-800 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/15 hover:bg-blue-100 dark:hover:bg-blue-500/25 disabled:opacity-60 border border-blue-200 dark:border-blue-500/35 rounded-lg transition-colors whitespace-normal sm:whitespace-nowrap text-left sm:text-center leading-snug shrink-0"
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

                  {aiCopyError && (
                    <div
                      role="alert"
                      className="px-3 py-2 rounded-lg bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/35 text-[11px] text-red-800 dark:text-red-200"
                    >
                      {aiCopyError}
                    </div>
                  )}

                  {/* Trình hiển thị JSON thô (nếu bật) hoặc Trình hiển thị chung hiển thị tự nhiên theo trang */}
                  {showRawJson ? (
                    <pre className="p-4 bg-slate-900 dark:bg-[#090C11] border border-slate-800 dark:border-[#2A3240] text-slate-100 text-xs rounded-lg overflow-x-auto font-mono">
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
      <div className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl px-4 py-2.5 space-y-2.5">
        {(() => {
          const visibleQuickNavAgents = GD2_PREVIEW_AGENTS.filter(
            (id) => pipelineMediaSummary.hasVideoContent || (id !== 'video_gen' && id !== 'video_edit')
          );
          return (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Chuyển nhanh sang Agent Giai đoạn B · C · D ({visibleQuickNavAgents.length} Agent)
                  </span>
                  <span className="hidden sm:inline text-[11px] text-slate-500 dark:text-[#8B98AB]">
                    {pipelineMediaSummary.hasVideoContent
                      ? '· Kịch bản, Đóng gói, Ảnh/Canvas, Video/Audio, QA, Xuất bản, Analytics & Chuyển đổi'
                      : '· Kịch bản, Đóng gói, Ảnh/Canvas, QA, Xuất bản, Analytics & Chuyển đổi'}
                  </span>
                </div>
                <button
                  type="button"
                  data-testid="toggle-pipeline-quick-nav-btn"
                  aria-expanded={showQuickNavSection}
                  onClick={() => setShowQuickNavSection((prev) => !prev)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] sm:min-h-[32px] text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] border border-slate-200 dark:border-[#2A3240] rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <span>
                    {showQuickNavSection
                      ? 'Thu gọn danh sách'
                      : `Mở danh sách ${visibleQuickNavAgents.length} Agent`}
                  </span>
                  {showQuickNavSection ? (
                    <ChevronUp className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                  )}
                </button>
              </div>

              {showQuickNavSection && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-2 border-t border-slate-100 dark:border-[#212836]">
                  {visibleQuickNavAgents.map((id) => {
              const c = DEFAULT_AGENTS_CONFIG[id];
              const targetTab =
                id === 'analytics'
                  ? 'analytics'
                  : id === 'adapter'
                  ? 'convert'
                  : 'calendar';
              const isVideoButtonDisabled = false;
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
                  className="flex flex-col items-start justify-between gap-1.5 p-2.5 min-h-[44px] text-left text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-[#1C222D] hover:bg-slate-100 dark:hover:bg-[#252E3D] disabled:bg-slate-100 dark:disabled:bg-[#1B212C] disabled:text-slate-400 dark:disabled:text-slate-500 disabled:border-slate-200 dark:disabled:border-[#262F3E] disabled:cursor-not-allowed border border-slate-200 dark:border-[#2A3240] rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <span className="w-full flex items-center justify-between gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                    <span className="truncate">{c.name}</span>
                    {isVideoButtonDisabled ? (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/35 shrink-0">
                        Không hỗ trợ video
                      </span>
                    ) : (
                      <span className="text-blue-600 dark:text-blue-400 font-semibold shrink-0">→</span>
                    )}
                  </span>
                  <div className="flex items-center justify-between w-full gap-2">
                    <ContentTypeBadge
                      category={navSupport.outputCategory}
                      testId={`quick-nav-content-type-badge-${id}`}
                    />
                    <span className="text-[11px] text-slate-500 dark:text-[#8B98AB] truncate">{c.shortDescription}</span>
                  </div>
                </button>
              );
                  })}
                </div>
              )}
            </>
          );
        })()}
      </div>

      {/* Modal Xem ngữ cảnh đã gửi (Mục 8 & T3) */}
      {contextModalData && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={contextModalData.title}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl max-w-4xl w-full max-h-[85vh] flex flex-col shadow-xl">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-[#2A3240]">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{contextModalData.title}</h3>
                <p className="text-xs text-slate-500 dark:text-[#8B98AB]">
                  Chỉ chứa &lt;channel_profile&gt;, &lt;platform_profile&gt;, &lt;approved_context&gt; và &lt;task&gt;. Tuyệt đối không chứa khóa API hay lịch sử hội thoại.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setContextModalData(null)}
                aria-label="Đóng cửa sổ ngữ cảnh"
                className="p-1.5 text-slate-500 dark:text-[#8B98AB] hover:text-slate-900 dark:hover:text-slate-100 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto flex-1">
              <pre
                data-testid="context-xml-preview"
                className="p-4 bg-slate-900 dark:bg-[#090C11] border border-slate-800 dark:border-[#2A3240] text-slate-100 text-xs rounded-lg overflow-x-auto whitespace-pre-wrap font-mono leading-relaxed"
              >
                {contextModalData.contextXml}
              </pre>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 dark:border-[#2A3240] flex items-center justify-between">
              <span className="text-xs text-slate-500 dark:text-[#8B98AB] tabular-nums">
                Độ dài: {contextModalData.contextXml.length} ký tự
              </span>
              <button
                type="button"
                onClick={() => setContextModalData(null)}
                className="px-4 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 bg-white dark:bg-[#262F3F] hover:bg-slate-50 dark:hover:bg-[#1F2631] border border-slate-300 dark:border-[#394457] rounded-lg shadow-2xs transition-colors"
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
