import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BookMarked,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Code,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileJson,
  Film,
  Filter,
  GripVertical,
  History,
  Layers,
  Lock,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Sparkles,
  Trash2,
  Wand2,
  X,
  Zap
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import { DEFAULT_AGENTS_CONFIG } from '../config/agents.config';
import {
  CONTENT_GENRE_PRESETS,
  EXPLICIT_CONTENT_GENRE_IDS,
  resolveEffectiveContentGenre
} from '../config/contentGenres.config';
import {
  DEFAULT_CUSTOM_DURATION_SEC,
  VIDEO_DURATION_PRESET_LIST,
  VideoDurationPreset,
  clampCustomDurationSec,
  isNonVideoContentFormat,
  resolveEffectiveVideoDurationPolicy
} from '../config/durationPresets';
import { useTheme } from './ThemeProvider';
import { getRechartsThemeTokens } from '../utils/theme';
import { ProductionQualityBanner } from './ProductionQualityBanner';
import {
  lintProductionJson,
  ProductionAgentStep,
  ProductionLintIssue
} from '../utils/productionJsonQualityLinter';
import {
  AgentEditUpstreamRefs,
  buildAgentOutputAiEditPrompt,
  buildChannelContextForAiEdit,
  copyTextToClipboardSafe,
  extractUpstreamRefsFromImageGen,
  extractUpstreamRefsFromVideoGen,
  resolveAdapterModeForPrompt
} from '../utils/agentJsonEditPromptHelper';
import {
  AgentId,
  AgentOutput,
  AgentResultPayload,
  CalendarItem,
  CalendarItemStatus,
  Channel,
  ChannelCharacter,
  ChannelLocation,
  ChannelStyleLock,
  ContentGenreId,
  DriveMediaAsset,
  MetricEntry,
  PlatformProfile,
  WinningItem
} from '../types/domain';
import {
  buildAgentContextXml,
  buildCalendarItemsCsvContent,
  buildCalendarItemSearchOptions,
  buildDayIdeaSuggestionTaskPrompt,
  buildGoalFulfillmentChartData,
  buildPlatformSearchOptions,
  buildPostStatusChartData,
  CalendarItemOriginKind,
  canRunAgentStep,
  classifyCalendarItemFormatMediaRequirement,
  computeCalendarPaginationState,
  computeDrawerNavigationState,
  computeDrawerTransitionClasses,
  DayIdeaSuggestion,
  deduplicateChannelCalendarItems,
  detectCalendarItemConflicts,
  DRAWER_TRANSITION_DURATION_MS,
  DrawerStepSubViewMode,
  extractSuggestedDayIdeasFromPlannerResult,
  findEmptyCalendarDays,
  formatDateTimeVN,
  formatDateVN,
  getLatestApprovedOutputForAgent,
  getLatestOutputForAgent,
  getTodayDateIdVN,
  inspectAgentOutputVideoSupport,
  reconcileCalendarItemsWithPlannerOutput,
  reorderCalendarItemsByDragDrop,
  resolveCalendarItemOriginMeta,
  resolveDefaultDrawerStepSubViewMode,
  resolveDrawerViewportLayoutClasses,
  resolveItemContentMediaKind,
  resolveProductionDrawerStepAccess,
  shouldSuggestQaDeepSearch
} from '../utils/contextBuilder';
import { useDebouncedSearch } from '../hooks/useDebounce';
import { AsyncAutocomplete } from './AsyncAutocomplete';
import { UniversalOutputViewer } from './UniversalOutputViewer';
import { AgentOutputUsageGuide } from './AgentOutputUsageGuide';
import { MediaStudioWorkspace } from './MediaStudioWorkspace';
import { ChannelDriveStructureBanner } from './ChannelDriveStructureBanner';
import { fetchWithFirebaseAuth } from '../firebase';
import { readResponseJsonSafe } from '../utils/safeHttpJson';
import { hasValidDriveToken } from '../services/googleDriveService';
import {
  getItemMediaAssets,
  reconcileChannelDriveAssets,
  subscribeItemMediaAssets
} from '../services/driveUploadQueue';
import {
  auditItemProductionConsistency,
  computeItemScriptSyncStatus
} from '../utils/pipelineConsistencyAuditor';
import {
  extractScriptManualEditMeta,
  normalizeSpeakerCodeInput,
  reassignSpeakerCodeInScriptResult,
  ScriptManualEditMeta
} from '../utils/scriptManualEditor';
import { PipelineConsistencyBanner } from './PipelineConsistencyBanner';
import { ScriptManualEditorPanel } from './ScriptManualEditorPanel';
import { RawScreenplayConverterModal } from './RawScreenplayConverterModal';
import {
  OfflineWave1Modal,
  type OfflineWave1StepId
} from './OfflineWave1Modal';
import {
  OfflineWave2Modal,
  type OfflineWave2StepId
} from './OfflineWave2Modal';
import type { OfflineProductionChainResult } from '../utils/offlineWave1Generators';
import type {
  ParsedRawScreenplay,
  ScreenplaySyncPlan
} from '../utils/rawScreenplayConverter';
import {
  buildChannelScopedNoteKey,
  evaluateRedoNoteControlState,
  resolveContextPreviewDecision,
  resolveEffectiveRunNotes
} from '../utils/agentRevisionHelper';
import {
  computeAgentUpstreamSyncState,
  formatOutdatedMediaAssetLabelVi,
  getRelevantOutdatedMediaAssetsForStep,
  MediaStudioStepAgentId
} from '../utils/agentSyncNoticeHelper';

const ITEM_PIPELINE_AGENTS: AgentId[] = [
  'script',
  'packaging',
  'production',
  'image_gen',
  'video_gen',
  'video_edit',
  'qa',
  'post_publisher'
];

const EMPTY_AGENT_OUTPUTS: AgentOutput[] = [];

const CALENDAR_STATUS_LABELS: Record<CalendarItemStatus, string> = {
  idea: 'Ý tưởng (Idea)',
  in_progress: 'Đang sản xuất',
  ready: 'Sẵn sàng đăng',
  published: 'Đã đăng'
};

function getAgentStatusMeta(status?: AgentOutput['status'], isRunning?: boolean): {
  label: string;
  colorClass: string;
} {
  if (isRunning) {
    return { label: 'Đang chạy...', colorClass: 'text-blue-700 font-semibold' };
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

export interface CalendarAndProductionViewProps {
  ownerId?: string;
  channel?: Channel;
  platformProfile?: PlatformProfile;
  items: CalendarItem[];
  outputs: AgentOutput[];
  winning: WinningItem[];
  channelCharacters?: ChannelCharacter[];
  onSaveCharacter?: (character: ChannelCharacter) => Promise<void>;
  onDeleteCharacter?: (characterId: string) => Promise<void>;
  channelLocations?: ChannelLocation[];
  onSaveLocation?: (location: ChannelLocation) => Promise<void>;
  onDeleteLocation?: (locationId: string) => Promise<void>;
  styleLock?: ChannelStyleLock | null;
  onSaveStyleLock?: (styleLock: ChannelStyleLock) => Promise<void>;
  runningAgents: Record<string, boolean>;
  agentErrors: Record<string, { message: string; retryable: boolean } | null>;
  onSaveCalendarItem: (item: CalendarItem) => Promise<void>;
  onDeleteCalendarItem: (itemId: string) => Promise<void>;
  onSyncPlannerToCalendar: (plannerOutput: AgentOutput) => Promise<void>;
  onRebuildPipelineState?: () => Promise<void>;
  onSuggestDayIdeas?: (day: number) => Promise<DayIdeaSuggestion[]>;
  onRunItemAgent: (
    item: CalendarItem,
    agentId: AgentId,
    notes: string,
    options?: { forceSearch?: boolean; forceFresh?: boolean; baseVersion?: number }
  ) => Promise<void>;
  onManualSurgicalRepairItemOutput?: (
    item: CalendarItem,
    agentId: ProductionAgentStep,
    baseOutput: AgentOutput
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
  onSaveManualScriptEdit?: (params: {
    item: CalendarItem;
    baseOutput: AgentOutput;
    nextResult: AgentResultPayload;
    meta: ScriptManualEditMeta;
    summaryVi: string;
    suggestedSyncNoteVi: string;
  }) => Promise<void>;
  onCommitRawScreenplaySync?: (
    plan: ScreenplaySyncPlan,
    parsed: ParsedRawScreenplay
  ) => Promise<void>;
  onSaveOfflineSingleOutput?: (output: AgentOutput) => Promise<void>;
  onSaveOfflineProductionChain?: (chain: OfflineProductionChainResult) => Promise<void>;
  onSaveWinningItem: (win: WinningItem) => Promise<void>;
  onNavigateTab: (tab: string) => void;
}

export function CalendarAndProductionView({
  ownerId,
  channel,
  platformProfile,
  items,
  outputs,
  winning,
  channelCharacters = [],
  onSaveCharacter,
  onDeleteCharacter,
  channelLocations = [],
  onSaveLocation,
  onDeleteLocation,
  styleLock = null,
  onSaveStyleLock,
  runningAgents,
  agentErrors,
  onSaveCalendarItem,
  onDeleteCalendarItem,
  onSyncPlannerToCalendar,
  onRebuildPipelineState,
  onSuggestDayIdeas,
  onRunItemAgent,
  onManualSurgicalRepairItemOutput,
  onCancelAgent,
  onApproveOutput,
  onOpenImportJson,
  onSaveManualScriptEdit,
  onCommitRawScreenplaySync,
  onSaveOfflineSingleOutput,
  onSaveOfflineProductionChain,
  onSaveWinningItem,
  onNavigateTab
}: CalendarAndProductionViewProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | CalendarItemStatus>('all');
  const [originFilter, setOriginFilter] = useState<'all' | CalendarItemOriginKind>('all');
  const [showOnlyConflicts, setShowOnlyConflicts] = useState(false);
  const {
    inputValue: searchQuery,
    debouncedQuery: debouncedSearchQuery,
    setInputValue: setSearchQuery,
    handleSearchKeyDown: handleCalendarSearchKeyDown
  } = useDebouncedSearch('');
  const drawerPersistenceKey = `channel_studio_calendar_drawer_state_v1_${channel?.id || 'default'}`;
  const initialDrawerPrefs = useMemo(() => {
    try {
      const raw = window.localStorage.getItem(drawerPersistenceKey);
      if (!raw) return null;
      return JSON.parse(raw) as {
        selectedItemId?: string | null;
        activeProductionStep?:
          | 'all'
          | 'script'
          | 'packaging'
          | 'production'
          | 'image_gen'
          | 'video_gen'
          | 'video_edit'
          | 'qa'
          | 'post_publisher';
        isDrawerOpen?: boolean;
      };
    } catch {
      return null;
    }
  }, [drawerPersistenceKey]);

  const [selectedItemId, setSelectedItemId] = useState<string | null>(
    () => initialDrawerPrefs?.selectedItemId ?? null
  );
  const [showAddForm, setShowAddForm] = useState(false);

  // Form thêm mục lịch thủ công
  const [newDay, setNewDay] = useState<number>(1);
  const [newTopic, setNewTopic] = useState('');
  const [newPillar, setNewPillar] = useState('Giáo dục & Giải pháp thực tế');
  const [newGoal, setNewGoal] = useState<'tiếp cận' | 'giữ chân' | 'chuyển đổi'>('tiếp cận');
  const [newFormatId, setNewFormatId] = useState('');
  const [newContentGenre, setNewContentGenre] = useState<ContentGenreId | ''>('');

  // State cho Xưởng sản xuất từng mục lịch (Phase B)
  const [selectedVersionMap, setSelectedVersionMap] = useState<Record<string, number>>({});
  const runningBaseVersionRef = useRef<Record<string, number>>({});
  const [redoNotesMap, setRedoNotesMap] = useState<Record<string, string>>({});
  const [showRedoInputMap, setShowRedoInputMap] = useState<Record<string, boolean>>({});
  const [showJsonMap, setShowJsonMap] = useState<Record<string, boolean>>({});
  const [editingScriptStepKey, setEditingScriptStepKey] = useState<string | null>(null);
  const [savingManualScript, setSavingManualScript] = useState<boolean>(false);
  const [reassigningScriptStepKey, setReassigningScriptStepKey] = useState<string | null>(null);
  const [reassignFromCode, setReassignFromCode] = useState<string>('');
  const [reassignToCode, setReassignToCode] = useState<string>('');
  const [reassignCustomToCode, setReassignCustomToCode] = useState<string>('');
  const [rawConverterTarget, setRawConverterTarget] = useState<{
    item: CalendarItem;
    nextVersion: number;
    basedOn?: Record<string, number>;
    genreId: ContentGenreId;
    formatId: string;
    stepKey: string;
  } | null>(null);
  const [offlineWave1Target, setOfflineWave1Target] = useState<{
    mode: 'single' | 'chain';
    singleAgentId?: OfflineWave1StepId;
    item: CalendarItem;
    scriptOutput?: AgentOutput | null;
    stepKey?: string;
  } | null>(null);
  const [offlineWave2Target, setOfflineWave2Target] = useState<{
    agentId: OfflineWave2StepId;
    item: CalendarItem;
    stepKey?: string;
  } | null>(null);
  const [activeItemMediaAssets, setActiveItemMediaAssets] = useState<DriveMediaAsset[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedAiPromptId, setCopiedAiPromptId] = useState<string | null>(null);
  const [aiCopyError, setAiCopyError] = useState<string | null>(null);
  const copiedAiPromptTimerRef = useRef<number | null>(null);
  const aiCopyErrorTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedAiPromptTimerRef.current) window.clearTimeout(copiedAiPromptTimerRef.current);
      if (aiCopyErrorTimerRef.current) window.clearTimeout(aiCopyErrorTimerRef.current);
    };
  }, []);
  const [contextModalData, setContextModalData] = useState<{
    title: string;
    contextXml: string;
  } | null>(null);
  const [winSavedBanner, setWinSavedBanner] = useState<string | null>(null);
  const [syncingFromPlanner, setSyncingFromPlanner] = useState(false);
  const [rebuildingCalendarState, setRebuildingCalendarState] = useState(false);

  // State quản lý ngày chưa có mục lịch & gợi ý 3 tiêu đề từ Planner Agent
  const [deletedDaysMap, setDeletedDaysMap] = useState<Record<string, boolean>>({});
  const [selectedEmptyDay, setSelectedEmptyDay] = useState<number>(1);
  const [suggestingDay, setSuggestingDay] = useState<number | null>(null);
  const [activeSuggestionDay, setActiveSuggestionDay] = useState<number | null>(null);
  const [daySuggestionsMap, setDaySuggestionsMap] = useState<Record<number, DayIdeaSuggestion[]>>(
    {}
  );
  const [daySuggestionError, setDaySuggestionError] = useState<{
    day: number;
    message: string;
  } | null>(null);

  // State cho Kéo & Thả (Drag-and-Drop) đổi thứ tự hoặc ngày xuất bản của mục lịch
  const [draggedItemId, setDraggedItemId] = useState<string | null>(null);
  const [dragOverItemId, setDragOverItemId] = useState<string | null>(null);
  const [dragOverDay, setDragOverDay] = useState<number | null>(null);
  const [showDndDayGrid, setShowDndDayGrid] = useState<boolean>(false);

  // State tối ưu không gian hiển thị (Lọc theo Tuần, Ẩn/Hiện dòng ngày trống, Tab từng bước trong Xưởng sản xuất, Phân trang, Popover & Right Drawer)
  const [weekFilter, setWeekFilter] = useState<'all' | 'w1' | 'w2' | 'w3' | 'w4'>('all');
  const [showEmptyDayRows, setShowEmptyDayRows] = useState<boolean>(false);
  const [activeProductionStep, setActiveProductionStep] = useState<
    | 'all'
    | 'script'
    | 'packaging'
    | 'production'
    | 'image_gen'
    | 'video_gen'
    | 'video_edit'
    | 'qa'
    | 'post_publisher'
  >(() => initialDrawerPrefs?.activeProductionStep || 'script');
  const [pageSize, setPageSize] = useState<7 | 10 | 30>(10);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [showSourceFilterPopover, setShowSourceFilterPopover] = useState<boolean>(false);
  const [showEmptyDayPopover, setShowEmptyDayPopover] = useState<boolean>(false);
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(
    () => Boolean(initialDrawerPrefs?.isDrawerOpen && initialDrawerPrefs?.selectedItemId)
  );
  const [isDrawerEntered, setIsDrawerEntered] = useState<boolean>(
    () => Boolean(initialDrawerPrefs?.isDrawerOpen && initialDrawerPrefs?.selectedItemId)
  );
  const [isDrawerExpanded, setIsDrawerExpanded] = useState<boolean>(false);
  const [isMobileCalendarFiltersOpen, setIsMobileCalendarFiltersOpen] = useState<boolean>(false);
  const [isDrawerMobileMetaOpen, setIsDrawerMobileMetaOpen] = useState<boolean>(false);
  const [isDrawerStepRailCollapsed, setIsDrawerStepRailCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('channel_studio_drawer_rail_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const drawerStepNavRef = useRef<HTMLElement | null>(null);
  const drawerCloseTimerRef = useRef<number | null>(null);
  const drawerOpenRafRef = useRef<number | null>(null);

  useEffect(() => {
    setIsDrawerMobileMetaOpen(false);
  }, [selectedItemId]);

  useEffect(() => {
    if (!isDrawerOpen) return;
    if (typeof window !== 'undefined' && window.innerWidth >= 1024) return;
    const navEl = drawerStepNavRef.current;
    if (!navEl) return;
    const activeBtn = navEl.querySelector<HTMLElement>('[data-step-active="true"]');
    if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [isDrawerOpen, activeProductionStep, selectedItemId]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        drawerPersistenceKey,
        JSON.stringify({
          selectedItemId,
          activeProductionStep,
          isDrawerOpen
        })
      );
    } catch {
      // ignore
    }
  }, [drawerPersistenceKey, selectedItemId, activeProductionStep, isDrawerOpen]);

  const openProductionDrawerForItem = (itemId: string) => {
    if (drawerCloseTimerRef.current !== null) {
      window.clearTimeout(drawerCloseTimerRef.current);
      drawerCloseTimerRef.current = null;
    }
    if (drawerOpenRafRef.current !== null) {
      window.cancelAnimationFrame(drawerOpenRafRef.current);
      drawerOpenRafRef.current = null;
    }
    setSelectedItemId(itemId);
    if (channel?.id && hasValidDriveToken()) {
      void reconcileChannelDriveAssets({
        channelId: channel.id,
        itemId
      });
    }
    if (!isDrawerOpen) {
      setIsDrawerEntered(false);
      setIsDrawerOpen(true);
      drawerOpenRafRef.current = window.requestAnimationFrame(() => {
        drawerOpenRafRef.current = window.requestAnimationFrame(() => {
          setIsDrawerEntered(true);
          drawerOpenRafRef.current = null;
        });
      });
    } else {
      setIsDrawerEntered(true);
    }
  };

  const closeProductionDrawer = () => {
    if (drawerOpenRafRef.current !== null) {
      window.cancelAnimationFrame(drawerOpenRafRef.current);
      drawerOpenRafRef.current = null;
    }
    setIsDrawerEntered(false);
    if (drawerCloseTimerRef.current !== null) {
      window.clearTimeout(drawerCloseTimerRef.current);
    }
    drawerCloseTimerRef.current = window.setTimeout(() => {
      setIsDrawerOpen(false);
      drawerCloseTimerRef.current = null;
    }, DRAWER_TRANSITION_DURATION_MS);
  };

  useEffect(() => {
    return () => {
      if (drawerCloseTimerRef.current !== null) {
        window.clearTimeout(drawerCloseTimerRef.current);
      }
      if (drawerOpenRafRef.current !== null) {
        window.cancelAnimationFrame(drawerOpenRafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isDrawerOpen || !isDrawerEntered) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !contextModalData) {
        closeProductionDrawer();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isDrawerOpen, isDrawerEntered, contextModalData]);

  const [stepViewModeMap, setStepViewModeMap] = useState<Record<string, DrawerStepSubViewMode>>({});
  const channelIdSafe = channel?.id || '';
  const channelOutputsMemo = useMemo(
    () => (channelIdSafe ? outputs.filter((o) => o.channelId === channelIdSafe) : EMPTY_AGENT_OUTPUTS),
    [outputs, channelIdSafe]
  );
  const itemOutputsByIdMap = useMemo(() => {
    const map = new Map<string, AgentOutput[]>();
    for (const out of channelOutputsMemo) {
      if (!out.itemId) continue;
      const arr = map.get(out.itemId);
      if (arr) {
        arr.push(out);
      } else {
        map.set(out.itemId, [out]);
      }
    }
    return map;
  }, [channelOutputsMemo]);

  // Tự động chọn phiên bản mới nhất vừa sinh, dọn ghi chú làm lại & thu gọn hộp nhập (giữ nguyên nếu lỗi để người dùng bấm Thử lại)
  const itemCompletedVersionRef = useRef<Record<string, number>>({});
  useEffect(() => {
    if (!channelIdSafe) return;
    const latestMap: Record<string, { version: number; stepKey: string }> = {};
    for (const out of channelOutputsMemo) {
      if (!out.itemId) continue;
      const nKey = buildChannelScopedNoteKey(channelIdSafe, out.agentId, out.itemId);
      const stepKey = `${out.itemId}:${out.agentId}`;
      if ((latestMap[nKey]?.version ?? 0) < out.version) {
        latestMap[nKey] = { version: out.version, stepKey };
      }
    }
    const keysToReset: string[] = [];
    const selectedVersionUpdates: Record<string, number> = {};
    for (const [nKey, info] of Object.entries(latestMap)) {
      const prevVer = itemCompletedVersionRef.current[nKey];
      if (prevVer !== undefined && info.version > prevVer) {
        keysToReset.push(nKey);
        selectedVersionUpdates[info.stepKey] = info.version;
      }
      itemCompletedVersionRef.current[nKey] = info.version;
    }
    if (Object.keys(selectedVersionUpdates).length > 0) {
      setSelectedVersionMap((prev) => ({ ...prev, ...selectedVersionUpdates }));
    }
    if (keysToReset.length > 0) {
      setRedoNotesMap((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const k of keysToReset) {
          if (next[k]) {
            delete next[k];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      setShowRedoInputMap((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const k of keysToReset) {
          if (next[k]) {
            next[k] = false;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
  }, [channelIdSafe, channelOutputsMemo]);

  if (!channel || !platformProfile) {
    return (
      <div className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-8 text-center">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Vui lòng chọn hoặc tạo một kênh trước khi quản lý Lịch nội dung.
        </p>
      </div>
    );
  }

  const channelOutputs = channelOutputsMemo;
  const channelLevelOutputs = channelOutputs.filter((o) => (o.itemId ?? null) === null);
  const plannerLatest = getLatestOutputForAgent(channelLevelOutputs, 'planner', null);
  const plannerApproved = getLatestApprovedOutputForAgent(channelLevelOutputs, 'planner', null);
  const strategyApproved = getLatestApprovedOutputForAgent(channelLevelOutputs, 'strategy', null);

  const rawChannelItems = items.filter((i) => i.channelId === channel.id);
  const activePlanner =
    plannerApproved || (rawChannelItems.length === 0 ? plannerLatest : undefined);
  const reconciledAllItems = reconcileCalendarItemsWithPlannerOutput({
    existingItems: rawChannelItems,
    plannerOutput: activePlanner,
    ownerId: channel.ownerId,
    channelId: channel.id,
    defaultFormatId: platformProfile.formats[0]?.id || 'standard',
    availableFormatIds: platformProfile.formats.map((f) => f.id)
  }).items;

  // Nếu người dùng vừa chủ động xóa một mục lịch của ngày d (và chưa tạo lại mục mới trong rawChannelItems), giữ ngày d ở trạng thái trống
  const channelItems = reconciledAllItems
    .filter((item) => {
      const deletedKey = `${channel.id}:${item.day}`;
      if (!deletedDaysMap[deletedKey]) return true;
      return rawChannelItems.some((raw) => raw.id === item.id && raw.day === item.day);
    })
    .sort(
      (a, b) => a.day - b.day || String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
    );

  // Tìm các ngày trong chu kỳ 1..30 hiện chưa có mục lịch
  const emptyDaysIn30 = findEmptyCalendarDays(channelItems, 30);
  const maxExistingDay = channelItems.reduce((m, i) => Math.max(m, i.day), 0);
  const nextUnscheduledDay =
    emptyDaysIn30[0] || Math.min(365, Math.max(31, maxExistingDay + 1));
  const candidateEmptyDays =
    emptyDaysIn30.length > 0 ? emptyDaysIn30 : [nextUnscheduledDay];
  const effectiveEmptyDay = candidateEmptyDays.includes(selectedEmptyDay)
    ? selectedEmptyDay
    : candidateEmptyDays[0];

  // Ánh xạ ngày -> { ideaId, coreIdea } từ kết quả Planner đang áp dụng để hiển thị khớp 100% với bảng Planner Agent
  const plannerDayMetaMap = new Map<number, { ideaId: string; coreIdea: string }>();
  if (activePlanner?.result) {
    const coreObj = (activePlanner.result.core || {}) as Record<string, unknown>;
    const platformObj = (activePlanner.result.platform || {}) as Record<string, unknown>;
    const ideasRaw = Array.isArray(coreObj.ideas) ? coreObj.ideas : [];
    const calendarRaw = Array.isArray(platformObj.calendar) ? platformObj.calendar : [];

    const exactIdeaMap = new Map<string, string>();
    const numericIdeaMap = new Map<string, string>();
    ideasRaw.forEach((raw, idx) => {
      if (raw && typeof raw === 'object') {
        const obj = raw as Record<string, unknown>;
        const rawId = String(obj.id || `idea_${idx + 1}`).trim();
        const ideaText = String(obj.idea || obj.topic || obj.title || '').trim();
        exactIdeaMap.set(rawId.toLowerCase(), ideaText);
        const numMatches = rawId.match(/\d+/g);
        if (numMatches && numMatches.length > 0) {
          numericIdeaMap.set(String(Number(numMatches[numMatches.length - 1])), ideaText);
        }
        if (!numericIdeaMap.has(String(idx + 1))) {
          numericIdeaMap.set(String(idx + 1), ideaText);
        }
      }
    });

    calendarRaw.forEach((raw, idx) => {
      if (raw && typeof raw === 'object') {
        const obj = raw as Record<string, unknown>;
        const dayNum = Number(obj.day) || idx + 1;
        const day = Math.max(1, Math.min(30, dayNum));
        const ideaId = String(obj.idea_id || obj.ideaId || `idea_${day}`).trim();
        const numMatches = ideaId.match(/\d+/g);
        const numKey =
          numMatches && numMatches.length > 0
            ? String(Number(numMatches[numMatches.length - 1]))
            : '';
        const coreIdea =
          exactIdeaMap.get(ideaId.toLowerCase()) ||
          (numKey ? numericIdeaMap.get(numKey) : undefined) ||
          numericIdeaMap.get(String(day)) ||
          '';
        plannerDayMetaMap.set(day, { ideaId, coreIdea });
      }
    });
  }

  const resolvePlannerMetaForItem = (item: CalendarItem) => {
    const origMatch = String(item.id || '').match(
      new RegExp(`^item_${channel.id}_d(\\d+)(?:_|$)`)
    );
    if (origMatch) {
      const origDay = Number(origMatch[1]);
      const byOrig = plannerDayMetaMap.get(origDay);
      if (byOrig) return byOrig;
    }
    return plannerDayMetaMap.get(item.day);
  };

  const plannerOriginCount = channelItems.filter(
    (i) => resolveCalendarItemOriginMeta(i).kind === 'planner'
  ).length;
  const manualOriginCount = channelItems.filter(
    (i) => resolveCalendarItemOriginMeta(i).kind === 'manual'
  ).length;
  const adapterOriginCount = channelItems.filter(
    (i) => resolveCalendarItemOriginMeta(i).kind === 'adapter'
  ).length;

  const conflictMap = detectCalendarItemConflicts(channelItems);
  const totalConflictItemsCount = conflictMap.size;

  const filteredItems = channelItems.filter((item) => {
    const originMeta = resolveCalendarItemOriginMeta(item);
    const conflictWarning = conflictMap.get(item.id);
    if (statusFilter !== 'all' && item.status !== statusFilter) return false;
    if (originFilter !== 'all' && originMeta.kind !== originFilter) return false;
    if (showOnlyConflicts && !conflictWarning) return false;
    if (weekFilter === 'w1' && (item.day < 1 || item.day > 7)) return false;
    if (weekFilter === 'w2' && (item.day < 8 || item.day > 14)) return false;
    if (weekFilter === 'w3' && (item.day < 15 || item.day > 21)) return false;
    if (weekFilter === 'w4' && item.day < 22) return false;
    if (debouncedSearchQuery.trim()) {
      const q = debouncedSearchQuery.trim().toLowerCase();
      const dayMeta = originMeta.kind === 'planner' ? plannerDayMetaMap.get(item.day) : undefined;
      return (
        item.topic.toLowerCase().includes(q) ||
        item.pillar.toLowerCase().includes(q) ||
        item.goal.toLowerCase().includes(q) ||
        originMeta.label.toLowerCase().includes(q) ||
        Boolean(conflictWarning && conflictWarning.tooltipText.toLowerCase().includes(q)) ||
        Boolean(dayMeta?.coreIdea && dayMeta.coreIdea.toLowerCase().includes(q)) ||
        Boolean(dayMeta?.ideaId && dayMeta.ideaId.toLowerCase().includes(q))
      );
    }
    return true;
  });

  const { totalPages, safeCurrentPage, paginatedItems } = computeCalendarPaginationState({
    items: filteredItems,
    pageSize,
    currentPage
  });

  const {
    activeItem,
    navigationList: drawerNavigationList,
    activeIndex: activeDrawerIndex,
    prevItem: prevDrawerItem,
    nextItem: nextDrawerItem,
    targetPageForItem
  } = computeDrawerNavigationState({
    channelItems,
    filteredItems,
    paginatedItems,
    selectedItemId,
    isDrawerOpen,
    pageSize
  });
  const activeItemOriginMeta = activeItem ? resolveCalendarItemOriginMeta(activeItem) : null;
  const activeItemConflict = activeItem ? conflictMap.get(activeItem.id) || null : null;
  const channelDefaultGenre = useMemo(
    () => resolveEffectiveContentGenre({ channel }),
    [channel]
  );
  const activeItemEffectiveGenre = useMemo(
    () => resolveEffectiveContentGenre({ channel, calendarItem: activeItem }),
    [channel, activeItem]
  );
  const channelDefaultDuration = useMemo(
    () =>
      resolveEffectiveVideoDurationPolicy({
        channelPreset: channel.profile.targetDurationPreset,
        channelCustomSec: channel.profile.targetDurationCustomSec
      }),
    [channel.profile.targetDurationPreset, channel.profile.targetDurationCustomSec]
  );
  const activeItemEffectiveDuration = useMemo(
    () =>
      resolveEffectiveVideoDurationPolicy({
        channelPreset: channel.profile.targetDurationPreset,
        channelCustomSec: channel.profile.targetDurationCustomSec,
        itemPreset: activeItem?.targetDurationPreset,
        itemCustomSec: activeItem?.targetDurationCustomSec
      }),
    [
      channel.profile.targetDurationPreset,
      channel.profile.targetDurationCustomSec,
      activeItem?.targetDurationPreset,
      activeItem?.targetDurationCustomSec
    ]
  );
  const isActiveItemNonVideo = useMemo(
    () => Boolean(activeItem && isNonVideoContentFormat(activeItem.formatId, platformProfile)),
    [activeItem, platformProfile]
  );

  const handleCopyItemAgentAiPrompt = async (agentId: AgentId, output: AgentOutput) => {
    let lintIssues: ProductionLintIssue[] | undefined;
    let upstreamRefs: AgentEditUpstreamRefs | undefined;

    if (agentId === 'image_gen' || agentId === 'video_gen') {
      const prodStep = agentId as ProductionAgentStep;
      let upstreamImgOutput: AgentOutput | null = null;
      if (prodStep === 'video_gen' && activeItem) {
        const imgCands = channelOutputs
          .filter(
            (o) => o.agentId === 'image_gen' && (o.itemId ?? null) === activeItem.id
          )
          .sort((a, b) => b.version - a.version);
        upstreamImgOutput =
          imgCands.find((o) => o.status === 'approved') || imgCands[0] || null;
        upstreamRefs = extractUpstreamRefsFromImageGen(upstreamImgOutput?.result);
      }
      const lintReport = lintProductionJson({
        agentId: prodStep,
        result: output.result,
        upstreamImageResult: upstreamImgOutput?.result ?? null,
        targetDurationPolicy:
          prodStep === 'video_gen' && !isActiveItemNonVideo
            ? activeItemEffectiveDuration
            : null
      });
      lintIssues = lintReport.issues;
    } else if (agentId === 'video_edit' && activeItem) {
      const vidCands = channelOutputs
        .filter(
          (o) => o.agentId === 'video_gen' && (o.itemId ?? null) === activeItem.id
        )
        .sort((a, b) => b.version - a.version);
      const upstreamVidOutput =
        vidCands.find((o) => o.status === 'approved') || vidCands[0] || null;
      upstreamRefs = extractUpstreamRefsFromVideoGen(upstreamVidOutput?.result);
    }

    const promptText = buildAgentOutputAiEditPrompt({
      agentId,
      currentResult: output.result,
      channelContext: buildChannelContextForAiEdit(channel, platformProfile, styleLock),
      itemContext: activeItem
        ? {
            title: activeItem.topic,
            formatId: activeItem.formatId,
            goal: activeItem.goal,
            contentGenre: activeItem.contentGenre || channel?.profile?.contentGenre
          }
        : undefined,
      upstreamRefs,
      lintIssues,
      targetDurationPolicy: activeItemEffectiveDuration,
      isNonVideoFormat: isActiveItemNonVideo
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
  const [itemDurationCustomDraft, setItemDurationCustomDraft] = useState<string>(
    String(DEFAULT_CUSTOM_DURATION_SEC)
  );
  useEffect(() => {
    if (!activeItem) return;
    const baseSec =
      activeItem.targetDurationPreset === 'custom'
        ? clampCustomDurationSec(activeItem.targetDurationCustomSec, DEFAULT_CUSTOM_DURATION_SEC)
        : clampCustomDurationSec(
            activeItemEffectiveDuration.targetSec,
            DEFAULT_CUSTOM_DURATION_SEC
          );
    setItemDurationCustomDraft(String(baseSec));
  }, [
    activeItem?.id,
    activeItem?.targetDurationPreset,
    activeItem?.targetDurationCustomSec,
    activeItemEffectiveDuration.targetSec
  ]);
  const activeItemOutputsForMedia = activeItem
    ? itemOutputsByIdMap.get(activeItem.id) || EMPTY_AGENT_OUTPUTS
    : EMPTY_AGENT_OUTPUTS;
  const activeItemFormatMediaReq = useMemo(
    () =>
      resolveItemContentMediaKind({
        item: activeItem,
        itemOutputs: activeItemOutputsForMedia,
        platformProfile
      }),
    [activeItem, activeItemOutputsForMedia, platformProfile]
  );
  const drawerStepAccess = useMemo(
    () =>
      resolveProductionDrawerStepAccess({
        requestedStep: activeProductionStep,
        needsVideoGen: activeItemFormatMediaReq.needsVideoGen,
        needsImageGen: activeItemFormatMediaReq.needsImageGen,
        allSteps: ITEM_PIPELINE_AGENTS
      }),
    [
      activeProductionStep,
      activeItemFormatMediaReq.needsVideoGen,
      activeItemFormatMediaReq.needsImageGen
    ]
  );

  useEffect(() => {
    if (!activeItem) return;
    if (drawerStepAccess.effectiveStep !== activeProductionStep) {
      setActiveProductionStep(drawerStepAccess.effectiveStep);
    }
  }, [activeItem, drawerStepAccess.effectiveStep, activeProductionStep]);

  useEffect(() => {
    if (!channel || !activeItem) {
      setActiveItemMediaAssets([]);
      return;
    }
    setActiveItemMediaAssets(getItemMediaAssets(channel.id, activeItem.id));
    const unsub = subscribeItemMediaAssets(channel.id, activeItem.id, (nextAssets) => {
      setActiveItemMediaAssets(nextAssets);
    });
    return () => unsub();
  }, [channel, activeItem]);

  useEffect(() => {
    setEditingScriptStepKey(null);
  }, [activeItem?.id]);

  const activeItemConsistencyReport = useMemo(() => {
    if (!channel || !platformProfile || !activeItem) return null;
    return auditItemProductionConsistency({
      channel,
      platformProfile,
      item: activeItem,
      outputs: channelOutputs,
      channelCharacters,
      channelLocations,
      mediaAssets: activeItemMediaAssets
    });
  }, [
    channel,
    platformProfile,
    activeItem,
    channelOutputs,
    channelCharacters,
    channelLocations,
    activeItemMediaAssets
  ]);

  const activeItemScriptSyncStatus = useMemo(() => {
    if (!activeItem) return null;
    return computeItemScriptSyncStatus({
      item: activeItem,
      outputs: activeItemOutputsForMedia,
      mediaAssets: activeItemMediaAssets
    });
  }, [activeItem, activeItemOutputsForMedia, activeItemMediaAssets]);

  const drawerTransition = computeDrawerTransitionClasses({
    isEntered: isDrawerEntered,
    isExpanded: isDrawerExpanded
  });
  const drawerLayoutClasses = resolveDrawerViewportLayoutClasses({
    isExpanded: isDrawerExpanded
  });

  const handleNavigateDrawerItem = (targetItem: CalendarItem | null) => {
    if (!targetItem) return;
    openProductionDrawerForItem(targetItem.id);
    setCurrentPage((prevPage) => targetPageForItem(targetItem, prevPage));
  };

  const handleAddManualItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTopic.trim()) return;
    const nowIso = new Date().toISOString();
    const formatId = newFormatId || platformProfile.formats[0]?.id || 'standard';
    const targetDay = Math.max(1, Math.min(365, Number(newDay) || channelItems.length + 1));
    const created: CalendarItem = {
      id: `item_manual_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId: channel.ownerId,
      channelId: channel.id,
      day: targetDay,
      topic: newTopic.trim(),
      formatId,
      goal: newGoal,
      pillar: newPillar.trim() || 'Trụ cột chính',
      ...(newContentGenre ? { contentGenre: newContentGenre } : {}),
      origin: 'manual',
      status: 'idea',
      publishedAt: null,
      publishedUrl: null,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    setDeletedDaysMap((prev) => {
      const next = { ...prev };
      delete next[`${channel.id}:${targetDay}`];
      return next;
    });
    await onSaveCalendarItem(created);
    openProductionDrawerForItem(created.id);
    setNewTopic('');
    setNewContentGenre('');
    setNewDay(channelItems.length + 2);
    setShowAddForm(false);
  };

  const handleRequestDaySuggestions = async (dayToSuggest: number) => {
    const targetDay = Math.max(1, Math.min(365, Math.round(dayToSuggest || 1)));
    setSuggestingDay(targetDay);
    setActiveSuggestionDay(targetDay);
    setDaySuggestionError(null);

    try {
      let suggestions: DayIdeaSuggestion[] = [];
      if (onSuggestDayIdeas) {
        suggestions = await onSuggestDayIdeas(targetDay);
      } else {
        const taskPrompt = buildDayIdeaSuggestionTaskPrompt({
          day: targetDay,
          channel,
          platformProfile,
          existingItems: channelItems
        });
        const built = buildAgentContextXml({
          agentId: 'planner',
          channel,
          platformProfile,
          approvedOutputs: channelOutputs.filter((o) => o.status === 'approved'),
          notes: taskPrompt
        });
        const res = await fetchWithFirebaseAuth('/api/agent/run', {
          method: 'POST',
          body: JSON.stringify({
            agentId: 'planner',
            mode: 'standard',
            channelId: channel.id,
            itemId: `suggest_day_${targetDay}`,
            contextXml: built.contextXml
          })
        });
        const parsed = await readResponseJsonSafe<{
          result?: any;
          error?: string;
        }>(res, 'Planner Agent');
        if (!parsed.ok) {
          throw new Error(parsed.error);
        }
        const data = parsed.data;
        if (!res.ok || !data?.result) {
          throw new Error(
            String(data?.error || `Không thể gọi Planner Agent gợi ý ý tưởng cho Ngày ${targetDay}.`)
          );
        }
        suggestions = extractSuggestedDayIdeasFromPlannerResult({
          result: data.result,
          day: targetDay,
          defaultFormatId: platformProfile.formats[0]?.id || 'standard',
          availableFormatIds: platformProfile.formats.map((f) => f.id)
        });
      }

      if (!suggestions || suggestions.length === 0) {
        throw new Error(
          `Planner Agent chưa trả về tiêu đề gợi ý hợp lệ cho Ngày ${targetDay}. Vui lòng thử lại.`
        );
      }

      setDaySuggestionsMap((prev) => ({
        ...prev,
        [targetDay]: suggestions.slice(0, 3)
      }));
    } catch (err) {
      setDaySuggestionError({
        day: targetDay,
        message:
          err instanceof Error
            ? err.message
            : `Lỗi khi gọi Planner Agent gợi ý ý tưởng cho Ngày ${targetDay}.`
      });
    } finally {
      setSuggestingDay(null);
    }
  };

  const handleApplySuggestedIdea = async (suggestion: DayIdeaSuggestion) => {
    const nowIso = new Date().toISOString();
    const created: CalendarItem = {
      id: `item_${channel.id}_d${suggestion.day}`,
      ownerId: channel.ownerId,
      channelId: channel.id,
      day: suggestion.day,
      topic: suggestion.title.trim(),
      formatId: suggestion.formatId || platformProfile.formats[0]?.id || 'standard',
      goal: suggestion.goal || 'tiếp cận',
      pillar: suggestion.pillar || 'Giáo dục & Giải pháp thực tế',
      origin: 'planner',
      status: 'idea',
      publishedAt: null,
      publishedUrl: null,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    setDeletedDaysMap((prev) => {
      const next = { ...prev };
      delete next[`${channel.id}:${suggestion.day}`];
      return next;
    });
    await onSaveCalendarItem(created);
    openProductionDrawerForItem(created.id);
    setWinSavedBanner(
      `Đã tạo mục lịch Ngày ${suggestion.day}: "${suggestion.title}" từ gợi ý của Planner Agent!`
    );
    setTimeout(() => setWinSavedBanner(null), 3500);
  };

  // Xử lý Kéo & Thả (Drag-and-Drop) để đổi thứ tự hoặc chuyển ngày xuất bản của mục lịch
  const applyDragDropResult = async (
    dndResult: ReturnType<typeof reorderCalendarItemsByDragDrop>
  ) => {
    if (!dndResult.changed || dndResult.modifiedItems.length === 0) return;

    setDeletedDaysMap((prev) => {
      const next = { ...prev };
      if (dndResult.toDay !== null) {
        delete next[`${channel.id}:${dndResult.toDay}`];
      }
      if (dndResult.targetItem && dndResult.fromDay !== null) {
        delete next[`${channel.id}:${dndResult.fromDay}`];
      } else if (
        !dndResult.targetItem &&
        dndResult.fromDay !== null &&
        dndResult.toDay !== null &&
        dndResult.fromDay !== dndResult.toDay
      ) {
        const remainingOnFromDay = dndResult.items.some((i) => i.day === dndResult.fromDay);
        if (!remainingOnFromDay) {
          next[`${channel.id}:${dndResult.fromDay}`] = true;
        }
      }
      return next;
    });

    for (const modItem of dndResult.modifiedItems) {
      await onSaveCalendarItem(modItem);
    }

    if (dndResult.sourceItem) {
      setSelectedItemId(dndResult.sourceItem.id);
    }
    if (dndResult.summaryMessage) {
      setWinSavedBanner(dndResult.summaryMessage);
      setTimeout(() => setWinSavedBanner(null), 3500);
    }
  };

  const handleDragStartItem = (e: React.DragEvent, item: CalendarItem) => {
    setDraggedItemId(item.id);
    setDragOverItemId(null);
    setDragOverDay(null);
    try {
      e.dataTransfer.setData('text/plain', item.id);
      e.dataTransfer.effectAllowed = 'move';
    } catch {
      // ignore dataTransfer errors in synthetic test environments
    }
  };

  const handleDragEndItem = () => {
    setDraggedItemId(null);
    setDragOverItemId(null);
    setDragOverDay(null);
  };

  const handleDropOnItem = async (e: React.DragEvent, targetItem: CalendarItem) => {
    e.preventDefault();
    e.stopPropagation();
    let sourceId = draggedItemId;
    if (!sourceId) {
      try {
        sourceId = e.dataTransfer.getData('text/plain');
      } catch {
        sourceId = null;
      }
    }
    handleDragEndItem();
    if (!sourceId || sourceId === targetItem.id) return;

    const dndResult = reorderCalendarItemsByDragDrop({
      items: channelItems,
      sourceItemId: sourceId,
      targetItemId: targetItem.id,
      mode: 'swap'
    });
    await applyDragDropResult(dndResult);
  };

  const handleDropOnDaySlot = async (e: React.DragEvent, targetDay: number) => {
    e.preventDefault();
    e.stopPropagation();
    let sourceId = draggedItemId;
    if (!sourceId) {
      try {
        sourceId = e.dataTransfer.getData('text/plain');
      } catch {
        sourceId = null;
      }
    }
    handleDragEndItem();
    if (!sourceId) return;

    const dndResult = reorderCalendarItemsByDragDrop({
      items: channelItems,
      sourceItemId: sourceId,
      targetDay,
      mode: 'swap'
    });
    await applyDragDropResult(dndResult);
  };

  const handleStatusChange = async (item: CalendarItem, nextStatus: CalendarItemStatus) => {
    const nowIso = new Date().toISOString();
    const updated: CalendarItem = {
      ...item,
      status: nextStatus,
      publishedAt: nextStatus === 'published' ? item.publishedAt || nowIso : item.publishedAt,
      updatedAt: nowIso
    };
    await onSaveCalendarItem(updated);
  };

  const handlePublishedUrlChange = async (item: CalendarItem, url: string) => {
    const nowIso = new Date().toISOString();
    await onSaveCalendarItem({
      ...item,
      publishedUrl: url.trim() || null,
      updatedAt: nowIso
    });
  };

  const handleItemGenreChange = async (item: CalendarItem, nextGenre: ContentGenreId | '') => {
    const nowIso = new Date().toISOString();
    const { contentGenre: _removed, ...restItem } = item;
    const updated: CalendarItem = nextGenre
      ? {
          ...restItem,
          contentGenre: nextGenre,
          updatedAt: nowIso
        }
      : {
          ...restItem,
          updatedAt: nowIso
        };
    await onSaveCalendarItem(updated);
  };

  const handleItemDurationPresetChange = async (
    item: CalendarItem,
    nextPreset: VideoDurationPreset | ''
  ) => {
    const nowIso = new Date().toISOString();
    const {
      targetDurationPreset: _removedPreset,
      targetDurationCustomSec: _removedCustomSec,
      ...restItem
    } = item;
    if (!nextPreset) {
      await onSaveCalendarItem({
        ...restItem,
        updatedAt: nowIso
      });
      return;
    }
    if (nextPreset === 'custom') {
      const currentEffective = resolveEffectiveVideoDurationPolicy({
        channelPreset: channel.profile.targetDurationPreset,
        channelCustomSec: channel.profile.targetDurationCustomSec,
        itemPreset: item.targetDurationPreset,
        itemCustomSec: item.targetDurationCustomSec
      });
      const initialSec = clampCustomDurationSec(
        item.targetDurationCustomSec ?? currentEffective.targetSec ?? DEFAULT_CUSTOM_DURATION_SEC
      );
      setItemDurationCustomDraft(String(initialSec));
      await onSaveCalendarItem({
        ...restItem,
        targetDurationPreset: 'custom',
        targetDurationCustomSec: initialSec,
        updatedAt: nowIso
      });
      return;
    }
    await onSaveCalendarItem({
      ...restItem,
      targetDurationPreset: nextPreset,
      updatedAt: nowIso
    });
  };

  const handleCommitItemCustomDuration = async (item: CalendarItem) => {
    const clamped = clampCustomDurationSec(
      itemDurationCustomDraft,
      item.targetDurationCustomSec ?? DEFAULT_CUSTOM_DURATION_SEC
    );
    setItemDurationCustomDraft(String(clamped));
    if (item.targetDurationPreset === 'custom' && item.targetDurationCustomSec === clamped) {
      return;
    }
    await onSaveCalendarItem({
      ...item,
      targetDurationPreset: 'custom',
      targetDurationCustomSec: clamped,
      updatedAt: new Date().toISOString()
    });
  };

  const handleQuickSaveToWinning = async (item: CalendarItem) => {
    const itemOutputs = channelOutputs.filter((o) => o.itemId === item.id);
    const scriptOut = getLatestOutputForAgent(itemOutputs, 'script', item.id);
    const hooksArr = Array.isArray(scriptOut?.result?.platform?.hooks)
      ? (scriptOut!.result.platform.hooks as string[])
      : [];
    const scriptObj = (scriptOut?.result?.platform?.script || {}) as Record<string, unknown>;
    const hookText =
      String(scriptObj.hook || hooksArr[0] || item.topic).trim();
    const summaryText = String(
      scriptOut?.result?.core?.key_message ||
        scriptObj.main ||
        `Chủ đề Ngày ${item.day}: ${item.topic} (${item.pillar})`
    ).trim();

    const winItem: WinningItem = {
      id: `win_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId: channel.ownerId,
      channelId: channel.id,
      hook: hookText,
      summary: summaryText,
      whyItWorked: `Mục tiêu "${item.goal}" thuộc trụ cột "${item.pillar}" trên định dạng ${item.formatId}.`,
      metricsNote: item.publishedUrl ? `Đã xuất bản tại: ${item.publishedUrl}` : 'Lưu từ Lịch nội dung',
      sourceItemId: item.id,
      createdAt: new Date().toISOString()
    };
    await onSaveWinningItem(winItem);
    setWinSavedBanner(`Đã lưu "${item.topic}" vào Thư viện thắng!`);
    setTimeout(() => setWinSavedBanner(null), 2500);
  };

  const openItemContextPreview = (
    item: CalendarItem,
    agentId: AgentId,
    displayedOutput?: AgentOutput,
    forceLive = false
  ) => {
    const noteKey = buildChannelScopedNoteKey(channel.id, agentId, item.id);
    const hasVersions = channelOutputs.some(
      (o) => o.agentId === agentId && o.itemId === item.id
    );
    const decision = resolveContextPreviewDecision({
      isRedoBoxVisible: Boolean(showRedoInputMap[noteKey]),
      isInitialRun: !hasVersions,
      draftNotes: redoNotesMap[noteKey] || '',
      displayedOutput
    });
    const useLive = forceLive || decision.mode === 'live_next_run';
    if (!useLive && displayedOutput?.contextSent) {
      setContextModalData({
        title: `Ngữ cảnh đã gửi (v${displayedOutput.version}) — ${DEFAULT_AGENTS_CONFIG[agentId].name} · Ngày ${item.day}`,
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
      itemId: item.id,
      calendarItem: item,
      winningItems: winning.filter((w) => w.channelId === channel.id),
      channelCharacters,
      channelLocations,
      styleLock,
      notes: effectiveNotes,
      previousOutput: effectiveNotes ? displayedOutput || null : null
    });
    setContextModalData({
      title: `Ngữ cảnh sẽ gửi cho lần chạy kế tiếp — ${DEFAULT_AGENTS_CONFIG[agentId].name} · Ngày ${item.day}`,
      contextXml: built.contextXml
    });
  };

  const handleExportCalendarCsv = () => {
    if (filteredItems.length === 0) return;
    const csvContent = buildCalendarItemsCsvContent({
      items: filteredItems,
      channelName: channel.name,
      platformProfile,
      outputs: channelOutputs,
      plannerDayMetaMap,
      conflictMap,
      includeBom: true
    });
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `lich-noi-dung-${channel.id}-${getTodayDateIdVN()}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    setWinSavedBanner(
      `Đã xuất file CSV gồm ${filteredItems.length} mục lịch hiện tại cho kênh "${channel.name}"!`
    );
    setTimeout(() => setWinSavedBanner(null), 3000);
  };

  return (
    <div className="space-y-3" data-testid="calendar-production-view">
      {/* Header Lịch nội dung tối giản chuẩn Linear */}
      <section className="flex flex-wrap items-center justify-between gap-3 pb-1">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 tracking-tight">
              Lịch nội dung 30 ngày
            </h2>
            <span className="text-xs text-slate-500 dark:text-[#8B98AB] truncate">{channel.name}</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-[#8B98AB]">
            <span className="tabular-nums">{channelItems.length} mục lịch</span>
            {activePlanner && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Khớp Planner v{activePlanner.version} (
                    {activePlanner.status === 'approved' ? 'Đã duyệt' : 'Mới nhất'})
                  </span>
                </span>
              </>
            )}
            <span aria-hidden="true" className="hidden sm:inline">·</span>
            <span className="hidden sm:inline">
              Bấm vào dòng bài để mở Studio 8 bước
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto">
          {onRebuildPipelineState && (
            <button
              type="button"
              disabled={rebuildingCalendarState}
              onClick={async () => {
                setRebuildingCalendarState(true);
                try {
                  await onRebuildPipelineState();
                  let driveSuffix = '';
                  if (hasValidDriveToken()) {
                    const recon = await reconcileChannelDriveAssets({
                      channelId: channel.id,
                      force: true
                    });
                    if (recon.deletedCount > 0) {
                      driveSuffix = ` · Phát hiện ${recon.deletedCount} tệp đã xóa trên Google Drive (đã đặt về Chờ đồng bộ).`;
                    }
                  }
                  setWinSavedBanner(
                    `Đã đồng bộ lại trạng thái lịch & pipeline từ Firestore${driveSuffix}`
                  );
                  setTimeout(() => setWinSavedBanner(null), 4000);
                } finally {
                  setRebuildingCalendarState(false);
                }
              }}
              className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[40px] sm:min-h-[34px] text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] hover:bg-slate-50 dark:hover:bg-[#1F2631] disabled:opacity-50 border border-slate-200 dark:border-[#2A3240] hover:border-slate-300 dark:hover:border-[#475569] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-slate-500 dark:text-[#8B98AB] shrink-0 ${rebuildingCalendarState ? 'animate-spin' : ''}`}
              />
              <span>{rebuildingCalendarState ? 'Đang đồng bộ...' : 'Đồng bộ lại'}</span>
            </button>
          )}
          <button
            type="button"
            data-testid="export-calendar-csv-btn"
            disabled={filteredItems.length === 0}
            onClick={handleExportCalendarCsv}
            className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[40px] sm:min-h-[34px] text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] hover:bg-slate-50 dark:hover:bg-[#1F2631] disabled:opacity-50 border border-slate-200 dark:border-[#2A3240] hover:border-slate-300 dark:hover:border-[#475569] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5 text-slate-500 dark:text-[#8B98AB] shrink-0" />
            <span className="tabular-nums">Xuất CSV ({filteredItems.length})</span>
          </button>
          {plannerLatest && (
            <button
              type="button"
              disabled={syncingFromPlanner}
              onClick={async () => {
                setSyncingFromPlanner(true);
                try {
                  setDeletedDaysMap((prev) => {
                    const prefix = `${channel.id}:`;
                    const next: Record<string, boolean> = {};
                    for (const [k, v] of Object.entries(prev)) {
                      if (!k.startsWith(prefix)) next[k] = v;
                    }
                    return next;
                  });
                  await onSyncPlannerToCalendar(plannerLatest);
                  setWinSavedBanner(
                    `Đã đồng bộ Lịch nội dung theo Kế hoạch Planner v${plannerLatest.version} (đã dọn dữ liệu ngày cũ & đặt lại trạng thái)!`
                  );
                  setTimeout(() => setWinSavedBanner(null), 3500);
                } finally {
                  setSyncingFromPlanner(false);
                }
              }}
              className="col-span-2 sm:col-span-1 w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[40px] sm:min-h-[34px] text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50/80 dark:bg-blue-500/15 hover:bg-blue-100/80 dark:hover:bg-blue-500/25 disabled:opacity-60 border border-blue-200 dark:border-blue-500/35 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${syncingFromPlanner ? 'animate-spin' : ''}`} />
              <span>
                {syncingFromPlanner
                  ? 'Đang đồng bộ...'
                  : `Đồng bộ Planner v${plannerLatest.version}`}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setNewDay(channelItems.length + 1);
              setNewFormatId(platformProfile.formats[0]?.id || 'standard');
              setShowAddForm((prev) => !prev);
            }}
            className="col-span-2 sm:col-span-1 w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[40px] sm:min-h-[34px] text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/40"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Thêm mục lịch</span>
          </button>
        </div>
      </section>

      {/* Thanh hiển thị Cấu trúc Thư mục Google Drive hiện tại của Kênh đang chọn */}
      <ChannelDriveStructureBanner
        channel={channel}
        viewContext="calendar"
        calendarItems={channelItems}
        selectedDate={activeItem?.publishedAt || activeItem?.createdAt}
        selectedStatus={activeItem?.status}
      />

      {plannerLatest &&
        (!plannerApproved || plannerLatest.version > plannerApproved.version) && (
        <div className="p-3.5 bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/35 rounded-xl text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0" />
            <span>
              {plannerApproved ? (
                <>
                  Lịch nội dung đang hiển thị theo <strong>Planner v{plannerApproved.version} (Đã duyệt)</strong>, trong khi bạn vừa chạy bản <strong>Planner v{plannerLatest.version} (Chờ duyệt)</strong> mới hơn trong Pipeline.
                </>
              ) : (
                <>
                  Bạn có bản <strong>Planner v{plannerLatest.version} (Chờ duyệt)</strong> mới trong Pipeline chưa được đồng bộ sang Lịch nội dung. Bấm đồng bộ để thay thế hoàn toàn các ngày kế hoạch cũ và đặt lại trạng thái.
                </>
              )}
            </span>
          </div>
          <button
            type="button"
            disabled={syncingFromPlanner}
            onClick={async () => {
              setSyncingFromPlanner(true);
              try {
                setDeletedDaysMap((prev) => {
                  const prefix = `${channel.id}:`;
                  const next: Record<string, boolean> = {};
                  for (const [k, v] of Object.entries(prev)) {
                    if (!k.startsWith(prefix)) next[k] = v;
                  }
                  return next;
                });
                await onSyncPlannerToCalendar(plannerLatest);
                setWinSavedBanner(
                  `Đã duyệt & đồng bộ Lịch nội dung theo Kế hoạch Planner v${plannerLatest.version}!`
                );
                setTimeout(() => setWinSavedBanner(null), 3500);
              } finally {
                setSyncingFromPlanner(false);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-60 rounded-lg whitespace-nowrap shrink-0"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Duyệt & Đồng bộ theo bản v{plannerLatest.version} ngay</span>
          </button>
        </div>
      )}

      {winSavedBanner && (
        <div
          data-testid="calendar-dnd-feedback-banner"
          className="p-3 bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/35 rounded-lg text-xs text-emerald-900 dark:text-emerald-200 flex items-center justify-between"
        >
          <span>{winSavedBanner}</span>
          {winSavedBanner.includes('Thư viện thắng') && (
            <button
              type="button"
              onClick={() => onNavigateTab('winning')}
              className="font-semibold underline"
            >
              Xem Thư viện thắng →
            </button>
          )}
        </div>
      )}

      {/* Biểu mẫu thêm mục lịch thủ công */}
      {showAddForm && (
        <form
          onSubmit={handleAddManualItem}
          className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Thêm Mục Lịch Nội dung Mới</h3>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="text-xs text-slate-500 dark:text-[#8B98AB] hover:text-slate-900 dark:hover:text-slate-100"
            >
              Đóng
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-2">
              <label htmlFor="cal-day-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Ngày thứ
              </label>
              <input
                id="cal-day-input"
                type="number"
                min={1}
                max={365}
                value={newDay}
                onChange={(e) => setNewDay(Number(e.target.value) || 1)}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg tabular-nums"
              />
            </div>
            <div className="md:col-span-4">
              <div className="flex items-center justify-between gap-2 mb-1">
                <label htmlFor="cal-topic-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Chủ đề / Ý tưởng triển khai *
                </label>
                {!channelItems.some((i) => i.day === Number(newDay)) && (
                  <button
                    type="button"
                    data-testid="suggest-day-ideas-form-btn"
                    disabled={suggestingDay !== null}
                    onClick={() => void handleRequestDaySuggestions(Number(newDay) || 1)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 disabled:opacity-50 border border-indigo-200 dark:border-indigo-500/35 rounded transition-colors"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>
                      {suggestingDay === Number(newDay) ? 'Đang gợi ý...' : 'Gợi ý ý tưởng'}
                    </span>
                  </button>
                )}
              </div>
              <input
                id="cal-topic-input"
                type="text"
                required
                placeholder="Nhập chủ đề cụ thể cho mục lịch..."
                value={newTopic}
                onChange={(e) => setNewTopic(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>
            <div className="md:col-span-2">
              <label htmlFor="cal-pillar-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Trụ cột (Pillar)
              </label>
              <input
                id="cal-pillar-input"
                type="text"
                value={newPillar}
                onChange={(e) => setNewPillar(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>
            <div className="md:col-span-2 min-w-0">
              <label htmlFor="cal-goal-select" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Mục tiêu
              </label>
              <select
                id="cal-goal-select"
                value={newGoal}
                onChange={(e) =>
                  setNewGoal(e.target.value as 'tiếp cận' | 'giữ chân' | 'chuyển đổi')
                }
                className="w-full min-h-[42px] sm:min-h-[36px] min-w-0 max-w-full px-3 py-1.5 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 truncate"
              >
                <option value="tiếp cận">Tiếp cận</option>
                <option value="giữ chân">Giữ chân</option>
                <option value="chuyển đổi">Chuyển đổi</option>
              </select>
            </div>
            <div className="md:col-span-2 min-w-0">
              <label htmlFor="cal-format-select" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Định dạng nền tảng
              </label>
              <select
                id="cal-format-select"
                value={newFormatId || platformProfile.formats[0]?.id || ''}
                onChange={(e) => setNewFormatId(e.target.value)}
                className="w-full min-h-[42px] sm:min-h-[36px] min-w-0 max-w-full px-3 py-1.5 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 truncate"
              >
                {platformProfile.formats.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({f.id})
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-6 min-w-0">
              <label htmlFor="cal-genre-select" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Thể loại video (Ghi đè riêng cho bài này nếu khác mặc định kênh)
              </label>
              <select
                id="cal-genre-select"
                data-testid="cal-genre-select"
                value={newContentGenre}
                onChange={(e) => setNewContentGenre(e.target.value as ContentGenreId | '')}
                className="w-full min-h-[42px] sm:min-h-[36px] min-w-0 max-w-full px-3 py-1.5 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 truncate"
              >
                <option value="">
                  Theo mặc định kênh ({channelDefaultGenre.preset.shortLabelVi})
                </option>
                {EXPLICIT_CONTENT_GENRE_IDS.map((gid) => (
                  <option key={gid} value={gid}>
                    {CONTENT_GENRE_PRESETS[gid].labelVi}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-[#1F2631] rounded-lg"
            >
              Hủy
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35"
            >
              Lưu mục lịch
            </button>
          </div>
        </form>
      )}

      {/* Bảng Lịch Nội dung Toàn chiều rộng (100% Full-Width) — Không chia 2 cột song song */}
      <section
        data-testid="calendar-fullwidth-workspace"
        className="w-full bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-3 sm:p-4 space-y-2.5 sm:space-y-3"
      >
        {/* Hàng 1: Tab Trạng thái + Ô tìm kiếm + Nút thu gọn bộ lọc phụ trên điện thoại */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-between gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-[#1F2631] rounded-lg overflow-x-auto flex-nowrap sm:flex-wrap [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
            {(
              [
                { id: 'all', label: `Tất cả (${channelItems.length})` },
                {
                  id: 'idea',
                  label: `Ý tưởng (${channelItems.filter((i) => i.status === 'idea').length})`
                },
                {
                  id: 'in_progress',
                  label: `Đang SX (${
                    channelItems.filter((i) => i.status === 'in_progress').length
                  })`
                },
                {
                  id: 'ready',
                  label: `Sẵn sàng (${
                    channelItems.filter((i) => i.status === 'ready').length
                  })`
                },
                {
                  id: 'published',
                  label: `Đã đăng (${
                    channelItems.filter((i) => i.status === 'published').length
                  })`
                }
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setStatusFilter(tab.id);
                  setCurrentPage(1);
                }}
                className={`px-2.5 py-1.5 sm:py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === tab.id
                    ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 w-full sm:w-auto">
            <input
              type="search"
              aria-label="Tìm kiếm mục lịch"
              placeholder="Tìm theo chủ đề, trụ cột, mục tiêu..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              onKeyDown={(e) => handleCalendarSearchKeyDown(e)}
              className="flex-1 sm:flex-initial px-2.5 py-1.5 sm:py-1 min-h-[38px] sm:min-h-[32px] text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg sm:w-52 min-w-0"
            />
            {(() => {
              const activeSecondaryFilterCount =
                (weekFilter !== 'all' ? 1 : 0) +
                (originFilter !== 'all' ? 1 : 0) +
                (showOnlyConflicts ? 1 : 0) +
                (showEmptyDayRows ? 1 : 0) +
                (showDndDayGrid ? 1 : 0);
              return (
                <button
                  type="button"
                  data-testid="mobile-calendar-filters-toggle"
                  aria-expanded={isMobileCalendarFiltersOpen}
                  onClick={() => setIsMobileCalendarFiltersOpen((prev) => !prev)}
                  className={`md:hidden inline-flex items-center gap-1 px-2.5 min-h-[38px] rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    isMobileCalendarFiltersOpen || activeSecondaryFilterCount > 0
                      ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-500/35'
                      : 'bg-white dark:bg-[#161B22] text-slate-700 dark:text-slate-300 border-slate-300 dark:border-[#394457] hover:bg-slate-50 dark:hover:bg-[#1F2631]'
                  }`}
                >
                  <Filter className="w-3.5 h-3.5 shrink-0" />
                  <span>Bộ lọc</span>
                  {activeSecondaryFilterCount > 0 && (
                    <span className="font-mono tabular-nums text-[10px] px-1.5 py-0.5 rounded bg-blue-600 text-white">
                      {activeSecondaryFilterCount}
                    </span>
                  )}
                  {isMobileCalendarFiltersOpen ? (
                    <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                  )}
                </button>
              );
            })()}
          </div>
        </div>

        {/* Nhóm bộ lọc phụ & thanh gợi ý ngày trống: Thu gọn mặc định trên < md để bảng lịch hiện ngay */}
        <div
          className={`${
            isMobileCalendarFiltersOpen ||
            draggedItemId !== null ||
            showEmptyDayPopover ||
            activeSuggestionDay !== null
              ? 'block'
              : 'hidden'
          } md:block space-y-2.5`}
        >
        {/* Hàng 2 gọn trên 1 dòng: Bộ lọc Tuần + Nút mở Popover Nguồn + Nút mở Popover Ngày trống + Lưới 30 ngày */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 pt-2 border-t border-slate-100 dark:border-[#212836]">
          <div className="flex flex-wrap items-center gap-1 text-xs" data-testid="calendar-week-filter-group">
            <span className="text-slate-500 dark:text-[#8B98AB] font-medium mr-0.5">Tuần:</span>
            {(
              [
                { id: 'all', label: 'Cả tháng' },
                { id: 'w1', label: 'T1 (1–7)' },
                { id: 'w2', label: 'T2 (8–14)' },
                { id: 'w3', label: 'T3 (15–21)' },
                { id: 'w4', label: 'T4+ (22–30)' }
              ] as const
            ).map((w) => (
              <button
                key={w.id}
                type="button"
                data-testid={`calendar-week-filter-${w.id}`}
                onClick={() => {
                  setWeekFilter(w.id);
                  setCurrentPage(1);
                }}
                className={`px-2 py-0.5 rounded border text-[11px] font-medium transition-colors ${
                  weekFilter === w.id
                    ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-500/35 font-semibold'
                    : 'bg-slate-50 dark:bg-[#1C222D] text-slate-600 dark:text-slate-400 border-slate-200 dark:border-[#2A3240] hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                }`}
              >
                {w.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {totalConflictItemsCount > 0 && (
              <button
                type="button"
                data-testid="calendar-conflict-filter-btn"
                onClick={() => {
                  setShowOnlyConflicts((prev) => !prev);
                  setCurrentPage(1);
                }}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-semibold transition-colors ${
                  showOnlyConflicts
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'bg-amber-50 dark:bg-amber-500/15 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-500/45 hover:bg-amber-100 dark:hover:bg-amber-500/25'
                }`}
              >
                <AlertTriangle className="w-3 h-3 shrink-0" />
                <span>
                  {showOnlyConflicts
                    ? `Đang lọc trùng (${totalConflictItemsCount})`
                    : `Cảnh báo trùng (${totalConflictItemsCount})`}
                </span>
              </button>
            )}

            {/* Nút mở Popover Bộ lọc nguồn & Hiển thị dòng trống */}
            <button
              type="button"
              data-testid="toggle-filters-popover-btn"
              onClick={() => setShowSourceFilterPopover((prev) => !prev)}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium transition-colors ${
                showSourceFilterPopover || originFilter !== 'all'
                  ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-500/35 font-semibold'
                  : 'bg-white dark:bg-[#161B22] text-slate-700 dark:text-slate-300 border-slate-300 dark:border-[#394457] hover:bg-slate-50 dark:hover:bg-[#1F2631]'
              }`}
            >
              <Filter className="w-3 h-3 shrink-0" />
              <span>
                {originFilter === 'all'
                  ? 'Nguồn & Tuỳ chọn'
                  : originFilter === 'planner'
                    ? `Nguồn: Planner (${plannerOriginCount})`
                    : originFilter === 'manual'
                      ? `Nguồn: Thủ công (${manualOriginCount})`
                      : `Nguồn: Adapter (${adapterOriginCount})`}
              </span>
              {showSourceFilterPopover ? (
                <ChevronUp className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
            </button>

            <button
              type="button"
              data-testid="toggle-empty-days-btn"
              onClick={() => setShowEmptyDayRows((prev) => !prev)}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium transition-colors ${
                showEmptyDayRows
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-white dark:bg-[#161B22] text-slate-600 dark:text-slate-400 border-slate-300 dark:border-[#394457] hover:bg-slate-50 dark:hover:bg-[#1F2631]'
              }`}
            >
              <span>
                {showEmptyDayRows
                  ? `Ẩn ngày trống (${emptyDaysIn30.length})`
                  : `Hiện ngày trống (${emptyDaysIn30.length})`}
              </span>
            </button>

            <button
              type="button"
              data-testid="toggle-dnd-day-grid-btn"
              onClick={() => setShowDndDayGrid((prev) => !prev)}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-semibold transition-colors ${
                showDndDayGrid || draggedItemId
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-slate-50 dark:bg-[#1C222D] text-slate-700 dark:text-slate-300 border-slate-300 dark:border-[#394457] hover:bg-slate-100 dark:hover:bg-[#252E3D]'
              }`}
            >
              <GripVertical className="w-3 h-3 shrink-0" />
              <span>
                {showDndDayGrid
                  ? 'Ẩn lưới 30 ngày'
                  : 'Lưới 30 ngày'}
              </span>
            </button>
          </div>
        </div>

        {/* Popover Bộ lọc nguồn mục lịch (chỉ mở khi người dùng bấm nút Nguồn & Tuỳ chọn) */}
        {showSourceFilterPopover && (
          <div
            data-testid="calendar-source-filter-popover"
            className="p-2.5 bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-slate-600 dark:text-slate-400 font-medium">Lọc theo nguồn gốc:</span>
              <button
                type="button"
                onClick={() => {
                  setOriginFilter('all');
                  setCurrentPage(1);
                }}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium transition-colors ${
                  originFilter === 'all'
                    ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-500/35 font-semibold'
                    : 'bg-white dark:bg-[#161B22] text-slate-600 dark:text-slate-400 border-slate-200 dark:border-[#2A3240] hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                }`}
              >
                <span>Tất cả nguồn ({channelItems.length})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOriginFilter('planner');
                  setCurrentPage(1);
                }}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium transition-colors ${
                  originFilter === 'planner'
                    ? 'bg-blue-700 text-white border-blue-700'
                    : 'bg-blue-50/70 dark:bg-blue-500/15 text-blue-800 dark:text-blue-300 border-blue-200 dark:border-blue-500/35 hover:bg-blue-100/70 dark:hover:bg-blue-500/25'
                }`}
              >
                <Sparkles className="w-3 h-3" />
                <span>Đồng bộ từ Planner ({plannerOriginCount})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOriginFilter('manual');
                  setCurrentPage(1);
                }}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium transition-colors ${
                  originFilter === 'manual'
                    ? 'bg-amber-700 text-white border-amber-700'
                    : 'bg-amber-50/70 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/35 hover:bg-amber-100/70 dark:hover:bg-amber-500/25'
                }`}
              >
                <Plus className="w-3 h-3" />
                <span>Tạo thủ công ({manualOriginCount})</span>
              </button>
              {adapterOriginCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setOriginFilter('adapter');
                    setCurrentPage(1);
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium transition-colors ${
                    originFilter === 'adapter'
                      ? 'bg-purple-700 text-white border-purple-700'
                      : 'bg-purple-50/70 dark:bg-purple-500/15 text-purple-800 dark:text-purple-300 border-purple-200 dark:border-purple-500/35 hover:bg-purple-100/70 dark:hover:bg-purple-500/25'
                  }`}
                >
                  <Repeat className="w-3 h-3" />
                  <span>Từ Adapter ({adapterOriginCount})</span>
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowSourceFilterPopover(false)}
              className="text-[11px] font-medium text-slate-500 dark:text-[#8B98AB] hover:text-slate-900 dark:hover:text-slate-100"
            >
              Đóng
            </button>
          </div>
        )}

        {/* Lưới Kéo & Thả 30 Ngày (hiện khi bật hoặc khi đang kéo một mục lịch) */}
        {(showDndDayGrid || draggedItemId !== null) && (
          <div
            data-testid="calendar-dnd-day-grid"
            className="p-3 bg-slate-50 dark:bg-[#1C222D] border border-indigo-200 dark:border-indigo-500/35 rounded-xl space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                <GripVertical className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <span>
                  Lưới Kéo & Thả 30 Ngày — Kéo một mục lịch và thả vào ngày bất kỳ (1–30) để đổi ngày xuất bản hoặc hoán đổi vị trí
                </span>
              </div>
              {draggedItemId && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-indigo-100 dark:bg-indigo-500/20 text-indigo-900 dark:text-indigo-200 rounded">
                  Đang kéo mục lịch — Hãy thả vào ô Ngày đích bên dưới hoặc một hàng trong bảng
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-10 gap-1.5">
              {Array.from({ length: 30 }, (_, idx) => idx + 1).map((dayNum) => {
                const slotItem = channelItems.find((i) => i.day === dayNum);
                const isDraggingThis = Boolean(slotItem && draggedItemId === slotItem.id);
                const isDropTarget = dragOverDay === dayNum;
                return (
                  <div
                    key={`dnd_slot_${dayNum}`}
                    data-testid={`calendar-dnd-slot-${dayNum}`}
                    draggable={Boolean(slotItem)}
                    onDragStart={(e) => {
                      if (slotItem) handleDragStartItem(e, slotItem);
                    }}
                    onDragEnd={handleDragEndItem}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverDay !== dayNum) setDragOverDay(dayNum);
                    }}
                    onDragLeave={() => {
                      if (dragOverDay === dayNum) setDragOverDay(null);
                    }}
                    onDrop={(e) => void handleDropOnDaySlot(e, dayNum)}
                    onClick={() => {
                      if (slotItem) {
                        openProductionDrawerForItem(slotItem.id);
                      } else {
                        setSelectedEmptyDay(dayNum);
                      }
                    }}
                    className={`p-2 rounded-lg border text-left transition-all select-none ${
                      isDraggingThis
                        ? 'opacity-45 border-dashed border-indigo-400 bg-indigo-50/40 dark:bg-indigo-500/15'
                        : isDropTarget
                          ? 'ring-2 ring-indigo-600 border-indigo-600 bg-indigo-100/80 dark:bg-indigo-500/20 shadow-xs'
                          : slotItem
                            ? 'bg-white dark:bg-[#161B22] border-slate-200 dark:border-[#2A3240] hover:border-indigo-300 dark:hover:border-indigo-400/50 cursor-grab active:cursor-grabbing'
                            : 'bg-slate-100/70 dark:bg-[#1F2631]/70 border-dashed border-slate-300 dark:border-[#394457] hover:border-indigo-300 dark:hover:border-indigo-400/50 cursor-pointer'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono text-[11px] font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                        Ngày {dayNum}
                      </span>
                      {slotItem ? (
                        <GripVertical className="w-3 h-3 text-slate-400 dark:text-slate-500 shrink-0" />
                      ) : (
                        <span className="text-[10px] text-slate-400 dark:text-slate-500">Trống</span>
                      )}
                    </div>
                    <div className="mt-1 text-[11px] leading-tight line-clamp-2 min-h-[26px]">
                      {slotItem ? (
                        <span className="font-medium text-slate-800 dark:text-slate-200">{slotItem.topic}</span>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-500 italic">Thả vào đây</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Thanh 1 dòng & Popover Gợi ý ý tưởng cho Ngày chưa có mục lịch */}
        <div
          data-testid="empty-day-suggestion-section"
          className="px-3 py-1.5 bg-indigo-50/50 dark:bg-indigo-500/15 border border-indigo-200/80 dark:border-indigo-500/35 rounded-lg space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                data-testid="toggle-empty-day-popover-btn"
                onClick={() => setShowEmptyDayPopover((prev) => !prev)}
                className="inline-flex items-center gap-1 font-semibold text-indigo-950 dark:text-indigo-200 hover:text-indigo-700 dark:hover:text-indigo-200"
              >
                <Sparkles className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span>
                  {emptyDaysIn30.length > 0
                    ? `${emptyDaysIn30.length} ngày trống:`
                    : `Ngày trống kế tiếp:`}
                </span>
              </button>
              <select
                id="empty-day-select"
                aria-label="Chọn ngày chưa có mục lịch"
                value={effectiveEmptyDay}
                onChange={(e) => {
                  const nextD = Number(e.target.value) || 1;
                  setSelectedEmptyDay(nextD);
                  setActiveSuggestionDay(nextD);
                }}
                className="min-h-[36px] sm:min-h-[30px] px-2.5 py-1 text-xs font-semibold text-indigo-950 dark:text-indigo-200 bg-white dark:bg-[#161B22] border border-indigo-300 dark:border-indigo-500/45 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {candidateEmptyDays.map((d) => (
                  <option key={d} value={d}>
                    Ngày {d} (Trống)
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto">
              <button
                type="button"
                data-testid="suggest-day-ideas-btn"
                disabled={suggestingDay !== null}
                onClick={() => {
                  setShowEmptyDayPopover(true);
                  void handleRequestDaySuggestions(effectiveEmptyDay);
                }}
                className="flex-1 sm:flex-initial justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[44px] sm:min-h-[32px] text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 rounded-md shadow-2xs transition-colors whitespace-normal sm:whitespace-nowrap text-left sm:text-center leading-snug shrink-0"
              >
                {suggestingDay === effectiveEmptyDay ? (
                  <>
                    <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
                    <span>Đang gợi ý Ngày {effectiveEmptyDay}...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3 h-3 shrink-0" />
                    <span>Gợi ý ý tưởng (Ngày {effectiveEmptyDay})</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewDay(effectiveEmptyDay);
                  setNewFormatId(platformProfile.formats[0]?.id || 'standard');
                  setShowAddForm(true);
                }}
                className="flex-1 sm:flex-initial justify-center inline-flex items-center gap-1 px-2 py-1 min-h-[44px] sm:min-h-[32px] text-[11px] font-medium text-indigo-900 dark:text-indigo-200 bg-white dark:bg-[#161B22] hover:bg-indigo-100/70 dark:hover:bg-indigo-500/25 border border-indigo-200 dark:border-indigo-500/35 rounded-md transition-colors whitespace-normal sm:whitespace-nowrap text-left sm:text-center leading-snug shrink-0"
              >
                <Plus className="w-3 h-3 shrink-0" />
                <span>Tự nhập Ngày {effectiveEmptyDay}</span>
              </button>
            </div>
          </div>

          {showEmptyDayPopover && emptyDaysIn30.length > 0 && (
            <div
              data-testid="empty-day-quick-popover"
              className="p-2.5 bg-white dark:bg-[#161B22] border border-indigo-200 dark:border-indigo-500/35 rounded-lg space-y-1.5 text-xs"
            >
              <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400">
                <span>Chọn nhanh ngày trống trong chu kỳ 30 ngày để gợi ý hoặc thêm mục lịch:</span>
                <button
                  type="button"
                  onClick={() => setShowEmptyDayPopover(false)}
                  className="text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  Đóng
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                {emptyDaysIn30.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      setSelectedEmptyDay(d);
                      setActiveSuggestionDay(d);
                    }}
                    className={`px-2 py-0.5 rounded border font-mono text-[11px] tabular-nums transition-colors ${
                      effectiveEmptyDay === d
                        ? 'bg-indigo-600 text-white border-indigo-600 font-semibold'
                        : 'bg-slate-50 dark:bg-[#1C222D] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-[#2A3240] hover:bg-indigo-50 dark:hover:bg-indigo-500/15'
                    }`}
                  >
                    Ngày {d}
                  </button>
                ))}
              </div>
            </div>
          )}

          {daySuggestionError && (
            <div
              data-testid="day-idea-suggestion-error"
              className="p-3 bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/35 rounded-lg text-xs text-red-900 dark:text-red-200 flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                <span>{daySuggestionError.message}</span>
              </div>
              <button
                type="button"
                onClick={() => void handleRequestDaySuggestions(daySuggestionError.day)}
                className="px-2.5 py-1 text-xs font-semibold text-red-800 dark:text-red-300 bg-white dark:bg-[#161B22] border border-red-300 dark:border-red-500/45 hover:bg-red-100 dark:hover:bg-red-500/25 rounded"
              >
                Thử lại
              </button>
            </div>
          )}

          {(() => {
            const targetPanelDay = activeSuggestionDay ?? effectiveEmptyDay;
            const suggestionsForDay = daySuggestionsMap[targetPanelDay];
            if (!suggestionsForDay || suggestionsForDay.length === 0) return null;

            return (
              <div
                data-testid="day-idea-suggestions-panel"
                className="bg-white dark:bg-[#161B22] border border-indigo-200 dark:border-indigo-500/35 rounded-lg p-3.5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-indigo-100 dark:bg-indigo-500/20 text-indigo-900 dark:text-indigo-200 rounded">
                      <Sparkles className="w-3 h-3 text-indigo-700 dark:text-indigo-300" />
                      <span>Planner Agent đề xuất</span>
                    </span>
                    <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      3 Tiêu đề Nội dung Tiềm năng cho Ngày {targetPanelDay}
                    </h4>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={suggestingDay !== null}
                      onClick={() => void handleRequestDaySuggestions(targetPanelDay)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 rounded"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${
                          suggestingDay === targetPanelDay ? 'animate-spin' : ''
                        }`}
                      />
                      <span>Đề xuất lại</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveSuggestionDay(null)}
                      className="text-[11px] text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      Đóng
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {suggestionsForDay.map((sug, idx) => {
                    const fmtName =
                      platformProfile.formats.find((f) => f.id === sug.formatId)?.name ||
                      sug.formatId;
                    return (
                      <div
                        key={sug.id || idx}
                        data-testid={`day-idea-suggestion-card-${idx}`}
                        className="border border-slate-200 dark:border-[#2A3240] hover:border-indigo-300 dark:hover:border-indigo-400/50 rounded-lg p-3 flex flex-col justify-between gap-2.5 bg-slate-50/60 dark:bg-[#1C222D]/60 transition-colors"
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-[10px] font-mono font-semibold uppercase tracking-wider px-1.5 py-0.5 bg-indigo-50 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/35 rounded">
                              Phương án #{idx + 1}
                            </span>
                            <span className="text-[11px] font-medium text-slate-500 dark:text-[#8B98AB]">
                              {fmtName}
                            </span>
                          </div>
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                            {sug.title}
                          </p>
                          {sug.coreIdea && sug.coreIdea !== sug.title && (
                            <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2">
                              Ý tưởng cốt lõi: {sug.coreIdea}
                            </p>
                          )}
                          <div className="text-[11px] text-slate-500 dark:text-[#8B98AB] pt-0.5">
                            <span className="font-medium text-slate-700 dark:text-slate-300">{sug.pillar}</span>
                            <span aria-hidden="true"> · </span>
                            <span>Mục tiêu: {sug.goal}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 pt-2 border-t border-slate-200/80 dark:border-[#2A3240]/80">
                          <button
                            type="button"
                            data-testid={`apply-day-suggestion-btn-${idx}`}
                            onClick={() => void handleApplySuggestedIdea(sug)}
                            className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded transition-colors"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Chọn cho Ngày {sug.day}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setNewDay(sug.day);
                              setNewTopic(sug.title);
                              setNewPillar(sug.pillar);
                              setNewGoal(sug.goal);
                              setNewFormatId(sug.formatId);
                              setShowAddForm(true);
                            }}
                            className="px-2 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] hover:bg-slate-100 dark:hover:bg-[#252E3D] rounded"
                          >
                            Sửa trước
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}
        </div>
        </div>

        {filteredItems.length === 0 ? (
          <div className="p-8 text-center bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-lg space-y-3">
            {channelItems.length > 0 ? (
              <>
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  Không có mục lịch nào khớp với bộ lọc hoặc từ khóa tìm kiếm hiện tại.
                </p>
                <p className="text-xs text-slate-500 dark:text-[#8B98AB]">
                  Kênh này hiện có <strong>{channelItems.length}</strong> mục lịch. Hãy xóa bộ lọc để hiển thị lại toàn bộ danh sách.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('all');
                      setOriginFilter('all');
                      setWeekFilter('all');
                      setShowOnlyConflicts(false);
                      setSearchQuery('');
                    }}
                    className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35"
                  >
                    Xóa bộ lọc để xem tất cả ({channelItems.length} mục)
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  Chưa có mục lịch nào trong danh sách Lịch nội dung của kênh này.
                </p>
                <p className="text-xs text-slate-500 dark:text-[#8B98AB]">
                  {plannerLatest
                    ? `Kênh đã có Kế hoạch 30 ngày (v${plannerLatest.version}). Bạn có thể bấm đồng bộ ngay 30 mục lịch từ kết quả Planner, gọi Planner gợi ý 3 tiêu đề cho Ngày 1, hoặc tạo mục lịch thủ công.`
                    : 'Bạn có thể bấm "Gợi ý ý tưởng" để gọi Planner Agent đề xuất 3 tiêu đề tiềm năng cho Ngày 1, chạy toàn bộ 30 ngày trong tab Pipeline, hoặc tạo mục lịch thủ công.'}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={suggestingDay !== null}
                    onClick={() => void handleRequestDaySuggestions(1)}
                    className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] sm:min-h-[36px] text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg whitespace-normal sm:whitespace-nowrap leading-snug"
                  >
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {suggestingDay === 1
                        ? 'Đang gọi Planner gợi ý Ngày 1...'
                        : 'Gợi ý ý tưởng (Ngày 1)'}
                    </span>
                  </button>
                  {plannerLatest && (
                    <button
                      type="button"
                      disabled={syncingFromPlanner}
                      onClick={async () => {
                        setSyncingFromPlanner(true);
                        try {
                          setDeletedDaysMap({});
                          await onSyncPlannerToCalendar(plannerLatest);
                          setWinSavedBanner(
                            `Đã đồng bộ 30 mục lịch từ Kế hoạch 30 ngày (v${plannerLatest.version})!`
                          );
                          setTimeout(() => setWinSavedBanner(null), 3000);
                        } finally {
                          setSyncingFromPlanner(false);
                        }
                      }}
                      className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] sm:min-h-[36px] text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg whitespace-normal sm:whitespace-nowrap leading-snug"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 shrink-0 ${syncingFromPlanner ? 'animate-spin' : ''}`}
                      />
                      <span>
                        {syncingFromPlanner
                          ? 'Đang đồng bộ 30 mục...'
                          : `Đồng bộ 30 mục từ Planner (v${plannerLatest.version})`}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onNavigateTab('pipeline')}
                    className="w-full sm:w-auto justify-center px-3.5 py-2 min-h-[44px] sm:min-h-[36px] text-xs font-semibold text-slate-800 dark:text-slate-200 bg-white dark:bg-[#262F3F] hover:bg-slate-50 dark:hover:bg-[#1F2631] border border-slate-300 dark:border-[#394457] rounded-lg shadow-2xs transition-colors whitespace-normal sm:whitespace-nowrap leading-snug focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35"
                  >
                    Mở Pipeline chạy Planner Agent
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddForm(true)}
                    className="w-full sm:w-auto justify-center px-3.5 py-2 min-h-[44px] sm:min-h-[36px] text-xs font-semibold text-slate-800 dark:text-slate-200 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] hover:bg-slate-100 dark:hover:bg-[#252E3D] rounded-lg whitespace-normal sm:whitespace-nowrap leading-snug"
                  >
                    + Tạo mục lịch thủ công
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <div
            data-testid="calendar-table-scroll-container"
            className="border border-slate-200 dark:border-[#2A3240] rounded-xl bg-white dark:bg-[#161B22] overflow-hidden"
          >
            {/* Danh sách Thẻ lịch 30 ngày trên Mobile (< 768px) */}
            <div data-testid="calendar-mobile-cards" className="md:hidden divide-y divide-slate-200 dark:divide-[#2A3240]">
              {paginatedItems.map((item) => {
                const isSelected = isDrawerOpen && isDrawerEntered && activeItem?.id === item.id;
                const itemOuts = channelOutputs.filter((o) => o.itemId === item.id);
                const approvedCount = ITEM_PIPELINE_AGENTS.filter((agId) =>
                  Boolean(getLatestApprovedOutputForAgent(itemOuts, agId, item.id))
                ).length;
                const fmtName =
                  platformProfile.formats.find((f) => f.id === item.formatId)?.name ||
                  item.formatId;
                const originMeta = resolveCalendarItemOriginMeta(item);
                const conflictWarning = conflictMap.get(item.id);
                const itemScriptSync = computeItemScriptSyncStatus({
                  item,
                  outputs: itemOuts,
                  mediaAssets: getItemMediaAssets(channel.id, item.id)
                });
                const itemUpstreamSyncHit = !itemScriptSync.needsSync
                  ? ITEM_PIPELINE_AGENTS.map((agId) => {
                      const latestOut = itemOuts
                        .filter((o) => o.agentId === agId)
                        .sort((a, b) => b.version - a.version)[0];
                      return computeAgentUpstreamSyncState({
                        output: latestOut,
                        channel,
                        channelOutputs,
                        itemId: item.id
                      });
                    }).find((s) => s.needsSync) || null
                  : null;
                const itemNeedsAnySync = itemScriptSync.needsSync || Boolean(itemUpstreamSyncHit);
                const itemSyncTooltip = itemScriptSync.needsSync
                  ? itemScriptSync.summaryVi
                  : itemUpstreamSyncHit?.detailVi || '';
                const itemSyncMobileLabel = itemScriptSync.needsSync
                  ? `Cần đồng bộ lại (Kịch bản v${itemScriptSync.latestScriptVersion} vừa đổi)`
                  : itemUpstreamSyncHit?.headlineVi || 'Cần đồng bộ lại';
                const dayMeta =
                  originMeta.kind === 'planner' ? resolvePlannerMetaForItem(item) : undefined;

                return (
                  <div
                    key={`card_${item.id}`}
                    onClick={() => openProductionDrawerForItem(item.id)}
                    className={`p-3.5 space-y-2.5 text-xs cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-blue-50/70 dark:bg-blue-500/15'
                        : conflictWarning
                          ? 'bg-amber-50/35 dark:bg-amber-500/15'
                          : 'bg-white dark:bg-[#161B22] hover:bg-slate-50 dark:hover:bg-[#1F2631]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-bold text-slate-900 dark:text-slate-100 px-2 py-0.5 bg-slate-100 dark:bg-[#1F2631] rounded tabular-nums">
                          Ngày {item.day}
                        </span>
                        {dayMeta?.ideaId && (
                          <span className="text-[10px] font-mono text-slate-500 dark:text-[#8B98AB]">
                            {dayMeta.ideaId}
                          </span>
                        )}
                        <span
                          title={originMeta.description}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium border rounded-md whitespace-nowrap ${originMeta.badgeClass}`}
                        >
                          {originMeta.kind === 'planner' ? (
                            <Sparkles className="w-3 h-3 shrink-0" />
                          ) : originMeta.kind === 'adapter' ? (
                            <Repeat className="w-3 h-3 shrink-0" />
                          ) : (
                            <Plus className="w-3 h-3 shrink-0" />
                          )}
                          <span>{originMeta.label}</span>
                        </span>
                      </div>
                      <span className="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 dark:bg-[#1F2631] text-slate-800 dark:text-slate-200 font-mono text-[11px] font-semibold tabular-nums">
                        {approvedCount}/{ITEM_PIPELINE_AGENTS.length} bước
                      </span>
                    </div>

                    <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 leading-snug [overflow-wrap:anywhere]">
                      {item.topic}
                    </div>

                    {itemNeedsAnySync && (
                      <div
                        data-testid={`calendar-sync-required-mobile-${item.id}`}
                        title={itemSyncTooltip}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200/90 dark:border-amber-500/35 text-[11px] text-amber-900 dark:text-amber-200 flex items-center gap-1.5"
                      >
                        <RefreshCw className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span className="font-medium truncate">
                          {itemSyncMobileLabel}
                        </span>
                      </div>
                    )}

                    {conflictWarning && (
                      <div
                        title={conflictWarning.tooltipText}
                        className="p-2 rounded-lg bg-amber-100/70 dark:bg-amber-500/20 border border-amber-300 dark:border-amber-500/45 text-[11px] text-amber-900 dark:text-amber-200 space-y-0.5"
                      >
                        <div className="font-semibold flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-700 dark:text-amber-300 shrink-0" />
                          <span>{conflictWarning.summaryLabel}</span>
                        </div>
                        {conflictWarning.reasons.length > 0 && (
                          <div className="text-amber-800 dark:text-amber-300 [overflow-wrap:anywhere]">
                            {conflictWarning.reasons[0].message}
                          </div>
                        )}
                      </div>
                    )}

                    {dayMeta?.coreIdea && dayMeta.coreIdea !== item.topic && (
                      <div className="text-[11px] text-slate-500 dark:text-[#8B98AB] [overflow-wrap:anywhere]">
                        Ý tưởng gốc ({dayMeta.ideaId}): {dayMeta.coreIdea}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-[#8B98AB]">
                      <span className="font-medium text-slate-700 dark:text-slate-300">{item.pillar}</span>
                      <span aria-hidden="true">·</span>
                      <span>Mục tiêu: {item.goal}</span>
                      <span aria-hidden="true">·</span>
                      <span className="px-1.5 py-0.5 bg-slate-100 dark:bg-[#1F2631] text-slate-700 dark:text-slate-300 rounded text-[10px] font-medium">
                        {fmtName}
                      </span>
                      {(() => {
                        const rowGenre = resolveEffectiveContentGenre({ channel, calendarItem: item });
                        if (!rowGenre.isItemOverride) return null;
                        return (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-medium text-amber-700 dark:text-amber-300">
                              Thể loại riêng: {rowGenre.preset.shortLabelVi}
                            </span>
                          </>
                        );
                      })()}
                    </div>

                    <div
                      className="pt-1.5 space-y-2 border-t border-slate-100 dark:border-[#212836]"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <select
                        aria-label={`Trạng thái của Ngày ${item.day} (Mobile)`}
                        value={item.status}
                        onChange={(e) =>
                          void handleStatusChange(item, e.target.value as CalendarItemStatus)
                        }
                        className="w-full min-h-[44px] px-3 py-2 text-xs font-medium bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-slate-900"
                      >
                        <option value="idea">{CALENDAR_STATUS_LABELS.idea}</option>
                        <option value="in_progress">{CALENDAR_STATUS_LABELS.in_progress}</option>
                        <option value="ready">{CALENDAR_STATUS_LABELS.ready}</option>
                        <option value="published">{CALENDAR_STATUS_LABELS.published}</option>
                      </select>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openProductionDrawerForItem(item.id)}
                          className="flex-1 min-h-[44px] px-3 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35"
                        >
                          Mở xưởng sản xuất
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleQuickSaveToWinning(item)}
                          title="Lưu mục này vào Thư viện thắng"
                          className="min-h-[44px] px-3 py-2 text-xs font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 border border-emerald-200 dark:border-emerald-500/35 rounded-lg whitespace-nowrap shrink-0"
                        >
                          + Thắng
                        </button>
                        <button
                          type="button"
                          aria-label={`Xóa mục Ngày ${item.day}`}
                          onClick={() => {
                            setDeletedDaysMap((prev) => ({
                              ...prev,
                              [`${channel.id}:${item.day}`]: true
                            }));
                            setSelectedEmptyDay(item.day);
                            void onDeleteCalendarItem(item.id);
                          }}
                          className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-slate-500 dark:text-[#8B98AB] hover:text-red-600 dark:hover:text-red-300 bg-slate-100 dark:bg-[#1F2631] hover:bg-red-50 dark:hover:bg-red-500/15 rounded-lg shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}

              {(showEmptyDayRows || draggedItemId !== null) &&
                statusFilter === 'all' &&
                originFilter === 'all' &&
                !showOnlyConflicts &&
                !debouncedSearchQuery.trim() &&
                candidateEmptyDays.slice(0, 5).map((emptyDay) => (
                  <div
                    key={`empty_day_card_${emptyDay}`}
                    className="p-3.5 bg-indigo-50/30 dark:bg-indigo-500/15 space-y-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-indigo-950 dark:text-indigo-200 tabular-nums">
                        Ngày {emptyDay}
                      </span>
                      <span className="px-2 py-0.5 text-[11px] font-medium bg-slate-100 dark:bg-[#1F2631] text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-[#394457] rounded-md">
                        Chưa có mục lịch
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={suggestingDay !== null}
                        onClick={() => {
                          setSelectedEmptyDay(emptyDay);
                          void handleRequestDaySuggestions(emptyDay);
                        }}
                        className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-indigo-800 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 disabled:opacity-50 border border-indigo-200 dark:border-indigo-500/35 rounded-lg"
                      >
                        <Sparkles className="w-3.5 h-3.5 shrink-0" />
                        <span>Gợi ý ý tưởng</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setNewDay(emptyDay);
                          setNewFormatId(platformProfile.formats[0]?.id || 'standard');
                          setShowAddForm(true);
                        }}
                        className="min-h-[44px] inline-flex items-center justify-center px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] hover:bg-slate-100 dark:hover:bg-[#252E3D] rounded-lg"
                      >
                        + Tạo thủ công
                      </button>
                    </div>
                  </div>
                ))}
            </div>

            {/* Bảng lịch 30 ngày trên Tablet & Desktop (>= 768px) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[740px] text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-[#1C222D]">
                  <tr className="bg-slate-50 dark:bg-[#1C222D] border-b border-slate-200 dark:border-[#2A3240] text-slate-600 dark:text-slate-400">
                    <th className="py-2.5 px-3 font-semibold w-24 whitespace-nowrap sticky-col-th">Ngày</th>
                    <th className="py-2.5 px-3 font-semibold min-w-[280px] sm:min-w-[340px]">Chủ đề &amp; Phân loại</th>
                    <th className="py-2.5 px-2.5 font-semibold w-24 whitespace-nowrap">Tiến độ</th>
                    <th className="py-2.5 px-2.5 font-semibold w-32 whitespace-nowrap">Trạng thái</th>
                    <th className="py-2.5 px-3 font-semibold text-right w-40 whitespace-nowrap">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#212836]">
                  {paginatedItems.map((item) => {
                    const isSelected = isDrawerOpen && isDrawerEntered && activeItem?.id === item.id;
                    const itemOuts = channelOutputs.filter((o) => o.itemId === item.id);
                    const approvedCount = ITEM_PIPELINE_AGENTS.filter((agId) =>
                      Boolean(getLatestApprovedOutputForAgent(itemOuts, agId, item.id))
                    ).length;
                    const fmtName =
                      platformProfile.formats.find((f) => f.id === item.formatId)?.name ||
                      item.formatId;
                    const originMeta = resolveCalendarItemOriginMeta(item);
                    const conflictWarning = conflictMap.get(item.id);
                    const itemScriptSync = computeItemScriptSyncStatus({
                      item,
                      outputs: itemOuts,
                      mediaAssets: getItemMediaAssets(channel.id, item.id)
                    });
                    const itemUpstreamSyncHit = !itemScriptSync.needsSync
                      ? ITEM_PIPELINE_AGENTS.map((agId) => {
                          const latestOut = itemOuts
                            .filter((o) => o.agentId === agId)
                            .sort((a, b) => b.version - a.version)[0];
                          return computeAgentUpstreamSyncState({
                            output: latestOut,
                            channel,
                            channelOutputs,
                            itemId: item.id
                          });
                        }).find((s) => s.needsSync) || null
                      : null;
                    const itemNeedsAnySync = itemScriptSync.needsSync || Boolean(itemUpstreamSyncHit);
                    const itemSyncTooltip = itemScriptSync.needsSync
                      ? itemScriptSync.summaryVi
                      : itemUpstreamSyncHit?.detailVi || '';
                    const dayMeta =
                      originMeta.kind === 'planner' ? resolvePlannerMetaForItem(item) : undefined;
                    const isBeingDragged = draggedItemId === item.id;
                    const isDragOverRow =
                      dragOverItemId === item.id && draggedItemId !== null && draggedItemId !== item.id;

                    return (
                      <tr
                        key={item.id}
                        data-testid={`calendar-item-row-${item.id}`}
                        draggable
                        onDragStart={(e) => handleDragStartItem(e, item)}
                        onDragEnd={handleDragEndItem}
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (dragOverItemId !== item.id) setDragOverItemId(item.id);
                        }}
                        onDragLeave={() => {
                          if (dragOverItemId === item.id) setDragOverItemId(null);
                        }}
                        onDrop={(e) => void handleDropOnItem(e, item)}
                        onClick={() => openProductionDrawerForItem(item.id)}
                        className={`cursor-pointer transition-all ${
                          isBeingDragged
                            ? 'opacity-45 bg-indigo-50/40 dark:bg-indigo-500/15'
                            : isDragOverRow
                              ? 'ring-2 ring-inset ring-indigo-600 bg-indigo-50/90 dark:bg-indigo-500/15'
                              : isSelected
                                ? 'bg-blue-50/80 dark:bg-blue-500/15 ring-1 ring-inset ring-blue-200'
                                : conflictWarning
                                  ? 'bg-amber-50/35 dark:bg-amber-500/15 hover:bg-amber-50/60 dark:hover:bg-amber-500/15'
                                  : 'hover:bg-slate-50 dark:hover:bg-[#1F2631]'
                        }`}
                      >
                        <td className="py-2.5 px-3 font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap sticky-col-td">
                          <div className="inline-flex items-center gap-1.5">
                            <span
                              title="Kéo thả hàng này để đổi thứ tự hoặc chuyển ngày xuất bản"
                              aria-label={`Kéo thả Ngày ${item.day}`}
                              className="text-slate-400 dark:text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-300 cursor-grab active:cursor-grabbing"
                            >
                              <GripVertical className="w-3.5 h-3.5 shrink-0" />
                            </span>
                            <span>Ngày {item.day}</span>
                            {conflictWarning && (
                              <span
                                title={conflictWarning.tooltipText}
                                aria-label={conflictWarning.tooltipText}
                                className="text-amber-600 dark:text-amber-400"
                              >
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              </span>
                            )}
                          </div>
                          {isDragOverRow && (
                            <div className="text-[10px] font-sans font-semibold text-indigo-700 dark:text-indigo-300 mt-0.5">
                              Thả để đổi sang Ngày {item.day}
                            </div>
                          )}
                          {dayMeta?.ideaId && (
                            <div className="text-[10px] font-mono text-slate-500 dark:text-[#8B98AB] font-normal mt-0.5">
                              {dayMeta.ideaId}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100 min-w-[280px] sm:min-w-[340px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>{item.topic}</span>
                            <span
                              data-testid={`calendar-origin-badge-${item.id}`}
                              title={originMeta.description}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium border rounded-md whitespace-nowrap shrink-0 ${originMeta.badgeClass}`}
                            >
                              {originMeta.kind === 'planner' ? (
                                <Sparkles className="w-3 h-3 shrink-0" />
                              ) : originMeta.kind === 'adapter' ? (
                                <Repeat className="w-3 h-3 shrink-0" />
                              ) : (
                                <Plus className="w-3 h-3 shrink-0" />
                              )}
                              <span>{originMeta.label}</span>
                            </span>
                            {itemNeedsAnySync && (
                              <span
                                data-testid={`calendar-sync-required-${item.id}`}
                                title={itemSyncTooltip}
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-amber-50 dark:bg-amber-950/35 text-amber-800 dark:text-amber-300 border border-amber-200/90 dark:border-amber-500/40 rounded-md whitespace-nowrap shrink-0"
                              >
                                <RefreshCw className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                                <span>Cần đồng bộ lại</span>
                              </span>
                            )}
                            {conflictWarning && (
                              <span
                                data-testid={`calendar-conflict-warning-${item.id}`}
                                title={conflictWarning.tooltipText}
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-amber-100 dark:bg-amber-500/20 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-500/45 rounded-md whitespace-nowrap shrink-0"
                              >
                                <AlertTriangle className="w-3 h-3 text-amber-700 dark:text-amber-300 shrink-0" />
                                <span>{conflictWarning.summaryLabel}</span>
                              </span>
                            )}
                          </div>
                          {conflictWarning && conflictWarning.reasons.length > 0 && (
                            <div
                              title={conflictWarning.tooltipText}
                              className="mt-0.5 flex items-center gap-1 text-[11px] font-normal text-amber-800 dark:text-amber-300"
                            >
                              <AlertTriangle className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                              <span className="truncate max-w-[360px]">
                                {conflictWarning.reasons[0].message}
                              </span>
                              {conflictWarning.reasons.length > 1 && (
                                <span className="text-[10px] font-semibold text-amber-900 dark:text-amber-200 bg-amber-100 dark:bg-amber-500/20 px-1.5 py-0.5 rounded shrink-0">
                                  +{conflictWarning.reasons.length - 1} khác
                                </span>
                              )}
                            </div>
                          )}
                          {dayMeta?.coreIdea && dayMeta.coreIdea !== item.topic && (
                            <div className="text-[11px] font-normal text-slate-500 dark:text-[#8B98AB] mt-0.5">
                              Ý tưởng gốc ({dayMeta.ideaId}): {dayMeta.coreIdea}
                            </div>
                          )}
                          {item.publishedUrl && (
                            <a
                              href={item.publishedUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 text-[11px] text-blue-700 dark:text-blue-300 hover:underline mt-0.5"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>{item.publishedUrl}</span>
                            </a>
                          )}
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] font-normal text-slate-500 dark:text-[#8B98AB]">
                            <span className="font-medium text-slate-700 dark:text-slate-300">{item.pillar}</span>
                            <span aria-hidden="true">·</span>
                            <span>Mục tiêu: {item.goal}</span>
                            <span aria-hidden="true">·</span>
                            <span className="px-1.5 py-0.5 bg-slate-100 dark:bg-[#1F2631] text-slate-700 dark:text-slate-300 rounded text-[10px] font-medium">
                              {fmtName}
                            </span>
                            {(() => {
                              const rowGenre = resolveEffectiveContentGenre({ channel, calendarItem: item });
                              if (!rowGenre.isItemOverride) return null;
                              return (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span
                                    data-testid={`calendar-row-genre-override-${item.id}`}
                                    className="font-medium text-amber-700 dark:text-amber-300"
                                  >
                                    Thể loại riêng: {rowGenre.preset.shortLabelVi}
                                  </span>
                                </>
                              );
                            })()}
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 whitespace-nowrap tabular-nums text-slate-700 dark:text-slate-300">
                          <span className="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 dark:bg-[#1F2631] text-slate-800 dark:text-slate-200 font-mono text-[11px] font-semibold">
                            {approvedCount}/{ITEM_PIPELINE_AGENTS.length} bước
                          </span>
                        </td>
                        <td className="py-2.5 px-2.5 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          <select
                            aria-label={`Trạng thái của Ngày ${item.day}`}
                            value={item.status}
                            onChange={(e) =>
                              void handleStatusChange(item, e.target.value as CalendarItemStatus)
                            }
                            className="min-h-[32px] px-2.5 py-1 text-xs font-medium bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-slate-900"
                          >
                            <option value="idea">{CALENDAR_STATUS_LABELS.idea}</option>
                            <option value="in_progress">{CALENDAR_STATUS_LABELS.in_progress}</option>
                            <option value="ready">{CALENDAR_STATUS_LABELS.ready}</option>
                            <option value="published">{CALENDAR_STATUS_LABELS.published}</option>
                          </select>
                        </td>
                        <td
                          className="py-2.5 px-3 whitespace-nowrap text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              data-testid={`open-production-drawer-btn-${item.id}`}
                              onClick={() => openProductionDrawerForItem(item.id)}
                              className="px-2.5 py-1 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md shadow-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35"
                            >
                              Sản xuất
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleQuickSaveToWinning(item)}
                              title="Lưu mục này vào Thư viện thắng"
                              className="px-2 py-1 text-xs font-medium text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 border border-emerald-200 dark:border-emerald-500/35 rounded"
                            >
                              + Thắng
                            </button>
                            <button
                              type="button"
                              aria-label={`Xóa mục Ngày ${item.day}`}
                              onClick={() => {
                                setDeletedDaysMap((prev) => ({
                                  ...prev,
                                  [`${channel.id}:${item.day}`]: true
                                }));
                                setSelectedEmptyDay(item.day);
                                void onDeleteCalendarItem(item.id);
                              }}
                              className="p-1 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-300 rounded"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {(showEmptyDayRows || draggedItemId !== null) &&
                    statusFilter === 'all' &&
                    originFilter === 'all' &&
                    !showOnlyConflicts &&
                    !debouncedSearchQuery.trim() &&
                    candidateEmptyDays.slice(0, 5).map((emptyDay) => {
                      const isDropOverEmptyRow = dragOverDay === emptyDay && draggedItemId !== null;
                      return (
                        <tr
                          key={`empty_day_row_${emptyDay}`}
                          data-testid={`empty-calendar-day-row-${emptyDay}`}
                          onDragOver={(e) => {
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                            if (dragOverDay !== emptyDay) setDragOverDay(emptyDay);
                          }}
                          onDragLeave={() => {
                            if (dragOverDay === emptyDay) setDragOverDay(null);
                          }}
                          onDrop={(e) => void handleDropOnDaySlot(e, emptyDay)}
                          className={`transition-all ${
                            isDropOverEmptyRow
                              ? 'ring-2 ring-inset ring-indigo-600 bg-indigo-100/80 dark:bg-indigo-500/20'
                              : 'bg-indigo-50/30 dark:bg-indigo-500/15 hover:bg-indigo-50/60 dark:hover:bg-indigo-500/15'
                          }`}
                        >
                          <td className="py-2 px-2.5 font-mono font-semibold text-indigo-950 dark:text-indigo-200 tabular-nums whitespace-nowrap sticky-col-td">
                            Ngày {emptyDay}
                          </td>
                          <td className="py-2 px-2.5 text-slate-600 dark:text-slate-400" colSpan={3}>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-slate-100 dark:bg-[#1F2631] text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-[#394457] rounded-md">
                                Chưa có mục lịch
                              </span>
                              <span className="text-xs text-slate-500 dark:text-[#8B98AB]">
                                {isDropOverEmptyRow ? (
                                  <strong className="text-indigo-800 dark:text-indigo-300">
                                    Thả vào đây để chuyển mục lịch đang kéo sang Ngày {emptyDay}
                                  </strong>
                                ) : (
                                  <>
                                    Ngày {emptyDay} chưa có mục lịch. Kéo-thả mục lịch vào đây hoặc bấm{' '}
                                    <strong className="text-indigo-800 dark:text-indigo-300">Gợi ý ý tưởng</strong>.
                                  </>
                                )}
                              </span>
                            </div>
                          </td>
                          <td className="py-2 px-2.5 whitespace-nowrap text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                data-testid={`suggest-day-ideas-row-btn-${emptyDay}`}
                                disabled={suggestingDay !== null}
                                onClick={() => {
                                  setSelectedEmptyDay(emptyDay);
                                  void handleRequestDaySuggestions(emptyDay);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-indigo-800 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 disabled:opacity-50 border border-indigo-200 dark:border-indigo-500/35 rounded transition-colors"
                              >
                                {suggestingDay === emptyDay ? (
                                  <>
                                    <RefreshCw className="w-3 h-3 animate-spin" />
                                  </>
                                ) : (
                                  <>
                                    <Sparkles className="w-3 h-3" />
                                    <span>Gợi ý ý tưởng</span>
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setNewDay(emptyDay);
                                  setNewFormatId(platformProfile.formats[0]?.id || 'standard');
                                  setShowAddForm(true);
                                }}
                                className="px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] hover:bg-slate-100 dark:hover:bg-[#252E3D] rounded"
                              >
                                + Tạo thủ công
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>

            {/* Thanh Phân trang Bảng Lịch (7 / 10 / 30 dòng) giúp loại bỏ hoàn toàn scrollbar con */}
            <div
              data-testid="calendar-pagination-bar"
              className="px-3 py-2 bg-slate-50 dark:bg-[#1C222D] border-t border-slate-200 dark:border-[#2A3240] flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500 dark:text-[#8B98AB]">Hiển thị:</span>
                {([7, 10, 30] as const).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    data-testid={`calendar-page-size-${sz}`}
                    onClick={() => {
                      setPageSize(sz);
                      setCurrentPage(1);
                    }}
                    className={`px-2 py-0.5 rounded border text-[11px] font-medium tabular-nums transition-colors ${
                      pageSize === sz
                        ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                        : 'bg-white dark:bg-[#161B22] text-slate-600 dark:text-slate-400 border-slate-300 dark:border-[#394457] hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                    }`}
                  >
                    {sz === 30 ? 'Tất cả (30)' : `${sz} dòng`}
                  </button>
                ))}
                <span className="text-slate-400 dark:text-slate-500 ml-1 tabular-nums">
                  · Tổng {filteredItems.length} mục
                </span>
              </div>

              {totalPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="calendar-prev-page-btn"
                    disabled={safeCurrentPage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-0.5 px-2 py-1 rounded border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252E3D] disabled:opacity-40 text-[11px] font-medium"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Trước</span>
                  </button>
                  <span
                    data-testid="calendar-page-indicator"
                    className="px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-200 tabular-nums"
                  >
                    Trang {safeCurrentPage}/{totalPages}
                  </span>
                  <button
                    type="button"
                    data-testid="calendar-next-page-btn"
                    disabled={safeCurrentPage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex items-center gap-0.5 px-2 py-1 rounded border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252E3D] disabled:opacity-40 text-[11px] font-medium"
                  >
                    <span>Sau</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Studio Sản xuất Rộng (Linear Wide Split Drawer): Cột 8 bước trái + Vùng làm việc rộng phải */}
      {isDrawerOpen && activeItem && (
        <div
          data-testid="production-drawer-root"
          data-drawer-state={drawerTransition.drawerState}
          className="fixed inset-0 z-40 overflow-hidden"
        >
          {/* Lớp nền mờ nhẹ (Backdrop) — bấm ra ngoài để đóng nhanh */}
          <div
            data-testid="production-drawer-backdrop"
            aria-hidden="true"
            onClick={closeProductionDrawer}
            className={drawerTransition.backdropClassName}
          />

          <div className={drawerLayoutClasses.outerSlotClassName}>
            <aside
              role="dialog"
              aria-modal="true"
              aria-label={`Xưởng Sản xuất Ngày ${activeItem.day}: ${activeItem.topic}`}
              data-testid="item-production-workbench"
              data-drawer-state={drawerTransition.drawerState}
              className={`${drawerTransition.panelClassName} h-dvh max-h-dvh !w-screen !max-w-none ${
                isDrawerExpanded ? 'lg:!max-w-[98vw]' : 'lg:!max-w-[min(1220px,96vw)]'
              }`}
            >
              {/* HEADER GỌN CỦA STUDIO (Pinned Header — 1 dòng chính + thông tin mở rộng gọn trên mobile) */}
              <div
                data-testid="production-drawer-header"
                className="shrink-0 px-3 sm:px-5 py-2.5 sm:py-3 bg-white dark:bg-[#161B22] border-b border-slate-200/90 dark:border-[#2A3240]/90 space-y-1.5 min-w-0"
              >
                {/* Dòng 1: Ngày + Tiêu đề bài + Cụm điều hướng bài & Đóng */}
                <div className="flex items-center justify-between gap-2 sm:gap-3 min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono tabular-nums text-[11px] sm:text-xs font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/15 px-1.5 sm:px-2 py-0.5 rounded-md shrink-0">
                      Ngày {activeItem.day}
                    </span>
                    <h3
                      title={activeItem.topic}
                      className="font-display text-sm sm:text-[15px] font-bold text-slate-900 dark:text-slate-100 leading-snug min-w-0 truncate"
                    >
                      {activeItem.topic}
                    </h3>
                  </div>

                  {/* Cụm tiện ích: Chuyển nhanh Ngày trước / Ngày tiếp + Mở rộng + Đóng */}
                  <div className="flex items-center justify-end gap-1 sm:gap-1.5 shrink-0">
                    <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#1C222D]/70 p-0.5">
                      <button
                        type="button"
                        data-testid="drawer-prev-item-btn"
                        disabled={!prevDrawerItem}
                        onClick={() => handleNavigateDrawerItem(prevDrawerItem)}
                        title={
                          prevDrawerItem
                            ? `Chuyển sang Ngày ${prevDrawerItem.day}: ${prevDrawerItem.topic}`
                            : 'Đang ở mục lịch đầu tiên'
                        }
                        className="inline-flex items-center justify-center gap-0.5 px-1.5 sm:px-2 min-h-[32px] sm:min-h-[28px] text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-[#1F2631] rounded-md disabled:opacity-40 transition-colors whitespace-nowrap"
                      >
                        <ChevronLeft className="w-3.5 h-3.5 shrink-0" />
                        <span className="hidden sm:inline">Trước</span>
                      </button>
                      <span
                        data-testid="drawer-item-position"
                        className="px-1.5 sm:px-2 py-0.5 font-mono text-[11px] font-medium text-slate-500 dark:text-[#8B98AB] tabular-nums border-x border-slate-200/80 dark:border-[#2A3240]/80"
                      >
                        {activeDrawerIndex >= 0
                          ? `${activeDrawerIndex + 1}/${drawerNavigationList.length}`
                          : `1/${drawerNavigationList.length}`}
                      </span>
                      <button
                        type="button"
                        data-testid="drawer-next-item-btn"
                        disabled={!nextDrawerItem}
                        onClick={() => handleNavigateDrawerItem(nextDrawerItem)}
                        title={
                          nextDrawerItem
                            ? `Chuyển sang Ngày ${nextDrawerItem.day}: ${nextDrawerItem.topic}`
                            : 'Đang ở mục lịch cuối cùng'
                        }
                        className="inline-flex items-center justify-center gap-0.5 px-1.5 sm:px-2 min-h-[32px] sm:min-h-[28px] text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-[#1F2631] rounded-md disabled:opacity-40 transition-colors whitespace-nowrap"
                      >
                        <span className="hidden sm:inline">Tiếp</span>
                        <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                      </button>
                    </div>

                    <button
                      type="button"
                      data-testid="drawer-expand-toggle-btn"
                      onClick={() => setIsDrawerExpanded((prev) => !prev)}
                      title={
                        isDrawerExpanded
                          ? 'Thu hẹp về kích thước tiêu chuẩn'
                          : 'Mở rộng gần toàn màn hình'
                      }
                      className="hidden lg:inline-flex items-center gap-1 px-2.5 h-8 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] hover:bg-slate-50 dark:hover:bg-[#1F2631] rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      {isDrawerExpanded ? (
                        <>
                          <Minimize2 className="w-3.5 h-3.5" />
                          <span>Thu hẹp</span>
                        </>
                      ) : (
                        <>
                          <Maximize2 className="w-3.5 h-3.5" />
                          <span>Mở rộng</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      data-testid="close-production-drawer-btn"
                      onClick={closeProductionDrawer}
                      aria-label="Đóng (Esc)"
                      className="inline-flex items-center justify-center gap-1 px-2 sm:px-2.5 min-h-[36px] sm:h-8 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200/80 dark:hover:bg-[#2E384A]/80 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30"
                    >
                      <X className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                      <span className="hidden sm:inline">Đóng</span>
                    </button>
                  </div>
                </div>

                {/* Dòng 2 gọn trên mobile (chỉ hiện Trạng thái · Định dạng · Cảnh báo video + nút Chi tiết) */}
                <div className="flex sm:hidden items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-[#8B98AB] min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0 truncate">
                    <span className="font-medium text-slate-700 dark:text-slate-300 shrink-0">
                      {CALENDAR_STATUS_LABELS[activeItem.status]}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate font-medium text-slate-700 dark:text-slate-300">{activeItem.formatId}</span>
                    {!activeItemFormatMediaReq.needsVideoGen && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-0.5 font-medium text-amber-700 dark:text-amber-300 shrink-0">
                          <AlertCircle className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                          <span>Không video</span>
                        </span>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    data-testid="drawer-mobile-meta-toggle"
                    aria-expanded={isDrawerMobileMetaOpen}
                    onClick={() => setIsDrawerMobileMetaOpen((prev) => !prev)}
                    className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded border border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] text-[11px] font-semibold text-slate-700 dark:text-slate-300 shrink-0"
                  >
                    <span>{isDrawerMobileMetaOpen ? 'Ẩn' : 'Chi tiết'}</span>
                    {isDrawerMobileMetaOpen ? (
                      <ChevronUp className="w-3 h-3" />
                    ) : (
                      <ChevronDown className="w-3 h-3" />
                    )}
                  </button>
                </div>

                {/* Dòng 2 đầy đủ: Luôn hiện trên sm+, hoặc mở khi bấm Chi tiết trên mobile */}
                <div
                  className={`${
                    isDrawerMobileMetaOpen ? 'flex' : 'hidden sm:flex'
                  } flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-[#8B98AB] min-w-0`}
                >
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    {CALENDAR_STATUS_LABELS[activeItem.status]}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="truncate max-w-[200px]">
                    Trụ cột: <span className="text-slate-700 dark:text-slate-300 font-medium">{activeItem.pillar}</span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Mục tiêu: <span className="text-slate-700 dark:text-slate-300 font-medium">{activeItem.goal}</span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Định dạng: <span className="text-slate-700 dark:text-slate-300 font-medium">{activeItem.formatId}</span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <label className="inline-flex items-center gap-1.5 min-w-0">
                    <span className="text-slate-500 dark:text-[#8B98AB] shrink-0">Thể loại:</span>
                    <select
                      data-testid="drawer-item-genre-select"
                      aria-label="Thể loại video của bài này"
                      title={activeItemEffectiveGenre.reasonVi}
                      value={activeItem.contentGenre || ''}
                      onChange={(e) =>
                        void handleItemGenreChange(
                          activeItem,
                          e.target.value as ContentGenreId | ''
                        )
                      }
                      className={`h-6 px-2 text-[11px] font-medium rounded-md border bg-white dark:bg-[#161B22] focus:outline-none focus:ring-2 focus:ring-blue-600/35 max-w-[230px] truncate transition-colors ${
                        activeItemEffectiveGenre.isItemOverride
                          ? 'border-amber-400 dark:border-amber-500/60 text-amber-800 dark:text-amber-300 bg-amber-50/40 dark:bg-amber-500/10'
                          : 'border-slate-200 dark:border-[#2A3240] text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-[#394457]'
                      }`}
                    >
                      <option value="">
                        Theo kênh: {channelDefaultGenre.preset.shortLabelVi}
                      </option>
                      {EXPLICIT_CONTENT_GENRE_IDS.map((gid) => (
                        <option key={gid} value={gid}>
                          Riêng bài: {CONTENT_GENRE_PRESETS[gid].shortLabelVi}
                        </option>
                      ))}
                    </select>
                  </label>
                  <span aria-hidden="true">·</span>
                  <label className="inline-flex items-center gap-1.5 min-w-0">
                    <span className="text-slate-500 dark:text-[#8B98AB] shrink-0">Thời lượng:</span>
                    <select
                      data-testid="drawer-item-duration-select"
                      aria-label="Thời lượng video mục tiêu của bài này"
                      title={
                        isActiveItemNonVideo
                          ? 'Định dạng bài tĩnh phi-video — hệ thống không áp đặt chính sách thời lượng video.'
                          : activeItemEffectiveDuration.isExplicit
                            ? `${activeItemEffectiveDuration.labelVi} (${activeItemEffectiveDuration.minSec}–${activeItemEffectiveDuration.maxSec}s · ${activeItemEffectiveDuration.recommendedShotsMin}–${activeItemEffectiveDuration.recommendedShotsMax} cảnh · ${activeItemEffectiveDuration.dialogueWordsMin}–${activeItemEffectiveDuration.dialogueWordsMax} từ VI)`
                            : activeItemEffectiveDuration.pacingGuidanceVi
                      }
                      value={activeItem.targetDurationPreset || ''}
                      onChange={(e) =>
                        void handleItemDurationPresetChange(
                          activeItem,
                          e.target.value as VideoDurationPreset | ''
                        )
                      }
                      className={`h-6 px-2 text-[11px] font-medium rounded-md border bg-white dark:bg-[#161B22] focus:outline-none focus:ring-2 focus:ring-blue-600/35 max-w-[205px] truncate transition-colors ${
                        activeItem.targetDurationPreset !== undefined
                          ? 'border-amber-400 dark:border-amber-500/60 text-amber-800 dark:text-amber-300 bg-amber-50/40 dark:bg-amber-500/10'
                          : 'border-slate-200 dark:border-[#2A3240] text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-[#394457]'
                      }`}
                    >
                      <option value="">
                        Theo kênh: {channelDefaultDuration.shortLabelVi}
                      </option>
                      {VIDEO_DURATION_PRESET_LIST.map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          Riêng bài: {preset.labelVi}
                        </option>
                      ))}
                    </select>
                    {activeItem.targetDurationPreset === 'custom' && (
                      <span className="inline-flex items-center gap-1 shrink-0">
                        <input
                          data-testid="drawer-item-duration-custom-input"
                          type="text"
                          inputMode="numeric"
                          aria-label="Số giây tùy chỉnh cho bài này (15 đến 300)"
                          value={itemDurationCustomDraft}
                          onChange={(e) => setItemDurationCustomDraft(e.target.value)}
                          onBlur={() => void handleCommitItemCustomDuration(activeItem)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleCommitItemCustomDuration(activeItem);
                              e.currentTarget.blur();
                            }
                          }}
                          className="w-16 h-6 px-1.5 text-[11px] font-medium tabular-nums text-center rounded-md border border-amber-400 dark:border-amber-500/60 bg-white dark:bg-[#161B22] text-amber-900 dark:text-amber-200 focus:outline-none focus:ring-2 focus:ring-blue-600/35"
                        />
                        <span className="text-[11px] text-slate-500 dark:text-[#8B98AB]">s</span>
                      </span>
                    )}
                  </label>
                  {activeItemOriginMeta && (
                    <>
                      <span aria-hidden="true" className="hidden sm:inline">·</span>
                      <span
                        title={activeItemOriginMeta.description}
                        className="hidden sm:inline text-slate-500 dark:text-[#8B98AB]"
                      >
                        {activeItemOriginMeta.label}
                      </span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span
                    data-testid="item-format-media-badge"
                    className={
                      activeItemFormatMediaReq.category === 'video'
                        ? 'font-medium text-blue-700 dark:text-blue-300'
                        : 'text-slate-600 dark:text-slate-400'
                    }
                  >
                    {activeItemFormatMediaReq.category === 'video'
                      ? activeItemFormatMediaReq.badgeTextVi
                      : activeItemFormatMediaReq.category === 'image'
                        ? 'Định dạng Ảnh / Bài viết'
                        : 'Định dạng Văn bản / Thảo luận'}
                  </span>
                  {activeItemConflict && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span
                        title={activeItemConflict.tooltipText}
                        className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-300"
                      >
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span>{activeItemConflict.summaryLabel}</span>
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* THÂN STUDIO 2 CỘT: CỘT 8 BƯỚC TRÁI (THU GỌN ĐƯỢC TRÊN LAPTOP / THANH NGANG 44PX TRÊN MOBILE) + VÙNG LÀM VIỆC RỘNG PHẢI */}
              <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden bg-white dark:bg-[#161B22]">
                <nav
                  ref={drawerStepNavRef}
                  aria-label="Chuỗi bước sản xuất"
                  data-testid="production-studio-step-tabs"
                  className={`shrink-0 flex flex-row lg:flex-col items-center lg:items-stretch gap-1.5 lg:gap-1 px-2.5 py-2 lg:py-3 bg-slate-50/80 dark:bg-[#1C222D]/80 border-b lg:border-b-0 lg:border-r border-slate-200/80 dark:border-[#2A3240]/80 overflow-x-auto lg:overflow-y-auto transition-[width] duration-150 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden ${
                    isDrawerStepRailCollapsed
                      ? 'lg:w-14 lg:px-1.5'
                      : 'lg:w-48 xl:w-56 lg:px-2.5'
                  }`}
                >
                  <div
                    className={`hidden lg:flex items-center pb-1.5 text-[11px] font-medium text-slate-400 dark:text-slate-500 ${
                      isDrawerStepRailCollapsed ? 'justify-center' : 'justify-between px-1.5'
                    }`}
                  >
                    {!isDrawerStepRailCollapsed && (
                      <span className="truncate">
                        Quy trình (
                        <span className="font-mono tabular-nums">
                          {
                            drawerStepAccess.allowedSteps.filter((agId) =>
                              Boolean(
                                getLatestApprovedOutputForAgent(
                                  activeItemOutputsForMedia.filter((o) => o.agentId === agId),
                                  agId,
                                  activeItem.id
                                )
                              )
                            ).length
                          }
                          /{drawerStepAccess.allowedSteps.length}
                        </span>
                        )
                      </span>
                    )}
                    <button
                      type="button"
                      data-testid="toggle-drawer-step-rail-btn"
                      title={
                        isDrawerStepRailCollapsed
                          ? 'Mở rộng cột 8 bước sản xuất'
                          : 'Thu gọn cột 8 bước để mở rộng vùng làm việc'
                      }
                      aria-label={
                        isDrawerStepRailCollapsed
                          ? 'Mở rộng cột 8 bước sản xuất'
                          : 'Thu gọn cột 8 bước sản xuất'
                      }
                      onClick={() => {
                        setIsDrawerStepRailCollapsed((prev) => {
                          const next = !prev;
                          try {
                            window.localStorage.setItem(
                              'channel_studio_drawer_rail_collapsed',
                              String(next)
                            );
                          } catch {
                            // ignore
                          }
                          return next;
                        });
                      }}
                      className="p-1 text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-[#2E384A]/70 rounded-md transition-colors shrink-0"
                    >
                      {isDrawerStepRailCollapsed ? (
                        <PanelLeftOpen className="w-3.5 h-3.5" />
                      ) : (
                        <PanelLeftClose className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>

                  {drawerStepAccess.allowedSteps.map((agId, idx) => {
                    const stepOuts = activeItemOutputsForMedia.filter((o) => o.agentId === agId);
                    const isApproved = Boolean(
                      getLatestApprovedOutputForAgent(stepOuts, agId, activeItem.id)
                    );
                    const hasAny = stepOuts.length > 0;
                    const isVideoStepDisabled = drawerStepAccess.isStepDisabled(agId);
                    const isTabActive =
                      !isVideoStepDisabled && drawerStepAccess.effectiveStep === agId;
                    const stepMetaMap: Record<string, { code: string; label: string }> = {
                      script: { code: '4', label: 'Script' },
                      packaging: { code: '5', label: 'Packaging' },
                      production: { code: '6', label: 'Production' },
                      image_gen: { code: '6a', label: 'Ảnh & Canvas' },
                      video_gen: { code: '6b', label: 'Video & Audio' },
                      video_edit: { code: '6c', label: 'Edit Video' },
                      qa: { code: '7', label: 'QA' },
                      post_publisher: { code: '7b', label: 'Bài đăng' }
                    };
                    const meta = stepMetaMap[agId] || { code: String(idx + 4), label: agId };

                    const stepFindings =
                      activeItemConsistencyReport?.findingsByTargetStep[agId] || [];
                    const hasStepError = stepFindings.some((f) => f.severity === 'error');
                    const hasStepWarning = stepFindings.length > 0;
                    const latestStepOutForRail = [...stepOuts].sort((a, b) => b.version - a.version)[0];
                    const railStepSync = computeAgentUpstreamSyncState({
                      output: latestStepOutForRail,
                      channel,
                      channelOutputs,
                      itemId: activeItem.id
                    });
                    const needsStepScriptSync = Boolean(
                      activeItemScriptSyncStatus?.outdatedSteps.includes(agId) ||
                        railStepSync.needsSync
                    );
                    const stepTooltip = isVideoStepDisabled
                      ? `Không hỗ trợ video: ${activeItemFormatMediaReq.skipReasonForVideoVi}`
                      : railStepSync.needsSync
                        ? `${meta.code}. ${meta.label} — ${railStepSync.headlineVi}`
                        : activeItemScriptSyncStatus?.outdatedSteps.includes(agId)
                          ? `${meta.code}. ${meta.label} — Kịch bản đã đổi, cần đồng bộ lại`
                          : hasStepWarning
                            ? `${meta.code}. ${meta.label} — ${stepFindings[0].titleVi}`
                            : `${meta.code}. ${meta.label}`;

                    return (
                      <button
                        key={agId}
                        type="button"
                        disabled={isVideoStepDisabled}
                        aria-disabled={isVideoStepDisabled}
                        data-step-active={isTabActive ? 'true' : 'false'}
                        data-testid={`production-step-tab-${agId}`}
                        title={stepTooltip}
                        onClick={() => {
                          if (isVideoStepDisabled) return;
                          setActiveProductionStep(agId as typeof activeProductionStep);
                        }}
                        className={`relative shrink-0 lg:w-full flex items-center ${
                          isDrawerStepRailCollapsed
                            ? 'lg:flex-col lg:justify-center lg:gap-0.5 lg:px-1 lg:py-1.5'
                            : 'justify-between gap-2 px-2.5 py-2'
                        } min-h-[42px] lg:min-h-[38px] text-xs rounded-lg transition-colors whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30 ${
                          isTabActive
                            ? 'bg-white dark:bg-[#262F3F] text-blue-700 dark:text-blue-300 font-semibold shadow-2xs ring-1 ring-slate-200/90 dark:ring-[#394457]'
                            : isVideoStepDisabled
                              ? 'text-slate-400 dark:text-slate-500 bg-transparent'
                              : 'text-slate-600 dark:text-slate-400 font-medium hover:text-slate-900 dark:hover:text-slate-100 hover:bg-white/70 dark:hover:bg-[#1F2631]/70'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 lg:gap-2 min-w-0">
                          <span
                            className={`font-mono tabular-nums text-[11px] w-5 text-center shrink-0 leading-none ${
                              isTabActive
                                ? 'text-blue-600 dark:text-blue-400 font-semibold'
                                : 'text-slate-400 dark:text-slate-500'
                            }`}
                          >
                            {meta.code}
                          </span>
                          <span
                            className={`flex flex-col items-start min-w-0 leading-tight ${
                              isDrawerStepRailCollapsed ? 'lg:hidden' : ''
                            }`}
                          >
                            <span className="truncate">{meta.label}</span>
                            {isVideoStepDisabled ? (
                              <span className="hidden lg:inline text-[10px] font-normal text-amber-700 dark:text-amber-300">
                                Không hỗ trợ video
                              </span>
                            ) : needsStepScriptSync ? (
                              <span className="hidden lg:inline text-[10px] font-normal text-amber-700 dark:text-amber-300">
                                Cần đồng bộ lại
                              </span>
                            ) : null}
                          </span>
                        </span>

                        {(isVideoStepDisabled || hasStepWarning || isApproved || hasAny) && (
                          <span className="shrink-0 flex items-center justify-center gap-1">
                            {isVideoStepDisabled ? (
                              <Lock
                                className={`${
                                  isDrawerStepRailCollapsed
                                    ? 'w-3 h-3 lg:w-2.5 lg:h-2.5'
                                    : 'w-3 h-3 lg:w-3.5 lg:h-3.5'
                                } text-amber-600 dark:text-amber-400 shrink-0`}
                              />
                            ) : hasStepWarning ? (
                              <span
                                data-testid={`step-rail-warning-${agId}`}
                                title={stepFindings[0]?.titleVi || 'Cần kiểm tra đồng bộ'}
                                className={`w-2 h-2 rounded-full shrink-0 ${
                                  hasStepError ? 'bg-rose-500' : 'bg-amber-500'
                                }`}
                              />
                            ) : isApproved ? (
                              <CheckCircle2
                                className={`${
                                  isDrawerStepRailCollapsed
                                    ? 'w-3 h-3 lg:w-2.5 lg:h-2.5'
                                    : 'w-3.5 h-3.5'
                                } shrink-0 ${
                                  isTabActive ? 'text-emerald-600 dark:text-emerald-400' : 'text-emerald-600/80 dark:text-emerald-400'
                                }`}
                              />
                            ) : hasAny ? (
                              <span
                                title="Đã có bản nháp / chờ duyệt"
                                className="w-1.5 h-1.5 lg:w-2 lg:h-2 rounded-full bg-amber-500 shrink-0"
                              />
                            ) : null}
                          </span>
                        )}
                      </button>
                    );
                  })}

                  <div className="lg:mt-auto lg:pt-3 lg:border-t lg:border-slate-200/80 shrink-0">
                    <button
                      type="button"
                      data-step-active={drawerStepAccess.effectiveStep === 'all' ? 'true' : 'false'}
                      data-testid="production-step-tab-all"
                      title={`Xem cả ${drawerStepAccess.allowedSteps.length} bước`}
                      onClick={() => setActiveProductionStep('all')}
                      className={`shrink-0 lg:w-full px-2.5 py-2 min-h-[42px] lg:min-h-[36px] text-xs font-medium rounded-lg transition-colors whitespace-nowrap text-center ${
                        isDrawerStepRailCollapsed ? 'lg:px-1.5' : 'lg:text-left'
                      } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30 ${
                        drawerStepAccess.effectiveStep === 'all'
                          ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-semibold'
                          : 'text-slate-500 dark:text-[#8B98AB] hover:text-slate-900 dark:hover:text-slate-100 hover:bg-white/70 dark:hover:bg-[#1F2631]/70'
                      }`}
                    >
                      {isDrawerStepRailCollapsed ? (
                        <>
                          <span className="lg:hidden">Cả {drawerStepAccess.allowedSteps.length} bước</span>
                          <span className="hidden lg:inline font-mono text-[11px]">All</span>
                        </>
                      ) : (
                        <span>Cả {drawerStepAccess.allowedSteps.length} bước</span>
                      )}
                    </button>
                  </div>
                </nav>

                {/* VÙNG LÀM VIỆC RỘNG CUỘN ĐỘC LẬP */}
                <div
                  data-testid="production-drawer-body"
                  className="flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden p-3 sm:p-5 xl:p-6 space-y-3.5 sm:space-y-4 bg-white dark:bg-[#161B22]"
                >
                  {!strategyApproved && (
                    <div className="px-3.5 py-2.5 bg-amber-50/80 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/35 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
                      <span>
                        <strong>Cần duyệt Strategy Agent trước:</strong> Chuỗi sản xuất bài yêu cầu bản <strong>2. Strategy Agent</strong> đã duyệt.
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          closeProductionDrawer();
                          onNavigateTab('pipeline');
                        }}
                        className="px-3 py-1 font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md whitespace-nowrap shrink-0"
                      >
                        Mở Pipeline →
                      </button>
                    </div>
                  )}

                  {activeItemConsistencyReport && activeItemOutputsForMedia.length > 0 && (
                    <PipelineConsistencyBanner
                      report={activeItemConsistencyReport}
                      onJumpToStep={(stepId) => {
                        if (!drawerStepAccess.isStepDisabled(stepId)) {
                          setActiveProductionStep(stepId as typeof activeProductionStep);
                        }
                      }}
                      onApplyFixNote={(stepId, fixNoteVi) => {
                        if (!drawerStepAccess.isStepDisabled(stepId)) {
                          setActiveProductionStep(stepId as typeof activeProductionStep);
                        }
                        const targetNoteKey = buildChannelScopedNoteKey(
                          channel.id,
                          stepId,
                          activeItem.id
                        );
                        setRedoNotesMap((prev) => ({ ...prev, [targetNoteKey]: fixNoteVi }));
                        setShowRedoInputMap((prev) => ({ ...prev, [targetNoteKey]: true }));
                      }}
                    />
                  )}

                  <div
                    className={
                      drawerStepAccess.effectiveStep === 'all'
                        ? 'space-y-6 divide-y divide-slate-200/80 dark:divide-[#2A3240]'
                        : 'space-y-4'
                    }
                  >
                    {drawerStepAccess.visibleSteps.map((agentId) => {
                    const cfg = DEFAULT_AGENTS_CONFIG[agentId];
                    const stepKey = `${activeItem.id}:${agentId}`;
                    const noteKey = buildChannelScopedNoteKey(channel.id, agentId, activeItem.id);
                    const versions = channelOutputs
                      .filter((o) => o.agentId === agentId && o.itemId === activeItem.id)
                      .sort((a, b) => b.version - a.version);
                    const latestVersion = versions[0];
                    const curLatestVer = latestVersion?.version ?? 0;
                    const selectedVerNum = selectedVersionMap[stepKey] || latestVersion?.version;
                    const displayedOutput =
                      versions.find((v) => v.version === selectedVerNum) || latestVersion;

                    const rawRunning = Boolean(runningAgents[stepKey] || runningAgents[agentId]);
                    if (!rawRunning) {
                      delete runningBaseVersionRef.current[stepKey];
                    } else if (runningBaseVersionRef.current[stepKey] === undefined) {
                      runningBaseVersionRef.current[stepKey] = curLatestVer;
                    }
                    const isRunning =
                      rawRunning && curLatestVer <= (runningBaseVersionRef.current[stepKey] ?? curLatestVer);
                    const lockCheck = canRunAgentStep(agentId, channelOutputs, activeItem.id);
                    const statusMeta = getAgentStatusMeta(displayedOutput?.status, isRunning);
                    const errObj = agentErrors[stepKey] || agentErrors[agentId];
                    const redoNotes = redoNotesMap[noteKey] || '';
                    const showRedo = Boolean(showRedoInputMap[noteKey]);
                    const effectiveRunNotes = resolveEffectiveRunNotes({
                      isRedoBoxVisible: showRedo,
                      isInitialRun: versions.length === 0,
                      draftNotes: redoNotes
                    });
                    const stepVideoBlocked =
                      (agentId === 'video_gen' || agentId === 'video_edit') &&
                      !activeItemFormatMediaReq.needsVideoGen;
                    const redoControlState = evaluateRedoNoteControlState({
                      hasVersions: versions.length > 0,
                      lockAllowed: lockCheck.allowed,
                      lockReason: lockCheck.reason,
                      isRunning,
                      isVideoBlocked: stepVideoBlocked,
                      videoBlockedReason: activeItemFormatMediaReq.skipReasonForVideoVi
                    });
                    const showRawJson = Boolean(showJsonMap[stepKey]);

                    const qaPass =
                      agentId === 'qa' && displayedOutput
                        ? Boolean(displayedOutput.result?.platform?.pass)
                        : undefined;
                    const qaAgentToRedo =
                      agentId === 'qa' && displayedOutput
                        ? (String(displayedOutput.result?.platform?.agent_to_redo || '') as AgentId)
                        : undefined;
                    const qaFixes =
                      agentId === 'qa' && Array.isArray(displayedOutput?.result?.platform?.required_fixes)
                        ? (displayedOutput!.result.platform.required_fixes as string[])
                        : [];
                    const qaDeepSearchHint =
                      agentId === 'qa'
                        ? shouldSuggestQaDeepSearch(
                            displayedOutput?.result,
                            channelOutputs,
                            activeItem.id
                          )
                        : { suggest: false, reason: '' };

                    const hasMediaStudio =
                      agentId === 'image_gen' ||
                      agentId === 'video_gen' ||
                      agentId === 'video_edit' ||
                      agentId === 'post_publisher';
                    const stepViewMode: DrawerStepSubViewMode =
                      stepViewModeMap[stepKey] ||
                      resolveDefaultDrawerStepSubViewMode(hasMediaStudio);

                    const stepSyncState = displayedOutput
                      ? computeAgentUpstreamSyncState({
                          output: displayedOutput,
                          channel,
                          channelOutputs,
                          itemId: activeItem.id
                        })
                      : null;
                    const isOutdatedByScriptOnly = Boolean(
                      displayedOutput &&
                        agentId !== 'script' &&
                        activeItemScriptSyncStatus?.outdatedSteps.includes(agentId) &&
                        (!stepSyncState?.needsSync ||
                          stepSyncState.changedUpstreams.every((c) => c.agentId === 'script'))
                    );
                    const mediaStudioHandlesPureScriptBanner =
                      hasMediaStudio &&
                      stepViewMode !== 'output_only' &&
                      isOutdatedByScriptOnly;
                    const shouldShowStepSyncBanner = Boolean(
                      displayedOutput &&
                        !mediaStudioHandlesPureScriptBanner &&
                        (stepSyncState?.needsSync ||
                          (agentId !== 'script' &&
                            activeItemScriptSyncStatus?.outdatedSteps.includes(agentId)))
                    );
                    const relevantOutdatedMediaForStep =
                      hasMediaStudio && activeItemScriptSyncStatus
                        ? getRelevantOutdatedMediaAssetsForStep(
                            agentId as MediaStudioStepAgentId,
                            activeItemScriptSyncStatus.outdatedMediaAssets || []
                          )
                        : [];

                    return (
                      <article
                        key={stepKey}
                        data-testid={`item-step-card-${agentId}`}
                        className={
                          drawerStepAccess.effectiveStep === 'all'
                            ? 'pt-5 first:pt-0 space-y-3 min-w-0'
                            : 'space-y-3 min-w-0'
                        }
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200/80 dark:border-[#2A3240]/80 pb-2">
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                              <h4 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">{cfg.name}</h4>
                              <span aria-hidden="true" className="text-slate-300">·</span>
                              <span className={`text-xs ${statusMeta.colorClass}`}>
                                {statusMeta.label}
                              </span>
                              {displayedOutput && (
                                <>
                                  <span aria-hidden="true" className="text-slate-300">·</span>
                                  <span className="text-[11px] sm:text-xs text-slate-500 dark:text-[#8B98AB] tabular-nums">
                                    v{displayedOutput.version} ({formatDateTimeVN(displayedOutput.createdAt)})
                                  </span>
                                </>
                              )}
                            </div>
                            <p className="text-[11px] sm:text-xs text-slate-500 dark:text-[#8B98AB]">{cfg.shortDescription}</p>
                          </div>

                          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
                            <button
                              type="button"
                              onClick={() =>
                                openItemContextPreview(activeItem, agentId, displayedOutput)
                              }
                              className="justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[38px] sm:min-h-[32px] text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] hover:bg-slate-100 dark:hover:bg-[#252E3D] rounded-lg whitespace-normal sm:whitespace-nowrap shrink-0"
                            >
                              <Eye className="w-3.5 h-3.5 shrink-0" />
                              <span>Xem ngữ cảnh</span>
                            </button>

                            {onOpenImportJson && (
                              <button
                                type="button"
                                data-testid={`import-item-json-button-${agentId}`}
                                disabled={isRunning || stepVideoBlocked}
                                onClick={() =>
                                  onOpenImportJson({
                                    agentId,
                                    itemId: activeItem.id,
                                    item: activeItem,
                                    existingOutput: displayedOutput || null
                                  })
                                }
                                aria-label={`Import JSON cho ${cfg.name}`}
                                title={
                                  stepVideoBlocked
                                    ? 'Bước này không áp dụng cho định dạng hiện tại'
                                    : isRunning
                                    ? 'Đang chạy ngầm — hãy chờ hoàn tất hoặc hủy trước khi Import JSON'
                                    : `Nạp trực tiếp JSON chuẩn cho ${cfg.name} (không gọi AI)`
                                }
                                className="justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[38px] sm:min-h-[32px] text-xs font-medium text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 border border-indigo-200 dark:border-indigo-500/35 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg whitespace-normal sm:whitespace-nowrap shrink-0 transition-colors"
                              >
                                <FileJson className="w-3.5 h-3.5 shrink-0" />
                                <span>Import JSON</span>
                              </button>
                            )}

                            {agentId === 'script' && onCommitRawScreenplaySync && (
                              <button
                                type="button"
                                data-testid="convert-raw-screenplay-button"
                                disabled={isRunning}
                                onClick={() => {
                                  const nextVer =
                                    versions.length > 0
                                      ? Math.max(...versions.map((v) => v.version)) + 1
                                      : 1;
                                  setRawConverterTarget({
                                    item: activeItem,
                                    nextVersion: nextVer,
                                    basedOn: displayedOutput?.basedOn,
                                    genreId: activeItemEffectiveGenre.genreId,
                                    formatId: activeItem.formatId || 'short_vertical',
                                    stepKey
                                  });
                                }}
                                title="Chuyển đổi kịch bản thô tiếng Việt sang Bước 4 và đồng bộ Nhân vật/Bối cảnh (Offline-first + tùy chọn AI)"
                                className="justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[38px] sm:min-h-[32px] text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 border border-emerald-200 dark:border-emerald-500/35 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg whitespace-normal sm:whitespace-nowrap shrink-0 transition-colors"
                              >
                                <Wand2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Convert kịch bản thô</span>
                              </button>
                            )}

                            {(agentId === 'script' || agentId === 'production') &&
                              onSaveOfflineProductionChain &&
                              (agentId === 'script' ? Boolean(displayedOutput) : true) && (
                                <button
                                  type="button"
                                  data-testid={`offline-chain-button-${agentId}`}
                                  disabled={isRunning}
                                  onClick={() =>
                                    setOfflineWave1Target({
                                      mode: 'chain',
                                      item: activeItem,
                                      scriptOutput: agentId === 'script' ? displayedOutput || null : null,
                                      stepKey
                                    })
                                  }
                                  title="Sinh trọn bộ Bước 6 → 6a → 6b → 6c Offline (1 WriteBatch nguyên tử, đồng bộ shot_code 1-1)"
                                  className="justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[38px] sm:min-h-[32px] text-xs font-medium text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 border border-emerald-300 dark:border-emerald-500/40 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg whitespace-normal sm:whitespace-nowrap shrink-0 transition-colors"
                                >
                                  <Layers className="w-3.5 h-3.5 shrink-0" />
                                  <span>Sinh trọn bộ 6 → 6c Offline</span>
                                </button>
                              )}

                            {['production', 'image_gen', 'video_gen', 'video_edit', 'qa'].includes(agentId) &&
                              onSaveOfflineSingleOutput && (
                                <button
                                  type="button"
                                  data-testid={`offline-single-button-${agentId}`}
                                  disabled={isRunning || stepVideoBlocked}
                                  onClick={() =>
                                    setOfflineWave1Target({
                                      mode: 'single',
                                      singleAgentId: agentId as OfflineWave1StepId,
                                      item: activeItem,
                                      stepKey
                                    })
                                  }
                                  title={`Tạo nhanh bản nháp Offline cho ${cfg.name} (không tốn quota AI, tùy chọn AI enrich chia lô cho 6a/6b)`}
                                  className="justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[38px] sm:min-h-[32px] text-xs font-medium text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-500/15 hover:bg-amber-100 dark:hover:bg-amber-500/25 border border-amber-300 dark:border-amber-500/40 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg whitespace-normal sm:whitespace-nowrap shrink-0 transition-colors"
                                >
                                  <Zap className="w-3.5 h-3.5 shrink-0" />
                                  <span>Tạo nhanh Offline</span>
                                </button>
                              )}

                            {(agentId === 'packaging' || agentId === 'post_publisher') &&
                              onSaveOfflineSingleOutput && (
                                <button
                                  type="button"
                                  data-testid={`offline-single-button-${agentId}`}
                                  disabled={isRunning || stepVideoBlocked}
                                  onClick={() =>
                                    setOfflineWave2Target({
                                      agentId: agentId as OfflineWave2StepId,
                                      item: activeItem,
                                      stepKey
                                    })
                                  }
                                  title={
                                    agentId === 'packaging'
                                      ? 'Tạo nhanh bản nháp Offline Bước 5 (không tốn quota AI, tùy chọn AI hoàn thiện A/B test)'
                                      : 'Tạo nhanh bản nháp Offline Bước 7b (100% Offline, tự fallback từ Bước 4 khi thiếu Bước 5 và nhắc QA khi thiếu Bước 7)'
                                  }
                                  className="justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[38px] sm:min-h-[32px] text-xs font-medium text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-500/15 hover:bg-amber-100 dark:hover:bg-amber-500/25 border border-amber-300 dark:border-amber-500/40 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg whitespace-normal sm:whitespace-nowrap shrink-0 transition-colors"
                                >
                                  <Zap className="w-3.5 h-3.5 shrink-0" />
                                  <span>Tạo nhanh Offline</span>
                                </button>
                              )}

                            {agentId === 'script' && displayedOutput && onSaveManualScriptEdit && (
                              <button
                                type="button"
                                data-testid="edit-script-button"
                                onClick={() =>
                                  setEditingScriptStepKey((prev) =>
                                    prev === stepKey ? null : stepKey
                                  )
                                }
                                className={`justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[38px] sm:min-h-[32px] text-xs font-medium border rounded-lg whitespace-normal sm:whitespace-nowrap shrink-0 transition-colors ${
                                  editingScriptStepKey === stepKey
                                    ? 'bg-sky-600 text-white border-sky-600'
                                    : 'text-slate-800 dark:text-slate-100 bg-white dark:bg-[#161B22] border-slate-300 dark:border-[#394457] hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                                }`}
                              >
                                <Pencil className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {editingScriptStepKey === stepKey
                                    ? 'Đang chỉnh sửa'
                                    : 'Chỉnh sửa kịch bản'}
                                </span>
                              </button>
                            )}

                            {agentId === 'script' && displayedOutput && onSaveManualScriptEdit && (() => {
                              const rawLines = Array.isArray(displayedOutput.result?.platform?.dialogue_lines)
                                ? (displayedOutput.result.platform.dialogue_lines as Array<Record<string, unknown>>)
                                : [];
                              const nonSilentSpeakers = Array.from(
                                new Set(
                                  rawLines
                                    .map((r) => String(r?.speaker_code || '').trim().toUpperCase())
                                    .filter((c) => c && c !== 'SILENT')
                                )
                              );
                              if (nonSilentSpeakers.length === 0) return null;
                              const isOpen = reassigningScriptStepKey === stepKey;
                              return (
                                <button
                                  type="button"
                                  data-testid="reassign-speaker-button"
                                  disabled={isRunning || savingManualScript}
                                  onClick={() => {
                                    if (isOpen) {
                                      setReassigningScriptStepKey(null);
                                    } else {
                                      setReassigningScriptStepKey(stepKey);
                                      setReassignFromCode(nonSilentSpeakers[0] || '');
                                      setReassignToCode(channelCharacters[0]?.code || 'NARRATOR');
                                      setReassignCustomToCode('');
                                    }
                                  }}
                                  title="Đổi nhanh mã nhân vật hàng loạt (Từ CHAR_XX → Sang CHAR_YY) trong lời thoại Bước 4, giữ nguyên beat SILENT"
                                  className={`justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[38px] sm:min-h-[32px] text-xs font-medium border rounded-lg whitespace-normal sm:whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 ${
                                    isOpen
                                      ? 'bg-amber-600 text-white border-amber-600'
                                      : 'text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-500/40 hover:bg-amber-100 dark:hover:bg-amber-500/25'
                                  }`}
                                >
                                  <Repeat className="w-3.5 h-3.5 shrink-0" />
                                  <span>Đổi mã nhân vật</span>
                                </button>
                              );
                            })()}

                            {versions.length > 0 && (
                              <button
                                type="button"
                                data-testid={`toggle-item-redo-note-${agentId}`}
                                disabled={!redoControlState.canToggleRedo}
                                title={redoControlState.disabledReasonVi}
                                aria-expanded={showRedo}
                                onClick={() =>
                                  setShowRedoInputMap((prev) => ({
                                    ...prev,
                                    [noteKey]: !prev[noteKey]
                                  }))
                                }
                                className={`justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[38px] sm:min-h-[32px] text-xs font-medium border disabled:opacity-50 disabled:cursor-not-allowed rounded-lg whitespace-normal sm:whitespace-nowrap shrink-0 transition-colors ${
                                  showRedo
                                    ? 'bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 border-indigo-300 dark:border-indigo-500/50'
                                    : 'text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border-slate-300 dark:border-[#394457] hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                                }`}
                              >
                                <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                                <span>Làm lại kèm ghi chú</span>
                              </button>
                            )}

                            {agentId === 'qa' && (
                              <button
                                type="button"
                                data-testid="qa-deep-search-button"
                                disabled={!lockCheck.allowed || isRunning}
                                onClick={() =>
                                  void onRunItemAgent(activeItem, 'qa', effectiveRunNotes, {
                                    forceSearch: true,
                                    ...(effectiveRunNotes && displayedOutput
                                      ? { baseVersion: displayedOutput.version }
                                      : {})
                                  })
                                }
                                className="col-span-2 sm:col-span-1 w-full sm:w-auto justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[38px] sm:min-h-[32px] text-xs font-semibold text-blue-800 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/15 hover:bg-blue-100 dark:hover:bg-blue-500/25 disabled:opacity-50 border border-blue-200 dark:border-blue-500/35 rounded-lg whitespace-normal sm:whitespace-nowrap shrink-0"
                              >
                                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                                <span>Kiểm tra sâu (Search)</span>
                              </button>
                            )}

                            {isRunning && onCancelAgent && (
                              <button
                                type="button"
                                data-testid={`cancel-item-agent-${agentId}`}
                                onClick={() => onCancelAgent(agentId, activeItem.id)}
                                className="justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[38px] sm:min-h-[32px] text-xs font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 hover:bg-red-100 dark:hover:bg-red-500/25 border border-red-200 dark:border-red-500/35 rounded-lg whitespace-nowrap shrink-0"
                              >
                                <X className="w-3.5 h-3.5 shrink-0" />
                                <span>Hủy</span>
                              </button>
                            )}

                            {(() => {
                              const isVideoBlocked = stepVideoBlocked;
                              return (
                                <>
                                  {isVideoBlocked && (
                                    <span
                                      data-testid={`step-no-video-badge-${agentId}`}
                                      className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-500/45 rounded-lg"
                                    >
                                      <AlertCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                                      <span>Không hỗ trợ video</span>
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    data-testid={`run-item-agent-${agentId}`}
                                    disabled={!lockCheck.allowed || isRunning || isVideoBlocked}
                                    title={
                                      isVideoBlocked
                                        ? activeItemFormatMediaReq.skipReasonForVideoVi
                                        : undefined
                                    }
                                    onClick={() =>
                                      void onRunItemAgent(
                                        activeItem,
                                        agentId,
                                        effectiveRunNotes,
                                        effectiveRunNotes && displayedOutput
                                          ? { baseVersion: displayedOutput.version }
                                          : undefined
                                      )
                                    }
                                    className="col-span-2 sm:col-span-1 w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[38px] sm:min-h-[34px] text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 dark:disabled:bg-[#232B39] disabled:text-slate-500 dark:disabled:text-slate-500 disabled:cursor-not-allowed rounded-lg whitespace-nowrap shrink-0 transition-colors"
                                  >
                                    {!lockCheck.allowed || isVideoBlocked ? (
                                      <Lock className="w-3.5 h-3.5 shrink-0" />
                                    ) : isRunning ? (
                                      <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                                    ) : (
                                      <Play className="w-3.5 h-3.5 shrink-0" />
                                    )}
                                    <span>
                                      {isVideoBlocked
                                        ? 'Không hỗ trợ video'
                                        : isRunning
                                        ? 'Đang chạy...'
                                        : versions.length > 0
                                        ? 'Chạy bản mới'
                                        : 'Chạy Agent'}
                                    </span>
                                  </button>
                                </>
                              );
                            })()}
                          </div>
                        </div>

                        <AgentOutputUsageGuide
                          agentId={agentId}
                          hasOutput={Boolean(displayedOutput)}
                          isApproved={displayedOutput?.status === 'approved'}
                          compact
                          allowVideoRender={activeItemFormatMediaReq.needsVideoGen}
                          onEnsureVisualView={() =>
                            setShowJsonMap((prev) =>
                              prev[stepKey] ? { ...prev, [stepKey]: false } : prev
                            )
                          }
                        />

                        {/* Cảnh báo đồng bộ ngay trong bước 4 -> 7b khi bất kỳ bước đầu nguồn nào thay đổi (tránh trùng khi Xưởng Media đang hiển thị đúng banner Kịch bản) */}
                        {(() => {
                          if (!shouldShowStepSyncBanner || !displayedOutput) return null;

                          const bannerHeadline = stepSyncState?.needsSync
                            ? stepSyncState.headlineVi
                            : activeItemScriptSyncStatus?.scriptEditMeta
                              ? `Kịch bản đã sửa đổi (v${activeItemScriptSyncStatus.latestScriptVersion}) — Yêu cầu đồng bộ lại`
                              : 'Bước trước đã cập nhật — Dữ liệu bước này có thể đã lỗi thời';
                          const baseBannerDetail = stepSyncState?.needsSync
                            ? stepSyncState.detailVi
                            : activeItemScriptSyncStatus?.scriptEditMeta?.summaryVi ||
                              activeItemScriptSyncStatus?.summaryVi ||
                              'Hãy chạy cập nhật lại bước này để đảm bảo dữ liệu khớp hoàn toàn với các bước trước.';
                          const mediaSuffix =
                            relevantOutdatedMediaForStep.length > 0
                              ? ` Sau khi cập nhật bước này, hãy tạo lại ${relevantOutdatedMediaForStep.length} tệp media cũ (${relevantOutdatedMediaForStep
                                  .slice(0, 3)
                                  .map(formatOutdatedMediaAssetLabelVi)
                                  .join(', ')}${
                                  relevantOutdatedMediaForStep.length > 3
                                    ? ` và ${relevantOutdatedMediaForStep.length - 3} tệp khác`
                                    : ''
                                }).`
                              : '';
                          const bannerDetail = `${baseBannerDetail}${mediaSuffix}`;
                          const bannerButtonLabel = stepSyncState?.needsSync
                            ? stepSyncState.buttonLabelVi
                            : 'Đồng bộ lại theo kịch bản mới';
                          const bannerSyncNote = stepSyncState?.needsSync
                            ? stepSyncState.suggestedSyncNoteVi
                            : activeItemScriptSyncStatus?.suggestedSyncNoteVi ||
                              'Đồng bộ lại nội dung bám sát phiên bản mới nhất của các bước trước.';

                          return (
                            <div
                              data-testid={`step-script-sync-banner-${agentId}`}
                              className="p-3 rounded-xl border border-amber-200/90 dark:border-amber-500/35 bg-amber-50/85 dark:bg-amber-950/25 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                            >
                              <div className="flex items-start gap-2 min-w-0">
                                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                                <div className="min-w-0">
                                  <div className="font-semibold text-amber-950 dark:text-amber-200">
                                    {bannerHeadline}
                                  </div>
                                  <p className="text-[11px] text-amber-900/90 dark:text-amber-300/85 mt-0.5 leading-relaxed">
                                    {bannerDetail}
                                  </p>
                                </div>
                              </div>
                              {lockCheck.allowed && !stepVideoBlocked && (
                                <button
                                  type="button"
                                  data-testid={`step-script-resync-btn-${agentId}`}
                                  disabled={isRunning}
                                  onClick={() => {
                                    setRedoNotesMap((prev) => ({
                                      ...prev,
                                      [noteKey]: bannerSyncNote
                                    }));
                                    setShowRedoInputMap((prev) => ({
                                      ...prev,
                                      [noteKey]: true
                                    }));
                                  }}
                                  className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-xs font-medium text-white transition-colors"
                                >
                                  <RefreshCw className="w-3.5 h-3.5" />
                                  <span>{bannerButtonLabel}</span>
                                </button>
                              )}
                            </div>
                          );
                        })()}

                        {/* Thanh đổi mã nhân vật hàng loạt (Reassign) ngay tại Bước 4 */}
                        {agentId === 'script' &&
                          reassigningScriptStepKey === stepKey &&
                          displayedOutput &&
                          onSaveManualScriptEdit && (() => {
                            const rawLines = Array.isArray(displayedOutput.result?.platform?.dialogue_lines)
                              ? (displayedOutput.result.platform.dialogue_lines as Array<Record<string, unknown>>)
                              : [];
                            const fromCounts = new Map<string, { code: string; name: string; count: number }>();
                            for (const row of rawLines) {
                              const rawCode = String(row?.speaker_code || '').trim().toUpperCase();
                              if (!rawCode || rawCode === 'SILENT') continue;
                              const norm = normalizeSpeakerCodeInput(rawCode);
                              const existing = fromCounts.get(norm);
                              if (existing) {
                                existing.count += 1;
                              } else {
                                fromCounts.set(norm, {
                                  code: norm,
                                  name: String(row?.speaker_name || norm).trim(),
                                  count: 1
                                });
                              }
                            }
                            const fromOptions = Array.from(fromCounts.values());
                            const effectiveFrom = fromCounts.has(reassignFromCode)
                              ? reassignFromCode
                              : fromOptions[0]?.code || '';
                            const targetRaw =
                              reassignToCode === '__custom__' ? reassignCustomToCode.trim() : reassignToCode;
                            const effectiveTo = targetRaw ? normalizeSpeakerCodeInput(targetRaw) : '';
                            const matchedTargetChar = channelCharacters.find(
                              (c) => normalizeSpeakerCodeInput(c.code) === effectiveTo
                            );
                            const canApply =
                              Boolean(effectiveFrom) &&
                              Boolean(effectiveTo) &&
                              effectiveTo !== 'SILENT' &&
                              effectiveFrom !== effectiveTo &&
                              !savingManualScript;

                            return (
                              <div
                                data-testid="reassign-speaker-panel"
                                className="rounded-xl border border-amber-200 dark:border-amber-700/50 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-3 flex flex-wrap items-end gap-3"
                              >
                                <div className="min-w-[180px] flex-1">
                                  <label className="block text-[11px] font-medium text-amber-900 dark:text-amber-200 mb-1">
                                    Từ nhân vật trong lời thoại
                                  </label>
                                  <select
                                    data-testid="reassign-from-select"
                                    value={effectiveFrom}
                                    onChange={(e) => setReassignFromCode(e.target.value)}
                                    className="w-full rounded-lg border border-amber-300 dark:border-amber-600/60 bg-white dark:bg-[#0D1117] px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                                  >
                                    {fromOptions.map((opt) => (
                                      <option key={opt.code} value={opt.code}>
                                        {opt.code} · {opt.name} ({opt.count} dòng)
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                <ArrowRight className="w-4 h-4 text-amber-600 dark:text-amber-400 mb-2 hidden sm:block shrink-0" />
                                <div className="min-w-[200px] flex-1">
                                  <label className="block text-[11px] font-medium text-amber-900 dark:text-amber-200 mb-1">
                                    Sang nhân vật (Character Bible)
                                  </label>
                                  <select
                                    data-testid="reassign-to-select"
                                    value={reassignToCode}
                                    onChange={(e) => setReassignToCode(e.target.value)}
                                    className="w-full rounded-lg border border-amber-300 dark:border-amber-600/60 bg-white dark:bg-[#0D1117] px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                                  >
                                    {channelCharacters.map((ch) => (
                                      <option key={ch.id} value={ch.code}>
                                        {ch.code} · {ch.name}{ch.roleVi ? ` · ${ch.roleVi.slice(0, 30)}` : ''}
                                      </option>
                                    ))}
                                    <option value="NARRATOR">NARRATOR · Người dẫn chuyện</option>
                                    <option value="__custom__">Nhập mã CHAR_XX khác...</option>
                                  </select>
                                </div>
                                {reassignToCode === '__custom__' && (
                                  <div className="w-32">
                                    <label className="block text-[11px] font-medium text-amber-900 dark:text-amber-200 mb-1">
                                      Mã mới
                                    </label>
                                    <input
                                      type="text"
                                      data-testid="reassign-custom-input"
                                      value={reassignCustomToCode}
                                      onChange={(e) => setReassignCustomToCode(e.target.value.toUpperCase())}
                                      placeholder="CHAR_14"
                                      className="w-full rounded-lg border border-amber-300 dark:border-amber-600/60 bg-white dark:bg-[#0D1117] px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                                    />
                                  </div>
                                )}
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    data-testid="reassign-apply-button"
                                    disabled={!canApply}
                                    onClick={async () => {
                                      if (!canApply) return;
                                      setSavingManualScript(true);
                                      try {
                                        const reassigned = reassignSpeakerCodeInScriptResult({
                                          prevResult: displayedOutput.result,
                                          fromCode: effectiveFrom,
                                          toCode: effectiveTo,
                                          toName: matchedTargetChar?.name,
                                          previousVersion: displayedOutput.version
                                        });
                                        if (reassigned.replacedCount > 0) {
                                          await onSaveManualScriptEdit({
                                            item: activeItem,
                                            baseOutput: displayedOutput,
                                            nextResult: reassigned.result,
                                            meta: reassigned.meta,
                                            summaryVi: reassigned.summaryVi,
                                            suggestedSyncNoteVi: reassigned.suggestedSyncNoteVi
                                          });
                                        }
                                        setReassigningScriptStepKey(null);
                                      } finally {
                                        setSavingManualScript(false);
                                      }
                                    }}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-xs font-medium text-white whitespace-nowrap transition-colors"
                                  >
                                    <Check className="w-3.5 h-3.5 shrink-0" />
                                    <span>Áp dụng & lưu v{displayedOutput.version + 1}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setReassigningScriptStepKey(null)}
                                    disabled={savingManualScript}
                                    className="p-1.5 rounded-lg text-amber-800 dark:text-amber-200 hover:bg-amber-200/60 dark:hover:bg-amber-900/50"
                                    aria-label="Đóng thanh đổi mã nhân vật"
                                  >
                                    <X className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>
                            );
                          })()}

                        {/* Trình chỉnh sửa kịch bản thủ công trực tiếp ngay tại Bước 4 */}
                        {agentId === 'script' &&
                          editingScriptStepKey === stepKey &&
                          displayedOutput &&
                          onSaveManualScriptEdit && (
                            <ScriptManualEditorPanel
                              baseOutput={displayedOutput}
                              fallbackGenreId={activeItemEffectiveGenre.genreId}
                              fallbackFormatId={activeItem.formatId}
                              channelCharacters={channelCharacters}
                              affectedDownstreamSteps={ITEM_PIPELINE_AGENTS.filter(
                                (stepId) =>
                                  stepId !== 'script' &&
                                  activeItemOutputsForMedia.some((o) => o.agentId === stepId)
                              )}
                              existingMediaAssetsCount={activeItemMediaAssets.length}
                              isSaving={savingManualScript}
                              onCancel={() => setEditingScriptStepKey(null)}
                              onSave={async ({
                                nextResult,
                                meta,
                                summaryVi,
                                suggestedSyncNoteVi
                              }) => {
                                setSavingManualScript(true);
                                try {
                                  await onSaveManualScriptEdit({
                                    item: activeItem,
                                    baseOutput: displayedOutput,
                                    nextResult,
                                    meta,
                                    summaryVi,
                                    suggestedSyncNoteVi
                                  });
                                  setEditingScriptStepKey(null);
                                  setSelectedVersionMap((prev) => {
                                    const next = { ...prev };
                                    delete next[stepKey];
                                    return next;
                                  });
                                } finally {
                                  setSavingManualScript(false);
                                }
                              }}
                            />
                          )}

                        {(() => {
                          const formatMediaReq = classifyCalendarItemFormatMediaRequirement(
                            activeItem.formatId,
                            platformProfile
                          );
                          const skipReason =
                            (agentId === 'video_gen' || agentId === 'video_edit') &&
                            !formatMediaReq.needsVideoGen
                              ? formatMediaReq.skipReasonForVideoVi
                              : agentId === 'image_gen' && !formatMediaReq.needsImageGen
                              ? formatMediaReq.skipReasonForImageVi
                              : '';
                          if (!skipReason) return null;
                          return (
                            <div
                              data-testid={`optional-format-notice-${agentId}`}
                              className="p-2.5 bg-amber-50/70 dark:bg-amber-500/15 border border-amber-200/90 dark:border-amber-500/35 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950 dark:text-amber-200"
                            >
                              <span className="leading-relaxed">
                                <strong>Không bắt buộc với định dạng này:</strong> {skipReason}
                              </span>
                              <button
                                type="button"
                                data-testid={`skip-to-qa-from-${agentId}`}
                                onClick={() => setActiveProductionStep('qa')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-900 dark:text-slate-100 bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] border border-amber-300 dark:border-amber-500/45 rounded-md whitespace-nowrap shrink-0"
                              >
                                <span>Bỏ qua → Sang 7. QA</span>
                                <ArrowRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        })()}

                        {agentId === 'qa' && lockCheck.allowed && qaDeepSearchHint.suggest && (
                          <div
                            data-testid="qa-deep-search-suggestion"
                            className="p-2.5 bg-blue-50/80 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/35 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs text-blue-950 dark:text-blue-200"
                          >
                            <span>
                              <strong>Gợi ý Kiểm tra sâu (Search):</strong> {qaDeepSearchHint.reason}
                            </span>
                            <button
                              type="button"
                              disabled={isRunning}
                              onClick={() =>
                                void onRunItemAgent(activeItem, 'qa', effectiveRunNotes, {
                                  forceSearch: true,
                                  ...(effectiveRunNotes && displayedOutput
                                    ? { baseVersion: displayedOutput.version }
                                    : {})
                                })
                              }
                              className="px-2.5 py-1 font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded shrink-0"
                            >
                              Chạy Kiểm tra sâu (Search) ngay
                            </button>
                          </div>
                        )}

                        {!lockCheck.allowed && (
                          <div className="p-2.5 bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-lg flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                            <Lock className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                            <span>{lockCheck.reason}</span>
                          </div>
                        )}

                        {(showRedo || versions.length === 0) &&
                          (lockCheck.allowed || Boolean(redoNotes.trim())) &&
                          !stepVideoBlocked && (
                          <div
                            data-testid={`item-redo-note-panel-${agentId}`}
                            className="p-3 bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-lg space-y-2"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label
                                htmlFor={`item-notes-${stepKey}`}
                                className="text-[11px] font-medium text-slate-700 dark:text-slate-300"
                              >
                                {versions.length > 0
                                  ? `Ghi chú chỉnh sửa cho ${cfg.name} (Ngày ${activeItem.day} · ưu tiên thực hiện dựa trên v${displayedOutput?.version ?? latestVersion?.version}):`
                                  : `Ghi chú hướng dẫn cho ${cfg.name} (Mục Ngày ${activeItem.day}):`}
                              </label>
                              <div className="flex items-center gap-2 text-[11px]">
                                {versions.length > 0 && displayedOutput && (
                                  <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-500/35 font-mono tabular-nums">
                                    v{displayedOutput.version} → v{(latestVersion?.version || 0) + 1}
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
                                Ghi chú sửa đã được nạp sẵn — hãy duyệt bước phụ thuộc phía trước để mở khóa chạy lại.
                              </p>
                            )}
                            <textarea
                              id={`item-notes-${stepKey}`}
                              rows={2}
                              disabled={isRunning || !lockCheck.allowed}
                              placeholder={
                                versions.length > 0
                                  ? 'Nhập rõ phần cần sửa (ví dụ: Giữ nguyên cấu trúc, sửa Hook ngắn hơn và thêm cảnh cận mặt)... (Ctrl+Enter để chạy)'
                                  : 'Nhập yêu cầu cụ thể cho kịch bản / đóng gói / sản xuất...'
                              }
                              value={redoNotes}
                              onChange={(e) =>
                                setRedoNotesMap((prev) => ({
                                  ...prev,
                                  [noteKey]: e.target.value
                                }))
                              }
                              onKeyDown={(e) => {
                                if (
                                  (e.ctrlKey || e.metaKey) &&
                                  e.key === 'Enter' &&
                                  redoControlState.canSubmitRedo
                                ) {
                                  e.preventDefault();
                                  void onRunItemAgent(
                                    activeItem,
                                    agentId,
                                    redoNotes.trim(),
                                    displayedOutput
                                      ? { baseVersion: displayedOutput.version }
                                      : undefined
                                  );
                                }
                              }}
                              className="w-full px-3 py-1.5 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] disabled:bg-slate-100 dark:disabled:bg-[#1B212C] disabled:text-slate-500 rounded-lg resize-y leading-relaxed"
                            />
                            {versions.length > 0 && (
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    openItemContextPreview(activeItem, agentId, displayedOutput, true)
                                  }
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-400 hover:text-indigo-700 dark:hover:text-indigo-300"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>
                                    Xem ngữ cảnh &amp; bản gốc v{displayedOutput?.version ?? latestVersion?.version} sẽ gửi
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  data-testid={`item-redo-run-btn-${agentId}`}
                                  disabled={!redoControlState.canSubmitRedo}
                                  onClick={() =>
                                    void onRunItemAgent(
                                      activeItem,
                                      agentId,
                                      redoNotes.trim(),
                                      displayedOutput
                                        ? { baseVersion: displayedOutput.version }
                                        : undefined
                                    )
                                  }
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 dark:disabled:bg-[#232B39] disabled:text-slate-500 disabled:cursor-not-allowed rounded-lg whitespace-nowrap shrink-0 transition-colors"
                                >
                                  <RefreshCw className={`w-3.5 h-3.5 ${isRunning ? 'animate-spin' : ''}`} />
                                  <span>
                                    {isRunning
                                      ? 'Đang chạy lại...'
                                      : `Chạy lại (v${(latestVersion?.version || 0) + 1})`}
                                  </span>
                                </button>
                              </div>
                            )}
                          </div>
                        )}

                        {errObj && (
                          <div className="p-3 bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/35 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs text-red-900 dark:text-red-200">
                            <div className="flex items-start gap-2 min-w-0 flex-1">
                              <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                              <span className="whitespace-pre-line break-words leading-relaxed">{errObj.message}</span>
                            </div>
                            <button
                              type="button"
                              disabled={isRunning || !lockCheck.allowed}
                              onClick={() =>
                                void onRunItemAgent(
                                  activeItem,
                                  agentId,
                                  effectiveRunNotes,
                                  effectiveRunNotes && displayedOutput
                                    ? { baseVersion: displayedOutput.version }
                                    : undefined
                                )
                              }
                              className="px-3 py-1 font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded"
                            >
                              Thử lại
                            </button>
                          </div>
                        )}

                        {hasMediaStudio && displayedOutput && (
                          <div
                            data-testid={`drawer-step-view-tabs-${agentId}`}
                            className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-1.5 bg-slate-100/90 dark:bg-[#1F2631]/90 border border-slate-200 dark:border-[#2A3240] rounded-lg min-w-0"
                          >
                            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                              <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                                Chế độ hiển thị bước này:
                              </span>
                              <div className="flex items-center gap-1 overflow-x-auto sm:flex-wrap w-full sm:w-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                                {(
                                  [
                                    { id: 'studio_only', label: '🎬 Chỉ Xưởng Media & Drive (Mặc định)' },
                                    { id: 'compact_both', label: '⚡ Gọn cả 2' },
                                    { id: 'output_only', label: '📄 Chỉ Kết quả & Prompt' }
                                  ] as Array<{ id: DrawerStepSubViewMode; label: string }>
                                ).map((tab) => (
                                  <button
                                    key={tab.id}
                                    type="button"
                                    data-testid={`drawer-step-view-btn-${agentId}-${tab.id}`}
                                    onClick={() =>
                                      setStepViewModeMap((prev) => ({
                                        ...prev,
                                        [stepKey]: tab.id
                                      }))
                                    }
                                    className={`px-2 py-0.5 min-h-[34px] sm:min-h-[26px] rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                                      stepViewMode === tab.id
                                        ? 'bg-blue-600 text-white shadow-2xs'
                                        : 'bg-white dark:bg-[#161B22] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-[#2A3240] hover:bg-slate-50 dark:hover:bg-[#1F2631]'
                                    }`}
                                  >
                                    {tab.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                            {stepViewMode === 'studio_only' && (
                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  data-testid={`studio-only-copy-ai-edit-prompt-btn-${agentId}`}
                                  onClick={() =>
                                    void handleCopyItemAgentAiPrompt(agentId, displayedOutput)
                                  }
                                  title="Sao chép Prompt hướng dẫn + JSON hiện tại (kèm lỗi kiểm định nếu có) để đưa sang AI ngoài chỉnh sửa"
                                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 min-h-[30px] sm:min-h-[26px] text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap ${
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
                                    data-testid={`studio-only-approve-btn-${agentId}`}
                                    onClick={async () => {
                                      await onApproveOutput(displayedOutput);
                                      if (activeItem.status === 'idea') {
                                        await handleStatusChange(activeItem, 'in_progress');
                                      }
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-0.5 min-h-[30px] sm:min-h-[26px] text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md whitespace-nowrap"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                    <span>Duyệt bước này</span>
                                  </button>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 min-h-[26px] text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/35 rounded-md whitespace-nowrap">
                                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                    <span>Đã duyệt</span>
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Kiểm định chất lượng Muse AI cho Bước 6a & 6b (luôn hiện ở mọi chế độ hiển thị) */}
                        {displayedOutput && (agentId === 'image_gen' || agentId === 'video_gen') && (() => {
                          const prodStep = agentId as ProductionAgentStep;
                          let upstreamImgOutput: AgentOutput | null = null;
                          if (prodStep === 'video_gen') {
                            const imgCands = channelOutputs
                              .filter(
                                (o) =>
                                  o.agentId === 'image_gen' &&
                                  (o.itemId ?? null) === activeItem.id
                              )
                              .sort((a, b) => b.version - a.version);
                            upstreamImgOutput =
                              imgCands.find((o) => o.status === 'approved') || imgCands[0] || null;
                          }
                          return (
                            <ProductionQualityBanner
                              agentId={prodStep}
                              output={displayedOutput}
                              upstreamImageOutput={upstreamImgOutput}
                              targetDurationPolicy={
                                prodStep === 'video_gen' && !isActiveItemNonVideo
                                  ? activeItemEffectiveDuration
                                  : null
                              }
                              isBusy={isRunning}
                              onManualSurgicalRepair={
                                onManualSurgicalRepairItemOutput
                                  ? (out) =>
                                      onManualSurgicalRepairItemOutput(activeItem, prodStep, out)
                                  : undefined
                              }
                            />
                          );
                        })()}

                        {displayedOutput && (!hasMediaStudio || stepViewMode !== 'studio_only') && (
                          <div className="space-y-2 min-w-0">
                            <div className="flex flex-wrap items-center justify-between gap-2 p-2 bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-lg min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5 text-xs min-w-0">
                                <History className="w-3.5 h-3.5 text-slate-500 dark:text-[#8B98AB] shrink-0" />
                                <span className="font-medium text-slate-700 dark:text-slate-300">Phiên bản:</span>
                                {versions.map((ver) => (
                                  <button
                                    key={ver.id}
                                    type="button"
                                    onClick={() =>
                                      setSelectedVersionMap((prev) => ({
                                        ...prev,
                                        [stepKey]: ver.version
                                      }))
                                    }
                                    className={`px-2 py-0.5 rounded text-xs font-medium tabular-nums transition-colors ${
                                      displayedOutput.version === ver.version
                                        ? 'bg-blue-600 text-white shadow-2xs'
                                        : 'bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                                    }`}
                                  >
                                    v{ver.version}
                                    {ver.status === 'approved' ? ' ✓' : ''}
                                  </button>
                                ))}
                                {agentId === 'script' &&
                                  extractScriptManualEditMeta(displayedOutput) && (
                                    <span
                                      data-testid="script-manual-edit-tag"
                                      title={
                                        extractScriptManualEditMeta(displayedOutput)?.summaryVi
                                      }
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-500/35"
                                    >
                                      <Pencil className="w-3 h-3 shrink-0" />
                                      <span>Đã tự chỉnh sửa</span>
                                    </span>
                                  )}
                                {(() => {
                                  const outSupport = inspectAgentOutputVideoSupport({
                                    output: displayedOutput,
                                    item: activeItem,
                                    itemOutputs: activeItemOutputsForMedia,
                                    platformProfile
                                  });
                                  if (outSupport.supportsVideo || !activeItemFormatMediaReq.needsVideoGen) {
                                    return null;
                                  }
                                  return (
                                    <span
                                      data-testid={`item-output-step-type-badge-${agentId}`}
                                      title={`Đầu ra bước này là dạng ${outSupport.contentTypeLabelVi}. Mục lịch vẫn hỗ trợ Video tại bước 6b & 6c.`}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 dark:bg-[#1F2631] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-[#2A3240]"
                                    >
                                      <span>Đầu ra bước này: {outSupport.contentTypeLabelVi}</span>
                                    </span>
                                  );
                                })()}
                              </div>

                              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 w-full sm:w-auto">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setShowJsonMap((prev) => ({
                                      ...prev,
                                      [stepKey]: !prev[stepKey]
                                    }))
                                  }
                                  className="justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[38px] sm:min-h-[30px] text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] hover:bg-slate-100 dark:hover:bg-[#252E3D] rounded"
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
                                  className="justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[38px] sm:min-h-[30px] text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] hover:bg-slate-100 dark:hover:bg-[#252E3D] rounded"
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
                                  onClick={() =>
                                    void handleCopyItemAgentAiPrompt(agentId, displayedOutput)
                                  }
                                  title="Sao chép Prompt hướng dẫn + JSON hiện tại để gửi sang AI ngoài chỉnh sửa rồi dán lại vào Import JSON"
                                  className={`col-span-2 sm:col-span-1 justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[38px] sm:min-h-[30px] text-xs font-medium rounded border transition-colors whitespace-nowrap ${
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
                                    onClick={async () => {
                                      await onApproveOutput(displayedOutput);
                                      if (agentId === 'qa' && qaPass) {
                                        await handleStatusChange(activeItem, 'ready');
                                      } else if (activeItem.status === 'idea') {
                                        await handleStatusChange(activeItem, 'in_progress');
                                      }
                                    }}
                                    className="col-span-2 sm:col-span-1 w-full sm:w-auto justify-center inline-flex items-center gap-1 px-3 py-1 min-h-[38px] sm:min-h-[32px] text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                    <span>Duyệt bước này</span>
                                  </button>
                                ) : (
                                  <span className="col-span-2 sm:col-span-1 justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[36px] sm:min-h-[30px] text-xs font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/35 rounded">
                                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                    <span>Đã duyệt</span>
                                  </span>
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

                            {displayedOutput.notes && (
                              <div
                                data-testid={`item-saved-note-badge-${agentId}`}
                                className="px-3 py-2 rounded-lg bg-indigo-50/60 dark:bg-indigo-950/25 border border-indigo-200/70 dark:border-indigo-500/30 text-[11px] text-indigo-950 dark:text-indigo-200 leading-relaxed"
                              >
                                <span className="font-semibold">Ghi chú đã gửi (v{displayedOutput.version}):</span>{' '}
                                <span className="italic">"{displayedOutput.notes}"</span>
                              </div>
                            )}

                            {/* Thanh hành động thông minh từ QA Agent */}
                            {agentId === 'qa' && (
                              <div
                                className={`p-3 rounded-lg border flex flex-wrap items-center justify-between gap-3 text-xs ${
                                  qaPass
                                    ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/35 text-emerald-950 dark:text-emerald-200'
                                    : 'bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-500/35 text-amber-950 dark:text-amber-200'
                                }`}
                              >
                                <div>
                                  <strong>
                                    Kết luận QA:{' '}
                                    {qaPass ? 'ĐẠT CHUẨN XUẤT BẢN (PASS)' : 'CẦN CHỈNH SỬA TRƯỚC KHI ĐĂNG'}
                                  </strong>
                                  {qaAgentToRedo && !qaPass && (
                                    <span className="ml-2">
                                      · Đề xuất chạy lại: <code>{qaAgentToRedo}</code>
                                    </span>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                  {!qaPass &&
                                    qaAgentToRedo &&
                                    !drawerStepAccess.isStepDisabled(qaAgentToRedo) &&
                                    ([
                                      'script',
                                      'packaging',
                                      'production',
                                      'image_gen',
                                      'video_gen',
                                      'video_edit',
                                      'post_publisher'
                                    ] as AgentId[]).includes(qaAgentToRedo) && (() => {
                                      const qaTargetLock = canRunAgentStep(
                                        qaAgentToRedo,
                                        channelOutputs,
                                        activeItem.id
                                      );
                                      const qaTargetKey = `${activeItem.id}:${qaAgentToRedo}`;
                                      const qaTargetRunning = Boolean(
                                        runningAgents[qaTargetKey] || runningAgents[qaAgentToRedo]
                                      );
                                      return (
                                        <button
                                          type="button"
                                          data-testid={`qa-redo-target-btn-${qaAgentToRedo}`}
                                          disabled={!qaTargetLock.allowed || qaTargetRunning}
                                          title={!qaTargetLock.allowed ? qaTargetLock.reason : undefined}
                                          onClick={() => {
                                            const fixNote =
                                              qaFixes.length > 0
                                                ? `Khắc phục theo QA: ${qaFixes.join('; ')}`
                                                : `Khắc phục các điểm chưa đạt theo kết luận QA (v${displayedOutput.version}).`;
                                            const targetNoteKey = buildChannelScopedNoteKey(
                                              channel.id,
                                              qaAgentToRedo,
                                              activeItem.id
                                            );
                                            setActiveProductionStep(
                                              qaAgentToRedo as typeof activeProductionStep
                                            );
                                            setRedoNotesMap((prev) => ({
                                              ...prev,
                                              [targetNoteKey]: fixNote
                                            }));
                                            setShowRedoInputMap((prev) => ({
                                              ...prev,
                                              [targetNoteKey]: true
                                            }));
                                            const targetLatest = getLatestOutputForAgent(
                                              channelOutputs,
                                              qaAgentToRedo,
                                              activeItem.id
                                            );
                                            void onRunItemAgent(
                                              activeItem,
                                              qaAgentToRedo,
                                              fixNote,
                                              targetLatest
                                                ? { baseVersion: targetLatest.version }
                                                : undefined
                                            );
                                          }}
                                          className="px-3 py-1 font-semibold text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-50 disabled:cursor-not-allowed rounded"
                                        >
                                          Chạy lại {qaAgentToRedo.toUpperCase()} kèm yêu cầu sửa của QA
                                        </button>
                                      );
                                    })()}
                                  {qaPass && activeItem.status !== 'ready' && activeItem.status !== 'published' && (
                                    <button
                                      type="button"
                                      onClick={() => void handleStatusChange(activeItem, 'ready')}
                                      className="px-3 py-1 font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded"
                                    >
                                      Đánh dấu mục lịch "Sẵn sàng đăng"
                                    </button>
                                  )}
                                </div>
                              </div>
                            )}

                            {showRawJson ? (
                              <pre className="p-3 bg-slate-900 dark:bg-[#090C11] border border-slate-800 dark:border-[#2A3240] text-slate-100 text-xs rounded-lg overflow-x-auto font-mono">
                                {JSON.stringify(displayedOutput.result, null, 2)}
                              </pre>
                            ) : (
                              <UniversalOutputViewer
                                result={displayedOutput.result}
                                platformName={platformProfile.name}
                                effectiveGenreId={activeItemEffectiveGenre.genreId}
                              />
                            )}
                          </div>
                        )}

                        {hasMediaStudio && stepViewMode !== 'output_only' && (
                          <MediaStudioWorkspace
                            uid={ownerId || channel.ownerId}
                            channel={channel}
                            item={activeItem}
                            activeAgentId={agentId}
                            activeOutput={displayedOutput || null}
                            allItemOutputs={activeItemOutputsForMedia}
                            platformProfile={platformProfile}
                            channelCharacters={channelCharacters}
                            onSaveCharacter={onSaveCharacter}
                            onDeleteCharacter={onDeleteCharacter}
                            channelLocations={channelLocations}
                            onSaveLocation={onSaveLocation}
                            onDeleteLocation={onDeleteLocation}
                            styleLock={styleLock}
                            onSaveStyleLock={onSaveStyleLock}
                            suppressStepSyncBanner={shouldShowStepSyncBanner}
                            onRequestResyncStep={
                              lockCheck.allowed
                                ? (targetStepId, syncNoteVi) => {
                                    const targetKey = `${activeItem.id}:${targetStepId}`;
                                    const targetNoteKey = buildChannelScopedNoteKey(
                                      channel.id,
                                      targetStepId,
                                      activeItem.id
                                    );
                                    setRedoNotesMap((prev) => ({
                                      ...prev,
                                      [targetNoteKey]: syncNoteVi
                                    }));
                                    setShowRedoInputMap((prev) => ({
                                      ...prev,
                                      [targetNoteKey]: true
                                    }));
                                    setStepViewModeMap((prev) => ({
                                      ...prev,
                                      [targetKey]: 'compact_both'
                                    }));
                                  }
                                : undefined
                            }
                          />
                        )}
                      </article>
                    );
                  })}
                  </div>
                </div>
              </div>

              {/* FOOTER CỐ ĐỊNH CỦA STUDIO (Pinned Footer + Safe Area Mobile) */}
              <div
                data-testid="production-drawer-footer"
                className={`${drawerLayoutClasses.footerClassName} pb-[max(0.625rem,env(safe-area-inset-bottom))]`}
              >
                <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 sm:flex-initial">
                  <label
                    htmlFor="drawer-item-status-select"
                    className="sr-only sm:not-sr-only text-[11px] sm:text-xs font-medium text-slate-600 dark:text-slate-400 shrink-0"
                  >
                    Trạng thái Ngày {activeItem.day}:
                  </label>
                  <select
                    id="drawer-item-status-select"
                    data-testid="drawer-status-select"
                    value={activeItem.status}
                    onChange={(e) =>
                      void handleStatusChange(activeItem, e.target.value as CalendarItemStatus)
                    }
                    className="px-2 sm:px-2.5 py-1 min-h-[34px] sm:min-h-[32px] text-xs font-semibold bg-slate-50 dark:bg-[#1C222D] border border-slate-300 dark:border-[#394457] rounded-lg text-slate-900 dark:text-slate-100 min-w-0 max-w-full"
                  >
                    <option value="idea">{CALENDAR_STATUS_LABELS.idea}</option>
                    <option value="in_progress">{CALENDAR_STATUS_LABELS.in_progress}</option>
                    <option value="ready">{CALENDAR_STATUS_LABELS.ready}</option>
                    <option value="published">{CALENDAR_STATUS_LABELS.published}</option>
                  </select>

                  {activeItem.status === 'published' && (
                    <input
                      type="url"
                      aria-label="Liên kết bài đã đăng"
                      placeholder="Dán URL bài đã đăng (https://...)"
                      value={activeItem.publishedUrl || ''}
                      onChange={(e) => void handlePublishedUrlChange(activeItem, e.target.value)}
                      className="px-2.5 py-1 min-h-[34px] sm:min-h-[32px] text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg w-full sm:w-52 min-w-0"
                    />
                  )}
                </div>

                <button
                  type="button"
                  data-testid="drawer-save-winning-btn"
                  onClick={() => void handleQuickSaveToWinning(activeItem)}
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-1 min-h-[34px] sm:min-h-[32px] text-xs font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 border border-emerald-200 dark:border-emerald-500/35 rounded-lg whitespace-nowrap shrink-0"
                >
                  <BookMarked className="w-3.5 h-3.5 shrink-0" />
                  <span>+ Thư viện thắng</span>
                </button>
              </div>
            </aside>
          </div>
        </div>
      )}

      {contextModalData && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={contextModalData.title}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl max-w-4xl w-full max-h-[85vh] flex flex-col shadow-xl">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-[#2A3240]">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{contextModalData.title}</h3>
              <button
                type="button"
                onClick={() => setContextModalData(null)}
                className="p-1.5 text-slate-500 dark:text-[#8B98AB] hover:text-slate-900 dark:hover:text-slate-100 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto flex-1">
              <pre className="p-4 bg-slate-900 dark:bg-[#090C11] border border-slate-800 dark:border-[#2A3240] text-slate-100 text-xs rounded-lg overflow-x-auto whitespace-pre-wrap font-mono">
                {contextModalData.contextXml}
              </pre>
            </div>
          </div>
        </div>
      )}

      {rawConverterTarget && onCommitRawScreenplaySync && channel && (
        <RawScreenplayConverterModal
          isOpen={Boolean(rawConverterTarget)}
          onClose={() => setRawConverterTarget(null)}
          item={rawConverterTarget.item}
          channelId={channel.id}
          ownerId={ownerId || channel.ownerId || 'local'}
          platformId={channel.platformId || 'default'}
          defaultGenreId={rawConverterTarget.genreId}
          defaultFormatId={rawConverterTarget.formatId}
          nextScriptVersion={rawConverterTarget.nextVersion}
          basedOn={rawConverterTarget.basedOn}
          channelCharacters={channelCharacters}
          channelLocations={channelLocations}
          onCommitSync={async (plan, parsed) => {
            await onCommitRawScreenplaySync(plan, parsed);
            setSelectedVersionMap((prev) => {
              const next = { ...prev };
              delete next[rawConverterTarget.stepKey];
              return next;
            });
          }}
        />
      )}

      {offlineWave1Target && channel && (
        <OfflineWave1Modal
          isOpen={Boolean(offlineWave1Target)}
          onClose={() => setOfflineWave1Target(null)}
          mode={offlineWave1Target.mode}
          singleAgentId={offlineWave1Target.singleAgentId}
          item={offlineWave1Target.item}
          ownerId={ownerId || channel.ownerId || 'local'}
          channelId={channel.id}
          platformId={channel.platformId || 'default'}
          scriptOutput={offlineWave1Target.scriptOutput}
          existingOutputs={outputs}
          channelCharacters={channelCharacters}
          channelLocations={channelLocations}
          styleLock={styleLock}
          onSaveSingleOutput={
            onSaveOfflineSingleOutput
              ? async (out) => {
                  await onSaveOfflineSingleOutput(out);
                  if (offlineWave1Target.stepKey) {
                    setSelectedVersionMap((prev) => {
                      const next = { ...prev };
                      delete next[offlineWave1Target.stepKey!];
                      return next;
                    });
                  }
                }
              : undefined
          }
          onSaveProductionChain={
            onSaveOfflineProductionChain
              ? async (chain) => {
                  await onSaveOfflineProductionChain(chain);
                  setSelectedVersionMap({});
                }
              : undefined
          }
        />
      )}

      {offlineWave2Target && channel && (
        <OfflineWave2Modal
          isOpen={Boolean(offlineWave2Target)}
          onClose={() => setOfflineWave2Target(null)}
          agentId={offlineWave2Target.agentId}
          item={offlineWave2Target.item}
          ownerId={ownerId || channel.ownerId || 'local'}
          channel={channel}
          platformProfile={platformProfile}
          existingOutputs={outputs}
          onSaveSingleOutput={
            onSaveOfflineSingleOutput
              ? async (out) => {
                  await onSaveOfflineSingleOutput(out);
                  if (offlineWave2Target.stepKey) {
                    setSelectedVersionMap((prev) => {
                      const next = { ...prev };
                      delete next[offlineWave2Target.stepKey!];
                      return next;
                    });
                  }
                }
              : undefined
          }
          onNavigateToStep={(stepId) => {
            if (stepId === 'script' && !drawerStepAccess.isStepDisabled('script')) {
              setActiveProductionStep('script');
            }
          }}
        />
      )}
    </div>
  );
}

export interface WinningLibraryViewProps {
  channel?: Channel;
  winning: WinningItem[];
  items: CalendarItem[];
  onSaveWinningItem: (win: WinningItem) => Promise<void>;
  onDeleteWinningItem: (winId: string) => Promise<void>;
}

export function WinningLibraryView({
  channel,
  winning,
  items,
  onSaveWinningItem,
  onDeleteWinningItem
}: WinningLibraryViewProps) {
  const [hook, setHook] = useState('');
  const [summary, setSummary] = useState('');
  const [whyItWorked, setWhyItWorked] = useState('');
  const [metricsNote, setMetricsNote] = useState('');
  const [sourceItemId, setSourceItemId] = useState('');
  const {
    inputValue: searchQuery,
    debouncedQuery: debouncedSearchQuery,
    setInputValue: setSearchQuery,
    handleSearchKeyDown: handleWinSearchKeyDown
  } = useDebouncedSearch('');

  const channelItems = useMemo(
    () => (channel ? items.filter((i) => i.channelId === channel.id) : []),
    [items, channel]
  );
  const calendarFallbackOptions = useMemo(
    () => buildCalendarItemSearchOptions(channelItems, channel?.id),
    [channelItems, channel?.id]
  );

  if (!channel) {
    return (
      <div className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-8 text-center">
        <p className="text-sm text-slate-600 dark:text-slate-400">Vui lòng chọn một kênh trước khi mở Thư viện thắng.</p>
      </div>
    );
  }

  const channelWins = winning
    .filter((w) => w.channelId === channel.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const filteredWins = channelWins.filter((w) => {
    if (!debouncedSearchQuery.trim()) return true;
    const q = debouncedSearchQuery.trim().toLowerCase();
    return (
      w.hook.toLowerCase().includes(q) ||
      w.summary.toLowerCase().includes(q) ||
      w.whyItWorked.toLowerCase().includes(q)
    );
  });

  const handleCreateWin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hook.trim() || !summary.trim()) return;
    const newWin: WinningItem = {
      id: `win_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId: channel.ownerId,
      channelId: channel.id,
      hook: hook.trim(),
      summary: summary.trim(),
      whyItWorked: whyItWorked.trim() || 'Cấu trúc giữ chân tốt, chạm đúng nỗi đau khán giả.',
      metricsNote: metricsNote.trim() || 'Vượt trung bình kênh',
      sourceItemId: sourceItemId || null,
      createdAt: new Date().toISOString()
    };
    await onSaveWinningItem(newWin);
    setHook('');
    setSummary('');
    setWhyItWorked('');
    setMetricsNote('');
    setSourceItemId('');
  };

  return (
    <div className="space-y-6" data-testid="winning-library-view">
      <section className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Thư viện Nội dung Thắng (Winning Library): {channel.name}
          </h2>
          <p className="text-xs text-slate-500 dark:text-[#8B98AB] mt-0.5">
            Lưu trữ các câu mở đầu (Hook), cấu trúc kịch bản và lý do thành công thực tế. Dữ liệu này được tự động đưa vào ngữ cảnh của Script Agent và Adapter Agent.
          </p>
        </div>
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
          Tổng số mẫu thắng: {channelWins.length}
        </span>
      </section>

      {/* Biểu mẫu lưu bài thắng mới */}
      <form
        onSubmit={handleCreateWin}
        className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-5 space-y-4"
      >
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Thêm Nội dung Thắng Mới vào Thư viện</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label htmlFor="win-hook-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Câu mở đầu (Hook) đã chứng minh hiệu quả *
            </label>
            <input
              id="win-hook-input"
              type="text"
              required
              placeholder="Ví dụ: 3 sai lầm khiến 90% người mới mất 2 giờ mỗi ngày..."
              value={hook}
              onChange={(e) => setHook(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
            />
          </div>
          <div>
            <label htmlFor="win-source-select" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Liên kết với Mục lịch gốc (Tùy chọn)
            </label>
            <AsyncAutocomplete
              id="win-source-select"
              ariaLabel="Liên kết với Mục lịch gốc"
              entity="calendar_items"
              channelId={channel.id}
              value={sourceItemId}
              emptyOptionLabel="-- Nhập độc lập / Không chọn --"
              searchPlaceholder="Tìm mục lịch theo ngày, chủ đề, trụ cột..."
              fallbackOptions={calendarFallbackOptions}
              dataVersion={channelItems.length}
              onChange={(id) => {
                setSourceItemId(id);
                const found = channelItems.find((i) => i.id === id);
                if (found && !hook.trim()) {
                  setHook(found.topic);
                }
              }}
            />
          </div>
          <div>
            <label htmlFor="win-summary-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Tóm tắt cấu trúc kịch bản & thông điệp cốt lõi *
            </label>
            <textarea
              id="win-summary-input"
              rows={2}
              required
              placeholder="Mô tả nhịp triển khai từ mở đầu, dẫn chứng đến CTA..."
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
            />
          </div>
          <div className="space-y-3">
            <div>
              <label htmlFor="win-why-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Vì sao nội dung này thắng (Why it worked)
              </label>
              <input
                id="win-why-input"
                type="text"
                placeholder="Ví dụ: Ví dụ trực quan ngay 3 giây đầu, giải pháp làm theo được ngay..."
                value={whyItWorked}
                onChange={(e) => setWhyItWorked(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="win-metrics-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Ghi chú số liệu thực tế đạt được
              </label>
              <input
                id="win-metrics-input"
                type="text"
                placeholder="Ví dụ: Tỷ lệ giữ chân 65%, 420 lượt lưu, 85 bình luận hỏi thêm..."
                value={metricsNote}
                onChange={(e) => setMetricsNote(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>
          </div>
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Lưu vào Thư viện thắng</span>
          </button>
        </div>
      </form>

      {/* Danh sách các bài thắng */}
      <section className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Danh sách Mẫu Nội dung Thắng ({filteredWins.length})
          </h3>
          <input
            type="search"
            aria-label="Tìm trong thư viện thắng"
            placeholder="Tìm theo hook, tóm tắt, lý do..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => handleWinSearchKeyDown(e)}
            className="px-3 py-1.5 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg w-full sm:w-64"
          />
        </div>

        {filteredWins.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-[#8B98AB] py-4 text-center">
            Chưa có nội dung thắng nào trong thư viện. Hãy lưu từ Lịch nội dung hoặc thêm bằng biểu mẫu phía trên.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredWins.map((win) => (
              <article
                key={win.id}
                className="p-4 bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-lg space-y-2 flex flex-col justify-between"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">"{win.hook}"</h4>
                    <button
                      type="button"
                      aria-label={`Xóa mẫu thắng ${win.hook}`}
                      onClick={() => void onDeleteWinningItem(win.id)}
                      className="p-1 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-300 rounded shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">{win.summary}</p>
                  <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1 pt-1 border-t border-slate-200/80 dark:border-[#2A3240]/80">
                    <div>
                      <strong className="text-slate-800 dark:text-slate-200">Lý do hiệu quả:</strong> {win.whyItWorked}
                    </div>
                    <div>
                      <strong className="text-slate-800 dark:text-slate-200">Số liệu ghi nhận:</strong> {win.metricsNote}
                    </div>
                  </div>
                </div>
                <div className="text-[11px] text-slate-400 dark:text-slate-500 pt-2 tabular-nums">
                  Lưu ngày {formatDateVN(win.createdAt)}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export interface AnalyticsViewProps {
  channel?: Channel;
  platformProfile?: PlatformProfile;
  items?: CalendarItem[];
  metrics: MetricEntry[];
  outputs: AgentOutput[];
  winning: WinningItem[];
  runningAgents: Record<string, boolean>;
  agentErrors: Record<string, { message: string; retryable: boolean } | null>;
  onSaveMetricEntry: (entry: MetricEntry) => Promise<void>;
  onDeleteMetricEntry: (metricId: string) => Promise<void>;
  onRunAnalyticsAgent: (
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
  onSaveWinningItem: (win: WinningItem) => Promise<void>;
}

export function AnalyticsView({
  channel,
  platformProfile,
  items = [],
  metrics,
  outputs,
  winning,
  runningAgents,
  agentErrors,
  onSaveMetricEntry,
  onDeleteMetricEntry,
  onRunAnalyticsAgent,
  onCancelAgent,
  onApproveOutput,
  onOpenImportJson,
  onSaveWinningItem
}: AnalyticsViewProps) {
  const { resolvedTheme } = useTheme();
  const chartColors = getRechartsThemeTokens(resolvedTheme);
  const [dateStr, setDateStr] = useState(() => getTodayDateIdVN());
  const [periodStr, setPeriodStr] = useState('7 ngày gần nhất');
  const [metricValues, setMetricValues] = useState<Record<string, string>>({});
  const [metricNotes, setMetricNotes] = useState('');
  const [agentNotes, setAgentNotes] = useState('');
  const [selectedVer, setSelectedVer] = useState<number | null>(null);
  const [showRawJson, setShowRawJson] = useState(false);
  const [copiedJsonId, setCopiedJsonId] = useState<string | null>(null);
  const [copiedAiPromptId, setCopiedAiPromptId] = useState<string | null>(null);
  const [aiCopyError, setAiCopyError] = useState<string | null>(null);
  const copiedAiPromptTimerRef = useRef<number | null>(null);
  const aiCopyErrorTimerRef = useRef<number | null>(null);
  const [contextModalData, setContextModalData] = useState<{
    title: string;
    contextXml: string;
  } | null>(null);
  const analyticsRunningBaseVerRef = useRef<number | null>(null);
  const analyticsPrevLatestVerRef = useRef<number>(0);

  useEffect(() => {
    setAgentNotes('');
    setSelectedVer(null);
    analyticsPrevLatestVerRef.current = 0;
  }, [channel?.id]);

  useEffect(() => {
    return () => {
      if (copiedAiPromptTimerRef.current) window.clearTimeout(copiedAiPromptTimerRef.current);
      if (aiCopyErrorTimerRef.current) window.clearTimeout(aiCopyErrorTimerRef.current);
    };
  }, []);

  const handleCopyAnalyticsAiPrompt = async (output: AgentOutput) => {
    const promptText = buildAgentOutputAiEditPrompt({
      agentId: 'analytics',
      currentResult: output.result,
      channelContext: buildChannelContextForAiEdit(channel, platformProfile)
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

  if (!channel || !platformProfile) {
    return (
      <div className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-8 text-center">
        <p className="text-sm text-slate-600 dark:text-slate-400">Vui lòng chọn một kênh trước khi mở Analytics.</p>
      </div>
    );
  }

  const channelMetrics = metrics
    .filter((m) => m.channelId === channel.id)
    .sort((a, b) => b.date.localeCompare(a.date));

  const goalFulfillmentSummary = buildGoalFulfillmentChartData({
    metricEntries: channelMetrics,
    keyMetrics: platformProfile.keyMetrics,
    windowDays: 30
  });

  const postStatusSummary = useMemo(
    () =>
      buildPostStatusChartData({
        channelId: channel.id,
        items,
        outputs,
        defaultFormatId: platformProfile.formats[0]?.id || 'short_video',
        availableFormatIds: platformProfile.formats.map((f) => f.id)
      }),
    [channel.id, items, outputs, platformProfile.formats]
  );

  const analyticsVersions = outputs
    .filter((o) => o.channelId === channel.id && o.agentId === 'analytics' && (o.itemId ?? null) === null)
    .sort((a, b) => b.version - a.version);

  const curAnalyticsVer = analyticsVersions[0]?.version ?? 0;
  const prevAnalyticsVer = analyticsPrevLatestVerRef.current;
  if (curAnalyticsVer > prevAnalyticsVer) {
    analyticsPrevLatestVerRef.current = curAnalyticsVer;
  }
  const effectiveAnalyticsVer =
    curAnalyticsVer > prevAnalyticsVer && prevAnalyticsVer > 0 ? curAnalyticsVer : selectedVer;
  const rawAnalyticsRunning = Boolean(runningAgents['analytics']);
  if (!rawAnalyticsRunning) {
    analyticsRunningBaseVerRef.current = null;
  } else if (analyticsRunningBaseVerRef.current === null) {
    analyticsRunningBaseVerRef.current = curAnalyticsVer;
  }
  const isRunning =
    rawAnalyticsRunning && curAnalyticsVer <= (analyticsRunningBaseVerRef.current ?? curAnalyticsVer);

  const displayedOutput =
    analyticsVersions.find((v) => v.version === effectiveAnalyticsVer) || analyticsVersions[0];
  const errObj = agentErrors['analytics'];

  const handleSaveSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedValues: Record<string, string | number> = {};
    for (const km of platformProfile.keyMetrics) {
      const raw = (metricValues[km.id] || '').trim();
      if (raw !== '') {
        const asNum = Number(raw);
        cleanedValues[km.id] = !Number.isNaN(asNum) && raw !== '' ? asNum : raw;
      } else {
        cleanedValues[km.id] = 'Chưa nhập';
      }
    }
    const entry: MetricEntry = {
      id: `met_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId: channel.ownerId,
      channelId: channel.id,
      date: dateStr,
      period: periodStr.trim() || 'Tuần hiện tại',
      values: cleanedValues,
      notes: metricNotes.trim(),
      createdAt: new Date().toISOString()
    };
    await onSaveMetricEntry(entry);
    setMetricValues({});
    setMetricNotes('');
  };

  return (
    <div className="space-y-6" data-testid="analytics-view">
      <section className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Chẩn đoán Số liệu & Đánh giá Mở rộng (Analytics): {channel.name}
          </h2>
          <p className="text-xs text-slate-500 dark:text-[#8B98AB] mt-0.5">
            Dán số liệu thực tế theo bộ chỉ số <code>keyMetrics</code> của <strong>{platformProfile.name}</strong> để 8. Analytics Agent chẩn đoán điểm nghẽn và đối chiếu điều kiện mở rộng (Scale Conditions).
          </p>
        </div>
      </section>

      {/* Biểu mẫu nhập số liệu theo keyMetrics của nền tảng */}
      <form
        onSubmit={handleSaveSnapshot}
        className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-5 space-y-4"
      >
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Ghi nhận Bản chụp Số liệu Kỳ mới ({platformProfile.name})
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label htmlFor="metric-date" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Ngày ghi nhận
            </label>
            <input
              id="metric-date"
              type="date"
              value={dateStr}
              onChange={(e) => setDateStr(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="metric-period" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Kỳ đo lường
            </label>
            <input
              id="metric-period"
              type="text"
              placeholder="Ví dụ: Tuần 1 tháng 11 / 7 ngày qua"
              value={periodStr}
              onChange={(e) => setPeriodStr(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
            />
          </div>
          {platformProfile.keyMetrics.map((km) => (
            <div key={km.id}>
              <label
                htmlFor={`metric-field-${km.id}`}
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                {km.label} (<code>{km.id}</code>)
              </label>
              <input
                id={`metric-field-${km.id}`}
                type="text"
                placeholder={km.hint || 'Nhập số liệu thực tế...'}
                value={metricValues[km.id] || ''}
                onChange={(e) =>
                  setMetricValues((prev) => ({ ...prev, [km.id]: e.target.value }))
                }
                className="w-full px-3 py-2 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg tabular-nums"
              />
            </div>
          ))}
        </div>

        <div>
          <label htmlFor="metric-notes" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
            Ghi chú bối cảnh kỳ này (Bài đăng nổi bật, thay đổi tần suất, phản hồi khán giả...)
          </label>
          <input
            id="metric-notes"
            type="text"
            placeholder="Ví dụ: Đã đăng 5 bài ngắn, bài về công cụ tự động hóa có tỷ lệ giữ chân cao nhất..."
            value={metricNotes}
            onChange={(e) => setMetricNotes(e.target.value)}
            className="w-full px-3 py-2 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Lưu bản chụp số liệu</span>
          </button>
        </div>
      </form>

      {/* Biểu đồ Recharts: Số lượng bài đăng theo từng trạng thái (Đã duyệt, Đang chờ, Nháp) */}
      <section
        data-testid="post-status-chart-section"
        className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-emerald-700 dark:text-emerald-300" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Biểu đồ Số lượng Bài đăng theo Trạng thái (Đã duyệt · Đang chờ · Nháp)
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-[#8B98AB] mt-0.5">
              Trực quan hóa phân bổ tiến độ bài đăng của kênh <strong>{channel.name}</strong> theo 3 nhóm trạng thái: <strong>Đã duyệt</strong> (Sẵn sàng / Đã đăng), <strong>Đang chờ</strong> (Đang sản xuất / Chờ duyệt) và <strong>Nháp</strong> (Ý tưởng / Bản nháp).
            </p>
          </div>
          <span
            data-testid="post-status-total-badge"
            className="px-2.5 py-1 text-xs font-medium bg-slate-100 dark:bg-[#1F2631] text-slate-700 dark:text-slate-300 rounded-md tabular-nums"
          >
            Tổng số: {postStatusSummary.totalCount} bài đăng
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3 bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-lg">
            <div className="text-[11px] text-slate-500 dark:text-[#8B98AB]">Tổng số bài đăng</div>
            <div
              data-testid="post-status-count-total"
              className="text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5"
            >
              {postStatusSummary.totalCount}
            </div>
          </div>
          <div className="p-3 bg-emerald-50/60 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/35 rounded-lg">
            <div className="text-[11px] text-emerald-800 dark:text-emerald-300">Đã duyệt</div>
            <div
              data-testid="post-status-count-approved"
              className="text-base font-bold text-emerald-900 dark:text-emerald-200 tabular-nums mt-0.5"
            >
              {postStatusSummary.approvedCount}{' '}
              <span className="text-xs font-normal text-emerald-700 dark:text-emerald-300">
                ({postStatusSummary.buckets[0]?.pct ?? 0}%)
              </span>
            </div>
          </div>
          <div className="p-3 bg-amber-50/60 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/35 rounded-lg">
            <div className="text-[11px] text-amber-800 dark:text-amber-300">Đang chờ</div>
            <div
              data-testid="post-status-count-pending"
              className="text-base font-bold text-amber-900 dark:text-amber-200 tabular-nums mt-0.5"
            >
              {postStatusSummary.pendingCount}{' '}
              <span className="text-xs font-normal text-amber-700 dark:text-amber-300">
                ({postStatusSummary.buckets[1]?.pct ?? 0}%)
              </span>
            </div>
          </div>
          <div className="p-3 bg-slate-100/80 dark:bg-[#1F2631]/80 border border-slate-300 dark:border-[#394457] rounded-lg">
            <div className="text-[11px] text-slate-700 dark:text-slate-300">Nháp</div>
            <div
              data-testid="post-status-count-draft"
              className="text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5"
            >
              {postStatusSummary.draftCount}{' '}
              <span className="text-xs font-normal text-slate-600 dark:text-slate-400">
                ({postStatusSummary.buckets[2]?.pct ?? 0}%)
              </span>
            </div>
          </div>
        </div>

        <div className="w-full h-64 pt-2" data-testid="post-status-recharts-container">
          <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={200}>
            <BarChart
              data={postStatusSummary.buckets}
              margin={{ top: 10, right: 16, left: 0, bottom: 5 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke={chartColors.gridStroke} vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 12, fill: chartColors.tickStrongFill, fontWeight: 600 }}
                stroke={chartColors.axisStroke}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fontSize: 11, fill: chartColors.tickFill }}
                stroke={chartColors.axisStroke}
              />
              <Tooltip
                formatter={(value: unknown, _name: unknown, item: any) => {
                  const countVal = Number(value) || 0;
                  const pctVal = item?.payload?.pct ?? 0;
                  return [`${countVal} bài đăng (${pctVal}%)`, 'Số lượng'];
                }}
                labelFormatter={(label: unknown, payload: readonly any[]) => {
                  const bucket = payload?.[0]?.payload;
                  if (!bucket) return String(label || '');
                  return `${bucket.label} — ${bucket.descriptionVi}`;
                }}
                contentStyle={{
                  fontSize: '12px',
                  borderRadius: '8px',
                  backgroundColor: chartColors.tooltipBg,
                  borderColor: chartColors.tooltipBorder,
                  color: chartColors.tooltipText
                }}
                labelStyle={{ color: chartColors.tooltipLabel }}
              />
              <Legend wrapperStyle={{ fontSize: '12px', color: chartColors.legendText }} />
              <Bar
                dataKey="count"
                name="Số lượng bài đăng"
                radius={[6, 6, 0, 0]}
                maxBarSize={64}
              >
                {postStatusSummary.buckets.map((entry) => (
                  <Cell key={entry.statusKey} fill={entry.fill} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Biểu đồ Recharts: Mức độ hoàn thành mục tiêu nội dung trong 30 ngày qua */}
      <section
        data-testid="goal-fulfillment-chart-section"
        className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-blue-700 dark:text-blue-300" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Biểu đồ Hoàn thành Mục tiêu Nội dung 30 Ngày ({platformProfile.name})
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-[#8B98AB] mt-0.5">
              Tổng hợp mức độ hoàn thành 3 nhóm mục tiêu nội dung (<strong>Tiếp cận</strong>,{' '}
              <strong>Giữ chân</strong>, <strong>Chuyển đổi</strong>) từ các bản chụp{' '}
              <code>metricEntries</code> trong khung 30 ngày gần nhất (
              <span className="font-mono tabular-nums">
                {goalFulfillmentSummary.windowStartDate} → {goalFulfillmentSummary.windowEndDate}
              </span>
              ).
            </p>
          </div>
          <span className="px-2.5 py-1 text-xs font-medium bg-slate-100 dark:bg-[#1F2631] text-slate-700 dark:text-slate-300 rounded-md tabular-nums">
            {goalFulfillmentSummary.entriesCountInWindow} kỳ trong 30 ngày
          </span>
        </div>

        {goalFulfillmentSummary.points.length === 0 ? (
          <div className="p-6 text-center bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-lg">
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Chưa có dữ liệu <code>metricEntries</code> trong 30 ngày gần nhất để vẽ biểu đồ hoàn thành mục tiêu. Hãy lưu ít nhất 1 bản chụp số liệu ở biểu mẫu phía trên.
            </p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-lg">
                <div className="text-[11px] text-slate-500 dark:text-[#8B98AB]">Tổng hoàn thành TB</div>
                <div
                  data-testid="goal-chart-avg-fulfillment"
                  className="text-base font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5"
                >
                  {goalFulfillmentSummary.avgFulfillmentPct}%
                </div>
              </div>
              <div className="p-3 bg-blue-50/60 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/35 rounded-lg">
                <div className="text-[11px] text-blue-800 dark:text-blue-300">Mục tiêu Tiếp cận TB</div>
                <div
                  data-testid="goal-chart-avg-reach"
                  className="text-base font-bold text-blue-900 dark:text-blue-200 tabular-nums mt-0.5"
                >
                  {goalFulfillmentSummary.avgReachPct}%
                </div>
              </div>
              <div className="p-3 bg-emerald-50/60 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/35 rounded-lg">
                <div className="text-[11px] text-emerald-800 dark:text-emerald-300">Mục tiêu Giữ chân TB</div>
                <div
                  data-testid="goal-chart-avg-retention"
                  className="text-base font-bold text-emerald-900 dark:text-emerald-200 tabular-nums mt-0.5"
                >
                  {goalFulfillmentSummary.avgRetentionPct}%
                </div>
              </div>
              <div className="p-3 bg-amber-50/60 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/35 rounded-lg">
                <div className="text-[11px] text-amber-800 dark:text-amber-300">Mục tiêu Chuyển đổi TB</div>
                <div
                  data-testid="goal-chart-avg-conversion"
                  className="text-base font-bold text-amber-900 dark:text-amber-200 tabular-nums mt-0.5"
                >
                  {goalFulfillmentSummary.avgConversionPct}%
                </div>
              </div>
            </div>

            <div className="w-full h-72 pt-2" data-testid="goal-fulfillment-recharts-container">
              <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={200}>
                <ComposedChart
                  data={goalFulfillmentSummary.points}
                  margin={{ top: 10, right: 16, left: 0, bottom: 5 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={chartColors.gridStroke} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: chartColors.tickFill }}
                    stroke={chartColors.axisStroke}
                  />
                  <YAxis
                    domain={[0, 100]}
                    unit="%"
                    tick={{ fontSize: 11, fill: chartColors.tickFill }}
                    stroke={chartColors.axisStroke}
                  />
                  <Tooltip
                    formatter={(value: unknown, name: unknown) => [
                      `${Number(value) || 0}%`,
                      String(name || '')
                    ]}
                    labelFormatter={(label: unknown, payload: readonly any[]) => {
                      const pt = payload?.[0]?.payload;
                      if (!pt) return String(label || '');
                      return `Ngày ${pt.date} (${pt.period})`;
                    }}
                    contentStyle={{
                      fontSize: '12px',
                      borderRadius: '8px',
                      backgroundColor: chartColors.tooltipBg,
                      borderColor: chartColors.tooltipBorder,
                      color: chartColors.tooltipText
                    }}
                    labelStyle={{ color: chartColors.tooltipLabel }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px', color: chartColors.legendText }} />
                  <Bar
                    dataKey="reachPct"
                    name="Tiếp cận (%)"
                    fill="#3b82f6"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={28}
                  />
                  <Bar
                    dataKey="retentionPct"
                    name="Giữ chân (%)"
                    fill="#10b981"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={28}
                  />
                  <Bar
                    dataKey="conversionPct"
                    name="Chuyển đổi (%)"
                    fill="#f59e0b"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={28}
                  />
                  <Line
                    type="monotone"
                    dataKey="fulfillmentPct"
                    name="Tổng hoàn thành (%)"
                    stroke={chartColors.lineStroke}
                    strokeWidth={2.5}
                    dot={{ r: 4, fill: chartColors.lineStroke }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </>
        )}
      </section>

      {/* Bảng lịch sử số liệu */}
      <section className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Lịch sử Số liệu Đã Dán ({channelMetrics.length} kỳ)
        </h3>
        {channelMetrics.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-[#8B98AB]">
            Chưa có bản chụp số liệu nào. Hãy nhập số liệu kỳ đầu tiên ở biểu mẫu trên trước khi chạy Analytics Agent.
          </p>
        ) : (
          <div className="space-y-1.5">
            <div className="md:hidden flex items-center justify-between text-[11px] text-slate-500 dark:text-[#8B98AB]">
              <span>↔ Vuốt ngang để xem chi tiết chỉ số &amp; ghi chú</span>
              <span className="font-mono text-slate-400 dark:text-slate-500">Đã ghim cột Ngày</span>
            </div>
            <div className="overflow-x-auto border border-slate-200 dark:border-[#2A3240] rounded-xl">
              <table className="w-full min-w-[660px] text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-[#1C222D] border-b border-slate-200 dark:border-[#2A3240] text-slate-600 dark:text-slate-400">
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap sticky-col-th">Ngày</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Kỳ đo</th>
                    <th className="py-2.5 px-3 font-semibold min-w-[220px]">Các chỉ số ({platformProfile.name})</th>
                    <th className="py-2.5 px-3 font-semibold min-w-[160px]">Ghi chú</th>
                    <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Xóa</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#212836]">
                  {channelMetrics.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50/70 dark:hover:bg-[#1F2631]/70 transition-colors">
                      <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap align-top sticky-col-td">{m.date}</td>
                      <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap align-top">
                        {m.period}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300 min-w-[220px] align-top">
                        <div className="flex flex-wrap gap-x-3 gap-y-1">
                          {Object.entries(m.values).map(([k, v]) => (
                            <span key={k} className="tabular-nums whitespace-nowrap">
                              <strong className="text-slate-900 dark:text-slate-100">{k}:</strong> {String(v)}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400 min-w-[160px] align-top">{m.notes || '—'}</td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap align-top">
                        <button
                          type="button"
                          aria-label={`Xóa bản chụp số liệu ${m.date}`}
                          onClick={() => void onDeleteMetricEntry(m.id)}
                          className="min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:p-1 inline-flex items-center justify-center text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-300 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Khối chạy 8. Analytics Agent */}
      <section
        data-testid="analytics-agent-card"
        className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 dark:border-[#212836] pb-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {DEFAULT_AGENTS_CONFIG.analytics.name}
            </h3>
            <p className="text-xs text-slate-500 dark:text-[#8B98AB] mt-0.5">
              {DEFAULT_AGENTS_CONFIG.analytics.shortDescription}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const trimmed = agentNotes.trim();
                const built = buildAgentContextXml({
                  agentId: 'analytics',
                  channel,
                  platformProfile,
                  approvedOutputs: outputs.filter(
                    (o) => o.channelId === channel.id && o.status === 'approved'
                  ),
                  metricEntries: channelMetrics,
                  winningItems: winning.filter((w) => w.channelId === channel.id),
                  notes: trimmed,
                  previousOutput: trimmed ? displayedOutput || null : null
                });
                setContextModalData({
                  title: 'Ngữ cảnh sẽ gửi cho 8. Analytics Agent',
                  contextXml:
                    !trimmed && displayedOutput?.contextSent
                      ? displayedOutput.contextSent
                      : built.contextXml
                });
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] rounded-lg whitespace-nowrap shrink-0"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Xem ngữ cảnh</span>
            </button>
            {onOpenImportJson && (
              <button
                type="button"
                data-testid="import-json-button-analytics"
                disabled={isRunning}
                onClick={() =>
                  onOpenImportJson({
                    agentId: 'analytics',
                    itemId: null,
                    existingOutput: displayedOutput || null
                  })
                }
                aria-label="Import JSON cho 8. Analytics Agent"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 border border-indigo-200 dark:border-indigo-500/35 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 transition-colors"
              >
                <FileJson className="w-3.5 h-3.5" />
                <span>Import JSON</span>
              </button>
            )}
            {isRunning && onCancelAgent && (
              <button
                type="button"
                data-testid="cancel-agent-analytics"
                onClick={() => onCancelAgent('analytics', null)}
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 hover:bg-red-100 dark:hover:bg-red-500/25 border border-red-200 dark:border-red-500/35 rounded-lg whitespace-nowrap shrink-0"
              >
                <X className="w-3.5 h-3.5" />
                <span>Hủy</span>
              </button>
            )}
            <button
              type="button"
              disabled={isRunning}
              onClick={() =>
                void onRunAnalyticsAgent(
                  agentNotes.trim(),
                  agentNotes.trim() && displayedOutput
                    ? { baseVersion: displayedOutput.version }
                    : undefined
                )
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg shadow-2xs transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35"
            >
              {isRunning ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              <span>
                {isRunning
                  ? 'Đang phân tích...'
                  : analyticsVersions.length > 0 && agentNotes.trim()
                  ? `Chạy lại kèm ghi chú (v${curAnalyticsVer + 1})`
                  : 'Chạy Analytics Agent'}
              </span>
            </button>
          </div>
        </div>

        <AgentOutputUsageGuide
          agentId="analytics"
          hasOutput={Boolean(displayedOutput)}
          isApproved={displayedOutput?.status === 'approved'}
          onEnsureVisualView={() => setShowRawJson(false)}
        />

        {(() => {
          const analyticsSyncState = computeAgentUpstreamSyncState({
            output: displayedOutput,
            channel,
            channelOutputs: outputs.filter((o) => o.channelId === channel.id),
            itemId: null,
            metricEntries: channelMetrics
          });
          if (!analyticsSyncState.needsSync) return null;
          return (
            <div
              data-testid="analytics-sync-banner"
              className="rounded-xl border border-amber-200/90 dark:border-amber-500/35 bg-amber-50/85 dark:bg-amber-950/25 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
            >
              <div className="flex items-start gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="font-semibold text-amber-950 dark:text-amber-200">
                    {analyticsSyncState.headlineVi}
                  </div>
                  <p className="text-[11px] text-amber-900/90 dark:text-amber-300/85 mt-0.5 leading-relaxed">
                    {analyticsSyncState.detailVi}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isRunning}
                onClick={() => setAgentNotes(analyticsSyncState.suggestedSyncNoteVi)}
                className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-xs font-medium text-white transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Điền ghi chú đồng bộ</span>
              </button>
            </div>
          );
        })()}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="analytics-run-notes" className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Câu hỏi hoặc ghi chú điều chỉnh cho Analytics Agent{displayedOutput ? ` (dựa trên v${displayedOutput.version})` : ''}:
            </label>
            {agentNotes.trim() && (
              <button
                type="button"
                disabled={isRunning}
                onClick={() => setAgentNotes('')}
                className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 underline"
              >
                Xóa ghi chú
              </button>
            )}
          </div>
          <textarea
            id="analytics-run-notes"
            rows={2}
            disabled={isRunning}
            placeholder="Ví dụ: Hãy đánh giá xem kênh đã đủ điều kiện tăng tần suất đăng lên 5 bài/tuần chưa... (Ctrl+Enter để chạy)"
            value={agentNotes}
            onChange={(e) => setAgentNotes(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !isRunning) {
                e.preventDefault();
                void onRunAnalyticsAgent(
                  agentNotes.trim(),
                  agentNotes.trim() && displayedOutput
                    ? { baseVersion: displayedOutput.version }
                    : undefined
                );
              }
            }}
            className="w-full px-3 py-2 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg resize-y leading-relaxed"
          />
        </div>

        {errObj && (
          <div className="p-3.5 bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/35 rounded-lg flex flex-wrap items-start justify-between gap-3 text-xs text-red-900 dark:text-red-200">
            <span className="whitespace-pre-line break-words leading-relaxed flex-1 min-w-0">{errObj.message}</span>
            <button
              type="button"
              onClick={() =>
                void onRunAnalyticsAgent(
                  agentNotes.trim(),
                  agentNotes.trim() && displayedOutput
                    ? { baseVersion: displayedOutput.version }
                    : undefined
                )
              }
              className="px-3 py-1 font-semibold text-white bg-red-600 rounded"
            >
              Thử lại
            </button>
          </div>
        )}

        {displayedOutput && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-lg">
              <div className="flex items-center gap-1.5 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">Phiên bản:</span>
                {analyticsVersions.map((ver) => (
                  <button
                    key={ver.id}
                    type="button"
                    onClick={() => setSelectedVer(ver.version)}
                    className={`px-2.5 py-1 rounded text-xs font-medium tabular-nums transition-colors ${
                      displayedOutput.version === ver.version
                        ? 'bg-blue-600 text-white shadow-2xs'
                        : 'bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1F2631]'
                    }`}
                  >
                    v{ver.version}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowRawJson((prev) => !prev)}
                  className="px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded"
                >
                  {showRawJson ? 'Ẩn JSON' : 'Xem JSON'}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await copyTextToClipboardSafe(
                      JSON.stringify(displayedOutput.result, null, 2)
                    );
                    if (ok) {
                      setCopiedJsonId(displayedOutput.id);
                      window.setTimeout(() => setCopiedJsonId(null), 1500);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] hover:bg-slate-100 dark:hover:bg-[#252E3D] rounded whitespace-nowrap"
                >
                  {copiedJsonId === displayedOutput.id ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{copiedJsonId === displayedOutput.id ? 'Đã sao chép' : 'Copy JSON'}</span>
                </button>
                <button
                  type="button"
                  data-testid="agent-copy-ai-edit-prompt-btn-analytics"
                  onClick={() => void handleCopyAnalyticsAiPrompt(displayedOutput)}
                  title="Sao chép Prompt hướng dẫn + JSON báo cáo Analytics để đưa sang AI ngoài chỉnh sửa rồi dán lại vào Import JSON"
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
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
                {displayedOutput.status !== 'approved' && (
                  <button
                    type="button"
                    onClick={() => void onApproveOutput(displayedOutput)}
                    className="px-3 py-1 text-xs font-semibold text-white bg-emerald-600 rounded"
                  >
                    Duyệt báo cáo Analytics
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

            {displayedOutput.notes && (
              <div
                data-testid="analytics-saved-note-badge"
                className="px-3 py-2 rounded-lg bg-indigo-50/60 dark:bg-indigo-950/25 border border-indigo-200/70 dark:border-indigo-500/30 text-[11px] text-indigo-950 dark:text-indigo-200 leading-relaxed"
              >
                <span className="font-semibold">Ghi chú đã gửi (v{displayedOutput.version}):</span>{' '}
                <span className="italic">"{displayedOutput.notes}"</span>
              </div>
            )}

            {showRawJson ? (
              <pre className="p-4 bg-slate-900 dark:bg-[#090C11] border border-slate-800 dark:border-[#2A3240] text-slate-100 text-xs rounded-lg overflow-x-auto max-h-96 font-mono">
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
      </section>

      {contextModalData && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={contextModalData.title}
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl shadow-xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-[#2A3240]">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {contextModalData.title}
              </h3>
              <button
                type="button"
                aria-label="Đóng"
                onClick={() => setContextModalData(null)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <pre className="p-4 text-[11px] font-mono text-slate-800 dark:text-slate-200 bg-slate-50 dark:bg-[#0E1117] overflow-auto flex-1 whitespace-pre-wrap break-words">
              {contextModalData.contextXml}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}

export interface ConvertAdapterViewProps {
  channel?: Channel;
  platformProfile?: PlatformProfile;
  platformProfiles: PlatformProfile[];
  channels: Channel[];
  items: CalendarItem[];
  outputs: AgentOutput[];
  winning: WinningItem[];
  runningAgents: Record<string, boolean>;
  agentErrors: Record<string, { message: string; retryable: boolean } | null>;
  onRunAdapterAgent: (params: {
    mode: 'REPURPOSE' | 'MIGRATE';
    targetPlatformId: string;
    sourceItemId?: string | null;
    notes: string;
    baseVersion?: number;
  }) => Promise<void>;
  onCancelAgent?: (agentId: AgentId, itemId?: string | null) => void;
  onApproveOutput: (output: AgentOutput) => Promise<void>;
  onOpenImportJson?: (target: {
    agentId: AgentId;
    itemId?: string | null;
    item?: CalendarItem | null;
    adapterMode?: 'REPURPOSE' | 'MIGRATE';
    existingOutput?: AgentOutput | null;
  }) => void;
  onCreateMigratedChannelFromAdapter: (params: {
    targetPlatform: PlatformProfile;
    adapterOutput: AgentOutput;
  }) => Promise<void>;
  onSaveCalendarItem: (item: CalendarItem) => Promise<void>;
}

export function ConvertAdapterView({
  channel,
  platformProfile,
  platformProfiles,
  channels,
  items,
  outputs,
  winning,
  runningAgents,
  agentErrors,
  onRunAdapterAgent,
  onCancelAgent,
  onApproveOutput,
  onOpenImportJson,
  onCreateMigratedChannelFromAdapter
}: ConvertAdapterViewProps) {
  const [adapterMode, setAdapterMode] = useState<'REPURPOSE' | 'MIGRATE'>('REPURPOSE');
  const [targetPlatformId, setTargetPlatformId] = useState<string>(() => {
    const other = platformProfiles.find((p) => p.id !== channel?.platformId);
    return other?.id || platformProfiles[0]?.id || '';
  });
  const [sourceItemId, setSourceItemId] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [selectedVer, setSelectedVer] = useState<number | null>(null);
  const [showRawJson, setShowRawJson] = useState(false);
  const [copiedJsonId, setCopiedJsonId] = useState<string | null>(null);
  const [copiedAiPromptId, setCopiedAiPromptId] = useState<string | null>(null);
  const [aiCopyError, setAiCopyError] = useState<string | null>(null);
  const copiedAiPromptTimerRef = useRef<number | null>(null);
  const aiCopyErrorTimerRef = useRef<number | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);
  const [contextModalData, setContextModalData] = useState<{
    title: string;
    contextXml: string;
  } | null>(null);
  const adapterRunningBaseVerRef = useRef<number | null>(null);
  const adapterPrevLatestVerRef = useRef<number>(0);

  useEffect(() => {
    setNotes('');
    setSourceItemId('');
    setSelectedVer(null);
    adapterPrevLatestVerRef.current = 0;
  }, [channel?.id]);

  useEffect(() => {
    return () => {
      if (copiedAiPromptTimerRef.current) window.clearTimeout(copiedAiPromptTimerRef.current);
      if (aiCopyErrorTimerRef.current) window.clearTimeout(aiCopyErrorTimerRef.current);
    };
  }, []);

  const channelItems = useMemo(
    () => (channel ? items.filter((i) => i.channelId === channel.id) : []),
    [items, channel]
  );
  const platformFallbackOptions = useMemo(
    () => buildPlatformSearchOptions(platformProfiles, channel?.platformId),
    [platformProfiles, channel?.platformId]
  );
  const calendarFallbackOptions = useMemo(
    () => buildCalendarItemSearchOptions(channelItems, channel?.id),
    [channelItems, channel?.id]
  );

  if (!channel || !platformProfile) {
    return (
      <div className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-8 text-center">
        <p className="text-sm text-slate-600 dark:text-slate-400">Vui lòng chọn một kênh trước khi mở Chuyển đổi đa nền tảng.</p>
      </div>
    );
  }

  const targetPlatform =
    platformProfiles.find((p) => p.id === targetPlatformId) || platformProfiles[0];

  const adapterVersions = outputs
    .filter((o) => o.channelId === channel.id && o.agentId === 'adapter')
    .sort((a, b) => b.version - a.version);
  const curAdapterVer = adapterVersions[0]?.version ?? 0;
  const prevAdapterVer = adapterPrevLatestVerRef.current;
  if (curAdapterVer > prevAdapterVer) {
    adapterPrevLatestVerRef.current = curAdapterVer;
  }
  const effectiveAdapterVer =
    curAdapterVer > prevAdapterVer && prevAdapterVer > 0 ? curAdapterVer : selectedVer;
  const rawAdapterRunning = Boolean(runningAgents['adapter']);
  if (!rawAdapterRunning) {
    adapterRunningBaseVerRef.current = null;
  } else if (adapterRunningBaseVerRef.current === null) {
    adapterRunningBaseVerRef.current = curAdapterVer;
  }
  const isRunning =
    rawAdapterRunning && curAdapterVer <= (adapterRunningBaseVerRef.current ?? curAdapterVer);
  const displayedOutput =
    adapterVersions.find((v) => v.version === effectiveAdapterVer) || adapterVersions[0];
  const errObj = agentErrors['adapter'];

  return (
    <div className="space-y-6" data-testid="convert-adapter-view">
      <section className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Chuyển đổi Đa nền tảng (9. Adapter Agent): {channel.name}
          </h2>
          <p className="text-xs text-slate-500 dark:text-[#8B98AB] mt-0.5">
            Giữ nguyên tinh thần & thông điệp ở lớp <strong>LÕI (Core)</strong> nhưng viết lại hoàn toàn lớp <strong>NỀN TẢNG (Platform)</strong> theo quy tắc mở đầu, định dạng, phụ đề và CTA của nền tảng đích.
          </p>
        </div>
      </section>

      {actionBanner && (
        <div className="p-3 bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/35 rounded-lg text-xs text-emerald-900 dark:text-emerald-200">
          {actionBanner}
        </div>
      )}

      <section className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-5 space-y-4">
        <AgentOutputUsageGuide
          agentId="adapter"
          hasOutput={Boolean(displayedOutput)}
          isApproved={displayedOutput?.status === 'approved'}
          onEnsureVisualView={() => setShowRawJson(false)}
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-[#1F2631] rounded-lg">
            <button
              type="button"
              onClick={() => setAdapterMode('REPURPOSE')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                adapterMode === 'REPURPOSE'
                  ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Chế độ 1: REPURPOSE (Chuyển đổi 1 nội dung)
            </button>
            <button
              type="button"
              onClick={() => setAdapterMode('MIGRATE')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                adapterMode === 'MIGRATE'
                  ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Chế độ 2: MIGRATE (Mở rộng kênh sang nền tảng đích)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-4">
            <label htmlFor="adapter-target-platform" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Nền tảng đích (<code className="text-blue-700 dark:text-blue-300">targetPlatformProfile</code>)
            </label>
            <AsyncAutocomplete
              id="adapter-target-platform"
              ariaLabel="Nền tảng đích"
              entity="platforms"
              contextChannelPlatformId={channel.platformId}
              value={targetPlatform?.id || ''}
              searchPlaceholder="Tìm nền tảng theo tên hoặc loại kênh..."
              fallbackOptions={platformFallbackOptions}
              dataVersion={platformProfiles.length}
              onChange={(val) => setTargetPlatformId(val)}
            />
          </div>

          {adapterMode === 'REPURPOSE' && (
            <div className="md:col-span-4">
              <label htmlFor="adapter-source-item" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Chọn Mục lịch nguồn cần chuyển đổi
              </label>
              <AsyncAutocomplete
                id="adapter-source-item"
                ariaLabel="Chọn Mục lịch nguồn cần chuyển đổi"
                entity="calendar_items"
                channelId={channel.id}
                value={sourceItemId}
                emptyOptionLabel="-- Dùng chiến lược chung hoặc ghi chú bên dưới --"
                searchPlaceholder="Tìm mục lịch nguồn theo ngày, chủ đề..."
                fallbackOptions={calendarFallbackOptions}
                dataVersion={channelItems.length}
                onChange={(val) => setSourceItemId(val)}
              />
            </div>
          )}

          <div className={adapterMode === 'REPURPOSE' ? 'md:col-span-4' : 'md:col-span-8'}>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label htmlFor="adapter-notes" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Ghi chú / Yêu cầu chỉnh sửa cho Adapter Agent
              </label>
              {notes.trim() && (
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => setNotes('')}
                  className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 underline"
                >
                  Xóa ghi chú
                </button>
              )}
            </div>
            <textarea
              id="adapter-notes"
              rows={2}
              disabled={isRunning}
              placeholder={
                adapterMode === 'REPURPOSE'
                  ? 'Dán nội dung/kịch bản gốc hoặc yêu cầu định dạng cụ thể trên nền tảng đích...'
                  : 'Ghi chú mục tiêu khi mở rộng kênh sang nền tảng đích...'
              }
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg resize-y leading-relaxed"
            />
          </div>
        </div>

        {(() => {
          const allChannelOuts = outputs.filter((o) => o.channelId === channel.id);
          const getOutputAdapterMode = (out: AgentOutput): 'REPURPOSE' | 'MIGRATE' | '' => {
            const rawMode = String(
              (out.result?.core as Record<string, unknown> | undefined)?.mode || ''
            )
              .trim()
              .toUpperCase();
            if (rawMode === 'MIGRATE' || rawMode === 'REPURPOSE') return rawMode;
            return out.itemId ? 'REPURPOSE' : '';
          };
          const scopedTargetOutput =
            adapterMode === 'REPURPOSE'
              ? sourceItemId
                ? adapterVersions.find((o) => o.itemId === sourceItemId) || null
                : adapterVersions.find(
                    (o) =>
                      (o.itemId ?? null) === null &&
                      getOutputAdapterMode(o) === 'REPURPOSE'
                  ) || null
              : adapterVersions.find((o) => {
                  const m = getOutputAdapterMode(o);
                  return (o.itemId ?? null) === null && (m === 'MIGRATE' || m === '');
                }) || null;
          const adapterSyncState = computeAgentUpstreamSyncState({
            output: scopedTargetOutput,
            channel,
            channelOutputs: allChannelOuts,
            itemId: adapterMode === 'REPURPOSE' ? sourceItemId || null : null,
            adapterMode
          });
          if (!adapterSyncState.needsSync) return null;
          return (
            <div
              data-testid="adapter-script-sync-banner"
              className="rounded-xl border border-amber-200/90 dark:border-amber-500/35 bg-amber-50/85 dark:bg-amber-950/25 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
            >
              <div className="flex items-start gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="font-semibold text-amber-950 dark:text-amber-200">
                    {adapterSyncState.headlineVi}
                  </div>
                  <p className="text-[11px] text-amber-900/90 dark:text-amber-300/85 mt-0.5 leading-relaxed">
                    {adapterSyncState.detailVi}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isRunning}
                onClick={() => setNotes(adapterSyncState.suggestedSyncNoteVi)}
                className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-xs font-medium text-white transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Điền ghi chú đồng bộ</span>
              </button>
            </div>
          );
        })()}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="text-xs text-slate-500 dark:text-[#8B98AB]">
            Nguồn: <strong className="text-slate-800 dark:text-slate-200">{platformProfile.name}</strong> → Đích:{' '}
            <strong className="text-blue-700 dark:text-blue-300">{targetPlatform?.name}</strong>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {targetPlatform && (
              <button
                type="button"
                onClick={() => {
                  const trimmed = notes.trim();
                  const srcItem =
                    adapterMode === 'REPURPOSE' && sourceItemId
                      ? channelItems.find((i) => i.id === sourceItemId)
                      : undefined;
                  const built = buildAgentContextXml({
                    agentId: 'adapter',
                    mode: adapterMode,
                    channel,
                    platformProfile,
                    targetPlatformProfile: targetPlatform,
                    approvedOutputs: outputs.filter(
                      (o) => o.channelId === channel.id && o.status === 'approved'
                    ),
                    itemId: srcItem?.id || null,
                    calendarItem: srcItem,
                    winningItems: winning.filter((w) => w.channelId === channel.id),
                    notes: trimmed,
                    previousOutput: trimmed ? displayedOutput || null : null,
                    taskInput: {
                      targetPlatformId: targetPlatform.id,
                      targetPlatformName: targetPlatform.name
                    }
                  });
                  setContextModalData({
                    title: `Ngữ cảnh sẽ gửi cho 9. Adapter Agent (${adapterMode})`,
                    contextXml:
                      !trimmed && displayedOutput?.contextSent
                        ? displayedOutput.contextSent
                        : built.contextXml
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] rounded-lg whitespace-nowrap shrink-0"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Xem ngữ cảnh</span>
              </button>
            )}
            {onOpenImportJson && (
              <button
                type="button"
                data-testid="import-json-button-adapter"
                disabled={isRunning}
                onClick={() => {
                  const srcItem =
                    adapterMode === 'REPURPOSE' && sourceItemId
                      ? channelItems.find((i) => i.id === sourceItemId) ?? null
                      : null;
                  onOpenImportJson({
                    agentId: 'adapter',
                    adapterMode,
                    itemId: srcItem?.id ?? null,
                    item: srcItem,
                    existingOutput: displayedOutput || null
                  });
                }}
                aria-label={`Import JSON cho 9. Adapter Agent (${adapterMode})`}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 border border-indigo-200 dark:border-indigo-500/35 disabled:opacity-50 rounded-lg whitespace-nowrap shrink-0 transition-colors"
              >
                <FileJson className="w-3.5 h-3.5" />
                <span>Import JSON</span>
              </button>
            )}
            {isRunning && onCancelAgent && (
              <button
                type="button"
                data-testid="cancel-agent-adapter"
                onClick={() =>
                  onCancelAgent(
                    'adapter',
                    adapterMode === 'REPURPOSE' ? sourceItemId || null : null
                  )
                }
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 hover:bg-red-100 dark:hover:bg-red-500/25 border border-red-200 dark:border-red-500/35 rounded-lg whitespace-nowrap shrink-0"
              >
                <X className="w-3.5 h-3.5" />
                <span>Hủy</span>
              </button>
            )}
            <button
              type="button"
              disabled={isRunning || !targetPlatform}
              onClick={() =>
                targetPlatform &&
                void onRunAdapterAgent({
                  mode: adapterMode,
                  targetPlatformId: targetPlatform.id,
                  sourceItemId: adapterMode === 'REPURPOSE' ? sourceItemId || null : null,
                  notes: notes.trim(),
                  ...(notes.trim() && displayedOutput
                    ? { baseVersion: displayedOutput.version }
                    : {})
                })
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg shadow-2xs transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35"
            >
              {isRunning ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Repeat className="w-3.5 h-3.5" />
              )}
              <span>
                {isRunning
                  ? 'Đang chuyển đổi...'
                  : adapterVersions.length > 0 && notes.trim()
                  ? `Chạy lại Adapter kèm ghi chú (${adapterMode})`
                  : `Chạy Adapter Agent (${adapterMode})`}
              </span>
            </button>
          </div>
        </div>

        {errObj && (
          <div className="p-3.5 bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/35 rounded-lg flex flex-wrap items-start justify-between gap-3 text-xs text-red-900 dark:text-red-200">
            <span className="whitespace-pre-line break-words leading-relaxed flex-1 min-w-0">{errObj.message}</span>
            <button
              type="button"
              onClick={() =>
                targetPlatform &&
                void onRunAdapterAgent({
                  mode: adapterMode,
                  targetPlatformId: targetPlatform.id,
                  sourceItemId: adapterMode === 'REPURPOSE' ? sourceItemId || null : null,
                  notes: notes.trim(),
                  ...(notes.trim() && displayedOutput
                    ? { baseVersion: displayedOutput.version }
                    : {})
                })
              }
              className="px-3 py-1 font-semibold text-white bg-red-600 rounded"
            >
              Thử lại
            </button>
          </div>
        )}
      </section>

      {displayedOutput && targetPlatform && (
        <section className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-lg">
            <div className="flex items-center gap-1.5 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Lịch sử chuyển đổi:</span>
              {adapterVersions.map((ver) => (
                <button
                  key={ver.id}
                  type="button"
                  onClick={() => setSelectedVer(ver.version)}
                  className={`px-2.5 py-1 rounded text-xs font-medium tabular-nums transition-colors ${
                    displayedOutput.version === ver.version
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1F2631]'
                  }`}
                >
                  v{ver.version}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowRawJson((prev) => !prev)}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              >
                {showRawJson ? 'Ẩn JSON' : 'Xem JSON'}
              </button>

              <button
                type="button"
                onClick={async () => {
                  const ok = await copyTextToClipboardSafe(
                    JSON.stringify(displayedOutput.result, null, 2)
                  );
                  if (ok) {
                    setCopiedJsonId(displayedOutput.id);
                    window.setTimeout(() => setCopiedJsonId(null), 1500);
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] hover:bg-slate-100 dark:hover:bg-[#252E3D] rounded-lg whitespace-nowrap"
              >
                {copiedJsonId === displayedOutput.id ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <Copy className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{copiedJsonId === displayedOutput.id ? 'Đã sao chép' : 'Copy JSON'}</span>
              </button>

              <button
                type="button"
                data-testid="agent-copy-ai-edit-prompt-btn-adapter"
                onClick={async () => {
                  const resObj = displayedOutput.result as unknown as
                    | Record<string, unknown>
                    | undefined;
                  const coreObj =
                    resObj && typeof resObj.core === 'object' && resObj.core !== null
                      ? (resObj.core as Record<string, unknown>)
                      : null;
                  const platObj =
                    resObj && typeof resObj.platform === 'object' && resObj.platform !== null
                      ? (resObj.platform as Record<string, unknown>)
                      : null;
                  const hasExplicitOutputMode =
                    String(coreObj?.mode || '').trim().toUpperCase() === 'REPURPOSE' ||
                    String(coreObj?.mode || '').trim().toUpperCase() === 'MIGRATE' ||
                    (platObj &&
                      (typeof platObj.adapted_content === 'object' ||
                        typeof platObj.handoff_package === 'object'));
                  const resolvedMode = hasExplicitOutputMode
                    ? resolveAdapterModeForPrompt(undefined, displayedOutput.result)
                    : adapterMode;
                  const matchedSourceItem =
                    resolvedMode === 'REPURPOSE'
                      ? channelItems.find(
                          (item) => item.id === (displayedOutput.itemId || sourceItemId)
                        )
                      : undefined;
                  const promptText = buildAgentOutputAiEditPrompt({
                    agentId: 'adapter',
                    currentResult: displayedOutput.result,
                    channelContext: buildChannelContextForAiEdit(channel, platformProfile),
                    itemContext: matchedSourceItem
                      ? {
                          title: matchedSourceItem.topic,
                          formatId: matchedSourceItem.formatId,
                          goal: matchedSourceItem.goal,
                          contentGenre:
                            matchedSourceItem.contentGenre || channel.profile.contentGenre
                        }
                      : undefined,
                    adapterMode: resolvedMode,
                    targetPlatformName: targetPlatform?.name
                  });
                  const ok = await copyTextToClipboardSafe(promptText);
                  if (ok) {
                    setAiCopyError(null);
                    setCopiedAiPromptId(displayedOutput.id);
                    if (copiedAiPromptTimerRef.current) {
                      window.clearTimeout(copiedAiPromptTimerRef.current);
                    }
                    copiedAiPromptTimerRef.current = window.setTimeout(() => {
                      setCopiedAiPromptId(null);
                    }, 2000);
                  } else {
                    setAiCopyError(
                      'Không thể tự động sao chép prompt vào clipboard. Hãy cấp quyền clipboard hoặc mở "Xem JSON" để sao chép thủ công.'
                    );
                    if (aiCopyErrorTimerRef.current) {
                      window.clearTimeout(aiCopyErrorTimerRef.current);
                    }
                    aiCopyErrorTimerRef.current = window.setTimeout(() => {
                      setAiCopyError(null);
                    }, 4000);
                  }
                }}
                title="Sao chép Prompt hướng dẫn + JSON gói Chuyển đổi nền tảng để gửi sang AI ngoài chỉnh sửa rồi dán lại vào Import JSON"
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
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

              {displayedOutput.status !== 'approved' && (
                <button
                  type="button"
                  onClick={() => void onApproveOutput(displayedOutput)}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                >
                  Duyệt gói chuyển đổi
                </button>
              )}

              <button
                type="button"
                onClick={async () => {
                  await onCreateMigratedChannelFromAdapter({
                    targetPlatform,
                    adapterOutput: displayedOutput
                  });
                  setActionBanner(
                    `Đã khởi tạo kênh mới trên nền tảng ${targetPlatform.name} kế thừa tài sản LÕI!`
                  );
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-blue-800 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/15 hover:bg-blue-100 dark:hover:bg-blue-500/25 border border-blue-200 dark:border-blue-500/35 rounded-lg"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Tạo kênh mới trên {targetPlatform.name} (Kế thừa Core)</span>
              </button>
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

          {displayedOutput.notes && (
            <div
              data-testid="adapter-saved-note-badge"
              className="px-3 py-2 rounded-lg bg-indigo-50/60 dark:bg-indigo-950/25 border border-indigo-200/70 dark:border-indigo-500/30 text-[11px] text-indigo-950 dark:text-indigo-200 leading-relaxed"
            >
              <span className="font-semibold">Ghi chú đã gửi (v{displayedOutput.version}):</span>{' '}
              <span className="italic">"{displayedOutput.notes}"</span>
            </div>
          )}

          {showRawJson ? (
            <pre className="p-4 bg-slate-900 dark:bg-[#090C11] border border-slate-800 dark:border-[#2A3240] text-slate-100 text-xs rounded-lg overflow-x-auto max-h-96 font-mono">
              {JSON.stringify(displayedOutput.result, null, 2)}
            </pre>
          ) : (
            <UniversalOutputViewer
              result={displayedOutput.result}
              platformName={targetPlatform.name}
            />
          )}
        </section>
      )}

      {contextModalData && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={contextModalData.title}
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl shadow-xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-[#2A3240]">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {contextModalData.title}
              </h3>
              <button
                type="button"
                aria-label="Đóng"
                onClick={() => setContextModalData(null)}
                className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <pre className="p-4 text-[11px] font-mono text-slate-800 dark:text-slate-200 bg-slate-50 dark:bg-[#0E1117] overflow-auto flex-1 whitespace-pre-wrap break-words">
              {contextModalData.contextXml}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
