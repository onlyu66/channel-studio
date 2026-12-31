/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  BarChart3,
  BookMarked,
  Calendar,
  Check,
  ChevronDown,
  ChevronsUpDown,
  Clock,
  Cpu,
  Database,
  FolderKanban,
  GitBranch,
  Globe,
  LayoutDashboard,
  Loader2,
  LogIn,
  LogOut,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  ShieldX,
  User as UserIcon,
  X
} from 'lucide-react';
import { getPresetPlatformProfiles } from './config/defaultPlatforms';
import { ThemeSwitcherButton } from './components/ThemeProvider';
import {
  ActiveAgentRunsBanner,
  ActiveRunBannerItem
} from './components/ActiveAgentRunsBanner';
import {
  ServerAgentRunSnapshot,
  buildAgentLockKey,
  buildAgentStepKey,
  clearPendingRunMeta,
  getAgentTargetTab,
  loadPendingRunMeta,
  normalizeElapsedStartMs,
  reconcileServerAgentRuns,
  savePendingRunMeta
} from './utils/activeAgentRuns';
import { resolvePreviousOutputForRevision } from './utils/agentRevisionHelper';
import {
  AGENT_SHORT_LABEL_VI,
  isOutputInApprovalStaleScope,
  resolveApprovalSyncUpdate
} from './utils/agentSyncNoticeHelper';
import type {
  ParsedRawScreenplay,
  ScreenplaySyncPlan
} from './utils/rawScreenplayConverter';
import type { OfflineProductionChainResult } from './utils/offlineWave1Generators';
import {
  ImportAgentOutputParams,
  attachManualImportMetaToResult,
  buildManualImportOutputMetadata,
  selectExcessUnapprovedOutputIds
} from './utils/agentJsonImportHelper';
import {
  ProductionAgentStep,
  stripQualityAuditMetaFromResult
} from './utils/productionJsonQualityLinter';
import {
  DEFAULT_AGENTS_CONFIG,
  SYSTEM_INSTRUCTION_VERSION,
  getEffectiveAgentConfig
} from './config/agents.config';
import {
  OPTIMIZATION_CONSTANTS,
  getOptimizationFlags
} from './config/optimization.config';
import {
  DEFAULT_CUSTOM_DURATION_SEC,
  VIDEO_DURATION_PRESET_LIST,
  VideoDurationPreset,
  clampCustomDurationSec,
  isNonVideoContentFormat,
  resolveEffectiveVideoDurationPolicy
} from './config/durationPresets';
import {
  FIREBASE_BUDGET_CONSTANTS,
  getFirebaseOptimizationFlags
} from './config/firebase.config';
import {
  clearItemsMediaAssetsForReplan,
  registerChannelCalendarItemsContext
} from './services/driveUploadQueue';
import { readResponseJsonSafe } from './utils/safeHttpJson';
import {
  isFirestoreResourceExhaustedError,
  isFirestoreWriteQuotaExhausted,
  tripFirestoreWriteQuotaCircuitBreaker
} from './utils/firestoreWriteGuard';
import {
  FirestoreHealthState,
  User,
  applyReadTimeStalenessToOutputs,
  approveOutputAndSyncStateAtomically,
  auth,
  computeChangedChannelFields,
  computeOutputBasedOnVersions,
  deleteFirestoreAgentConfig,
  deleteFirestoreCalendarItem,
  deleteFirestoreChannelCascade,
  deleteFirestoreChannelCharacter,
  deleteFirestoreChannelLocation,
  deleteFirestoreMetricEntry,
  deleteFirestorePlatformProfile,
  deleteFirestoreWinningItem,
  extractItemsFromPipelineStateSummary,
  extractOutputsFromPipelineStateSummary,
  fetchWithFirebaseAuth,
  flushUnsavedOutputsToFirestore,
  getFirebaseAuthHeaders,
  getUnsavedOutputsBuffer,
  loadChannelPipelineStateSummary,
  commitOfflineChainSyncBatch,
  commitRawScreenplaySyncBatch,
  loadFirestoreChannelCharacters,
  loadFirestoreChannelLocations,
  loadFirestoreChannelSubcollections,
  loadFirestoreWorkspace,
  loadStepVersionHistoryPaginated,
  loginWithGoogle,
  logoutFirebase,
  onAuthStateChanged,
  rebuildPipelineStateSummaryFromCollections,
  repairChannelOwnershipStructure,
  saveFirestoreAgentConfig,
  saveFirestoreCalendarItem,
  saveFirestoreChannel,
  saveFirestoreChannelCharacter,
  saveFirestoreChannelLocation,
  saveFirestoreMetricEntry,
  saveFirestoreOutput,
  saveFirestorePlatformProfile,
  saveFirestoreWinningItem,
  saveOutputAndSyncStateAtomically,
  setFirestoreActiveOperation,
  setFirestoreActiveScreen,
  subscribeFirestoreHealth,
  subscribeSelectiveWorkspaceListeners,
  syncPlannerItemsBatchAtomically,
  testFirestoreConnection,
  translateFirestoreErrorToVietnamese,
  unsubscribeAllRealtimeListeners,
  updateFirestoreChannelPartial
} from './firebase';
import {
  loadLocalChannelCharactersCache,
  loadLocalChannelLocationsCache,
  loadLocalChannelStyleLockCache,
  saveLocalChannelCharactersCache,
  saveLocalChannelLocationsCache,
  saveLocalChannelStyleLockCache
} from './services/characterAssetStore';
import { extractAutoSyncCharactersFromOutputs } from './utils/characterContinuity';
import { extractAutoSyncLocationsFromOutputs } from './utils/sceneConsistencyEngine';
import {
  INITIAL_HYDRATION_FAILSAFE_MS,
  resolveInitialUiVisibility
} from './utils/initialHydrationGate';
import {
  GoogleSessionStatusSnapshot,
  getGoogleSessionStatus,
  refreshGoogleDriveSession,
  subscribeGoogleSessionStatus
} from './services/googleDriveService';
import {
  AgentConfigOverride,
  AgentId,
  AgentOutput,
  AgentResultPayload,
  BackupPayload,
  CalendarItem,
  Channel,
  ChannelCharacter,
  ChannelLocation,
  ChannelStyleLock,
  MetricEntry,
  PlatformProfile,
  SCHEMA_VERSION,
  SystemStatusResponse,
  WinningItem
} from './types/domain';
import {
  CHANNEL_SEARCH_DEBOUNCE_MS,
  DayIdeaSuggestion,
  applyBackupImport,
  buildAgentContextXml,
  buildChannelSearchLoadingMeta,
  buildDayIdeaSuggestionTaskPrompt,
  computeAgentInputHash,
  computeAutocompleteKeyNavigation,
  computeChannelHoverMetadata,
  computeGeminiDailyQuotaSummary,
  computeSearchCacheKey,
  createDefaultChannelProfile,
  deduplicateChannelCalendarItems,
  extractCalendarItemsFromPlannerOutput,
  extractSuggestedDayIdeasFromPlannerResult,
  filterChannelsBySearchQuery,
  findObsoleteItemOutputsForPlannerSync,
  formatDateTimeVN,
  getChannelSearchMatchFields,
  getDependentAgentsToMarkStale,
  groupNavigationTabsBySection,
  isChannelSearchDebouncePending,
  isChannelSearchShortcutEvent,
  reconcileCalendarItemsWithPlannerOutput,
  reconcileWorkspaceForAuthenticatedUser,
  resolveCalendarItemOriginMeta,
  resolveMobileNavigationTabs,
  resolvePersistedChannelId,
  resolveRecentChannels,
  selectAutoBackfillPlannerOutput,
  updateRecentChannelIds
} from './utils/contextBuilder';
import { ScriptManualEditMeta } from './utils/scriptManualEditor';
import { useDebouncedSearch } from './hooks/useDebounce';
import { BackupView } from './components/BackupView';
import { ChannelProfileView } from './components/ChannelProfileView';
import {
  AgentSettingsView,
  OverviewView,
  SystemStatusView
} from './components/OverviewAndStatusViews';
import {
  AnalyticsView,
  CalendarAndProductionView,
  ConvertAdapterView,
  WinningLibraryView
} from './components/Phase2Views';
import { PipelineView } from './components/PipelineView';
import { PlatformProfilesView } from './components/PlatformProfilesView';
import { ImportJsonModal } from './components/ImportJsonModal';

export interface OpenImportJsonTarget {
  agentId: AgentId;
  itemId?: string | null;
  item?: CalendarItem | null;
  adapterMode?: 'REPURPOSE' | 'MIGRATE';
  existingOutput?: AgentOutput | null;
}

declare global {
  interface Window {
    __E2E_AUTH_TOKEN__?: string;
  }
}

const LOCAL_STORAGE_WORKSPACE_KEY = 'channel_studio_local_workspace_v1';
const LOCAL_STORAGE_UI_PREFS_KEY = 'channel_studio_ui_prefs_v1';

interface LocalWorkspaceData {
  platformProfiles: PlatformProfile[];
  channels: Channel[];
  outputs: AgentOutput[];
  items: CalendarItem[];
  winning: WinningItem[];
  metrics: MetricEntry[];
  agentConfigs: AgentConfigOverride[];
}

function createInitialChannels(platforms: PlatformProfile[], ownerId: string): Channel[] {
  const defaultPlat = platforms.find((p) => p.isDefault) || platforms[0];
  const nowIso = new Date().toISOString();
  const profile = createDefaultChannelProfile();
  profile.niche = 'Kỹ năng làm việc hiệu quả & Ứng dụng công nghệ thực tế';
  profile.audience = 'Người đi làm văn phòng 22-35 tuổi muốn tiết kiệm thời gian và thăng tiến';
  profile.goals90d = 'Xây dựng 30 nội dung nền tảng chất lượng cao và quy trình sản xuất ổn định';

  return [
    {
      id: 'ch_initial_1',
      ownerId,
      name: 'Kênh Nội dung Chính',
      platformId: defaultPlat?.id || 'default',
      channelType: defaultPlat?.channelTypes[0] || 'Kênh tiêu chuẩn',
      status: 'active',
      profile,
      createdAt: nowIso,
      updatedAt: nowIso
    }
  ];
}

function loadLocalWorkspace(): LocalWorkspaceData {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_WORKSPACE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalWorkspaceData>;
      const presets = getPresetPlatformProfiles('local');
      const platforms =
        Array.isArray(parsed.platformProfiles) && parsed.platformProfiles.length > 0
          ? parsed.platformProfiles
          : presets;
      const channels =
        Array.isArray(parsed.channels) ? parsed.channels : createInitialChannels(platforms, 'local');
      return {
        platformProfiles: platforms,
        channels,
        outputs: Array.isArray(parsed.outputs)
          ? parsed.outputs.filter((o) => Boolean(o && o.result && typeof o.result === 'object'))
          : [],
        items: Array.isArray(parsed.items) ? parsed.items : [],
        winning: Array.isArray(parsed.winning) ? parsed.winning : [],
        metrics: Array.isArray(parsed.metrics) ? parsed.metrics : [],
        agentConfigs: Array.isArray(parsed.agentConfigs) ? parsed.agentConfigs : []
      };
    }
  } catch {
    // ignore
  }
  const presets = getPresetPlatformProfiles('local');
  return {
    platformProfiles: presets,
    channels: createInitialChannels(presets, 'local'),
    outputs: [],
    items: [],
    winning: [],
    metrics: [],
    agentConfigs: []
  };
}

function readSavedSelectedChannelId(): string {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_UI_PREFS_KEY);
    if (!raw) return '';
    const prefs = JSON.parse(raw) as {
      selectedChannelId?: unknown;
      recentChannelIds?: unknown;
    };
    if (typeof prefs.selectedChannelId === 'string' && prefs.selectedChannelId.trim().length > 0) {
      return prefs.selectedChannelId.trim();
    }
    if (Array.isArray(prefs.recentChannelIds)) {
      const firstRecent = prefs.recentChannelIds.find(
        (id): id is string => typeof id === 'string' && id.trim().length > 0
      );
      if (firstRecent) return firstRecent.trim();
    }
  } catch {
    // ignore
  }
  return '';
}

const NAV_TABS = [
  { id: 'overview', label: 'Tổng quan', icon: LayoutDashboard, phase: 1 },
  { id: 'channel_profile', label: 'Hồ sơ kênh', icon: FolderKanban, phase: 1 },
  { id: 'pipeline', label: 'Pipeline', icon: GitBranch, phase: 1 },
  { id: 'calendar', label: 'Lịch nội dung', icon: Calendar, phase: 2 },
  { id: 'winning', label: 'Thư viện thắng', icon: BookMarked, phase: 2 },
  { id: 'analytics', label: 'Analytics', icon: BarChart3, phase: 2 },
  { id: 'convert', label: 'Chuyển đổi', icon: Repeat, phase: 2 },
  { id: 'platforms', label: 'Nền tảng', icon: Globe, phase: 1 },
  { id: 'agent_settings', label: 'Cài đặt agent', icon: Cpu, phase: 1 },
  { id: 'status', label: 'Tình trạng', icon: Activity, phase: 1 },
  { id: 'backup', label: 'Sao lưu', icon: Database, phase: 1 }
] as const;

export default function App() {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [forbiddenEmailInfo, setForbiddenEmailInfo] = useState<{
    email: string;
    message: string;
  } | null>(null);
  const [authErrorMsg, setAuthErrorMsg] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<string>(() => {
    try {
      const prefs = JSON.parse(localStorage.getItem(LOCAL_STORAGE_UI_PREFS_KEY) || '{}');
      return prefs.activeTab || 'pipeline';
    } catch {
      return 'pipeline';
    }
  });

  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('channel_studio_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [showMobileMoreSheet, setShowMobileMoreSheet] = useState<boolean>(false);
  const [isLocalBannerDismissed, setIsLocalBannerDismissed] = useState<boolean>(false);

  const [platformProfiles, setPlatformProfiles] = useState<PlatformProfile[]>(() =>
    loadLocalWorkspace().platformProfiles
  );
  const [channels, setChannels] = useState<Channel[]>(() => loadLocalWorkspace().channels);
  const [outputs, setOutputs] = useState<AgentOutput[]>(() => loadLocalWorkspace().outputs);
  const [items, setItems] = useState<CalendarItem[]>(() => loadLocalWorkspace().items);
  const [winning, setWinning] = useState<WinningItem[]>(() => loadLocalWorkspace().winning);
  const [metrics, setMetrics] = useState<MetricEntry[]>(() => loadLocalWorkspace().metrics);
  const [agentConfigs, setAgentConfigs] = useState<AgentConfigOverride[]>(
    () => loadLocalWorkspace().agentConfigs
  );
  const [channelCharacters, setChannelCharacters] = useState<ChannelCharacter[]>([]);
  const [channelLocations, setChannelLocations] = useState<ChannelLocation[]>([]);
  const [localStyleLockOverride, setLocalStyleLockOverride] = useState<ChannelStyleLock | null>(null);

  const [selectedChannelId, setSelectedChannelId] = useState<string>(() => {
    const savedId = readSavedSelectedChannelId();
    if (savedId) return savedId;
    const initial = loadLocalWorkspace().channels;
    return resolvePersistedChannelId({ channels: initial });
  });

  const [pipelineActiveStepTab, setPipelineActiveStepTab] = useState<'all' | AgentId>('research');
  const [runningAgents, setRunningAgents] = useState<Record<string, boolean>>({});
  const [runningAgentStartedAt, setRunningAgentStartedAt] = useState<Record<string, number>>({});
  const [serverActiveRuns, setServerActiveRuns] = useState<ActiveRunBannerItem[]>([]);
  const [recoveredRunNotice, setRecoveredRunNotice] = useState<string | null>(null);
  const [detachedPollingActive, setDetachedPollingActive] = useState<boolean>(false);
  const [importJsonTarget, setImportJsonTarget] = useState<OpenImportJsonTarget | null>(null);
  const [isImportingJson, setIsImportingJson] = useState<boolean>(false);
  const handleOpenImportJson = useCallback((target: OpenImportJsonTarget) => {
    setImportJsonTarget(target);
  }, []);
  const setAgentRunningState = useCallback(
    (key: string, isRunning: boolean, startedAtMs?: number) => {
      setRunningAgents((prev) => {
        if (Boolean(prev[key]) === isRunning) return prev;
        return { ...prev, [key]: isRunning };
      });
      setRunningAgentStartedAt((prev) => {
        if (isRunning) {
          if (typeof startedAtMs === 'number' && Number.isFinite(startedAtMs) && startedAtMs > 0) {
            if (prev[key] === startedAtMs) return prev;
            return { ...prev, [key]: startedAtMs };
          }
          if (prev[key]) return prev;
          return { ...prev, [key]: Date.now() };
        }
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    },
    []
  );
  const [agentErrors, setAgentErrors] = useState<
    Record<string, { message: string; retryable: boolean } | null>
  >({});
  const [statusData, setStatusData] = useState<SystemStatusResponse | null>(null);
  const [firestoreStatus, setFirestoreStatus] = useState<{ ok: boolean; message: string }>({
    ok: true,
    message: 'Kết nối máy chủ Firestore hoạt động bình thường'
  });
  const [firestoreHealthState, setFirestoreHealthState] = useState<FirestoreHealthState>({
    mode: 'ok',
    lastErrorMessage: null,
    lastErrorAt: null,
    unsavedOutputsCount: getUnsavedOutputsBuffer().length
  });
  const [googleSessionStatus, setGoogleSessionStatus] = useState<GoogleSessionStatusSnapshot>(() =>
    getGoogleSessionStatus()
  );
  const [isRefreshingGoogleSession, setIsRefreshingGoogleSession] = useState(false);
  const [dismissedSessionWarningPhase, setDismissedSessionWarningPhase] = useState<string | null>(
    null
  );
  const [sessionRefreshToastMsg, setSessionRefreshToastMsg] = useState<string | null>(null);

  // Mục 5 & 6: Khóa đồng thời (in-flight lock), AbortController để hủy yêu cầu, và hộp thoại dùng lại kết quả
  const inFlightLocksRef = useRef<Set<string>>(new Set());
  const activeRunAbortRef = useRef<Map<string, AbortController>>(new Map());
  const attachedServerLockKeysRef = useRef<Set<string>>(new Set());
  const ackedServerRunIdsRef = useRef<Set<string>>(new Set());
  const outputsLatestRef = useRef<AgentOutput[]>(outputs);
  outputsLatestRef.current = outputs;
  const channelsLatestRef = useRef<Channel[]>(channels);
  channelsLatestRef.current = channels;
  const itemsLatestRef = useRef<CalendarItem[]>(items);
  itemsLatestRef.current = items;
  const loadedChannelSummaryRef = useRef<Set<string>>(new Set());
  const loadedChannelSubcollectionsRef = useRef<Set<string>>(new Set());
  const [reusePromptModal, setReusePromptModal] = useState<{
    agentId: AgentId;
    channelId: string;
    itemId: string | null;
    existingOutput: AgentOutput;
    inputHash: string;
    notes: string;
    preferReuse: boolean;
    onConfirmRerun: () => Promise<void>;
  } | null>(null);

  // Modal tạo kênh nhanh & Tìm kiếm kênh trên thanh trên cùng (dùng chung hook useDebouncedSearch 300ms)
  const [showQuickCreateModal, setShowQuickCreateModal] = useState(false);
  const [quickChannelName, setQuickChannelName] = useState('');
  const [quickPlatformId, setQuickPlatformId] = useState('');
  const [quickDurationPreset, setQuickDurationPreset] = useState<VideoDurationPreset>('auto');
  const [quickDurationCustomDraft, setQuickDurationCustomDraft] = useState<string>(
    String(DEFAULT_CUSTOM_DURATION_SEC)
  );
  const {
    inputValue: channelSearchQuery,
    debouncedQuery: debouncedChannelSearchQuery,
    isDebouncing: isChannelSearchDebouncing,
    setInputValue: setChannelSearchQuery,
    flushImmediate: flushChannelSearchImmediate,
    clearImmediate: clearChannelSearchHook
  } = useDebouncedSearch('', CHANNEL_SEARCH_DEBOUNCE_MS);
  const [channelFilterPlatformId, setChannelFilterPlatformId] = useState<string>('all');
  const [channelFilterChannelType, setChannelFilterChannelType] = useState<string>('all');
  const [showChannelSearchDropdown, setShowChannelSearchDropdown] = useState(false);
  const [showAccountMenu, setShowAccountMenu] = useState(false);
  const [isChannelSearchFiltering, setIsChannelSearchFiltering] = useState(false);
  const [hoveredDropdownChannelId, setHoveredDropdownChannelId] = useState<string | null>(null);
  const [activeChannelOptionIndex, setActiveChannelOptionIndex] = useState<number>(-1);
  const channelSwitcherContainerRef = useRef<HTMLDivElement | null>(null);
  const accountMenuContainerRef = useRef<HTMLDivElement | null>(null);
  const channelSearchInputRef = useRef<HTMLInputElement | null>(null);
  const channelSearchBlurTimeoutRef = useRef<number | null>(null);
  const channelSearchFilterTimerRef = useRef<number | null>(null);

  const clearChannelSearchImmediately = useCallback(() => {
    if (channelSearchFilterTimerRef.current !== null) {
      window.clearTimeout(channelSearchFilterTimerRef.current);
      channelSearchFilterTimerRef.current = null;
    }
    clearChannelSearchHook();
    setActiveChannelOptionIndex(-1);
    setIsChannelSearchFiltering(false);
  }, [clearChannelSearchHook]);

  const triggerChannelSearchFilteringFeedback = useCallback(() => {
    setIsChannelSearchFiltering(true);
    if (channelSearchFilterTimerRef.current !== null) {
      window.clearTimeout(channelSearchFilterTimerRef.current);
    }
    channelSearchFilterTimerRef.current = window.setTimeout(() => {
      setIsChannelSearchFiltering(false);
      channelSearchFilterTimerRef.current = null;
    }, 180);
  }, []);

  useEffect(() => {
    return () => {
      if (channelSearchFilterTimerRef.current !== null) {
        window.clearTimeout(channelSearchFilterTimerRef.current);
      }
    };
  }, []);
  const [recentChannelIds, setRecentChannelIds] = useState<string[]>(() => {
    try {
      const prefs = JSON.parse(localStorage.getItem(LOCAL_STORAGE_UI_PREFS_KEY) || '{}');
      if (Array.isArray(prefs.recentChannelIds) && prefs.recentChannelIds.length > 0) {
        return prefs.recentChannelIds
          .filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
          .slice(0, 3);
      }
    } catch {
      // ignore
    }
    return loadLocalWorkspace()
      .channels.filter((c) => c.status === 'active')
      .slice(0, 3)
      .map((c) => c.id);
  });

  // Kiểm tra kết nối Firestore khi ứng dụng khởi động & lắng nghe trạng thái sức khỏe Firestore (Mục 4)
  useEffect(() => {
    void testFirestoreConnection().then((res) => {
      setFirestoreStatus(res);
    });
    return subscribeFirestoreHealth((health) => {
      setFirestoreHealthState(health);
      setFirestoreStatus({
        ok: health.mode === 'ok',
        message:
          health.mode === 'ok'
            ? 'Kết nối máy chủ Firestore hoạt động bình thường'
            : health.lastErrorMessage || 'Chế độ suy giảm: đang lưu tạm cục bộ'
      });
    });
  }, []);

  // Phím tắt toàn cục (Ctrl+K hoặc Cmd+K) để mở Bộ chọn kênh hợp nhất & đóng popover bằng click ngoài / Esc
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (isChannelSearchShortcutEvent(e)) {
        e.preventDefault();
        setShowAccountMenu(false);
        setShowChannelSearchDropdown(true);
        return;
      }
      if (e.key === 'Escape') {
        setShowChannelSearchDropdown(false);
        setShowAccountMenu(false);
      }
    };
    const handlePointerDownOutside = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        channelSwitcherContainerRef.current &&
        target &&
        !channelSwitcherContainerRef.current.contains(target)
      ) {
        setShowChannelSearchDropdown(false);
      }
      if (
        accountMenuContainerRef.current &&
        target &&
        !accountMenuContainerRef.current.contains(target)
      ) {
        setShowAccountMenu(false);
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    document.addEventListener('mousedown', handlePointerDownOutside);
    return () => {
      window.removeEventListener('keydown', handleGlobalKeyDown);
      document.removeEventListener('mousedown', handlePointerDownOutside);
    };
  }, []);

  useEffect(() => {
    if (!showChannelSearchDropdown) return;
    const raf = window.requestAnimationFrame(() => {
      const inputEl = channelSearchInputRef.current;
      if (inputEl) {
        inputEl.focus();
        inputEl.select();
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [showChannelSearchDropdown]);

  // Cuộn lên đầu trang & đánh dấu màn hình hiện tại cho bộ đếm Firestore khi chuyển tab
  useEffect(() => {
    window.scrollTo({ top: 0 });
    const tabLabels: Record<string, string> = {
      overview: '2. Mở Tổng quan',
      pipeline: '3. Mở Pipeline',
      calendar: '7. Mở Lịch nội dung',
      channel_profile: '9. Mở Hồ sơ kênh',
      backup: '10. Mở Sao lưu / Xuất JSON',
      status: 'Mở Tình trạng'
    };
    setFirestoreActiveScreen(activeTab, tabLabels[activeTab] || `Mở màn hình ${activeTab}`);
  }, [activeTab]);

  // Lưu tùy chọn giao diện (tab đang mở, kênh đang chọn & 3 ID kênh truy cập gần đây nhất) vào localStorage
  useEffect(() => {
    try {
      const trimmedSelected = selectedChannelId.trim();
      const persistedChannelId =
        trimmedSelected || (!authReady ? readSavedSelectedChannelId() : '');
      localStorage.setItem(
        LOCAL_STORAGE_UI_PREFS_KEY,
        JSON.stringify({
          activeTab,
          recentChannelIds,
          selectedChannelId: persistedChannelId
        })
      );
    } catch {
      // ignore
    }
  }, [activeTab, recentChannelIds, selectedChannelId, authReady]);

  // Lưu dữ liệu vào localStorage và đảm bảo khi đã xác thực thì ownerId luôn khớp với firebaseUser.uid
  useEffect(() => {
    const activeUid = auth.currentUser?.uid || firebaseUser?.uid || null;
    try {
      const normalizeOwner = <T extends { ownerId: string }>(arr: T[]): T[] =>
        activeUid
          ? arr.map((item) => (item.ownerId !== activeUid ? { ...item, ownerId: activeUid } : item))
          : arr;

      const data: LocalWorkspaceData = {
        platformProfiles: normalizeOwner(platformProfiles),
        channels: normalizeOwner(channels),
        outputs: normalizeOwner(outputs),
        items: normalizeOwner(items),
        winning: normalizeOwner(winning),
        metrics: normalizeOwner(metrics),
        agentConfigs: normalizeOwner(agentConfigs)
      };
      localStorage.setItem(LOCAL_STORAGE_WORKSPACE_KEY, JSON.stringify(data));
    } catch {
      // ignore
    }
  }, [firebaseUser, platformProfiles, channels, outputs, items, winning, metrics, agentConfigs]);

  const safeParseJson = useCallback(async (res: Response): Promise<Record<string, any>> => {
    const parsed = await readResponseJsonSafe<Record<string, any>>(res, 'Máy chủ Agent API');
    if (parsed.ok) {
      return parsed.data && typeof parsed.data === 'object' ? parsed.data : {};
    }
    return {
      error:
        res.status === 403
          ? 'Tài khoản chưa được cấp quyền'
          : parsed.error,
      code: res.status === 403 ? 'FORBIDDEN_EMAIL' : undefined,
      retryable: parsed.isTransient || res.status === 200
    };
  }, []);

  // Mục 7: Dùng getIdToken(false) mặc định, chỉ làm mới token khi hết hạn
  const getAuthHeaders = useCallback(async (forceRefresh = false): Promise<Record<string, string>> => {
    return getFirebaseAuthHeaders(forceRefresh);
  }, []);

  const fetchServerStatus = useCallback(async () => {
    try {
      const headers = await getAuthHeaders(false);
      if (!headers['X-Firebase-Token']) return;
      const res = await fetchWithFirebaseAuth('/api/status');
      if (res.status === 403) {
        const body = await safeParseJson(res);
        setForbiddenEmailInfo({
          email: String(body.email || auth.currentUser?.email || ''),
          message: String(body.message || 'Tài khoản chưa được cấp quyền')
        });
        return;
      }
      if (res.ok) {
        const data = (await safeParseJson(res)) as SystemStatusResponse;
        if (data && typeof data.dailyRunLimit === 'number') {
          setStatusData(data);
        }
      }
    } catch {
      // ignore
    }
  }, [getAuthHeaders, safeParseJson]);

  useEffect(() => {
    if (activeTab === 'agent_settings' || activeTab === 'status') {
      void fetchServerStatus();
    }
  }, [activeTab, fetchServerStatus]);

  // Theo dõi trạng thái phiên đăng nhập / kết nối Google theo thời gian thực để cảnh báo trước khi hết hạn
  useEffect(() => {
    let prevPhase = getGoogleSessionStatus().phase;
    const unsub = subscribeGoogleSessionStatus((status) => {
      setGoogleSessionStatus(status);
      if (status.phase !== prevPhase) {
        prevPhase = status.phase;
        setDismissedSessionWarningPhase(null);
      }
    });
    return unsub;
  }, []);

  const handleRefreshGoogleSessionInPlace = useCallback(async () => {
    setIsRefreshingGoogleSession(true);
    try {
      setAuthErrorMsg(null);
      if (auth.currentUser) {
        await auth.currentUser.getIdToken(true).catch(() => undefined);
      }
      await refreshGoogleDriveSession();
      setGoogleSessionStatus(getGoogleSessionStatus());
      setDismissedSessionWarningPhase(null);
      setSessionRefreshToastMsg(
        'Đã làm mới phiên đăng nhập Google thành công (60 phút) — Toàn bộ dữ liệu đang làm việc được giữ nguyên.'
      );
      window.setTimeout(() => {
        setSessionRefreshToastMsg((prev) =>
          prev?.includes('Đã làm mới phiên đăng nhập Google') ? null : prev
        );
      }, 4500);
    } catch (err) {
      setAuthErrorMsg(
        err instanceof Error ? err.message : 'Không thể làm mới phiên đăng nhập Google.'
      );
    } finally {
      setIsRefreshingGoogleSession(false);
    }
  }, []);

  // Lắng nghe trạng thái đăng nhập Firebase Auth (kèm bộ bảo vệ quá hạn để không bao giờ kẹt màn hình chờ)
  useEffect(() => {
    let settled = false;
    const failsafeTimer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        setAuthReady(true);
      }
    }, INITIAL_HYDRATION_FAILSAFE_MS);

    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setForbiddenEmailInfo(null);
      setAuthErrorMsg(null);
      loadedChannelSummaryRef.current.clear();
      loadedChannelSubcollectionsRef.current.clear();

      if (user) {
        try {
          const verifyRes = await fetchWithFirebaseAuth('/api/auth/verify');
          const verifyBody = await safeParseJson(verifyRes);

          if (verifyRes.status === 403 || verifyBody.code === 'FORBIDDEN_EMAIL') {
            setForbiddenEmailInfo({
              email: String(verifyBody.email || user.email || ''),
              message: String(verifyBody.message || 'Tài khoản chưa được cấp quyền')
            });
            settled = true;
            window.clearTimeout(failsafeTimer);
            setAuthReady(true);
            return;
          }

          // Đảm bảo lấy đúng UID phiên xác thực hiện hành (firebaseUser.uid)
          const targetUid = auth.currentUser?.uid || user.uid;
          setFirestoreActiveOperation('1. Đăng nhập & Tải Workspace');

          // Tải dữ liệu từ Firestore của người dùng (users/{uid}/...) và dữ liệu local trước khi đăng nhập
          const preferredChannelId = readSavedSelectedChannelId() || null;
          const ws = await loadFirestoreWorkspace(targetUid, preferredChannelId);
          const localWs = loadLocalWorkspace();
          const presetProfiles = getPresetPlatformProfiles(targetUid);
          const fallbackChannels = createInitialChannels(
            ws.platformProfiles.length > 0 ? ws.platformProfiles : presetProfiles,
            targetUid
          );

          const { workspace: reconciled, toPersist } = reconcileWorkspaceForAuthenticatedUser({
            authUid: targetUid,
            remoteWs: ws,
            localWs,
            presetPlatformProfiles: presetProfiles,
            initialChannelsFallback: fallbackChannels
          });

          const runReconcileWrite = async <T,>(label: string, list: T[], writer: (item: T) => Promise<void>) => {
            for (const entry of list) {
              if (isFirestoreWriteQuotaExhausted()) {
                console.warn('[FirestoreWriteGuard] Dừng đồng bộ đăng nhập vì đã hết hạn mức ghi hôm nay.');
                break;
              }
              try {
                await writer(entry);
              } catch (e) {
                if (isFirestoreResourceExhaustedError(e)) {
                  tripFirestoreWriteQuotaCircuitBreaker();
                  console.warn(`[FirestoreWriteGuard] Dừng đồng bộ ${label} do lỗi resource-exhausted.`);
                  break;
                }
                console.warn(`Skipped syncing ${label} on login:`, e);
              }
            }
          };

          await runReconcileWrite('platformProfile', toPersist.platformProfiles, (p) =>
            saveFirestorePlatformProfile(targetUid, p)
          );
          await runReconcileWrite('channel', toPersist.channels, (ch) =>
            saveFirestoreChannel(targetUid, ch)
          );
          await runReconcileWrite('output', toPersist.outputs, (out) =>
            saveFirestoreOutput(targetUid, out)
          );
          await runReconcileWrite('item', toPersist.items, (it) =>
            saveFirestoreCalendarItem(targetUid, it)
          );
          await runReconcileWrite('winning item', toPersist.winning, (win) =>
            saveFirestoreWinningItem(targetUid, win)
          );
          await runReconcileWrite('metric', toPersist.metrics, (met) =>
            saveFirestoreMetricEntry(targetUid, met)
          );
          await runReconcileWrite('agentConfig', toPersist.agentConfigs, (ac) =>
            saveFirestoreAgentConfig(targetUid, ac)
          );

          // Đồng bộ lại localStorage để xóa bỏ hoàn toàn ownerId = 'local' cũ
          try {
            localStorage.setItem(
              LOCAL_STORAGE_WORKSPACE_KEY,
              JSON.stringify(reconciled)
            );
          } catch {
            // ignore
          }

          setPlatformProfiles(reconciled.platformProfiles);
          setChannels(reconciled.channels);
          setOutputs(reconciled.outputs);
          setItems(reconciled.items);
          setWinning(reconciled.winning);
          setMetrics(reconciled.metrics);
          setAgentConfigs(reconciled.agentConfigs);
          setSelectedChannelId((prev) =>
            resolvePersistedChannelId({
              channels: reconciled.channels,
              currentSelectedId: prev,
              savedSelectedId: preferredChannelId || readSavedSelectedChannelId()
            })
          );

          await fetchServerStatus();
        } catch (err) {
          const rawErr = err instanceof Error ? err.message : String(err);
          setAuthErrorMsg(translateFirestoreErrorToVietnamese(err) || rawErr);
        }
      } else {
        const localWs = loadLocalWorkspace();
        setPlatformProfiles(localWs.platformProfiles);
        setChannels(localWs.channels);
        setOutputs(localWs.outputs);
        setItems(localWs.items);
        setWinning(localWs.winning);
        setMetrics(localWs.metrics);
        setAgentConfigs(localWs.agentConfigs);
        setSelectedChannelId((prev) =>
          resolvePersistedChannelId({
            channels: localWs.channels,
            currentSelectedId: prev,
            savedSelectedId: readSavedSelectedChannelId()
          })
        );
        await fetchServerStatus();
      }
      settled = true;
      window.clearTimeout(failsafeTimer);
      setAuthReady(true);
    });

    return () => {
      settled = true;
      window.clearTimeout(failsafeTimer);
      unsub();
    };
  }, [fetchServerStatus]);

  const activeChannelsList = useMemo(() => {
    return channels.filter((c) => c.status === 'active');
  }, [channels]);

  const availableFilterPlatforms = useMemo(() => {
    const platIds = new Set(activeChannelsList.map((c) => c.platformId));
    return platformProfiles.filter((p) => platIds.has(p.id));
  }, [activeChannelsList, platformProfiles]);

  const availableFilterChannelTypes = useMemo(() => {
    const types = new Set<string>();
    for (const ch of activeChannelsList) {
      if (
        channelFilterPlatformId !== 'all' &&
        ch.platformId !== channelFilterPlatformId
      ) {
        continue;
      }
      if (ch.channelType?.trim()) {
        types.add(ch.channelType.trim());
      }
    }
    return Array.from(types);
  }, [activeChannelsList, channelFilterPlatformId]);

  const isChannelSearchBusy =
    isChannelSearchFiltering ||
    isChannelSearchDebouncing ||
    isChannelSearchDebouncePending(channelSearchQuery, debouncedChannelSearchQuery);

  // Đồng bộ dữ liệu workspace lên bộ chỉ mục tìm kiếm & thống kê phía server (/api/search/sync)
  // Gom nhóm bằng debounce 500ms + so khớp payload để tránh bắn nhiều POST liên tiếp lúc khởi tạo
  const lastSearchSyncPayloadRef = useRef<string>('');
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const lightweightOutputs = outputs.map((o) => ({
        id: o.id,
        ownerId: o.ownerId,
        channelId: o.channelId,
        agentId: o.agentId,
        itemId: o.itemId,
        version: o.version,
        status: o.status,
        inherited: o.inherited,
        createdAt: o.createdAt,
        approvedAt: o.approvedAt,
        platformIdAtCreation: o.platformIdAtCreation
      }));
      const serializedBody = JSON.stringify({
        channels,
        items,
        platformProfiles,
        outputs: lightweightOutputs
      });
      if (serializedBody === lastSearchSyncPayloadRef.current) {
        return;
      }
      lastSearchSyncPayloadRef.current = serializedBody;
      fetchWithFirebaseAuth('/api/search/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: serializedBody,
        signal: controller.signal
      }).catch(() => {
        // Cho phép thử lại lần sau nếu đồng bộ nền lỗi mạng
        if (lastSearchSyncPayloadRef.current === serializedBody) {
          lastSearchSyncPayloadRef.current = '';
        }
      });
    }, 500);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [channels, items, platformProfiles, outputs]);

  const hasActiveChannelFilter =
    channelSearchQuery.trim().length > 0 ||
    debouncedChannelSearchQuery.trim().length > 0 ||
    channelFilterPlatformId !== 'all' ||
    channelFilterChannelType !== 'all';

  const filteredActiveChannels = useMemo(() => {
    return filterChannelsBySearchQuery(
      channels,
      platformProfiles,
      debouncedChannelSearchQuery,
      false,
      {
        platformId: channelFilterPlatformId,
        channelType: channelFilterChannelType
      }
    );
  }, [
    channels,
    platformProfiles,
    debouncedChannelSearchQuery,
    channelFilterPlatformId,
    channelFilterChannelType
  ]);

  // Đảm bảo selectedChannelId luôn trỏ tới một kênh hợp lệ
  const activeChannel = useMemo(() => {
    return (
      channels.find((c) => c.id === selectedChannelId) ||
      channels.find((c) => c.status === 'active') ||
      channels[0]
    );
  }, [channels, selectedChannelId]);

  // Cập nhật danh sách 3 ID kênh truy cập gần đây nhất (MRU) mỗi khi kênh đang chọn thay đổi
  useEffect(() => {
    if (!authReady || !activeChannel?.id || activeChannel.status !== 'active') return;
    setRecentChannelIds((prev) => updateRecentChannelIds(prev, activeChannel.id, 3));
  }, [authReady, activeChannel?.id, activeChannel?.status]);

  // Đăng ký ngữ cảnh lịch sản xuất cho bộ đối soát 2 chiều Google Drive (giữ đúng ngày/chủ đề ở mọi tab kể cả sau F5)
  useEffect(() => {
    if (!activeChannel?.id) return;
    const channelItemsForContext = items.filter((it) => it.channelId === activeChannel.id);
    if (channelItemsForContext.length > 0) {
      registerChannelCalendarItemsContext(
        activeChannel.id,
        activeChannel.name,
        channelItemsForContext
      );
    }
  }, [activeChannel?.id, activeChannel?.name, items]);

  // Mục 3.5: Quản lý tối đa 2 listener realtime có chọn lọc (danh sách kênh ổn định theo uid + state/pipeline của kênh đang mở)
  const activeChannelPlatformIdRef = useRef<string | undefined>(activeChannel?.platformId);
  activeChannelPlatformIdRef.current = activeChannel?.platformId;

  useEffect(() => {
    if (!firebaseUser?.uid) {
      unsubscribeAllRealtimeListeners();
    }
    return () => {
      unsubscribeAllRealtimeListeners();
    };
  }, [firebaseUser?.uid]);

  useEffect(() => {
    const authUid = auth.currentUser?.uid || firebaseUser?.uid;
    if (!authUid) return;
    return subscribeSelectiveWorkspaceListeners({
      uid: authUid,
      activeChannelId: activeChannel?.id || null,
      onChannelsUpdate: (liveChannels) => {
        if (liveChannels.length > 0) {
          setChannels(liveChannels);
        }
      },
      onPipelineStateUpdate: (summary) => {
        const currentPlatformId = activeChannelPlatformIdRef.current;
        if (!summary || !currentPlatformId) return;
        const extracted = extractOutputsFromPipelineStateSummary(summary, currentPlatformId);
        if (extracted.length > 0) {
          setOutputs((prev) => {
            const other = prev.filter((o) => o.channelId !== summary.channelId);
            const mergedMap = new Map<string, AgentOutput>();
            for (const o of prev.filter((x) => x.channelId === summary.channelId)) mergedMap.set(o.id, o);
            for (const o of extracted) {
              if (o.status === 'approved' && (o.itemId ?? null) === null) {
                for (const [id, existing] of mergedMap.entries()) {
                  if (
                    id !== o.id &&
                    existing.agentId === o.agentId &&
                    (existing.itemId ?? null) === null &&
                    existing.status === 'approved'
                  ) {
                    mergedMap.set(id, { ...existing, status: 'draft' });
                  }
                }
              }
              mergedMap.set(o.id, o);
            }
            const refreshedChannelOutputs = applyReadTimeStalenessToOutputs(
              Array.from(mergedMap.values()),
              currentPlatformId
            );
            return [...other, ...refreshedChannelOutputs];
          });
        }
        const extractedItems = extractItemsFromPipelineStateSummary(summary, authUid);
        if (extractedItems.length > 0) {
          setItems((prev) => {
            const other = prev.filter((i) => i.channelId !== summary.channelId);
            const prevByChannel = new Map<string, CalendarItem>();
            for (const i of prev.filter((x) => x.channelId === summary.channelId)) {
              prevByChannel.set(i.id, i);
            }
            const mergedChannel = extractedItems.map((summaryItem) => {
              const prevItem = prevByChannel.get(summaryItem.id);
              if (!prevItem) return summaryItem;
              const isResetToIdea = summaryItem.status === 'idea';
              return {
                ...prevItem,
                ...summaryItem,
                goal: summaryItem.goal || prevItem.goal,
                pillar: summaryItem.pillar || prevItem.pillar,
                publishedAt: isResetToIdea
                  ? null
                  : 'publishedAt' in summaryItem
                    ? summaryItem.publishedAt
                    : prevItem.publishedAt,
                publishedUrl: isResetToIdea
                  ? null
                  : 'publishedUrl' in summaryItem
                    ? summaryItem.publishedUrl
                    : prevItem.publishedUrl,
                createdAt: prevItem.createdAt || summaryItem.createdAt
              };
            });
            const { items: deduped } = deduplicateChannelCalendarItems(mergedChannel);
            return [...other, ...deduped];
          });
        }
      }
    });
  }, [activeChannel?.id, firebaseUser?.uid]);

  // Mục 3.1 & 5: Khi đổi sang kênh khác hoặc mở Tổng quan/Pipeline, chỉ đọc 1 tài liệu tóm tắt state/pipeline (1 read)
  useEffect(() => {
    const authUid = auth.currentUser?.uid || firebaseUser?.uid;
    if (!authUid || !activeChannel?.id) return;
    const fbFlags = getFirebaseOptimizationFlags();

    if (fbFlags.enablePipelineStateSummaryDoc) {
      if (!loadedChannelSummaryRef.current.has(activeChannel.id)) {
        loadedChannelSummaryRef.current.add(activeChannel.id);
        setFirestoreActiveOperation('4. Đổi sang kênh khác rồi quay lại');
        loadChannelPipelineStateSummary(authUid, activeChannel.id)
          .then((res) => {
            if (!res || !res.summary) return;
            const extracted =
              res.outputs.length > 0
                ? res.outputs
                : extractOutputsFromPipelineStateSummary(
                    res.summary,
                    activeChannel.platformId
                  );
            if (extracted.length > 0) {
              setOutputs((prev) => {
                const other = prev.filter((o) => o.channelId !== activeChannel.id);
                const mergedMap = new Map<string, AgentOutput>();
                for (const o of prev.filter((x) => x.channelId === activeChannel.id)) {
                  mergedMap.set(o.id, o);
                }
                for (const o of extracted) mergedMap.set(o.id, o);
                return [...other, ...Array.from(mergedMap.values())];
              });
            }
            const extractedItems =
              res.items.length > 0
                ? res.items
                : extractItemsFromPipelineStateSummary(res.summary, authUid);
            if (extractedItems.length > 0) {
              setItems((prev) => {
                const other = prev.filter((i) => i.channelId !== activeChannel.id);
                const prevByChannel = new Map<string, CalendarItem>();
                for (const i of prev.filter((x) => x.channelId === activeChannel.id)) {
                  prevByChannel.set(i.id, i);
                }
                const mergedChannel = extractedItems.map((summaryItem) => {
                  const prevItem = prevByChannel.get(summaryItem.id);
                  if (!prevItem) return summaryItem;
                  return {
                    ...prevItem,
                    ...summaryItem,
                    goal: summaryItem.goal || prevItem.goal,
                    pillar: summaryItem.pillar || prevItem.pillar,
                    publishedAt: summaryItem.publishedAt ?? prevItem.publishedAt,
                    publishedUrl: summaryItem.publishedUrl ?? prevItem.publishedUrl,
                    createdAt: prevItem.createdAt || summaryItem.createdAt
                  };
                });
                const { items: deduped } = deduplicateChannelCalendarItems(mergedChannel);
                return [...other, ...deduped];
              });
            }
          })
          .catch(() => {
            // ignore
          });
      }
    }

    // Chỉ tải toàn bộ subcollections (items, winning, metrics, outputs đầy đủ) khi mở các tab Giai đoạn 2 / Sao lưu hoặc khi tắt tối ưu 3.1
    const needsFullSubcollections =
      !fbFlags.enablePipelineStateSummaryDoc ||
      activeTab === 'calendar' ||
      activeTab === 'winning' ||
      activeTab === 'analytics' ||
      activeTab === 'convert' ||
      activeTab === 'backup';

    if (!needsFullSubcollections) return;
    if (loadedChannelSubcollectionsRef.current.has(activeChannel.id)) return;
    loadedChannelSubcollectionsRef.current.add(activeChannel.id);
    if (!fbFlags.enablePipelineStateSummaryDoc) {
      setFirestoreActiveOperation('4. Đổi sang kênh khác rồi quay lại');
    }

    loadFirestoreChannelSubcollections(authUid, activeChannel.id)
      .then((sub) => {
        setOutputs((prev) => {
          const other = prev.filter((o) => o.channelId !== activeChannel.id);
          const mergedMap = new Map<string, AgentOutput>();
          for (const o of prev.filter((x) => x.channelId === activeChannel.id)) mergedMap.set(o.id, o);
          for (const o of sub.outputs) mergedMap.set(o.id, o);
          return [...other, ...Array.from(mergedMap.values())];
        });
        setItems((prev) => {
          const other = prev.filter((i) => i.channelId !== activeChannel.id);
          const mergedMap = new Map<string, CalendarItem>();
          for (const i of prev.filter((x) => x.channelId === activeChannel.id)) mergedMap.set(i.id, i);
          for (const i of sub.items) mergedMap.set(i.id, i);
          const { items: deduped } = deduplicateChannelCalendarItems(Array.from(mergedMap.values()));
          return [...other, ...deduped];
        });
        setWinning((prev) => {
          const other = prev.filter((w) => w.channelId !== activeChannel.id);
          const mergedMap = new Map<string, WinningItem>();
          for (const w of prev.filter((x) => x.channelId === activeChannel.id)) mergedMap.set(w.id, w);
          for (const w of sub.winning) mergedMap.set(w.id, w);
          return [...other, ...Array.from(mergedMap.values())];
        });
        setMetrics((prev) => {
          const other = prev.filter((m) => m.channelId !== activeChannel.id);
          const mergedMap = new Map<string, MetricEntry>();
          for (const m of prev.filter((x) => x.channelId === activeChannel.id)) mergedMap.set(m.id, m);
          for (const m of sub.metrics) mergedMap.set(m.id, m);
          return [...other, ...Array.from(mergedMap.values())];
        });
      })
      .catch(() => {
        // ignore
      });
  }, [activeChannel?.id, activeChannel?.platformId, activeTab, firebaseUser?.uid]);

  const recentChannelsList = useMemo(() => {
    return resolveRecentChannels(recentChannelIds, channels, 3);
  }, [recentChannelIds, channels]);

  // Bản đồ siêu dữ liệu Hover Card / Tooltip cho từng kênh trong menu tìm kiếm (tổng kết quả AI, ngày hoạt động gần nhất)
  const channelHoverMetadataMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeChannelHoverMetadata>>();
    for (const ch of channels) {
      map.set(ch.id, computeChannelHoverMetadata(ch, outputs, items));
    }
    return map;
  }, [channels, outputs, items]);

  const hoveredDropdownChannel = useMemo(() => {
    if (!hoveredDropdownChannelId) return null;
    return channels.find((c) => c.id === hoveredDropdownChannelId) || null;
  }, [channels, hoveredDropdownChannelId]);

  const channelSearchLoadingMeta = useMemo(() => {
    return buildChannelSearchLoadingMeta({
      rawQuery: channelSearchQuery,
      platformId: channelFilterPlatformId,
      channelType: channelFilterChannelType,
      totalActiveCount: activeChannelsList.length,
      maxSkeletonRows: 3
    });
  }, [
    channelSearchQuery,
    channelFilterPlatformId,
    channelFilterChannelType,
    activeChannelsList.length
  ]);

  const activePlatformProfile = useMemo(() => {
    if (!activeChannel) return platformProfiles.find((p) => p.isDefault) || platformProfiles[0];
    return (
      platformProfiles.find((p) => p.id === activeChannel.platformId) ||
      platformProfiles.find((p) => p.isDefault) ||
      platformProfiles[0]
    );
  }, [activeChannel, platformProfiles]);

  const getAuthenticatedUid = useCallback((): string | null => {
    return auth.currentUser?.uid || firebaseUser?.uid || null;
  }, [firebaseUser]);

  const getCurrentOwnerId = useCallback((): string => {
    return getAuthenticatedUid() || 'local';
  }, [getAuthenticatedUid]);

  const channelCharactersRef = useRef<ChannelCharacter[]>([]);
  useEffect(() => {
    channelCharactersRef.current = channelCharacters;
  }, [channelCharacters]);

  // Tải Thư viện Nhân vật (Channel Character Bible) theo Kênh đang chọn (Local cache tức thì + đồng bộ Firestore nếu đã đăng nhập)
  useEffect(() => {
    const channelId = activeChannel?.id;
    if (!channelId) {
      setChannelCharacters([]);
      return;
    }

    let cancelled = false;
    const localCached = loadLocalChannelCharactersCache<ChannelCharacter>(channelId);
    setChannelCharacters(localCached);

    const authUid = auth.currentUser?.uid || firebaseUser?.uid || null;
    if (!authUid) return;

    loadFirestoreChannelCharacters(authUid, channelId)
      .then((remoteChars) => {
        if (cancelled) return;
        setChannelCharacters((prev) => {
          const mergedMap = new Map<string, ChannelCharacter>();
          const putNewest = (c: ChannelCharacter) => {
            const existing = mergedMap.get(c.id);
            if (!existing) {
              mergedMap.set(c.id, c);
              return;
            }
            const existingTime = Date.parse(existing.updatedAt || '') || 0;
            const incomingTime = Date.parse(c.updatedAt || '') || 0;
            if (incomingTime >= existingTime) {
              mergedMap.set(c.id, c);
            }
          };
          for (const c of localCached) putNewest(c);
          for (const c of prev) putNewest(c);
          for (const c of remoteChars) putNewest(c);
          const merged = Array.from(mergedMap.values()).sort((a, b) =>
            a.code.localeCompare(b.code)
          );
          saveLocalChannelCharactersCache(channelId, merged);
          return merged;
        });
      })
      .catch(() => {
        // Giữ dữ liệu cache cục bộ khi chưa có kết nối Firestore
      });

    return () => {
      cancelled = true;
    };
  }, [activeChannel?.id, firebaseUser?.uid]);

  const handleSaveCharacter = useCallback(
    async (character: ChannelCharacter) => {
      if (!activeChannel) return;
      const authUid = getAuthenticatedUid();
      const normalized: ChannelCharacter = {
        ...character,
        ownerId: authUid || character.ownerId || 'local',
        channelId: activeChannel.id
      };

      setChannelCharacters((prev) => {
        const exists = prev.some((c) => c.id === normalized.id);
        const next = exists
          ? prev.map((c) => (c.id === normalized.id ? normalized : c))
          : [...prev, normalized];
        next.sort((a, b) => a.code.localeCompare(b.code));
        channelCharactersRef.current = next;
        saveLocalChannelCharactersCache(activeChannel.id, next);
        return next;
      });

      if (authUid) {
        await saveFirestoreChannelCharacter(authUid, normalized);
      }
    },
    [activeChannel, getAuthenticatedUid]
  );

  const autoSyncCharactersFromItemOutputs = useCallback(
    (params: {
      channelId: string;
      imageResult?: Record<string, unknown> | null;
      scriptResult?: Record<string, unknown> | null;
      imageOutputUpdatedAt?: string | null;
    }) => {
      const { channelId, imageResult, scriptResult, imageOutputUpdatedAt = null } = params;
      if (!activeChannel || activeChannel.id !== channelId) return;
      if (!imageResult && !scriptResult) return;

      const ownerId = getCurrentOwnerId();
      const existing = channelCharactersRef.current.filter((c) => c.channelId === channelId);
      const syncResult = extractAutoSyncCharactersFromOutputs({
        imageResult,
        scriptResult,
        existingCharacters: existing,
        channelId,
        ownerId,
        imageOutputUpdatedAt
      });
      if (syncResult.toUpsert.length === 0) return;

      channelCharactersRef.current = syncResult.mergedCharacters;
      for (const ch of syncResult.toUpsert) {
        void handleSaveCharacter(ch).catch(() => undefined);
      }
    },
    [activeChannel, getCurrentOwnerId, handleSaveCharacter]
  );

  const handleDeleteCharacter = useCallback(
    async (characterId: string) => {
      if (!activeChannel) return;
      const authUid = getAuthenticatedUid();

      setChannelCharacters((prev) => {
        const next = prev.filter((c) => c.id !== characterId);
        saveLocalChannelCharactersCache(activeChannel.id, next);
        return next;
      });

      if (authUid) {
        await deleteFirestoreChannelCharacter(authUid, activeChannel.id, characterId);
      }
    },
    [activeChannel, getAuthenticatedUid]
  );

  // Thư viện Bối cảnh khóa ảnh (Location Bible) & Khóa Phong cách toàn tập theo Kênh
  const channelLocationsRef = useRef<ChannelLocation[]>([]);
  useEffect(() => {
    channelLocationsRef.current = channelLocations;
  }, [channelLocations]);

  useEffect(() => {
    const channelId = activeChannel?.id;
    if (!channelId) {
      setChannelLocations([]);
      setLocalStyleLockOverride(null);
      return;
    }

    let cancelled = false;
    const localCachedLocs = loadLocalChannelLocationsCache<ChannelLocation>(channelId);
    setChannelLocations(localCachedLocs);
    const localCachedStyle = loadLocalChannelStyleLockCache<ChannelStyleLock>(channelId);
    setLocalStyleLockOverride(localCachedStyle);

    const authUid = auth.currentUser?.uid || firebaseUser?.uid || null;
    if (!authUid) return;

    loadFirestoreChannelLocations(authUid, channelId)
      .then((remoteLocs) => {
        if (cancelled) return;
        setChannelLocations((prev) => {
          const mergedMap = new Map<string, ChannelLocation>();
          const putNewest = (loc: ChannelLocation) => {
            const existing = mergedMap.get(loc.id);
            if (!existing) {
              mergedMap.set(loc.id, loc);
              return;
            }
            const existingTime = Date.parse(existing.updatedAt || '') || 0;
            const incomingTime = Date.parse(loc.updatedAt || '') || 0;
            if (incomingTime >= existingTime) {
              mergedMap.set(loc.id, loc);
            }
          };
          for (const l of localCachedLocs) putNewest(l);
          for (const l of prev) putNewest(l);
          for (const l of remoteLocs) putNewest(l);
          const merged = Array.from(mergedMap.values()).sort((a, b) =>
            a.code.localeCompare(b.code)
          );
          saveLocalChannelLocationsCache(channelId, merged);
          return merged;
        });
      })
      .catch(() => {
        // Giữ dữ liệu cache cục bộ khi chưa có kết nối Firestore
      });

    return () => {
      cancelled = true;
    };
  }, [activeChannel?.id, firebaseUser?.uid]);

  const activeStyleLock = useMemo<ChannelStyleLock | null>(() => {
    const profileLock = activeChannel?.profile?.styleLock || null;
    if (!profileLock && !localStyleLockOverride) return null;
    if (!profileLock) return localStyleLockOverride;
    if (!localStyleLockOverride) return profileLock;
    const pTime = Date.parse(profileLock.updatedAt || '') || 0;
    const lTime = Date.parse(localStyleLockOverride.updatedAt || '') || 0;
    return lTime > pTime ? localStyleLockOverride : profileLock;
  }, [activeChannel?.profile?.styleLock, localStyleLockOverride]);

  const handleSaveLocation = useCallback(
    async (location: ChannelLocation) => {
      if (!activeChannel) return;
      const authUid = getAuthenticatedUid();
      const normalized: ChannelLocation = {
        ...location,
        ownerId: authUid || location.ownerId || 'local',
        channelId: activeChannel.id
      };

      setChannelLocations((prev) => {
        const exists = prev.some((l) => l.id === normalized.id);
        const next = exists
          ? prev.map((l) => (l.id === normalized.id ? normalized : l))
          : [...prev, normalized];
        next.sort((a, b) => a.code.localeCompare(b.code));
        channelLocationsRef.current = next;
        saveLocalChannelLocationsCache(activeChannel.id, next);
        return next;
      });

      if (authUid) {
        await saveFirestoreChannelLocation(authUid, normalized);
      }
    },
    [activeChannel, getAuthenticatedUid]
  );

  const handleDeleteLocation = useCallback(
    async (locationId: string) => {
      if (!activeChannel) return;
      const authUid = getAuthenticatedUid();

      setChannelLocations((prev) => {
        const next = prev.filter((l) => l.id !== locationId);
        channelLocationsRef.current = next;
        saveLocalChannelLocationsCache(activeChannel.id, next);
        return next;
      });

      if (authUid) {
        await deleteFirestoreChannelLocation(authUid, activeChannel.id, locationId);
      }
    },
    [activeChannel, getAuthenticatedUid]
  );

  const autoSyncLocationsFromItemOutputs = useCallback(
    (params: {
      channelId: string;
      imageResult?: Record<string, unknown> | null;
      imageOutputUpdatedAt?: string | null;
    }) => {
      const { channelId, imageResult, imageOutputUpdatedAt = null } = params;
      if (!activeChannel || activeChannel.id !== channelId) return;
      if (!imageResult) return;

      const ownerId = getCurrentOwnerId();
      const existing = channelLocationsRef.current.filter((l) => l.channelId === channelId);
      const syncResult = extractAutoSyncLocationsFromOutputs({
        imageResult,
        existingLocations: existing,
        channelId,
        ownerId,
        imageOutputUpdatedAt
      });
      if (syncResult.toUpsert.length === 0) return;

      channelLocationsRef.current = syncResult.mergedLocations;
      for (const loc of syncResult.toUpsert) {
        void handleSaveLocation(loc).catch(() => undefined);
      }
    },
    [activeChannel, getCurrentOwnerId, handleSaveLocation]
  );

  // Các hàm CRUD Kênh
  const handleCreateChannel = async (params: {
    name: string;
    platformId: string;
    channelType: string;
    targetDurationPreset?: VideoDurationPreset;
    targetDurationCustomSec?: number;
  }) => {
    const authUid = getAuthenticatedUid();
    const ownerId = authUid || 'local';
    const nowIso = new Date().toISOString();
    const baseProfile = createDefaultChannelProfile();
    const nextProfile =
      params.targetDurationPreset && params.targetDurationPreset !== 'auto'
        ? {
            ...baseProfile,
            targetDurationPreset: params.targetDurationPreset,
            ...(params.targetDurationPreset === 'custom'
              ? {
                  targetDurationCustomSec: clampCustomDurationSec(
                    params.targetDurationCustomSec,
                    DEFAULT_CUSTOM_DURATION_SEC
                  )
                }
              : {})
          }
        : baseProfile;
    const newCh: Channel = {
      id: `ch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId,
      name: params.name,
      platformId: params.platformId,
      channelType: params.channelType,
      status: 'active',
      profile: nextProfile,
      createdAt: nowIso,
      updatedAt: nowIso,
      schemaVersion: SCHEMA_VERSION
    };

    if (authUid) {
      await saveFirestoreChannel(authUid, newCh);
    }
    setChannels((prev) => [...prev, newCh]);
    setSelectedChannelId(newCh.id);
    setAgentErrors({});
  };

  // Mục 3.4: Chỉ ghi các trường thật sự thay đổi bằng updateDoc; nếu không có trường nào đổi thì không ghi (0 writes)
  const handleUpdateChannel = async (updated: Channel) => {
    const authUid = getAuthenticatedUid();
    const ownerId = authUid || updated.ownerId || 'local';
    const existing = channels.find((c) => c.id === updated.id);
    const partialFields = computeChangedChannelFields(existing, updated);

    if (!partialFields) {
      // Không có trường nào thay đổi -> không ghi lên Firestore (0 writes)
      return;
    }

    const nowIso = partialFields.updatedAt || updated.updatedAt || new Date().toISOString();

    if (authUid) {
      setFirestoreActiveOperation('9. Sửa và lưu Hồ sơ kênh');
      await updateFirestoreChannelPartial(authUid, updated.id, partialFields);
    }
    setChannels((prev) =>
      prev.map((c) =>
        c.id === updated.id
          ? { ...updated, ownerId, updatedAt: nowIso, schemaVersion: SCHEMA_VERSION }
          : c
      )
    );
  };

  const handleSaveStyleLock = useCallback(
    async (nextLock: ChannelStyleLock) => {
      if (!activeChannel) return;
      saveLocalChannelStyleLockCache(activeChannel.id, nextLock);
      setLocalStyleLockOverride(nextLock);
      const updatedChannel: Channel = {
        ...activeChannel,
        profile: {
          ...activeChannel.profile,
          styleLock: nextLock
        },
        updatedAt: new Date().toISOString()
      };
      await handleUpdateChannel(updatedChannel);
    },
    [activeChannel]
  );

  const handleDuplicateChannel = async (source: Channel) => {
    const authUid = getAuthenticatedUid();
    const ownerId = authUid || 'local';
    const nowIso = new Date().toISOString();
    const dupCh: Channel = {
      ...source,
      id: `ch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId,
      name: `${source.name} (Bản sao)`,
      createdAt: nowIso,
      updatedAt: nowIso,
      schemaVersion: SCHEMA_VERSION
    };
    if (authUid) {
      await saveFirestoreChannel(authUid, dupCh);
    }
    setChannels((prev) => [...prev, dupCh]);
    setSelectedChannelId(dupCh.id);
  };

  const handleToggleArchiveChannel = async (target: Channel) => {
    const authUid = getAuthenticatedUid();
    const ownerId = authUid || target.ownerId || 'local';
    const nextStatus = target.status === 'active' ? 'archived' : 'active';
    const nowIso = new Date().toISOString();
    if (authUid) {
      await updateFirestoreChannelPartial(authUid, target.id, {
        status: nextStatus,
        updatedAt: nowIso
      });
    }
    setChannels((prev) =>
      prev.map((c) =>
        c.id === target.id ? { ...c, ownerId, status: nextStatus, updatedAt: nowIso } : c
      )
    );
  };

  // Mục 3.7: Xóa kênh kèm dọn sạch các subcollection (gọi server route + writeBatch cascade)
  const handleDeleteChannel = async (channelId: string) => {
    const authUid = getAuthenticatedUid();
    const chOutputs = outputs.filter((o) => o.channelId === channelId);
    const chItems = items.filter((i) => i.channelId === channelId);
    const chWins = winning.filter((w) => w.channelId === channelId);
    const chMetrics = metrics.filter((m) => m.channelId === channelId);

    if (authUid) {
      void fetchWithFirebaseAuth('/api/channel/delete', {
        method: 'POST',
        body: JSON.stringify({ channelId })
      }).catch(() => {
        // ignore if server Admin SDK does not have direct credentials
      });
      await deleteFirestoreChannelCascade(authUid, channelId, {
        outputIds: chOutputs.map((o) => o.id),
        itemIds: chItems.map((i) => i.id),
        winIds: chWins.map((w) => w.id),
        metricIds: chMetrics.map((m) => m.id)
      });
    }

    const nextChannels = channels.filter((c) => c.id !== channelId);
    setChannels(nextChannels);
    setOutputs((prev) => prev.filter((o) => o.channelId !== channelId));
    setItems((prev) => prev.filter((i) => i.channelId !== channelId));
    setWinning((prev) => prev.filter((w) => w.channelId !== channelId));
    setMetrics((prev) => prev.filter((m) => m.channelId !== channelId));

    if (selectedChannelId === channelId) {
      setSelectedChannelId(resolvePersistedChannelId({ channels: nextChannels }));
    }
  };

  // Các hàm CRUD Hồ sơ Nền tảng
  const handleSavePlatform = async (profile: PlatformProfile) => {
    const authUid = getAuthenticatedUid();
    const ownerId = authUid || 'local';
    const normalized: PlatformProfile = { ...profile, ownerId };
    if (authUid) {
      await saveFirestorePlatformProfile(authUid, normalized);
    }
    setPlatformProfiles((prev) => {
      const exists = prev.some((p) => p.id === normalized.id);
      if (exists) {
        return prev.map((p) => (p.id === normalized.id ? normalized : p));
      }
      return [...prev, normalized];
    });
  };

  const handleDeletePlatform = async (platformId: string) => {
    const authUid = getAuthenticatedUid();
    if (authUid) {
      await deleteFirestorePlatformProfile(authUid, platformId);
    }
    setPlatformProfiles((prev) => prev.filter((p) => p.id !== platformId));
  };

  // Mục 6: Nút Hủy (Cancel) khi đang chạy -> hủy request client và báo server abort
  const handleCancelAgent = useCallback(
    (agentId: AgentId, itemId: string | null = null, overrideChannelId?: string) => {
      const targetChannelId = overrideChannelId || activeChannel?.id;
      if (!targetChannelId) return;
      const lockKey = buildAgentLockKey(targetChannelId, agentId, itemId);
      const stepKey = buildAgentStepKey(agentId, itemId);
      const ctrl = activeRunAbortRef.current.get(lockKey);
      if (ctrl) {
        ctrl.abort();
        activeRunAbortRef.current.delete(lockKey);
      }
      inFlightLocksRef.current.delete(lockKey);
      attachedServerLockKeysRef.current.delete(lockKey);
      clearPendingRunMeta(targetChannelId, agentId, itemId);
      setServerActiveRuns((prev) => prev.filter((r) => r.lockKey !== lockKey));
      if (!overrideChannelId || overrideChannelId === activeChannel?.id) {
        setAgentRunningState(stepKey, false);
        setAgentErrors((prev) => ({
          ...prev,
          [stepKey]: {
            message: 'Đã hủy yêu cầu chạy Agent theo lệnh người dùng.',
            retryable: true
          }
        }));
      }
      void getAuthHeaders().then((headers) =>
        fetch('/api/agent/cancel', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            channelId: targetChannelId,
            agentId,
            itemId
          })
        }).catch(() => {
          // ignore
        })
      );
    },
    [activeChannel?.id, getAuthHeaders, setAgentRunningState]
  );

  // Khôi phục và gắn vào phiên Agent đang chạy trên server (sau khi tải lại trang hoặc gặp 409 CONCURRENT_RUN)
  const attachToServerRunningJob = useCallback(
    (run: ServerAgentRunSnapshot, serverTimeMs?: number, recoveredAfterReload = true) => {
      const lockKey = buildAgentLockKey(run.channelId, run.agentId, run.itemId);
      const stepKey = buildAgentStepKey(run.agentId, run.itemId);
      const adjustedStartedAt = normalizeElapsedStartMs(run.startedAt, serverTimeMs);

      inFlightLocksRef.current.add(lockKey);
      attachedServerLockKeysRef.current.add(lockKey);

      if (activeChannel?.id && run.channelId === activeChannel.id) {
        setAgentRunningState(stepKey, true, adjustedStartedAt);
        setAgentErrors((prev) => ({ ...prev, [stepKey]: null }));
      }

      setServerActiveRuns((prev) => {
        const nextItem: ActiveRunBannerItem = {
          lockKey,
          channelId: run.channelId,
          agentId: run.agentId,
          itemId: run.itemId,
          startedAt: adjustedStartedAt,
          recoveredAfterReload
        };
        const exists = prev.some((r) => r.lockKey === lockKey);
        if (!exists) return [...prev, nextItem];
        return prev.map((r) => (r.lockKey === lockKey ? nextItem : r));
      });
      setDetachedPollingActive(true);
    },
    [activeChannel?.id, setAgentRunningState]
  );

  const isSyncingServerRunsRef = useRef<boolean>(false);
  const consecutiveServerPollFailuresRef = useRef<number>(0);

  // Đồng bộ trạng thái các phiên Agent đang chạy / vừa hoàn tất trên server (GET /api/agent/runs)
  const syncActiveRunsFromServer = useCallback(async () => {
    if (isSyncingServerRunsRef.current) return;
    isSyncingServerRunsRef.current = true;
    try {
      const res = await fetchWithFirebaseAuth('/api/agent/runs', {
        method: 'GET'
      });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          consecutiveServerPollFailuresRef.current = 0;
          setDetachedPollingActive(false);
          return;
        }
        consecutiveServerPollFailuresRef.current += 1;
        if (consecutiveServerPollFailuresRef.current >= 6) {
          setDetachedPollingActive(false);
        }
        return;
      }
      const data = await safeParseJson(res);
      if (!data || !Array.isArray(data.runs)) {
        consecutiveServerPollFailuresRef.current += 1;
        if (consecutiveServerPollFailuresRef.current >= 6) {
          setDetachedPollingActive(false);
        }
        return;
      }
      consecutiveServerPollFailuresRef.current = 0;

      const serverTimeMs =
        typeof data.serverTimeMs === 'number' && Number.isFinite(data.serverTimeMs)
          ? data.serverTimeMs
          : Date.now();
      const serverRuns = data.runs as ServerAgentRunSnapshot[];
      const reconciled = reconcileServerAgentRuns({
        serverRuns,
        activeChannelId: activeChannel?.id,
        ackedRunIds: ackedServerRunIdsRef.current
      });

      const activeServerLockKeys = new Set<string>();
      const nextBannerServerRuns: ActiveRunBannerItem[] = [];

      for (const run of reconciled.allRunning) {
        const lockKey = buildAgentLockKey(run.channelId, run.agentId, run.itemId);
        const stepKey = buildAgentStepKey(run.agentId, run.itemId);
        const adjustedStart = normalizeElapsedStartMs(run.startedAt, serverTimeMs);
        activeServerLockKeys.add(lockKey);

        const isLocalRequest = activeRunAbortRef.current.has(lockKey);
        if (!isLocalRequest) {
          inFlightLocksRef.current.add(lockKey);
          attachedServerLockKeysRef.current.add(lockKey);
          if (activeChannel?.id && run.channelId === activeChannel.id) {
            setAgentRunningState(stepKey, true, adjustedStart);
            setAgentErrors((prev) => (prev[stepKey] ? { ...prev, [stepKey]: null } : prev));
          }
        }

        nextBannerServerRuns.push({
          lockKey,
          channelId: run.channelId,
          agentId: run.agentId,
          itemId: run.itemId,
          startedAt: adjustedStart,
          recoveredAfterReload: !isLocalRequest
        });
      }

      setServerActiveRuns(nextBannerServerRuns);

      // Giải phóng các khóa từng gắn theo server nhưng nay đã không còn chạy trên server
      for (const lockKey of Array.from(attachedServerLockKeysRef.current)) {
        if (!activeServerLockKeys.has(lockKey)) {
          attachedServerLockKeysRef.current.delete(lockKey);
          if (!activeRunAbortRef.current.has(lockKey)) {
            inFlightLocksRef.current.delete(lockKey);
            const [runChId, runAgentId, rawItem] = lockKey.split(':');
            if (activeChannel?.id && runChId === activeChannel.id && runAgentId) {
              const stepKey = buildAgentStepKey(
                runAgentId as AgentId,
                rawItem && rawItem !== 'channel' ? rawItem : null
              );
              setAgentRunningState(stepKey, false);
            }
          }
        }
      }

      // Tự động lưu và hiển thị kết quả của các phiên chạy nền vừa hoàn tất sau khi tải lại trang
      for (const doneRun of reconciled.recoverableCompleted) {
        ackedServerRunIdsRef.current.add(doneRun.runId);
        const lockKey = buildAgentLockKey(doneRun.channelId, doneRun.agentId, doneRun.itemId);
        const stepKey = buildAgentStepKey(doneRun.agentId, doneRun.itemId);
        const pendingMeta = loadPendingRunMeta(doneRun.channelId, doneRun.agentId, doneRun.itemId);
        clearPendingRunMeta(doneRun.channelId, doneRun.agentId, doneRun.itemId);

        inFlightLocksRef.current.delete(lockKey);
        attachedServerLockKeysRef.current.delete(lockKey);
        if (activeChannel?.id && doneRun.channelId === activeChannel.id) {
          setAgentRunningState(stepKey, false);
          setAgentErrors((prev) => ({ ...prev, [stepKey]: null }));
        }

        const currentAllOutputs = outputsLatestRef.current;
        const channelOutputs = currentAllOutputs.filter((o) => o.channelId === doneRun.channelId);
        const approvedOutputs = channelOutputs.filter((o) => o.status === 'approved');
        const existingVersions = channelOutputs.filter(
          (o) => o.agentId === doneRun.agentId && (o.itemId ?? null) === (doneRun.itemId ?? null)
        );
        const nextVersion =
          existingVersions.length > 0
            ? Math.max(...existingVersions.map((v) => v.version)) + 1
            : 1;
        const targetChannel = channelsLatestRef.current.find((c) => c.id === doneRun.channelId);
        const authUid = getAuthenticatedUid();
        const recoveredOutput: AgentOutput = {
          id: `out_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          ownerId: authUid || 'local',
          channelId: doneRun.channelId,
          agentId: doneRun.agentId,
          itemId: doneRun.itemId ?? null,
          version: nextVersion,
          status: 'awaiting_approval',
          inherited: false,
          notes: pendingMeta?.notes || '',
          contextSent: '',
          inputHash: pendingMeta?.inputHash,
          result: doneRun.result as AgentResultPayload,
          basedOn: computeOutputBasedOnVersions(doneRun.agentId, doneRun.itemId ?? null, channelOutputs),
          platformIdAtCreation:
            pendingMeta?.platformIdAtCreation || targetChannel?.platformId || activeChannel?.platformId || '',
          createdAt: new Date(doneRun.completedAt || Date.now()).toISOString(),
          approvedAt: null,
          schemaVersion: SCHEMA_VERSION
        };

        const nextAllOutputs = [
          ...currentAllOutputs.filter((o) => o.id !== recoveredOutput.id),
          recoveredOutput
        ];
        outputsLatestRef.current = nextAllOutputs;
        setOutputs((prev) => [...prev.filter((o) => o.id !== recoveredOutput.id), recoveredOutput]);

        if (authUid && targetChannel) {
          const channelItems = itemsLatestRef.current.filter((i) => i.channelId === targetChannel.id);
          void saveOutputAndSyncStateAtomically({
            uid: authUid,
            channel: targetChannel,
            newOutput: recoveredOutput,
            allChannelOutputs: nextAllOutputs.filter((o) => o.channelId === targetChannel.id),
            allChannelItems: channelItems,
            allChannelItemsCount: channelItems.length
          }).catch(() => undefined);
        }

        const agentDisplayName = DEFAULT_AGENTS_CONFIG[doneRun.agentId]?.name || doneRun.agentId;
        setRecoveredRunNotice(
          `Đã tự động khôi phục kết quả của "${agentDisplayName}" vừa hoàn tất trên máy chủ.`
        );

        void fetchWithFirebaseAuth('/api/agent/runs/ack', {
          method: 'POST',
          body: JSON.stringify({ runId: doneRun.runId })
        }).catch(() => undefined);
        void fetchServerStatus();
      }

      // Hiển thị lỗi nếu phiên chạy nền gặp sự cố sau khi tải lại trang
      for (const failedRun of reconciled.recoverableFailed) {
        ackedServerRunIdsRef.current.add(failedRun.runId);
        const lockKey = buildAgentLockKey(failedRun.channelId, failedRun.agentId, failedRun.itemId);
        const stepKey = buildAgentStepKey(failedRun.agentId, failedRun.itemId);
        clearPendingRunMeta(failedRun.channelId, failedRun.agentId, failedRun.itemId);

        inFlightLocksRef.current.delete(lockKey);
        attachedServerLockKeysRef.current.delete(lockKey);
        if (activeChannel?.id && failedRun.channelId === activeChannel.id) {
          setAgentRunningState(stepKey, false);
          setAgentErrors((prev) => ({
            ...prev,
            [stepKey]: {
              message: failedRun.error || 'Lỗi không xác định khi chạy Agent trên máy chủ.',
              retryable: Boolean(failedRun.retryable ?? true)
            }
          }));
        }

        void fetchWithFirebaseAuth('/api/agent/runs/ack', {
          method: 'POST',
          body: JSON.stringify({ runId: failedRun.runId })
        }).catch(() => undefined);
        void fetchServerStatus();
      }

      setDetachedPollingActive(reconciled.shouldContinuePolling);
    } catch {
      consecutiveServerPollFailuresRef.current += 1;
      if (consecutiveServerPollFailuresRef.current >= 6) {
        setDetachedPollingActive(false);
      }
    } finally {
      isSyncingServerRunsRef.current = false;
    }
  }, [activeChannel?.id, activeChannel?.platformId, fetchServerStatus, getAuthenticatedUid, setAgentRunningState]);

  // Kiểm tra các bước đang chạy trên server ngay khi mở/tải lại ứng dụng hoặc đổi kênh
  useEffect(() => {
    if (!authReady) return;
    void syncActiveRunsFromServer();
  }, [authReady, selectedChannelId, syncActiveRunsFromServer]);

  // Tự động thăm dò trạng thái mỗi 2.5 giây khi phát hiện có Agent đang chạy nền trên server
  useEffect(() => {
    if (!detachedPollingActive) return;
    const timer = window.setInterval(() => {
      void syncActiveRunsFromServer();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [detachedPollingActive, syncActiveRunsFromServer]);

  // Gộp danh sách phiên đang chạy từ server và client hiện tại để hiển thị xuyên suốt các tab
  const bannerRunningItems = useMemo<ActiveRunBannerItem[]>(() => {
    const byLockKey = new Map<string, ActiveRunBannerItem>();
    for (const srvRun of serverActiveRuns) {
      byLockKey.set(srvRun.lockKey, srvRun);
    }
    if (activeChannel?.id) {
      for (const [stepKey, isRun] of Object.entries(runningAgents)) {
        if (!isRun) continue;
        const colonIdx = stepKey.lastIndexOf(':');
        const itemId = colonIdx > 0 ? stepKey.slice(0, colonIdx) : null;
        const agentId = (colonIdx > 0 ? stepKey.slice(colonIdx + 1) : stepKey) as AgentId;
        if (!(agentId in DEFAULT_AGENTS_CONFIG)) continue;
        const lockKey = buildAgentLockKey(activeChannel.id, agentId, itemId);
        if (!byLockKey.has(lockKey)) {
          byLockKey.set(lockKey, {
            lockKey,
            channelId: activeChannel.id,
            agentId,
            itemId,
            startedAt: runningAgentStartedAt[stepKey] || Date.now(),
            recoveredAfterReload: false
          });
        }
      }
    }
    return Array.from(byLockKey.values()).sort((a, b) => a.startedAt - b.startedAt);
  }, [serverActiveRuns, activeChannel?.id, runningAgents, runningAgentStartedAt]);

  const handleJumpToActiveRun = useCallback(
    (run: ActiveRunBannerItem) => {
      if (run.channelId && run.channelId !== activeChannel?.id) {
        setSelectedChannelId(run.channelId);
      }
      const targetTab = getAgentTargetTab(run.agentId);
      setActiveTab(targetTab);
      if (run.agentId === 'research' || run.agentId === 'strategy' || run.agentId === 'planner') {
        setPipelineActiveStepTab(run.agentId);
      }
    },
    [activeChannel?.id]
  );

  // Mục 5: Tìm kết quả có thể dùng lại theo inputHash hoặc bộ đệm Search 7 ngày
  const findReusableOutput = useCallback(
    (params: {
      channelId: string;
      agentId: AgentId;
      itemId: string | null;
      inputHash: string;
      mode?: string;
    }): AgentOutput | null => {
      const optFlags = statusData?.optimizationFlags || getOptimizationFlags();
      if (!optFlags.enableResultReuseHash) return null;

      // 1. Khớp chính xác theo inputHash trong cùng kênh & mục lịch
      const exactMatch = outputs
        .filter(
          (o) =>
            o.channelId === params.channelId &&
            o.agentId === params.agentId &&
            (o.itemId ?? null) === (params.itemId ?? null) &&
            o.inputHash === params.inputHash
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      if (exactMatch) return exactMatch;

      // 2. Bộ đệm Search 7 ngày cho research và adapter cùng (nền tảng, ngách, ngôn ngữ, chế độ)
      if (
        optFlags.enableSearchResultCache &&
        (params.agentId === 'research' || params.agentId === 'adapter') &&
        activeChannel &&
        activePlatformProfile
      ) {
        const targetKey = computeSearchCacheKey({
          platformId: activePlatformProfile.id,
          niche: activeChannel.profile.niche,
          language: activeChannel.profile.contentLanguage,
          mode: params.mode || 'standard'
        });
        const maxAgeMs = OPTIMIZATION_CONSTANTS.SEARCH_CACHE_DAYS * 86400000;
        const nowMs = Date.now();
        const cachedCandidate = outputs
          .filter((o) => {
            if (o.agentId !== params.agentId) return false;
            const ch = channels.find((c) => c.id === o.channelId);
            if (!ch) return false;
            const chKey = computeSearchCacheKey({
              platformId: ch.platformId,
              niche: ch.profile.niche,
              language: ch.profile.contentLanguage,
              mode: params.mode || 'standard'
            });
            if (chKey !== targetKey) return false;
            const createdMs = new Date(o.createdAt).getTime();
            return Number.isFinite(createdMs) && nowMs - createdMs <= maxAgeMs;
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
        if (cachedCandidate) return cachedCandidate;
      }

      return null;
    },
    [outputs, channels, activeChannel, activePlatformProfile, statusData?.optimizationFlags]
  );

  // Mục 1b & 5: Tải lịch sử phiên bản của 1 bước theo yêu cầu (có limit 10 + con trỏ startAfter)
  const handleLoadVersionHistory = useCallback(
    async (agentId: AgentId, itemId: string | null = null) => {
      const authUid = getAuthenticatedUid();
      if (!authUid || !activeChannel) return;
      setFirestoreActiveOperation('8. Mở lịch sử phiên bản của một bước');
      try {
        const res = await loadStepVersionHistoryPaginated({
          uid: authUid,
          channelId: activeChannel.id,
          agentId,
          itemId
        });
        if (res.items.length > 0) {
          setOutputs((prev) => {
            const other = prev.filter((o) => o.channelId !== activeChannel.id);
            const mergedMap = new Map<string, AgentOutput>();
            for (const o of prev.filter((x) => x.channelId === activeChannel.id)) {
              mergedMap.set(o.id, o);
            }
            for (const o of res.items) {
              mergedMap.set(o.id, o);
            }
            return [...other, ...Array.from(mergedMap.values())];
          });
        }
      } catch {
        // ignore
      }
    },
    [activeChannel, getAuthenticatedUid]
  );

  // Thực hiện Dùng lại kết quả cũ (không tốn lượt, ghi resultStatus = reused)
  const handleConfirmReuseOutput = async () => {
    if (!reusePromptModal || !activeChannel) return;
    const { agentId, itemId, existingOutput, inputHash, notes } = reusePromptModal;
    setReusePromptModal(null);

    try {
      const override = agentConfigs.find((a) => a.id === agentId);
      const eff = getEffectiveAgentConfig(agentId, override);
      await fetchWithFirebaseAuth('/api/agent/reuse', {
        method: 'POST',
        body: JSON.stringify({
          agentId,
          model: eff.model,
          thinkingLevel: eff.thinkingLevel
        })
      }).catch(() => {
        // ignore
      });

      const channelOutputs = outputs.filter((o) => o.channelId === activeChannel.id);
      const approvedOutputs = channelOutputs.filter((o) => o.status === 'approved');
      const existingVersions = channelOutputs.filter(
        (o) => o.agentId === agentId && (o.itemId ?? null) === (itemId ?? null)
      );
      const nextVersion =
        existingVersions.length > 0
          ? Math.max(...existingVersions.map((v) => v.version)) + 1
          : 1;
      const authUid = getAuthenticatedUid();
      const reusedOutput: AgentOutput = {
        id: `out_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        ownerId: authUid || 'local',
        channelId: activeChannel.id,
        agentId,
        itemId: itemId ?? null,
        version: nextVersion,
        status: 'awaiting_approval',
        inherited: existingOutput.channelId !== activeChannel.id,
        notes: notes.trim(),
        contextSent: existingOutput.contextSent,
        inputHash,
        result: existingOutput.result,
        basedOn: computeOutputBasedOnVersions(agentId, itemId ?? null, channelOutputs),
        platformIdAtCreation: activeChannel.platformId,
        createdAt: new Date().toISOString(),
        approvedAt: null,
        schemaVersion: SCHEMA_VERSION
      };
      const nextAllOutputs = [...outputs.filter((o) => o.id !== reusedOutput.id), reusedOutput];
      const currentChannelItems = items.filter((i) => i.channelId === activeChannel.id);
      setOutputs((prev) => [...prev.filter((o) => o.id !== reusedOutput.id), reusedOutput]);
      if (authUid) {
        void saveOutputAndSyncStateAtomically({
          uid: authUid,
          channel: activeChannel,
          newOutput: reusedOutput,
          allChannelOutputs: nextAllOutputs.filter((o) => o.channelId === activeChannel.id),
          allChannelItems: currentChannelItems,
          allChannelItemsCount: currentChannelItems.length
        }).catch(() => undefined);
      }
      void fetchServerStatus();
    } catch {
      // ignore
    }
  };

  // Chạy Agent trong Pipeline (Mục 7, 8, 9, 12 + Tối ưu Mục 2-6 + Mục 3.1-3.3 Firestore)
  const handleRunAgent = async (
    agentId: AgentId,
    notes: string,
    options?: { forceFresh?: boolean; baseVersion?: number }
  ) => {
    if (!activeChannel || !activePlatformProfile) return;
    const lockKey = `${activeChannel.id}:${agentId}:channel`;
    const optFlags = statusData?.optimizationFlags || getOptimizationFlags();
    if (optFlags.enableDuplicateCallLock && inFlightLocksRef.current.has(lockKey)) {
      return;
    }

    const channelOutputs = outputs.filter(
      (o) => o.channelId === activeChannel.id && o.itemId === null
    );
    const approvedOutputs = channelOutputs.filter((o) => o.status === 'approved');
    const previousOutput = notes.trim()
      ? resolvePreviousOutputForRevision({
          outputs: channelOutputs,
          channelId: activeChannel.id,
          agentId,
          itemId: null,
          preferredVersion: options?.baseVersion
        })
      : null;
    const effectiveMaxInputChars = statusData?.maxInputChars;
    const built = buildAgentContextXml({
      agentId,
      channel: activeChannel,
      platformProfile: activePlatformProfile,
      approvedOutputs,
      channelCharacters,
      channelLocations,
      styleLock: activeStyleLock,
      notes,
      previousOutput,
      maxInputChars: effectiveMaxInputChars,
      optimizationFlags: statusData?.optimizationFlags
    });

    if (built.exceedsLimit) {
      setAgentErrors((prev) => ({
        ...prev,
        [agentId]: {
          message:
            built.exceedsLimitReason ||
            `Ngữ cảnh đầu vào vượt quá giới hạn MAX_INPUT_CHARS (${(effectiveMaxInputChars || 60000).toLocaleString('vi-VN')} ký tự).`,
          retryable: false
        }
      }));
      return;
    }

    const override = agentConfigs.find((a) => a.id === agentId);
    const eff = getEffectiveAgentConfig(agentId, override);
    const inputHash = computeAgentInputHash({
      agentId,
      model: eff.model,
      thinkingLevel: eff.thinkingLevel,
      temperature: eff.temperature,
      systemInstructionVersion: SYSTEM_INSTRUCTION_VERSION,
      canonicalContext: built.contextXml,
      notes
    });

    if (!options?.forceFresh) {
      const reusable = findReusableOutput({
        channelId: activeChannel.id,
        agentId,
        itemId: null,
        inputHash,
        mode: 'standard'
      });
      if (reusable) {
        setReusePromptModal({
          agentId,
          channelId: activeChannel.id,
          itemId: null,
          existingOutput: reusable,
          inputHash,
          notes,
          preferReuse: true,
          onConfirmRerun: () =>
            handleRunAgent(agentId, notes, { ...options, forceFresh: true })
        });
        return;
      }
    }

    inFlightLocksRef.current.add(lockKey);
    const abortCtrl = new AbortController();
    activeRunAbortRef.current.set(lockKey, abortCtrl);
    const runStartedAt = Date.now();
    setAgentRunningState(agentId, true, runStartedAt);
    setAgentErrors((prev) => ({ ...prev, [agentId]: null }));
    savePendingRunMeta({
      channelId: activeChannel.id,
      agentId,
      itemId: null,
      mode: 'standard',
      notes: notes.trim(),
      inputHash,
      platformIdAtCreation: activeChannel.platformId,
      startedAt: runStartedAt
    });

    let attachedToConcurrentRun = false;

    try {
      const res = await fetchWithFirebaseAuth('/api/agent/run', {
        method: 'POST',
        signal: abortCtrl.signal,
        body: JSON.stringify({
          agentId,
          mode: 'standard',
          channelId: activeChannel.id,
          itemId: null,
          contextXml: built.contextXml,
          overrideConfig: override
        })
      });

      const data = await safeParseJson(res);

      if (res.status === 403 || data.code === 'FORBIDDEN_EMAIL') {
        clearPendingRunMeta(activeChannel.id, agentId, null);
        setForbiddenEmailInfo({
          email: String(data.email || firebaseUser?.email || ''),
          message: String(data.message || 'Tài khoản chưa được cấp quyền')
        });
        return;
      }

      if (res.status === 409 && data?.errorType === 'CONCURRENT_RUN') {
        attachedToConcurrentRun = true;
        activeRunAbortRef.current.delete(lockKey);
        const srvRun: ServerAgentRunSnapshot =
          data.activeRun && typeof data.activeRun === 'object'
            ? (data.activeRun as ServerAgentRunSnapshot)
            : {
                runId: '',
                channelId: activeChannel.id,
                agentId,
                itemId: null,
                mode: 'standard',
                status: 'running',
                startedAt: runStartedAt,
                updatedAt: runStartedAt
              };
        attachToServerRunningJob(
          srvRun,
          typeof data.serverTimeMs === 'number' ? data.serverTimeMs : undefined,
          true
        );
        void syncActiveRunsFromServer();
        return;
      }

      if (!res.ok || !data || !data.result || typeof data.result !== 'object') {
        clearPendingRunMeta(activeChannel.id, agentId, null);
        setAgentErrors((prev) => ({
          ...prev,
          [agentId]: {
            message: String(data?.error || 'Lỗi không xác định khi gọi Gemini API.'),
            retryable: Boolean(data?.retryable ?? true)
          }
        }));
        void fetchServerStatus();
        return;
      }

      clearPendingRunMeta(activeChannel.id, agentId, null);

      const existingVersions = channelOutputs.filter((o) => o.agentId === agentId);
      const nextVersion =
        existingVersions.length > 0
          ? Math.max(...existingVersions.map((v) => v.version)) + 1
          : 1;

      const authUid = getAuthenticatedUid();
      const newOutput: AgentOutput = {
        id: `out_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        ownerId: authUid || 'local',
        channelId: activeChannel.id,
        agentId,
        itemId: null,
        version: nextVersion,
        status: 'awaiting_approval',
        inherited: false,
        notes: notes.trim(),
        contextSent: built.contextXml,
        inputHash,
        result: data.result as AgentResultPayload,
        basedOn: computeOutputBasedOnVersions(agentId, null, channelOutputs),
        platformIdAtCreation: activeChannel.platformId,
        createdAt: new Date().toISOString(),
        approvedAt: null,
        schemaVersion: SCHEMA_VERSION
      };

      const nextAllOutputs = [...outputs.filter((o) => o.id !== newOutput.id), newOutput];
      const currentChannelItems = items.filter((i) => i.channelId === activeChannel.id);

      // Cập nhật giao diện và tắt trạng thái loading NGAY LẬP TỨC khi đã có kết quả để không bao giờ bị kẹt "Đang xử lý" sau khi nội dung đã render
      setOutputs((prev) => [...prev.filter((o) => o.id !== newOutput.id), newOutput]);
      inFlightLocksRef.current.delete(lockKey);
      activeRunAbortRef.current.delete(lockKey);
      setAgentRunningState(agentId, false);

      if (authUid) {
        setFirestoreActiveOperation(
          agentId === 'research'
            ? '5. Chạy và duyệt Research'
            : agentId === 'strategy'
            ? '6. Chạy và duyệt Strategy'
            : `Chạy Agent ${agentId}`
        );
        void saveOutputAndSyncStateAtomically({
          uid: authUid,
          channel: activeChannel,
          newOutput,
          allChannelOutputs: nextAllOutputs.filter((o) => o.channelId === activeChannel.id),
          allChannelItems: currentChannelItems,
          allChannelItemsCount: currentChannelItems.length
        }).catch(() => undefined);
      }

      void fetchServerStatus();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      clearPendingRunMeta(activeChannel.id, agentId, null);
      setAgentErrors((prev) => ({
        ...prev,
        [agentId]: {
          message: err instanceof Error ? err.message : String(err),
          retryable: true
        }
      }));
    } finally {
      if (!attachedToConcurrentRun) {
        inFlightLocksRef.current.delete(lockKey);
        activeRunAbortRef.current.delete(lockKey);
        setAgentRunningState(agentId, false);
      }
    }
  };

  // Hàm chuẩn bị và đối soát danh sách mục lịch từ kết quả Planner (dùng ID xác định item_{channelId}_d{day})
  const buildMergedPlannerCalendarItems = useCallback(
    (
      plannerOutput: AgentOutput,
      ownerId: string,
      options?: {
        resetStatusOnContentChange?: boolean;
        forceResetItemIds?: Iterable<string>;
      }
    ) => {
      if (!activeChannel || !activePlatformProfile) {
        return {
          mergedChannelItems: deduplicateChannelCalendarItems(
            items.filter((i) => i.channelId === plannerOutput.channelId)
          ).items,
          itemsToPersist: [] as CalendarItem[],
          duplicateIdsToDelete: [] as string[],
          resetItemIds: [] as string[],
          changed: false
        };
      }
      const defaultFormatId = activePlatformProfile.formats[0]?.id || 'standard';
      const availableFormatIds = activePlatformProfile.formats.map((f) => f.id);
      const reconciled = reconcileCalendarItemsWithPlannerOutput({
        existingItems: items.filter((i) => i.channelId === activeChannel.id),
        plannerOutput,
        ownerId,
        channelId: activeChannel.id,
        defaultFormatId,
        availableFormatIds,
        resetStatusOnContentChange: Boolean(options?.resetStatusOnContentChange),
        forceResetItemIds: options?.forceResetItemIds
      });

      return {
        mergedChannelItems: reconciled.items,
        itemsToPersist: reconciled.itemsToPersist,
        duplicateIdsToDelete: reconciled.duplicateIdsToDelete,
        resetItemIds: reconciled.resetItemIds,
        changed: reconciled.changed
      };
    },
    [activeChannel, activePlatformProfile, items]
  );

  // Tự động đối soát và đồng bộ 30 mục lịch khi kênh đã có kết quả Planner nhưng danh sách items của kênh chưa khớp với Planner
  const autoBackfilledPlannerRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!activeChannel || !activePlatformProfile) return;

    const plannerOutputs = outputs
      .filter(
        (o) =>
          o.channelId === activeChannel.id &&
          o.agentId === 'planner' &&
          (o.itemId ?? null) === null &&
          Boolean(o.result)
      )
      .sort((a, b) => b.version - a.version);
    const existingChannelItems = items.filter((i) => i.channelId === activeChannel.id);
    const chosenPlanner = selectAutoBackfillPlannerOutput(
      plannerOutputs,
      existingChannelItems.length
    );
    if (!chosenPlanner) return;

    const authUid = getAuthenticatedUid();
    const ownerId = authUid || activeChannel.ownerId || 'local';
    const {
      mergedChannelItems,
      itemsToPersist,
      duplicateIdsToDelete,
      changed
    } = buildMergedPlannerCalendarItems(chosenPlanner, ownerId);
    if (mergedChannelItems.length === 0 || !changed) return;

    const backfillKey = `${activeChannel.id}:${chosenPlanner.id}:${chosenPlanner.version}:${chosenPlanner.status}:${itemsToPersist.length}:${duplicateIdsToDelete.length}`;
    if (autoBackfilledPlannerRef.current.has(backfillKey)) return;
    autoBackfilledPlannerRef.current.add(backfillKey);

    setItems((prev) => [
      ...prev.filter((i) => i.channelId !== activeChannel.id),
      ...mergedChannelItems
    ]);

    if (authUid && (itemsToPersist.length > 0 || duplicateIdsToDelete.length > 0)) {
      void syncPlannerItemsBatchAtomically({
        uid: authUid,
        channel: activeChannel,
        itemsToSave: itemsToPersist.length > 0 ? itemsToPersist : mergedChannelItems,
        duplicateIdsToDelete,
        allChannelOutputs: outputs.filter((o) => o.channelId === activeChannel.id),
        allChannelItems: mergedChannelItems,
        totalChannelItemsCount: mergedChannelItems.length,
        plannerOutput: chosenPlanner
      }).catch(() => undefined);
    }
  }, [
    activeChannel,
    activePlatformProfile,
    items,
    outputs,
    buildMergedPlannerCalendarItems,
    getAuthenticatedUid
  ]);

  // Luồng dùng chung cho mọi thao tác duyệt / áp dụng bản approved (Duyệt thủ công, Chỉnh sửa kịch bản thủ công, Import JSON duyệt ngay)
  const commitApprovedOutputTransition = async (params: {
    targetOutput: AgentOutput;
    isNewOutput?: boolean;
    operationLabel?: string;
    successNoticeBuilder?: (ctx: {
      newlyApproved: AgentOutput;
      affectedDownstreamCount: number;
    }) => string | null;
  }) => {
    const { targetOutput, isNewOutput = false, operationLabel, successNoticeBuilder } = params;
    const currentOutputs = outputsLatestRef.current;
    const authUid = getAuthenticatedUid();
    const ownerId = authUid || targetOutput.ownerId || 'local';
    const nowIso = targetOutput.approvedAt || new Date().toISOString();
    const fbFlags = getFirebaseOptimizationFlags();
    const dependentAgents = getDependentAgentsToMarkStale(targetOutput.agentId);

    const channelApprovedBefore = currentOutputs.filter(
      (o) => o.channelId === targetOutput.channelId && o.status === 'approved'
    );
    const approvalSync = resolveApprovalSyncUpdate({
      targetOutput,
      channelApprovedBefore,
      activePlatformId: activeChannel?.platformId
    });
    const basedOn =
      isNewOutput && targetOutput.basedOn
        ? targetOutput.basedOn
        : approvalSync.resolvedBasedOn;
    const resolvedPlatformIdAtCreation =
      targetOutput.platformIdAtCreation || approvalSync.resolvedPlatformIdAtCreation;

    const normalizedNewApproved: AgentOutput = {
      ...targetOutput,
      ownerId,
      status: 'approved',
      approvedAt: nowIso,
      basedOn,
      platformIdAtCreation: resolvedPlatformIdAtCreation,
      schemaVersion: SCHEMA_VERSION
    };

    const previousApprovedSameAgent = currentOutputs.filter(
      (o) =>
        o.channelId === targetOutput.channelId &&
        (o.itemId ?? null) === (targetOutput.itemId ?? null) &&
        o.agentId === targetOutput.agentId &&
        o.status === 'approved' &&
        o.id !== targetOutput.id
    );

    const mappedExistingOutputs = currentOutputs.map((o) => {
      if (o.channelId !== targetOutput.channelId) {
        return o;
      }
      // Nếu là bản có sẵn trong danh sách -> chuyển sang approved
      if (!isNewOutput && o.id === targetOutput.id) {
        return normalizedNewApproved;
      }
      // Các bản đã duyệt cũ của cùng agentId và cùng phạm vi itemId chuyển về draft để bản mới là bản approved duy nhất
      if (
        (o.itemId ?? null) === (targetOutput.itemId ?? null) &&
        o.agentId === targetOutput.agentId &&
        o.status === 'approved'
      ) {
        return { ...o, ownerId, status: 'draft' as const };
      }
      // Các bước phụ thuộc phía sau (kể cả từ cấp kênh sang cấp mục lịch) gắn trạng thái "stale" trong bộ nhớ
      if (isOutputInApprovalStaleScope(o, targetOutput, dependentAgents)) {
        return { ...o, ownerId, status: 'stale' as const };
      }
      return o;
    });

    const alreadyInList = mappedExistingOutputs.some((o) => o.id === normalizedNewApproved.id);
    const updatedOutputsRaw = alreadyInList
      ? mappedExistingOutputs
      : [...mappedExistingOutputs, normalizedNewApproved];

    // Cắt gọn đồng bộ các bản chưa duyệt dư thừa (> MAX_VERSIONS_PER_AGENT_STEP) ngay trong state bộ nhớ
    const prunedDraftIds = selectExcessUnapprovedOutputIds({
      outputs: updatedOutputsRaw,
      channelId: targetOutput.channelId,
      agentId: targetOutput.agentId,
      itemId: targetOutput.itemId ?? null,
      keepApprovedId: normalizedNewApproved.id,
      maxUnapproved: FIREBASE_BUDGET_CONSTANTS.MAX_VERSIONS_PER_AGENT_STEP
    });
    const prunedDraftIdSet = new Set(prunedDraftIds);
    const updatedOutputs =
      prunedDraftIdSet.size > 0
        ? updatedOutputsRaw.filter((o) => !prunedDraftIdSet.has(o.id))
        : updatedOutputsRaw;

    const newlyApproved =
      updatedOutputs.find((o) => o.id === normalizedNewApproved.id) || normalizedNewApproved;

    const staleDownstreamOutputs = !fbFlags.enableReadTimeStaleness
      ? mappedExistingOutputs.filter((o) => {
          const orig = currentOutputs.find((x) => x.id === o.id);
          return orig && orig.status !== o.status && o.status === 'stale';
        })
      : [];

    const affectedDownstreamCount = mappedExistingOutputs.filter((o) => {
      const orig = currentOutputs.find((x) => x.id === o.id);
      return Boolean(orig && orig.status !== 'stale' && o.status === 'stale');
    }).length;

    const isPlannerStep =
      targetOutput.agentId === 'planner' && (targetOutput.itemId ?? null) === null;
    const existingChannelItemsForApprove = items.filter(
      (i) => i.channelId === targetOutput.channelId
    );
    const existingPlannerItemIdsForApprove = existingChannelItemsForApprove
      .filter((i) => resolveCalendarItemOriginMeta(i).kind === 'planner')
      .map((i) => i.id);
    const preScanObsoleteOutputs = isPlannerStep
      ? findObsoleteItemOutputsForPlannerSync({
          outputs: updatedOutputs,
          channelId: targetOutput.channelId,
          plannerOutput: newlyApproved,
          plannerItemIds: existingPlannerItemIdsForApprove
        })
      : null;

    const plannerItemsSync = isPlannerStep
      ? buildMergedPlannerCalendarItems(newlyApproved, ownerId, {
          resetStatusOnContentChange: true,
          forceResetItemIds: preScanObsoleteOutputs?.itemsWithOnlyObsoleteOutputs
        })
      : {
          mergedChannelItems: existingChannelItemsForApprove,
          itemsToPersist: [] as CalendarItem[],
          duplicateIdsToDelete: [] as string[],
          resetItemIds: [] as string[]
        };

    const mergedPlannerItemIdsAfterApprove = Array.from(
      new Set([
        ...existingPlannerItemIdsForApprove,
        ...plannerItemsSync.mergedChannelItems
          .filter((i) => resolveCalendarItemOriginMeta(i).kind === 'planner')
          .map((i) => i.id)
      ])
    );
    const obsoleteItemOutputsOnApprove = isPlannerStep
      ? findObsoleteItemOutputsForPlannerSync({
          outputs: updatedOutputs,
          channelId: targetOutput.channelId,
          plannerOutput: newlyApproved,
          resetItemIds: plannerItemsSync.resetItemIds,
          deletedItemIds: plannerItemsSync.duplicateIdsToDelete,
          plannerItemIds: mergedPlannerItemIdsAfterApprove
        })
      : null;

    const cleanedOutputsAfterApprove = obsoleteItemOutputsOnApprove
      ? updatedOutputs.filter(
          (o) => !obsoleteItemOutputsOnApprove.obsoleteOutputIdSet.has(o.id)
        )
      : updatedOutputs;

    if (isPlannerStep && plannerItemsSync.mergedChannelItems.length > 0) {
      setItems((prev) => [
        ...prev.filter((i) => i.channelId !== targetOutput.channelId),
        ...plannerItemsSync.mergedChannelItems
      ]);
    }
    if (
      isPlannerStep &&
      obsoleteItemOutputsOnApprove &&
      obsoleteItemOutputsOnApprove.affectedItemIds.length > 0
    ) {
      void clearItemsMediaAssetsForReplan(
        targetOutput.channelId,
        obsoleteItemOutputsOnApprove.affectedItemIds
      ).catch(() => undefined);
    }

    const nextAllOutputs = applyReadTimeStalenessToOutputs(
      cleanedOutputsAfterApprove,
      activeChannel?.platformId || 'default'
    );
    outputsLatestRef.current = nextAllOutputs;
    setOutputs(nextAllOutputs);

    if (
      (newlyApproved.agentId === 'script' || newlyApproved.agentId === 'image_gen') &&
      newlyApproved.result &&
      typeof newlyApproved.result === 'object'
    ) {
      autoSyncCharactersFromItemOutputs({
        channelId: newlyApproved.channelId,
        imageResult:
          newlyApproved.agentId === 'image_gen'
            ? (newlyApproved.result as unknown as Record<string, unknown>)
            : null,
        scriptResult:
          newlyApproved.agentId === 'script'
            ? (newlyApproved.result as unknown as Record<string, unknown>)
            : null,
        imageOutputUpdatedAt:
          newlyApproved.agentId === 'image_gen' ? newlyApproved.createdAt : null
      });
      if (newlyApproved.agentId === 'image_gen') {
        autoSyncLocationsFromItemOutputs({
          channelId: newlyApproved.channelId,
          imageResult: newlyApproved.result as unknown as Record<string, unknown>,
          imageOutputUpdatedAt: newlyApproved.createdAt
        });
      }
    }

    if (successNoticeBuilder) {
      const notice = successNoticeBuilder({ newlyApproved, affectedDownstreamCount });
      if (notice) {
        setRecoveredRunNotice(notice);
      }
    }

    if (authUid && activeChannel) {
      setFirestoreActiveOperation(
        operationLabel ||
          (targetOutput.agentId === 'research'
            ? '5. Chạy và duyệt Research'
            : targetOutput.agentId === 'strategy'
            ? '6. Chạy và duyệt Strategy'
            : `Duyệt kết quả ${targetOutput.agentId}`)
      );
      await approveOutputAndSyncStateAtomically({
        uid: authUid,
        channel: activeChannel,
        approvedOutput: newlyApproved,
        previousApprovedSameAgent,
        staleDownstreamOutputs,
        itemsToSave: plannerItemsSync.itemsToPersist,
        duplicateIdsToDelete: plannerItemsSync.duplicateIdsToDelete,
        pruneStaleFirestorePlannerItems: isPlannerStep,
        outputIdsToDelete: obsoleteItemOutputsOnApprove?.obsoleteOutputIds,
        pruneFirestoreOutputsContext: isPlannerStep
          ? {
              plannerVersion: newlyApproved.version,
              plannerCreatedAt: newlyApproved.createdAt,
              resetItemIds: plannerItemsSync.resetItemIds,
              deletedItemIds: plannerItemsSync.duplicateIdsToDelete,
              plannerItemIds: mergedPlannerItemIdsAfterApprove
            }
          : undefined,
        allChannelOutputsAfterApproval: updatedOutputsRaw.filter(
          (o) =>
            o.channelId === targetOutput.channelId &&
            !(obsoleteItemOutputsOnApprove?.obsoleteOutputIdSet.has(o.id) ?? false)
        ),
        allChannelItems: plannerItemsSync.mergedChannelItems,
        allChannelItemsCount: plannerItemsSync.mergedChannelItems.length
      });
    }
  };

  // Mục 3.2 & 3.3: Duyệt kết quả Agent bằng writeBatch nguyên tử; nếu là Planner thì đồng bộ luôn 30 mục lịch trong cùng 1 batch
  const handleApproveOutput = async (targetOutput: AgentOutput) => {
    await commitApprovedOutputTransition({
      targetOutput,
      isNewOutput: false
    });
  };

  // Lưu bản chỉnh sửa kịch bản thủ công (Bước 4) thành phiên bản approved mới v(N+1) và tự động đánh dấu đồng bộ lại 5 → 7b & 9. Adapter
  const handleSaveManualScriptEdit = async (params: {
    item: CalendarItem;
    baseOutput: AgentOutput;
    nextResult: AgentResultPayload;
    meta: ScriptManualEditMeta;
    summaryVi: string;
    suggestedSyncNoteVi: string;
  }) => {
    const { item, baseOutput, nextResult, summaryVi } = params;
    const authUid = getAuthenticatedUid();
    const ownerId = authUid || baseOutput.ownerId || 'local';
    const nowIso = new Date().toISOString();
    const currentOutputs = outputsLatestRef.current;

    const channelOutputsBefore = currentOutputs.filter(
      (o) => o.channelId === baseOutput.channelId
    );
    const existingScriptVersions = channelOutputsBefore.filter(
      (o) => o.agentId === 'script' && (o.itemId ?? null) === item.id
    );
    const nextVersion =
      existingScriptVersions.length > 0
        ? Math.max(...existingScriptVersions.map((v) => v.version)) + 1
        : baseOutput.version + 1;

    const newScriptOutput: AgentOutput = {
      id: `out_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId,
      channelId: baseOutput.channelId,
      agentId: 'script',
      itemId: item.id,
      version: nextVersion,
      status: 'approved',
      inherited: false,
      notes: `[Tự chỉnh sửa kịch bản] ${summaryVi}`.slice(0, 900),
      contextSent: baseOutput.contextSent || '',
      inputHash: baseOutput.inputHash,
      result: nextResult,
      basedOn: computeOutputBasedOnVersions('script', item.id, channelOutputsBefore),
      platformIdAtCreation:
        baseOutput.platformIdAtCreation || activeChannel?.platformId || 'default',
      createdAt: nowIso,
      approvedAt: nowIso,
      schemaVersion: SCHEMA_VERSION
    };

    await commitApprovedOutputTransition({
      targetOutput: newScriptOutput,
      isNewOutput: true,
      operationLabel: 'Lưu kịch bản chỉnh sửa thủ công (Bước 4)',
      successNoticeBuilder: ({ affectedDownstreamCount }) =>
        affectedDownstreamCount > 0
          ? `Đã lưu kịch bản v${nextVersion}. Đã gắn cảnh báo yêu cầu đồng bộ lại cho ${affectedDownstreamCount} bước phía sau và Media Studio.`
          : `Đã lưu kịch bản mới v${nextVersion} và áp dụng ngay cho mục lịch "${item.topic}".`
    });
  };

  // Convert kịch bản thô -> Lưu đồng bộ Bước 4 + Nhân vật/Bối cảnh bằng 1 WriteBatch nguyên tử (idempotent retry)
  const handleCommitRawScreenplaySync = async (
    plan: ScreenplaySyncPlan,
    _parsed: ParsedRawScreenplay
  ) => {
    if (!activeChannel) {
      throw new Error('Vui lòng chọn một kênh trước khi lưu đồng bộ kịch bản.');
    }
    const authUid = getAuthenticatedUid();
    if (authUid) {
      await commitRawScreenplaySyncBatch(
        authUid,
        activeChannel.id,
        plan.ops.map((op) =>
          op.op === 'set'
            ? {
                op: 'set' as const,
                collection: op.collection,
                docId: op.docId,
                path: op.path,
                data: op.data as unknown as Record<string, unknown>
              }
            : {
                op: 'update' as const,
                collection: op.collection,
                docId: op.docId,
                path: op.path,
                data: op.data as unknown as Record<string, unknown>
              }
        )
      );
    }

    // Cập nhật Nhân vật (upsert idempotent theo id, áp patch chỉ trường đã chọn)
    if (plan.newCharacters.length > 0 || plan.updatedCharacterPatches.length > 0) {
      setChannelCharacters((prev) => {
        const byId = new Map(prev.map((c) => [c.id, c]));
        for (const newChar of plan.newCharacters) {
          byId.set(newChar.id, {
            ...newChar,
            ownerId: authUid || newChar.ownerId || 'local',
            channelId: activeChannel.id
          });
        }
        for (const upd of plan.updatedCharacterPatches) {
          const existing = byId.get(upd.id);
          if (existing) {
            byId.set(upd.id, { ...existing, ...upd.patch });
          }
        }
        const next = Array.from(byId.values()).sort((a, b) => a.code.localeCompare(b.code));
        channelCharactersRef.current = next;
        saveLocalChannelCharactersCache(activeChannel.id, next);
        return next;
      });
    }

    // Cập nhật Bối cảnh (upsert idempotent theo id, áp patch chỉ trường đã chọn)
    if (plan.newLocations.length > 0 || plan.updatedLocationPatches.length > 0) {
      setChannelLocations((prev) => {
        const byId = new Map(prev.map((l) => [l.id, l]));
        for (const newLoc of plan.newLocations) {
          byId.set(newLoc.id, {
            ...newLoc,
            ownerId: authUid || newLoc.ownerId || 'local',
            channelId: activeChannel.id
          });
        }
        for (const upd of plan.updatedLocationPatches) {
          const existing = byId.get(upd.id);
          if (existing) {
            byId.set(upd.id, { ...existing, ...upd.patch });
          }
        }
        const next = Array.from(byId.values()).sort((a, b) => a.code.localeCompare(b.code));
        channelLocationsRef.current = next;
        saveLocalChannelLocationsCache(activeChannel.id, next);
        return next;
      });
    }

    // Cập nhật đầu ra Bước 4 (upsert theo draftScriptOutputId cố định, hạ bản approved cũ về draft)
    const normalizedOut: AgentOutput = {
      ...plan.scriptOutput,
      ownerId: authUid || plan.scriptOutput.ownerId || 'local',
      channelId: activeChannel.id,
      schemaVersion: SCHEMA_VERSION
    };
    const nextOutputs = [
      ...outputsLatestRef.current
        .filter((o) => o.id !== normalizedOut.id)
        .map((o) =>
          o.channelId === normalizedOut.channelId &&
          o.agentId === 'script' &&
          (o.itemId ?? null) === (normalizedOut.itemId ?? null) &&
          o.status === 'approved'
            ? { ...o, status: 'draft' as const }
            : o
        ),
      normalizedOut
    ];
    outputsLatestRef.current = nextOutputs;
    setOutputs(nextOutputs);
    setRecoveredRunNotice(
      `Đã lưu kịch bản Bước 4 v${normalizedOut.version} (${plan.summary.newCharactersCount} NV mới, ${plan.summary.updatedCharactersCount} NV cập nhật, ${plan.summary.newLocationsCount} bối cảnh mới, ${plan.summary.updatedLocationsCount} bối cảnh cập nhật).`
    );
  };

  // Lưu bản nháp Offline đơn lẻ (6, 6a, 6b, 6c, 7 QA) — giữ nguyên bản approved cũ
  const handleSaveOfflineSingleOutput = async (output: AgentOutput) => {
    if (!activeChannel) {
      throw new Error('Vui lòng chọn một kênh trước khi lưu bản nháp offline.');
    }
    const authUid = getAuthenticatedUid();
    const normalizedOut: AgentOutput = {
      ...output,
      ownerId: authUid || output.ownerId || 'local',
      channelId: activeChannel.id,
      status: 'draft',
      approvedAt: null,
      schemaVersion: SCHEMA_VERSION
    };
    if (authUid) {
      await saveFirestoreOutput(authUid, normalizedOut);
    }
    const nextOutputs = [
      ...outputsLatestRef.current.filter((o) => o.id !== normalizedOut.id),
      normalizedOut
    ];
    outputsLatestRef.current = nextOutputs;
    setOutputs(nextOutputs);
    setRecoveredRunNotice(
      `Đã lưu bản nháp Offline cho ${AGENT_SHORT_LABEL_VI[normalizedOut.agentId] || normalizedOut.agentId} v${normalizedOut.version} (không ghi đè bản đã duyệt).`
    );
  };

  // Sinh trọn bộ 6 → 6a → 6b → 6c Offline bằng 1 WriteBatch nguyên tử (4 batch.set + tối đa 1 batch.update)
  const handleSaveOfflineProductionChain = async (chain: OfflineProductionChainResult) => {
    if (!activeChannel) {
      throw new Error('Vui lòng chọn một kênh trước khi lưu chuỗi sản xuất 6 → 6c.');
    }
    const authUid = getAuthenticatedUid();
    const rawOutputs = [chain.production, chain.imageGen, chain.videoGen, chain.videoEdit];
    const normalizedOutputs: AgentOutput[] = rawOutputs.map((out) => ({
      ...out,
      ownerId: authUid || out.ownerId || 'local',
      channelId: activeChannel.id,
      status: 'draft',
      approvedAt: null,
      schemaVersion: SCHEMA_VERSION
    }));
    const targetItemId = chain.production.itemId || undefined;

    if (authUid) {
      await commitOfflineChainSyncBatch({
        uid: authUid,
        channelId: activeChannel.id,
        outputs: normalizedOutputs,
        itemId: targetItemId,
        itemUpdatePatch: chain.itemUpdatePatch
      });
    }

    const replacedIds = new Set(normalizedOutputs.map((o) => o.id));
    const nextOutputs = [
      ...outputsLatestRef.current.filter((o) => !replacedIds.has(o.id)),
      ...normalizedOutputs
    ];
    outputsLatestRef.current = nextOutputs;
    setOutputs(nextOutputs);

    if (targetItemId && chain.itemUpdatePatch) {
      setItems((prev) =>
        prev.map((it) =>
          it.id === targetItemId
            ? {
                ...it,
                status: chain.itemUpdatePatch!.status,
                updatedAt: chain.itemUpdatePatch!.updatedAt,
                basedOn: chain.itemUpdatePatch!.basedOn
              }
            : it
        )
      );
    }

    setRecoveredRunNotice(
      `Đã lưu trọn bộ Offline 6 → 6a → 6b → 6c (${chain.stats.totalShots} shot đồng bộ 1-1, ~${chain.stats.estimatedDurationSec}s, trạng thái Bản nháp).`
    );
  };

  // Nạp trực tiếp JSON đã chuẩn hóa cho bất kỳ bước Agent nào (không gọi LLM)
  const handleImportAgentJsonOutput = async (params: ImportAgentOutputParams) => {
    if (!activeChannel) {
      throw new Error('Vui lòng chọn một kênh trước khi Import JSON.');
    }

    setIsImportingJson(true);
    try {
      const currentOutputs = outputsLatestRef.current;
      const channelOutputsBefore = currentOutputs.filter(
        (o) => o.channelId === activeChannel.id
      );
      const authUid = getAuthenticatedUid();
      const ownerId = authUid || activeChannel.ownerId || 'local';
      const nowIso = params.importMeta.importedAt || new Date().toISOString();
      const normalizedItemId = params.itemId ?? null;

      const metaBundle = buildManualImportOutputMetadata({
        agentId: params.agentId,
        itemId: normalizedItemId,
        allChannelOutputs: channelOutputsBefore,
        normalizedResult: params.normalizedResult,
        sourceMethod: params.importMeta.sourceMethod,
        fileName: params.importMeta.fileName,
        summaryVi: params.importMeta.summaryVi,
        userNote: params.userNote,
        importedAtIso: nowIso
      });

      const resultWithMeta = attachManualImportMetaToResult(
        params.normalizedResult,
        metaBundle.importMeta
      );

      const stepLabel =
        AGENT_SHORT_LABEL_VI[params.agentId] ||
        DEFAULT_AGENTS_CONFIG[params.agentId]?.name ||
        params.agentId;

      const newImportedOutput: AgentOutput = {
        id: `out_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        ownerId,
        channelId: activeChannel.id,
        agentId: params.agentId,
        itemId: normalizedItemId,
        version: metaBundle.nextVersion,
        status: params.approveImmediately ? 'approved' : 'awaiting_approval',
        inherited: false,
        notes: metaBundle.notes,
        contextSent: metaBundle.contextSent,
        inputHash: metaBundle.inputHash,
        result: resultWithMeta,
        basedOn: metaBundle.basedOn,
        platformIdAtCreation: activeChannel.platformId || 'default',
        createdAt: nowIso,
        approvedAt: params.approveImmediately ? nowIso : null,
        schemaVersion: SCHEMA_VERSION
      };

      if (params.approveImmediately) {
        await commitApprovedOutputTransition({
          targetOutput: newImportedOutput,
          isNewOutput: true,
          operationLabel: `Import JSON & duyệt ${stepLabel}`,
          successNoticeBuilder: ({ newlyApproved, affectedDownstreamCount }) =>
            affectedDownstreamCount > 0
              ? `Đã Import JSON & duyệt ngay ${stepLabel} v${newlyApproved.version}. Đã gắn cảnh báo đồng bộ cho ${affectedDownstreamCount} bước phụ thuộc phía sau.`
              : `Đã Import JSON & áp dụng ngay ${stepLabel} v${newlyApproved.version}.`
        });
      } else {
        const mergedRaw = [...currentOutputs, newImportedOutput];
        const prunedDraftIds = selectExcessUnapprovedOutputIds({
          outputs: mergedRaw,
          channelId: activeChannel.id,
          agentId: params.agentId,
          itemId: normalizedItemId,
          keepApprovedId: newImportedOutput.id,
          maxUnapproved: FIREBASE_BUDGET_CONSTANTS.MAX_VERSIONS_PER_AGENT_STEP
        });
        const prunedSet = new Set(prunedDraftIds);
        const nextOutputsRaw =
          prunedSet.size > 0 ? mergedRaw.filter((o) => !prunedSet.has(o.id)) : mergedRaw;
        const nextAllOutputs = applyReadTimeStalenessToOutputs(
          nextOutputsRaw,
          activeChannel.platformId || 'default'
        );
        outputsLatestRef.current = nextAllOutputs;
        setOutputs(nextAllOutputs);

        setRecoveredRunNotice(
          `Đã Import JSON cho ${stepLabel} v${newImportedOutput.version} ở trạng thái Chờ duyệt. Hãy kiểm tra và bấm "Duyệt" khi sẵn sàng.`
        );

        if (authUid) {
          setFirestoreActiveOperation(`Import JSON (Chờ duyệt) ${stepLabel}`);
          const channelItems = items.filter((i) => i.channelId === activeChannel.id);
          await saveOutputAndSyncStateAtomically({
            uid: authUid,
            channel: activeChannel,
            output: newImportedOutput,
            allChannelOutputs: mergedRaw.filter((o) => o.channelId === activeChannel.id),
            allChannelItems: channelItems
          });
        }
      }

      setImportJsonTarget(null);
    } finally {
      setIsImportingJson(false);
    }
  };

  // Chạy Research Agent ở chế độ platform_profile_draft (Mục 5)
  const handleRunPlatformDraftResearch = async (
    profile: PlatformProfile,
    notes: string
  ): Promise<AgentResultPayload> => {
    const { contextXml } = buildAgentContextXml({
      agentId: 'research',
      mode: 'platform_profile_draft',
      platformProfile: profile,
      approvedOutputs: [],
      notes,
      maxInputChars: statusData?.maxInputChars,
      optimizationFlags: statusData?.optimizationFlags
    });

    const res = await fetchWithFirebaseAuth('/api/agent/run', {
      method: 'POST',
      body: JSON.stringify({
        agentId: 'research',
        mode: 'platform_profile_draft',
        channelId: 'platform_draft',
        contextXml
      })
    });

    const data = await safeParseJson(res);
    if (!res.ok) {
      throw new Error(String(data.error || 'Không thể chạy Research Agent cho hồ sơ nền tảng.'));
    }
    await fetchServerStatus();
    return data.result as AgentResultPayload;
  };

  // Lưu / Khôi phục cấu hình Agent (Mục 9 & 10)
  const handleSaveAgentConfig = async (
    cfg: Omit<AgentConfigOverride, 'ownerId' | 'updatedAt'>
  ) => {
    const authUid = getAuthenticatedUid();
    const fullCfg: AgentConfigOverride = {
      ...cfg,
      ownerId: authUid || 'local',
      updatedAt: new Date().toISOString(),
      schemaVersion: SCHEMA_VERSION
    };
    if (authUid) {
      await saveFirestoreAgentConfig(authUid, fullCfg);
    }
    setAgentConfigs((prev) => {
      const exists = prev.some((a) => a.id === fullCfg.id);
      return exists ? prev.map((a) => (a.id === fullCfg.id ? fullCfg : a)) : [...prev, fullCfg];
    });
  };

  const handleResetAgentConfig = async (agentId: AgentId) => {
    const authUid = getAuthenticatedUid();
    if (authUid) {
      await deleteFirestoreAgentConfig(authUid, agentId);
    }
    setAgentConfigs((prev) => prev.filter((a) => a.id !== agentId));
  };

  // Nhập Sao lưu (Mục 11 & T10)
  const handleImportBackup = async (mode: 'merge' | 'replace', payload: BackupPayload) => {
    const authUid = getAuthenticatedUid();
    const ownerId = authUid || 'local';
    const nextState = applyBackupImport({
      mode,
      ownerId,
      incoming: payload,
      existing: {
        channels,
        outputs,
        items,
        winning,
        metrics,
        platformProfiles,
        agentConfigs
      }
    });

    if (authUid) {
      for (const p of nextState.platformProfiles) {
        await saveFirestorePlatformProfile(authUid, p);
      }
      for (const ch of nextState.channels) {
        await saveFirestoreChannel(authUid, ch);
      }
      for (const out of nextState.outputs) {
        await saveFirestoreOutput(authUid, out);
      }
      for (const it of nextState.items) {
        await saveFirestoreCalendarItem(authUid, it);
      }
      for (const win of nextState.winning) {
        await saveFirestoreWinningItem(authUid, win);
      }
      for (const met of nextState.metrics) {
        await saveFirestoreMetricEntry(authUid, met);
      }
      for (const ac of nextState.agentConfigs) {
        await saveFirestoreAgentConfig(authUid, ac);
      }
    }

    setPlatformProfiles(nextState.platformProfiles);
    setChannels(nextState.channels);
    setOutputs(nextState.outputs);
    setItems(nextState.items);
    setWinning(nextState.winning);
    setMetrics(nextState.metrics);
    setAgentConfigs(nextState.agentConfigs);

    setSelectedChannelId((prev) =>
      resolvePersistedChannelId({
        channels: nextState.channels,
        currentSelectedId: prev,
        savedSelectedId: readSavedSelectedChannelId()
      })
    );
  };

  // Các hàm Giai đoạn 2: Lịch nội dung, Xưởng sản xuất Mục lịch, Thư viện thắng, Analytics & Adapter
  const handleSaveCalendarItem = async (item: CalendarItem) => {
    const authUid = getAuthenticatedUid();
    const ownerId = authUid || 'local';
    const normalized: CalendarItem = { ...item, ownerId, schemaVersion: SCHEMA_VERSION };
    if (authUid) {
      await saveFirestoreCalendarItem(authUid, normalized);
    }
    setItems((prev) => {
      const exists = prev.some((i) => i.id === normalized.id);
      return exists ? prev.map((i) => (i.id === normalized.id ? normalized : i)) : [...prev, normalized];
    });
  };

  const handleDeleteCalendarItem = async (itemId: string) => {
    if (!activeChannel) return;
    const authUid = getAuthenticatedUid();
    if (authUid) {
      await deleteFirestoreCalendarItem(authUid, activeChannel.id, itemId);
    }
    setItems((prev) => prev.filter((i) => i.id !== itemId));
  };

  // Gọi Agent 'planner' để đề xuất 3 tiêu đề nội dung tiềm năng cho một ngày chưa có mục lịch
  const handleSuggestDayIdeas = async (day: number): Promise<DayIdeaSuggestion[]> => {
    if (!activeChannel || !activePlatformProfile) {
      throw new Error('Vui lòng chọn kênh trước khi gọi Planner gợi ý ý tưởng.');
    }
    const channelOutputs = outputs.filter((o) => o.channelId === activeChannel.id);
    const approvedOutputs = channelOutputs.filter((o) => o.status === 'approved');
    const existingChannelItems = items.filter((i) => i.channelId === activeChannel.id);

    const taskPrompt = buildDayIdeaSuggestionTaskPrompt({
      day,
      channel: activeChannel,
      platformProfile: activePlatformProfile,
      existingItems: existingChannelItems
    });

    const built = buildAgentContextXml({
      agentId: 'planner',
      channel: activeChannel,
      platformProfile: activePlatformProfile,
      approvedOutputs,
      notes: taskPrompt,
      maxInputChars: statusData?.maxInputChars,
      optimizationFlags: statusData?.optimizationFlags
    });

    const override = agentConfigs.find((a) => a.id === 'planner');
    const res = await fetchWithFirebaseAuth('/api/agent/run', {
      method: 'POST',
      body: JSON.stringify({
        agentId: 'planner',
        mode: 'standard',
        channelId: activeChannel.id,
        itemId: `suggest_day_${day}`,
        contextXml: built.contextXml,
        overrideConfig: override
      })
    });

    const data = await safeParseJson(res);
    if (res.status === 403 || data.code === 'FORBIDDEN_EMAIL') {
      setForbiddenEmailInfo({
        email: String(data.email || firebaseUser?.email || ''),
        message: String(data.message || 'Tài khoản chưa được cấp quyền')
      });
      throw new Error(String(data.message || 'Tài khoản chưa được cấp quyền'));
    }

    if (!res.ok || !data?.result || typeof data.result !== 'object') {
      await fetchServerStatus();
      throw new Error(
        String(data?.error || `Không thể gọi Planner Agent gợi ý ý tưởng cho Ngày ${day}.`)
      );
    }

    await fetchServerStatus();
    return extractSuggestedDayIdeasFromPlannerResult({
      result: data.result as AgentResultPayload,
      day,
      defaultFormatId: activePlatformProfile.formats[0]?.id || 'standard',
      availableFormatIds: activePlatformProfile.formats.map((f) => f.id)
    });
  };

  // Mục 3.3: Đồng bộ mục lịch từ Planner bằng writeBatch nguyên tử,
  // tự động đặt lại trạng thái về 'idea', xóa ngày thuộc plan cũ và dọn toàn bộ kết quả sản xuất (4..7b + media) thuộc plan cũ
  const handleSyncPlannerToCalendar = async (plannerOutput: AgentOutput) => {
    if (!activeChannel || !activePlatformProfile) return;
    const authUid = getAuthenticatedUid();
    const ownerId = authUid || 'local';
    const nowIso = new Date().toISOString();
    const dependentAgents = getDependentAgentsToMarkStale('planner');

    const existingChannelItems = items.filter((i) => i.channelId === activeChannel.id);
    const existingPlannerItemIds = existingChannelItems
      .filter((i) => resolveCalendarItemOriginMeta(i).kind === 'planner')
      .map((i) => i.id);

    // Bước 1: Phát hiện các mục lịch Planner đang kẹt dữ liệu/trạng thái cũ (chỉ còn output stale/cũ từ plan trước)
    const preScanObsolete = findObsoleteItemOutputsForPlannerSync({
      outputs,
      channelId: activeChannel.id,
      plannerOutput,
      plannerItemIds: existingPlannerItemIds
    });

    // Bước 2: Đối soát & cập nhật danh sách CalendarItem theo Planner mới (xóa ngày plan cũ, reset trạng thái & thể loại)
    const { mergedChannelItems, itemsToPersist, duplicateIdsToDelete, resetItemIds } =
      buildMergedPlannerCalendarItems(plannerOutput, ownerId, {
        resetStatusOnContentChange: true,
        forceResetItemIds: preScanObsolete.itemsWithOnlyObsoleteOutputs
      });
    if (mergedChannelItems.length === 0) return;

    const allPlannerItemIds = Array.from(
      new Set([
        ...existingPlannerItemIds,
        ...mergedChannelItems
          .filter((i) => resolveCalendarItemOriginMeta(i).kind === 'planner')
          .map((i) => i.id)
      ])
    );

    // Bước 3: Xác định toàn bộ kết quả Agent cấp mục lịch (4..7b) thuộc plan cũ cần xóa sạch
    const obsoleteItemOutputs = findObsoleteItemOutputsForPlannerSync({
      outputs,
      channelId: activeChannel.id,
      plannerOutput,
      resetItemIds,
      deletedItemIds: duplicateIdsToDelete,
      plannerItemIds: allPlannerItemIds
    });

    const channelOutputsBefore = outputs.filter((o) => o.channelId === activeChannel.id);
    const basedOn =
      plannerOutput.basedOn ||
      computeOutputBasedOnVersions('planner', null, channelOutputsBefore);

    const approvedPlanner: AgentOutput = {
      ...plannerOutput,
      ownerId,
      status: 'approved',
      approvedAt:
        plannerOutput.status === 'approved'
          ? plannerOutput.approvedAt || nowIso
          : nowIso,
      basedOn,
      platformIdAtCreation:
        plannerOutput.platformIdAtCreation || activeChannel.platformId || 'default',
      schemaVersion: SCHEMA_VERSION
    };

    const previousApprovedPlanners = outputs.filter(
      (o) =>
        o.channelId === activeChannel.id &&
        (o.itemId ?? null) === null &&
        o.agentId === 'planner' &&
        o.status === 'approved' &&
        o.id !== approvedPlanner.id
    );

    const hasCalendarPlanReset =
      previousApprovedPlanners.length > 0 ||
      itemsToPersist.length > 0 ||
      duplicateIdsToDelete.length > 0 ||
      obsoleteItemOutputs.obsoleteOutputIds.length > 0;

    const rawNextOutputs = outputs
      .filter((o) => !obsoleteItemOutputs.obsoleteOutputIdSet.has(o.id))
      .map((o) => {
        if (o.channelId !== activeChannel.id) return o;
        if (o.id === approvedPlanner.id) return approvedPlanner;
        if ((o.itemId ?? null) === null && o.agentId === 'planner' && o.status === 'approved') {
          return { ...o, ownerId, status: 'draft' as const };
        }
        if (
          hasCalendarPlanReset &&
          dependentAgents.includes(o.agentId) &&
          o.status === 'approved'
        ) {
          return { ...o, ownerId, status: 'stale' as const };
        }
        return o;
      });

    const nextOutputs = applyReadTimeStalenessToOutputs(
      rawNextOutputs.some((o) => o.id === approvedPlanner.id)
        ? rawNextOutputs
        : [...rawNextOutputs, approvedPlanner],
      activeChannel.platformId || 'default'
    );

    const channelOutputsForState = nextOutputs.filter(
      (o) => o.channelId === activeChannel.id
    );

    setOutputs(nextOutputs);
    setItems((prev) => [
      ...prev.filter((i) => i.channelId !== activeChannel.id),
      ...mergedChannelItems
    ]);

    if (obsoleteItemOutputs.affectedItemIds.length > 0) {
      void clearItemsMediaAssetsForReplan(
        activeChannel.id,
        obsoleteItemOutputs.affectedItemIds
      ).catch(() => undefined);
    }

    if (authUid) {
      setFirestoreActiveOperation('Đồng bộ mục lịch từ Planner');
      await syncPlannerItemsBatchAtomically({
        uid: authUid,
        channel: activeChannel,
        itemsToSave: itemsToPersist.length > 0 ? itemsToPersist : mergedChannelItems,
        duplicateIdsToDelete,
        pruneStaleFirestorePlannerItems: true,
        outputIdsToDelete: obsoleteItemOutputs.obsoleteOutputIds,
        pruneFirestoreOutputsContext: {
          plannerVersion: approvedPlanner.version,
          plannerCreatedAt: approvedPlanner.createdAt,
          resetItemIds,
          deletedItemIds: duplicateIdsToDelete,
          plannerItemIds: allPlannerItemIds
        },
        allChannelOutputs: channelOutputsForState,
        allChannelItems: mergedChannelItems,
        totalChannelItemsCount: mergedChannelItems.length,
        plannerOutput: approvedPlanner,
        previousApprovedPlanners
      });
    }
  };

  // Mục 3.1: Nút "Đồng bộ lại trạng thái" dựng lại state/pipeline từ outputs và items (chỉ khi bấm)
  const handleRebuildPipelineState = useCallback(async () => {
    if (!activeChannel) return;
    const authUid = getAuthenticatedUid();
    if (authUid) {
      setFirestoreActiveOperation('Đồng bộ lại trạng thái (Rebuild state/pipeline)');
      const rebuilt = await rebuildPipelineStateSummaryFromCollections({
        uid: authUid,
        channel: activeChannel
      });
      setOutputs((prev) => [
        ...prev.filter((o) => o.channelId !== activeChannel.id),
        ...rebuilt.outputs
      ]);
      setItems((prev) => [
        ...prev.filter((i) => i.channelId !== activeChannel.id),
        ...rebuilt.items
      ]);
    }
  }, [activeChannel, getAuthenticatedUid]);

  const handleSaveWinningItem = async (win: WinningItem) => {
    const authUid = getAuthenticatedUid();
    const ownerId = authUid || 'local';
    const normalized: WinningItem = { ...win, ownerId, schemaVersion: SCHEMA_VERSION };
    if (authUid) {
      await saveFirestoreWinningItem(authUid, normalized);
    }
    setWinning((prev) => {
      const exists = prev.some((w) => w.id === normalized.id);
      return exists ? prev.map((w) => (w.id === normalized.id ? normalized : w)) : [normalized, ...prev];
    });
  };

  const handleDeleteWinningItem = async (winId: string) => {
    if (!activeChannel) return;
    const authUid = getAuthenticatedUid();
    if (authUid) {
      await deleteFirestoreWinningItem(authUid, activeChannel.id, winId);
    }
    setWinning((prev) => prev.filter((w) => w.id !== winId));
  };

  const handleSaveMetricEntry = async (entry: MetricEntry) => {
    const authUid = getAuthenticatedUid();
    const ownerId = authUid || 'local';
    const normalized: MetricEntry = { ...entry, ownerId, schemaVersion: SCHEMA_VERSION };
    if (authUid) {
      await saveFirestoreMetricEntry(authUid, normalized);
    }
    setMetrics((prev) => {
      const exists = prev.some((m) => m.id === normalized.id);
      return exists ? prev.map((m) => (m.id === normalized.id ? normalized : m)) : [normalized, ...prev];
    });
  };

  const handleDeleteMetricEntry = async (metricId: string) => {
    if (!activeChannel) return;
    const authUid = getAuthenticatedUid();
    if (authUid) {
      await deleteFirestoreMetricEntry(authUid, activeChannel.id, metricId);
    }
    setMetrics((prev) => prev.filter((m) => m.id !== metricId));
  };

  const handleRunItemAgent = async (
    item: CalendarItem,
    agentId: AgentId,
    notes: string,
    options?: { forceSearch?: boolean; forceFresh?: boolean; baseVersion?: number }
  ) => {
    if (!activeChannel || !activePlatformProfile) return;
    const stepKey = `${item.id}:${agentId}`;
    const lockKey = `${activeChannel.id}:${agentId}:${item.id}`;
    const optFlags = statusData?.optimizationFlags || getOptimizationFlags();
    if (optFlags.enableDuplicateCallLock && inFlightLocksRef.current.has(lockKey)) {
      return;
    }

    const channelOutputs = outputs.filter((o) => o.channelId === activeChannel.id);
    const approvedOutputs = channelOutputs.filter((o) => o.status === 'approved');
    const channelWins = winning.filter((w) => w.channelId === activeChannel.id);
    const previousOutput = notes.trim()
      ? resolvePreviousOutputForRevision({
          outputs: channelOutputs,
          channelId: activeChannel.id,
          agentId,
          itemId: item.id,
          preferredVersion: options?.baseVersion
        })
      : null;

    const effectiveMaxInputChars = statusData?.maxInputChars;
    const built = buildAgentContextXml({
      agentId,
      channel: activeChannel,
      platformProfile: activePlatformProfile,
      approvedOutputs,
      itemId: item.id,
      calendarItem: item,
      winningItems: channelWins,
      channelCharacters,
      channelLocations,
      styleLock: activeStyleLock,
      notes,
      previousOutput,
      maxInputChars: effectiveMaxInputChars,
      optimizationFlags: statusData?.optimizationFlags
    });

    if (built.exceedsLimit) {
      setAgentErrors((prev) => ({
        ...prev,
        [stepKey]: {
          message:
            built.exceedsLimitReason ||
            `Ngữ cảnh đầu vào vượt quá giới hạn MAX_INPUT_CHARS (${(effectiveMaxInputChars || 60000).toLocaleString('vi-VN')} ký tự).`,
          retryable: false
        }
      }));
      return;
    }

    const baseOverride = agentConfigs.find((a) => a.id === agentId);
    const override = options?.forceSearch
      ? {
          ...(baseOverride || { id: agentId, ownerId: 'local', updatedAt: '' }),
          search: true
        }
      : baseOverride;
    const eff = getEffectiveAgentConfig(agentId, override);
    const inputHash = computeAgentInputHash({
      agentId,
      model: eff.model,
      thinkingLevel: eff.thinkingLevel,
      temperature: eff.temperature,
      systemInstructionVersion: `${SYSTEM_INSTRUCTION_VERSION}:${eff.search ? 's1' : 's0'}`,
      canonicalContext: built.contextXml,
      notes
    });

    if (!options?.forceFresh) {
      const reusable = findReusableOutput({
        channelId: activeChannel.id,
        agentId,
        itemId: item.id,
        inputHash,
        mode: 'standard'
      });
      if (reusable) {
        const preferReuse = agentId === 'qa';
        setReusePromptModal({
          agentId,
          channelId: activeChannel.id,
          itemId: item.id,
          existingOutput: reusable,
          inputHash,
          notes,
          preferReuse,
          onConfirmRerun: () =>
            handleRunItemAgent(item, agentId, notes, {
              ...options,
              forceFresh: true
            })
        });
        return;
      }
    }

    inFlightLocksRef.current.add(lockKey);
    const abortCtrl = new AbortController();
    activeRunAbortRef.current.set(lockKey, abortCtrl);
    const runStartedAt = Date.now();
    setAgentRunningState(stepKey, true, runStartedAt);
    setAgentErrors((prev) => ({ ...prev, [stepKey]: null }));
    savePendingRunMeta({
      channelId: activeChannel.id,
      agentId,
      itemId: item.id,
      mode: 'standard',
      notes: notes.trim(),
      inputHash,
      platformIdAtCreation: activeChannel.platformId,
      startedAt: runStartedAt
    });

    let attachedToConcurrentRun = false;

    try {
      let upstreamImageGenResult: AgentResultPayload | null = null;
      if (agentId === 'video_gen') {
        const imgCandidates = channelOutputs
          .filter((o) => o.agentId === 'image_gen' && (o.itemId ?? null) === item.id)
          .sort((a, b) => b.version - a.version);
        const refImg = imgCandidates.find((o) => o.status === 'approved') || imgCandidates[0];
        if (refImg?.result) {
          upstreamImageGenResult = stripQualityAuditMetaFromResult(refImg.result);
        }
      }
      const itemDurationPolicy =
        agentId === 'video_gen' && !isNonVideoContentFormat(item.formatId, activePlatformProfile)
          ? resolveEffectiveVideoDurationPolicy({
              channelPreset: activeChannel.profile.targetDurationPreset,
              channelCustomSec: activeChannel.profile.targetDurationCustomSec,
              itemPreset: item.targetDurationPreset,
              itemCustomSec: item.targetDurationCustomSec
            })
          : null;

      const res = await fetchWithFirebaseAuth('/api/agent/run', {
        method: 'POST',
        signal: abortCtrl.signal,
        body: JSON.stringify({
          agentId,
          mode: 'standard',
          channelId: activeChannel.id,
          itemId: item.id,
          contextXml: built.contextXml,
          overrideConfig: override,
          ...(upstreamImageGenResult ? { upstreamImageGenResult } : {}),
          ...(itemDurationPolicy?.isExplicit ? { targetDurationPolicy: itemDurationPolicy } : {})
        })
      });

      const data = await safeParseJson(res);
      if (res.status === 403 || data.code === 'FORBIDDEN_EMAIL') {
        clearPendingRunMeta(activeChannel.id, agentId, item.id);
        setForbiddenEmailInfo({
          email: String(data.email || firebaseUser?.email || ''),
          message: String(data.message || 'Tài khoản chưa được cấp quyền')
        });
        return;
      }

      if (res.status === 409 && data?.errorType === 'CONCURRENT_RUN') {
        attachedToConcurrentRun = true;
        activeRunAbortRef.current.delete(lockKey);
        const srvRun: ServerAgentRunSnapshot =
          data.activeRun && typeof data.activeRun === 'object'
            ? (data.activeRun as ServerAgentRunSnapshot)
            : {
                runId: '',
                channelId: activeChannel.id,
                agentId,
                itemId: item.id,
                mode: 'standard',
                status: 'running',
                startedAt: runStartedAt,
                updatedAt: runStartedAt
              };
        attachToServerRunningJob(
          srvRun,
          typeof data.serverTimeMs === 'number' ? data.serverTimeMs : undefined,
          true
        );
        void syncActiveRunsFromServer();
        return;
      }

      if (!res.ok || !data || !data.result || typeof data.result !== 'object') {
        clearPendingRunMeta(activeChannel.id, agentId, item.id);
        setAgentErrors((prev) => ({
          ...prev,
          [stepKey]: {
            message: String(data?.error || 'Lỗi không xác định khi gọi Gemini API.'),
            retryable: Boolean(data?.retryable ?? true)
          }
        }));
        void fetchServerStatus();
        return;
      }

      clearPendingRunMeta(activeChannel.id, agentId, item.id);

      const existingVersions = channelOutputs.filter(
        (o) => o.agentId === agentId && o.itemId === item.id
      );
      const nextVersion =
        existingVersions.length > 0
          ? Math.max(...existingVersions.map((v) => v.version)) + 1
          : 1;

      const authUid = getAuthenticatedUid();
      const newOutput: AgentOutput = {
        id: `out_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        ownerId: authUid || 'local',
        channelId: activeChannel.id,
        agentId,
        itemId: item.id,
        version: nextVersion,
        status: 'awaiting_approval',
        inherited: false,
        notes: notes.trim(),
        contextSent: built.contextXml,
        inputHash,
        result: data.result as AgentResultPayload,
        basedOn: computeOutputBasedOnVersions(agentId, item.id, channelOutputs),
        platformIdAtCreation: activeChannel.platformId,
        createdAt: new Date().toISOString(),
        approvedAt: null,
        schemaVersion: SCHEMA_VERSION
      };

      const nextAllOutputs = [...outputs.filter((o) => o.id !== newOutput.id), newOutput];

      // Cập nhật giao diện và tắt trạng thái loading NGAY LẬP TỨC khi đã có kết quả
      setOutputs((prev) => [...prev.filter((o) => o.id !== newOutput.id), newOutput]);
      inFlightLocksRef.current.delete(lockKey);
      activeRunAbortRef.current.delete(lockKey);
      setAgentRunningState(stepKey, false);

      if (agentId === 'script' || agentId === 'image_gen') {
        autoSyncCharactersFromItemOutputs({
          channelId: activeChannel.id,
          imageResult:
            agentId === 'image_gen'
              ? (newOutput.result as unknown as Record<string, unknown>)
              : null,
          scriptResult:
            agentId === 'script'
              ? (newOutput.result as unknown as Record<string, unknown>)
              : null,
          imageOutputUpdatedAt: agentId === 'image_gen' ? newOutput.createdAt : null
        });
        if (agentId === 'image_gen') {
          autoSyncLocationsFromItemOutputs({
            channelId: activeChannel.id,
            imageResult: newOutput.result as unknown as Record<string, unknown>,
            imageOutputUpdatedAt: newOutput.createdAt
          });
        }
      }

      if (authUid) {
        void saveOutputAndSyncStateAtomically({
          uid: authUid,
          channel: activeChannel,
          newOutput,
          allChannelOutputs: nextAllOutputs.filter((o) => o.channelId === activeChannel.id),
          allChannelItemsCount: items.filter((i) => i.channelId === activeChannel.id).length
        }).catch(() => undefined);
      }

      void fetchServerStatus();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      clearPendingRunMeta(activeChannel.id, agentId, item.id);
      setAgentErrors((prev) => ({
        ...prev,
        [stepKey]: {
          message: err instanceof Error ? err.message : String(err),
          retryable: true
        }
      }));
    } finally {
      if (!attachedToConcurrentRun) {
        inFlightLocksRef.current.delete(lockKey);
        activeRunAbortRef.current.delete(lockKey);
        setAgentRunningState(stepKey, false);
      }
    }
  };

  const handleManualSurgicalRepairItemOutput = async (
    item: CalendarItem,
    agentId: ProductionAgentStep,
    baseOutput: AgentOutput
  ) => {
    if (!activeChannel || !activePlatformProfile) return;
    const stepKey = `${item.id}:${agentId}`;
    const lockKey = `${activeChannel.id}:${agentId}:${item.id}`;
    const optFlags = statusData?.optimizationFlags || getOptimizationFlags();
    if (optFlags.enableDuplicateCallLock && inFlightLocksRef.current.has(lockKey)) {
      return;
    }

    const channelOutputs = outputs.filter((o) => o.channelId === activeChannel.id);
    const baseOverride = agentConfigs.find((a) => a.id === agentId);
    let upstreamImageGenResult: AgentResultPayload | null = null;
    if (agentId === 'video_gen') {
      const imgCandidates = channelOutputs
        .filter((o) => o.agentId === 'image_gen' && (o.itemId ?? null) === item.id)
        .sort((a, b) => b.version - a.version);
      const refImg = imgCandidates.find((o) => o.status === 'approved') || imgCandidates[0];
      if (refImg?.result) {
        upstreamImageGenResult = stripQualityAuditMetaFromResult(refImg.result);
      }
    }

    inFlightLocksRef.current.add(lockKey);
    const abortCtrl = new AbortController();
    activeRunAbortRef.current.set(lockKey, abortCtrl);
    const runStartedAt = Date.now();
    setAgentRunningState(stepKey, true, runStartedAt);
    setAgentErrors((prev) => ({ ...prev, [stepKey]: null }));

    try {
      const cleanCurrent = stripQualityAuditMetaFromResult(baseOutput.result) || baseOutput.result;
      const repairDurationPolicy =
        agentId === 'video_gen' && !isNonVideoContentFormat(item.formatId, activePlatformProfile)
          ? resolveEffectiveVideoDurationPolicy({
              channelPreset: activeChannel.profile.targetDurationPreset,
              channelCustomSec: activeChannel.profile.targetDurationCustomSec,
              itemPreset: item.targetDurationPreset,
              itemCustomSec: item.targetDurationCustomSec
            })
          : null;
      const res = await fetchWithFirebaseAuth('/api/agent/run', {
        method: 'POST',
        signal: abortCtrl.signal,
        body: JSON.stringify({
          agentId,
          mode: 'standard',
          channelId: activeChannel.id,
          itemId: item.id,
          overrideConfig: baseOverride,
          ...(upstreamImageGenResult ? { upstreamImageGenResult } : {}),
          ...(repairDurationPolicy?.isExplicit
            ? { targetDurationPolicy: repairDurationPolicy }
            : {}),
          surgicalRepairInput: {
            currentResult: cleanCurrent,
            includeWarnings: true
          }
        })
      });

      const data = await safeParseJson(res);
      if (res.status === 403 || data.code === 'FORBIDDEN_EMAIL') {
        setForbiddenEmailInfo({
          email: String(data.email || firebaseUser?.email || ''),
          message: String(data.message || 'Tài khoản chưa được cấp quyền')
        });
        return;
      }

      if (!res.ok || !data || !data.result || typeof data.result !== 'object') {
        setAgentErrors((prev) => ({
          ...prev,
          [stepKey]: {
            message: String(data?.error || 'Không thể chạy tự vá bằng AI cho bước này.'),
            retryable: Boolean(data?.retryable ?? true)
          }
        }));
        void fetchServerStatus();
        return;
      }

      const existingVersions = channelOutputs.filter(
        (o) => o.agentId === agentId && o.itemId === item.id
      );
      const nextVersion =
        existingVersions.length > 0
          ? Math.max(...existingVersions.map((v) => v.version)) + 1
          : 1;

      const authUid = getAuthenticatedUid();
      const newOutput: AgentOutput = {
        id: `out_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        ownerId: authUid || 'local',
        channelId: activeChannel.id,
        agentId,
        itemId: item.id,
        version: nextVersion,
        status: 'awaiting_approval',
        inherited: false,
        notes: `[Tự vá AI 1 lượt từ v${baseOutput.version}]`,
        contextSent: baseOutput.contextSent || '',
        inputHash: baseOutput.inputHash,
        result: data.result as AgentResultPayload,
        basedOn: computeOutputBasedOnVersions(agentId, item.id, channelOutputs),
        platformIdAtCreation: activeChannel.platformId,
        createdAt: new Date().toISOString(),
        approvedAt: null,
        schemaVersion: SCHEMA_VERSION
      };

      const nextAllOutputs = [...outputs.filter((o) => o.id !== newOutput.id), newOutput];
      setOutputs((prev) => [...prev.filter((o) => o.id !== newOutput.id), newOutput]);
      inFlightLocksRef.current.delete(lockKey);
      activeRunAbortRef.current.delete(lockKey);
      setAgentRunningState(stepKey, false);

      if (agentId === 'image_gen') {
        autoSyncCharactersFromItemOutputs({
          channelId: activeChannel.id,
          imageResult: newOutput.result as unknown as Record<string, unknown>,
          scriptResult: null,
          imageOutputUpdatedAt: newOutput.createdAt
        });
        autoSyncLocationsFromItemOutputs({
          channelId: activeChannel.id,
          imageResult: newOutput.result as unknown as Record<string, unknown>,
          imageOutputUpdatedAt: newOutput.createdAt
        });
      }

      if (authUid) {
        void saveOutputAndSyncStateAtomically({
          uid: authUid,
          channel: activeChannel,
          newOutput,
          allChannelOutputs: nextAllOutputs.filter((o) => o.channelId === activeChannel.id),
          allChannelItemsCount: items.filter((i) => i.channelId === activeChannel.id).length
        }).catch(() => undefined);
      }

      void fetchServerStatus();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setAgentErrors((prev) => ({
        ...prev,
        [stepKey]: {
          message: err instanceof Error ? err.message : String(err),
          retryable: true
        }
      }));
    } finally {
      inFlightLocksRef.current.delete(lockKey);
      activeRunAbortRef.current.delete(lockKey);
      setAgentRunningState(stepKey, false);
    }
  };

  const handleRunAnalyticsAgent = async (
    notes: string,
    options?: { forceFresh?: boolean; baseVersion?: number }
  ) => {
    if (!activeChannel || !activePlatformProfile) return;
    const lockKey = `${activeChannel.id}:analytics:channel`;
    const optFlags = statusData?.optimizationFlags || getOptimizationFlags();
    if (optFlags.enableDuplicateCallLock && inFlightLocksRef.current.has(lockKey)) {
      return;
    }

    const channelOutputs = outputs.filter((o) => o.channelId === activeChannel.id);
    const approvedOutputs = channelOutputs.filter((o) => o.status === 'approved');
    const channelMetrics = metrics.filter((m) => m.channelId === activeChannel.id);
    const channelWins = winning.filter((w) => w.channelId === activeChannel.id);
    const previousOutput = notes.trim()
      ? resolvePreviousOutputForRevision({
          outputs: channelOutputs,
          channelId: activeChannel.id,
          agentId: 'analytics',
          itemId: null,
          preferredVersion: options?.baseVersion
        })
      : null;

    const effectiveMaxInputChars = statusData?.maxInputChars;
    const built = buildAgentContextXml({
      agentId: 'analytics',
      channel: activeChannel,
      platformProfile: activePlatformProfile,
      approvedOutputs,
      metricEntries: channelMetrics,
      winningItems: channelWins,
      notes,
      previousOutput,
      maxInputChars: effectiveMaxInputChars,
      optimizationFlags: statusData?.optimizationFlags
    });

    if (built.exceedsLimit) {
      setAgentErrors((prev) => ({
        ...prev,
        analytics: {
          message:
            built.exceedsLimitReason ||
            `Ngữ cảnh đầu vào vượt quá giới hạn MAX_INPUT_CHARS (${(effectiveMaxInputChars || 60000).toLocaleString('vi-VN')} ký tự).`,
          retryable: false
        }
      }));
      return;
    }

    const override = agentConfigs.find((a) => a.id === 'analytics');
    const eff = getEffectiveAgentConfig('analytics', override);
    const inputHash = computeAgentInputHash({
      agentId: 'analytics',
      model: eff.model,
      thinkingLevel: eff.thinkingLevel,
      temperature: eff.temperature,
      systemInstructionVersion: SYSTEM_INSTRUCTION_VERSION,
      canonicalContext: built.contextXml,
      notes
    });

    if (!options?.forceFresh) {
      const reusable = findReusableOutput({
        channelId: activeChannel.id,
        agentId: 'analytics',
        itemId: null,
        inputHash,
        mode: 'standard'
      });
      if (reusable) {
        setReusePromptModal({
          agentId: 'analytics',
          channelId: activeChannel.id,
          itemId: null,
          existingOutput: reusable,
          inputHash,
          notes,
          preferReuse: true,
          onConfirmRerun: () =>
            handleRunAnalyticsAgent(notes, { ...options, forceFresh: true })
        });
        return;
      }
    }

    inFlightLocksRef.current.add(lockKey);
    const abortCtrl = new AbortController();
    activeRunAbortRef.current.set(lockKey, abortCtrl);
    const runStartedAt = Date.now();
    setAgentRunningState('analytics', true, runStartedAt);
    setAgentErrors((prev) => ({ ...prev, analytics: null }));
    savePendingRunMeta({
      channelId: activeChannel.id,
      agentId: 'analytics',
      itemId: null,
      mode: 'standard',
      notes: notes.trim(),
      inputHash,
      platformIdAtCreation: activeChannel.platformId,
      startedAt: runStartedAt
    });

    let attachedToConcurrentRun = false;

    try {
      const res = await fetchWithFirebaseAuth('/api/agent/run', {
        method: 'POST',
        signal: abortCtrl.signal,
        body: JSON.stringify({
          agentId: 'analytics',
          mode: 'standard',
          channelId: activeChannel.id,
          itemId: null,
          contextXml: built.contextXml,
          overrideConfig: override
        })
      });

      const data = await safeParseJson(res);
      if (res.status === 409 && data?.errorType === 'CONCURRENT_RUN') {
        attachedToConcurrentRun = true;
        activeRunAbortRef.current.delete(lockKey);
        const srvRun: ServerAgentRunSnapshot =
          data.activeRun && typeof data.activeRun === 'object'
            ? (data.activeRun as ServerAgentRunSnapshot)
            : {
                runId: '',
                channelId: activeChannel.id,
                agentId: 'analytics',
                itemId: null,
                mode: 'standard',
                status: 'running',
                startedAt: runStartedAt,
                updatedAt: runStartedAt
              };
        attachToServerRunningJob(
          srvRun,
          typeof data.serverTimeMs === 'number' ? data.serverTimeMs : undefined,
          true
        );
        void syncActiveRunsFromServer();
        return;
      }

      if (!res.ok || !data || !data.result || typeof data.result !== 'object') {
        clearPendingRunMeta(activeChannel.id, 'analytics', null);
        setAgentErrors((prev) => ({
          ...prev,
          analytics: {
            message: String(data?.error || 'Không thể chạy Analytics Agent.'),
            retryable: Boolean(data?.retryable ?? true)
          }
        }));
        void fetchServerStatus();
        return;
      }

      clearPendingRunMeta(activeChannel.id, 'analytics', null);

      const existingVersions = channelOutputs.filter(
        (o) => o.agentId === 'analytics' && (o.itemId ?? null) === null
      );
      const nextVersion =
        existingVersions.length > 0
          ? Math.max(...existingVersions.map((v) => v.version)) + 1
          : 1;

      const authUid = getAuthenticatedUid();
      const newOutput: AgentOutput = {
        id: `out_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        ownerId: authUid || 'local',
        channelId: activeChannel.id,
        agentId: 'analytics',
        itemId: null,
        version: nextVersion,
        status: 'awaiting_approval',
        inherited: false,
        notes: notes.trim(),
        contextSent: built.contextXml,
        inputHash,
        result: data.result as AgentResultPayload,
        basedOn: computeOutputBasedOnVersions('analytics', null, channelOutputs),
        platformIdAtCreation: activeChannel.platformId,
        createdAt: new Date().toISOString(),
        approvedAt: null,
        schemaVersion: SCHEMA_VERSION
      };

      const nextAllOutputs = [...outputs.filter((o) => o.id !== newOutput.id), newOutput];

      // Cập nhật giao diện và tắt trạng thái loading NGAY LẬP TỨC khi đã có kết quả
      setOutputs((prev) => [...prev.filter((o) => o.id !== newOutput.id), newOutput]);
      inFlightLocksRef.current.delete(lockKey);
      activeRunAbortRef.current.delete(lockKey);
      setAgentRunningState('analytics', false);

      if (authUid) {
        void saveOutputAndSyncStateAtomically({
          uid: authUid,
          channel: activeChannel,
          newOutput,
          allChannelOutputs: nextAllOutputs.filter((o) => o.channelId === activeChannel.id),
          allChannelItemsCount: items.filter((i) => i.channelId === activeChannel.id).length
        }).catch(() => undefined);
      }

      void fetchServerStatus();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      clearPendingRunMeta(activeChannel.id, 'analytics', null);
      setAgentErrors((prev) => ({
        ...prev,
        analytics: {
          message: err instanceof Error ? err.message : String(err),
          retryable: true
        }
      }));
    } finally {
      if (!attachedToConcurrentRun) {
        inFlightLocksRef.current.delete(lockKey);
        activeRunAbortRef.current.delete(lockKey);
        setAgentRunningState('analytics', false);
      }
    }
  };

  const handleRunAdapterAgent = async (
    params: {
      mode: 'REPURPOSE' | 'MIGRATE';
      targetPlatformId: string;
      sourceItemId?: string | null;
      notes: string;
      baseVersion?: number;
    },
    options?: { forceFresh?: boolean }
  ) => {
    if (!activeChannel || !activePlatformProfile) return;
    const targetPlatform =
      platformProfiles.find((p) => p.id === params.targetPlatformId) || activePlatformProfile;
    const sourceItem = params.sourceItemId
      ? items.find((i) => i.id === params.sourceItemId)
      : undefined;
    const lockKey = `${activeChannel.id}:adapter:${sourceItem?.id || 'channel'}`;
    const optFlags = statusData?.optimizationFlags || getOptimizationFlags();
    if (optFlags.enableDuplicateCallLock && inFlightLocksRef.current.has(lockKey)) {
      return;
    }

    const channelOutputs = outputs.filter((o) => o.channelId === activeChannel.id);
    const approvedOutputs = channelOutputs.filter((o) => o.status === 'approved');
    const channelWins = winning.filter((w) => w.channelId === activeChannel.id);
    const previousOutput = params.notes.trim()
      ? resolvePreviousOutputForRevision({
          outputs: channelOutputs,
          channelId: activeChannel.id,
          agentId: 'adapter',
          itemId: sourceItem?.id || null,
          preferredVersion: params.baseVersion
        })
      : null;

    const effectiveMaxInputChars = statusData?.maxInputChars;
    const built = buildAgentContextXml({
      agentId: 'adapter',
      mode: params.mode,
      channel: activeChannel,
      platformProfile: activePlatformProfile,
      targetPlatformProfile: targetPlatform,
      approvedOutputs,
      itemId: sourceItem?.id || null,
      calendarItem: sourceItem,
      winningItems: channelWins,
      notes: params.notes,
      previousOutput,
      maxInputChars: effectiveMaxInputChars,
      optimizationFlags: statusData?.optimizationFlags,
      taskInput: {
        targetPlatformId: targetPlatform.id,
        targetPlatformName: targetPlatform.name
      }
    });

    if (built.exceedsLimit) {
      setAgentErrors((prev) => ({
        ...prev,
        adapter: {
          message:
            built.exceedsLimitReason ||
            `Ngữ cảnh đầu vào vượt quá giới hạn MAX_INPUT_CHARS (${(effectiveMaxInputChars || 60000).toLocaleString('vi-VN')} ký tự).`,
          retryable: false
        }
      }));
      return;
    }

    const override = agentConfigs.find((a) => a.id === 'adapter');
    const eff = getEffectiveAgentConfig('adapter', override);
    const inputHash = computeAgentInputHash({
      agentId: 'adapter',
      model: eff.model,
      thinkingLevel: eff.thinkingLevel,
      temperature: eff.temperature,
      systemInstructionVersion: `${SYSTEM_INSTRUCTION_VERSION}:${params.mode}:${targetPlatform.id}`,
      canonicalContext: built.contextXml,
      notes: params.notes
    });

    if (!options?.forceFresh) {
      const reusable = findReusableOutput({
        channelId: activeChannel.id,
        agentId: 'adapter',
        itemId: sourceItem?.id || null,
        inputHash,
        mode: `${params.mode}:${targetPlatform.id}`
      });
      if (reusable) {
        setReusePromptModal({
          agentId: 'adapter',
          channelId: activeChannel.id,
          itemId: sourceItem?.id || null,
          existingOutput: reusable,
          inputHash,
          notes: params.notes,
          preferReuse: true,
          onConfirmRerun: () => handleRunAdapterAgent(params, { forceFresh: true })
        });
        return;
      }
    }

    inFlightLocksRef.current.add(lockKey);
    const abortCtrl = new AbortController();
    activeRunAbortRef.current.set(lockKey, abortCtrl);
    const runStartedAt = Date.now();
    setAgentRunningState('adapter', true, runStartedAt);
    setAgentErrors((prev) => ({ ...prev, adapter: null }));
    savePendingRunMeta({
      channelId: activeChannel.id,
      agentId: 'adapter',
      itemId: sourceItem?.id || null,
      mode: params.mode,
      notes: params.notes.trim(),
      inputHash,
      platformIdAtCreation: activeChannel.platformId,
      startedAt: runStartedAt
    });

    let attachedToConcurrentRun = false;

    try {
      const res = await fetchWithFirebaseAuth('/api/agent/run', {
        method: 'POST',
        signal: abortCtrl.signal,
        body: JSON.stringify({
          agentId: 'adapter',
          mode: params.mode,
          channelId: activeChannel.id,
          itemId: sourceItem?.id || null,
          contextXml: built.contextXml,
          overrideConfig: override
        })
      });

      const data = await safeParseJson(res);
      if (res.status === 409 && data?.errorType === 'CONCURRENT_RUN') {
        attachedToConcurrentRun = true;
        activeRunAbortRef.current.delete(lockKey);
        const srvRun: ServerAgentRunSnapshot =
          data.activeRun && typeof data.activeRun === 'object'
            ? (data.activeRun as ServerAgentRunSnapshot)
            : {
                runId: '',
                channelId: activeChannel.id,
                agentId: 'adapter',
                itemId: sourceItem?.id || null,
                mode: params.mode,
                status: 'running',
                startedAt: runStartedAt,
                updatedAt: runStartedAt
              };
        attachToServerRunningJob(
          srvRun,
          typeof data.serverTimeMs === 'number' ? data.serverTimeMs : undefined,
          true
        );
        void syncActiveRunsFromServer();
        return;
      }

      if (!res.ok || !data || !data.result || typeof data.result !== 'object') {
        clearPendingRunMeta(activeChannel.id, 'adapter', sourceItem?.id || null);
        setAgentErrors((prev) => ({
          ...prev,
          adapter: {
            message: String(data?.error || 'Không thể chạy Adapter Agent.'),
            retryable: Boolean(data?.retryable ?? true)
          }
        }));
        void fetchServerStatus();
        return;
      }

      clearPendingRunMeta(activeChannel.id, 'adapter', sourceItem?.id || null);

      const existingVersions = channelOutputs.filter((o) => o.agentId === 'adapter');
      const nextVersion =
        existingVersions.length > 0
          ? Math.max(...existingVersions.map((v) => v.version)) + 1
          : 1;

      const authUid = getAuthenticatedUid();
      const newOutput: AgentOutput = {
        id: `out_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        ownerId: authUid || 'local',
        channelId: activeChannel.id,
        agentId: 'adapter',
        itemId: sourceItem?.id || null,
        version: nextVersion,
        status: 'awaiting_approval',
        inherited: false,
        notes: params.notes.trim(),
        contextSent: built.contextXml,
        inputHash,
        result: data.result as AgentResultPayload,
        basedOn: computeOutputBasedOnVersions('adapter', sourceItem?.id ?? null, channelOutputs),
        platformIdAtCreation: activeChannel.platformId,
        createdAt: new Date().toISOString(),
        approvedAt: null,
        schemaVersion: SCHEMA_VERSION
      };

      const nextAllOutputs = [...outputs.filter((o) => o.id !== newOutput.id), newOutput];

      // Cập nhật giao diện và tắt trạng thái loading NGAY LẬP TỨC khi đã có kết quả
      setOutputs((prev) => [...prev.filter((o) => o.id !== newOutput.id), newOutput]);
      inFlightLocksRef.current.delete(lockKey);
      activeRunAbortRef.current.delete(lockKey);
      setAgentRunningState('adapter', false);

      if (authUid) {
        void saveOutputAndSyncStateAtomically({
          uid: authUid,
          channel: activeChannel,
          newOutput,
          allChannelOutputs: nextAllOutputs.filter((o) => o.channelId === activeChannel.id),
          allChannelItemsCount: items.filter((i) => i.channelId === activeChannel.id).length
        }).catch(() => undefined);
      }

      void fetchServerStatus();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      clearPendingRunMeta(activeChannel.id, 'adapter', sourceItem?.id || null);
      setAgentErrors((prev) => ({
        ...prev,
        adapter: {
          message: err instanceof Error ? err.message : String(err),
          retryable: true
        }
      }));
    } finally {
      if (!attachedToConcurrentRun) {
        inFlightLocksRef.current.delete(lockKey);
        activeRunAbortRef.current.delete(lockKey);
        setAgentRunningState('adapter', false);
      }
    }
  };

  const handleCreateMigratedChannelFromAdapter = async (params: {
    targetPlatform: PlatformProfile;
    adapterOutput: AgentOutput;
  }) => {
    if (!activeChannel) return;
    const authUid = getAuthenticatedUid();
    const ownerId = authUid || 'local';
    const nowIso = new Date().toISOString();
    const newChId = `ch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const newCh: Channel = {
      ...activeChannel,
      id: newChId,
      ownerId,
      name: `${activeChannel.name} (${params.targetPlatform.name})`,
      platformId: params.targetPlatform.id,
      channelType: params.targetPlatform.channelTypes[0] || 'Kênh tiêu chuẩn',
      parentChannelId: activeChannel.id,
      createdAt: nowIso,
      updatedAt: nowIso,
      schemaVersion: SCHEMA_VERSION
    };

    if (authUid) {
      await saveFirestoreChannel(authUid, newCh);
    }

    // Kế thừa kết quả Research & Strategy đã duyệt ở lớp LÕI (inherited = true)
    const inheritedOutputs: AgentOutput[] = [];
    for (const baseAgent of ['research', 'strategy'] as AgentId[]) {
      const approved = outputs
        .filter(
          (o) =>
            o.channelId === activeChannel.id &&
            o.agentId === baseAgent &&
            (o.itemId ?? null) === null &&
            o.status === 'approved'
        )
        .sort((a, b) => b.version - a.version)[0];
      if (approved) {
        const inh: AgentOutput = {
          ...approved,
          id: `out_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}_${baseAgent}`,
          ownerId,
          channelId: newChId,
          version: 1,
          status: 'approved',
          inherited: true,
          platformIdAtCreation: params.targetPlatform.id,
          createdAt: nowIso,
          approvedAt: nowIso,
          schemaVersion: SCHEMA_VERSION
        };
        if (authUid) {
          await saveFirestoreOutput(authUid, inh);
        }
        inheritedOutputs.push(inh);
      }
    }

    // Tạo các mục lịch ban đầu từ plan30 của Adapter nếu có
    const rawPlan30 = Array.isArray(params.adapterOutput.result?.platform?.plan30)
      ? (params.adapterOutput.result.platform.plan30 as Array<Record<string, unknown>>)
      : [];
    const seededItems: CalendarItem[] = [];
    for (let i = 0; i < rawPlan30.length; i++) {
      const row = rawPlan30[i];
      const dayNum = Number(row.day) || i + 1;
      const calItem: CalendarItem = {
        id: `item_${newChId}_d${dayNum}_${Date.now().toString(36)}_${i}`,
        ownerId,
        channelId: newChId,
        day: dayNum,
        topic: String(row.idea || row.topic || `Nội dung chuyển đổi ngày ${dayNum}`),
        formatId: String(
          row.format_id || params.targetPlatform.formats[0]?.id || 'standard'
        ),
        goal: 'tiếp cận',
        pillar: 'Kế thừa từ Thư viện thắng',
        origin: 'adapter',
        status: 'idea',
        publishedAt: null,
        publishedUrl: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        schemaVersion: SCHEMA_VERSION
      };
      seededItems.push(calItem);
    }

    if (authUid && seededItems.length > 0) {
      await syncPlannerItemsBatchAtomically({
        uid: authUid,
        channel: newCh,
        itemsToSave: seededItems,
        allChannelOutputs: inheritedOutputs,
        totalChannelItemsCount: seededItems.length
      });
    }

    setChannels((prev) => [...prev, newCh]);
    if (inheritedOutputs.length > 0) {
      setOutputs((prev) => [...prev, ...inheritedOutputs]);
    }
    if (seededItems.length > 0) {
      setItems((prev) => [...prev, ...seededItems]);
    }
    setSelectedChannelId(newCh.id);
  };

  const handleClearAllChannelsForTest = async () => {
    const authUid = getAuthenticatedUid();
    if (authUid) {
      for (const ch of channels) {
        await deleteFirestoreChannelCascade(authUid, ch.id, {
          outputIds: outputs.filter((o) => o.channelId === ch.id).map((o) => o.id),
          itemIds: items.filter((i) => i.channelId === ch.id).map((i) => i.id),
          winIds: winning.filter((w) => w.channelId === ch.id).map((w) => w.id),
          metricIds: metrics.filter((m) => m.channelId === ch.id).map((m) => m.id)
        });
      }
    }
    setChannels([]);
    setOutputs([]);
    setItems([]);
    setWinning([]);
    setMetrics([]);
    setSelectedChannelId('');
  };

  // Màn hình "Tài khoản chưa được cấp quyền" (Mục 12 & T11)
  if (forbiddenEmailInfo) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#1C222D] flex items-center justify-center p-6">
        <div
          data-testid="forbidden-email-screen"
          className="max-w-md w-full bg-white dark:bg-[#161B22] border border-red-200 dark:border-red-500/35 rounded-xl p-6 text-center space-y-4 shadow-sm"
        >
          <div className="w-12 h-12 rounded-full bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
            <ShieldX className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">Tài khoản chưa được cấp quyền</h1>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Email <strong>{forbiddenEmailInfo.email}</strong> không nằm trong danh sách{' '}
            <code>ALLOWED_EMAILS</code> được cấp quyền sử dụng hệ thống Channel Studio.
          </p>
          <div className="flex items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={async () => {
                setForbiddenEmailInfo(null);
                await logoutFirebase();
              }}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35"
            >
              Đăng xuất & Đổi tài khoản
            </button>
          </div>
        </div>
      </div>
    );
  }

  const groupedNavSections = groupNavigationTabsBySection(NAV_TABS);
  const activeSection =
    groupedNavSections.find((sec) => sec.items.some((t) => t.id === activeTab)) ||
    groupedNavSections[0];
  const activeNavItem = NAV_TABS.find((t) => t.id === activeTab) || NAV_TABS[0];
  const geminiQuotaSummary = computeGeminiDailyQuotaSummary({
    statusData,
    fallbackOutputs: outputs
  });
  const isGoogleSessionUrgent =
    googleSessionStatus.phase === 'expiring_soon' ||
    googleSessionStatus.phase === 'expired';
  const initialUi = resolveInitialUiVisibility({
    authReady,
    hasFirebaseUser: Boolean(firebaseUser),
    isLocalBannerDismissed,
    firestoreMode: firestoreHealthState.mode,
    unsavedOutputsCount: firestoreHealthState.unsavedOutputsCount,
    hasLoadedServerStatus: Boolean(statusData),
    isGoogleSessionUrgent
  });

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#0E1117] text-slate-900 dark:text-slate-100">
      {/* Banner bắt buộc khi chưa đăng nhập Firebase (Mục 3) — Chỉ hiển thị sau khi xác thực xong để tránh nháy đẩy layout lúc mở trang */}
      {initialUi.showLocalModeBanner && (
        <div
          data-testid="local-mode-banner"
          className="bg-amber-50 dark:bg-amber-500/15 border-b border-amber-200 dark:border-amber-500/35 px-3 sm:px-4 py-1 text-[11px] sm:text-xs text-amber-950 dark:text-amber-200 flex items-center justify-between gap-2 shrink-0"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="sm:hidden truncate font-semibold">
              Chế độ cục bộ · Chưa đăng nhập
            </span>
            <span className="hidden sm:inline">
              <strong>Chế độ cục bộ: dữ liệu chỉ nằm trên trình duyệt này, chưa có đăng nhập</strong>
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[11px] text-amber-800 dark:text-amber-300 hidden lg:inline">
              Đăng nhập bằng Google để đồng bộ Firestore và gọi Gemini API trên server.
            </span>
            <button
              type="button"
              data-testid="dismiss-local-mode-banner-btn"
              aria-label="Ẩn thông báo chế độ cục bộ"
              onClick={() => setIsLocalBannerDismissed(true)}
              className="sm:hidden inline-flex items-center justify-center w-6 h-6 rounded text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/25 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {authErrorMsg && (
        <div className="bg-red-50 dark:bg-red-500/15 border-b border-red-200 dark:border-red-500/35 px-4 py-2 text-xs text-red-900 dark:text-red-200 flex items-center justify-between">
          <span>Lỗi xác thực: {authErrorMsg}</span>
          <button
            type="button"
            onClick={() => setAuthErrorMsg(null)}
            className="underline font-medium"
          >
            Đóng
          </button>
        </div>
      )}

      {/* Mục 4: Banner khôi phục khi Firestore gặp sự cố hoặc có kết quả Agent chưa lưu lên đám mây */}
      {initialUi.showFirestoreDegradedBanner && (
        <div
          data-testid="firestore-degraded-banner"
          className="bg-amber-50 dark:bg-amber-500/15 border-b border-amber-300 dark:border-amber-500/45 px-4 py-2 text-xs text-amber-950 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              <strong>Chế độ dự phòng Firestore:</strong>{' '}
              {firestoreHealthState.lastErrorMessage ||
                'Kết quả Agent đã được giữ an toàn trong bộ đệm khôi phục cục bộ.'}{' '}
              {firestoreHealthState.unsavedOutputsCount > 0 && (
                <span>
                  ({firestoreHealthState.unsavedOutputsCount} kết quả chờ đồng bộ lên Firestore)
                </span>
              )}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {firebaseUser && firestoreHealthState.unsavedOutputsCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  const uid = getAuthenticatedUid();
                  if (uid) void flushUnsavedOutputsToFirestore(uid);
                }}
                className="px-2.5 py-1 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-md"
              >
                Đồng bộ lại lên Firestore
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveTab('status')}
              className="px-2.5 py-1 text-xs font-medium text-amber-900 dark:text-amber-200 bg-white dark:bg-[#161B22] border border-amber-300 dark:border-amber-500/45 hover:bg-amber-100 dark:hover:bg-amber-500/25 rounded-md"
            >
              Mở Kiểm toán & Tình trạng
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('backup')}
              className="px-2.5 py-1 text-xs font-medium text-amber-900 dark:text-amber-200 bg-white dark:bg-[#161B22] border border-amber-300 dark:border-amber-500/45 hover:bg-amber-100 dark:hover:bg-amber-500/25 rounded-md"
            >
              Mở Sao lưu JSON
            </button>
          </div>
        </div>
      )}

      {/* Thanh trên cùng tối giản 3 vùng (Linear Light Top Bar) */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 dark:bg-[#161B22]/95 backdrop-blur-sm border-b border-slate-200/90 dark:border-[#2A3240]/90 px-3 sm:px-4 lg:px-5 flex items-center justify-between gap-2 sm:gap-5 shrink-0">
              {/* Vùng 1: Tên ứng dụng + Bộ chọn kênh hợp nhất (mở tìm kiếm, lọc & kênh gần đây) + Tạo kênh nhanh */}
              <div
                data-testid="header-channel-selector-group"
                className="flex flex-1 lg:flex-initial items-center gap-1.5 sm:gap-2.5 min-w-0"
              >
                <span
                  aria-hidden="true"
                  className="sm:hidden inline-flex items-center justify-center w-7 h-7 rounded-lg bg-blue-600 text-white font-display text-[11px] font-bold tracking-tight shrink-0"
                >
                  CS
                </span>
                <span className="hidden sm:inline font-display text-[15px] font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
                  Channel Studio
                </span>

                <span aria-hidden="true" className="hidden sm:inline text-slate-300 select-none shrink-0">
                  /
                </span>

                <div ref={channelSwitcherContainerRef} className="static sm:relative flex-1 sm:flex-initial min-w-0 max-w-[190px] sm:max-w-[260px] lg:max-w-[300px]">
                  <button
                    type="button"
                    id="top-channel-selector"
                    data-testid="header-channel-switcher-btn"
                    aria-haspopup="listbox"
                    aria-expanded={showChannelSearchDropdown}
                    aria-label="Chọn hoặc tìm kiếm kênh"
                    onClick={() => {
                      setShowAccountMenu(false);
                      setShowChannelSearchDropdown((prev) => !prev);
                    }}
                    className="h-9 w-full inline-flex items-center gap-1.5 sm:gap-2 px-2 sm:px-2.5 rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#1C222D]/70 hover:bg-slate-100/90 dark:hover:bg-[#252E3D]/90 hover:border-slate-300 dark:hover:border-[#475569] text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30 focus-visible:border-blue-600 min-w-0 cursor-pointer"
                  >
                    <span className="min-w-0 flex-1 flex items-center gap-1.5 truncate">
                      {initialUi.showHeaderChannelInfo ? (
                        <>
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {activeChannel?.name || 'Chưa có kênh'}
                          </span>
                          {activePlatformProfile && (
                            <span
                              data-testid="active-platform-label"
                              className="hidden sm:inline text-[11px] text-slate-500 dark:text-[#8B98AB] truncate"
                            >
                              · {activePlatformProfile.name}
                            </span>
                          )}
                        </>
                      ) : (
                        <span
                          aria-hidden="true"
                          className="inline-block h-3.5 w-32 rounded bg-slate-200/80 dark:bg-[#2A3240] animate-pulse"
                        />
                      )}
                    </span>
                    <kbd
                      data-testid="header-channel-search-shortcut"
                      title="Phím tắt mở nhanh bộ chọn kênh (Ctrl+K hoặc Cmd+K)"
                      className="hidden xl:inline-block px-1.5 py-0.5 text-[10px] font-mono font-medium text-slate-400 dark:text-slate-500 bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded shrink-0"
                    >
                      Ctrl+K
                    </kbd>
                    <ChevronsUpDown className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                  </button>

                  {/* Popover tìm kiếm, lọc nền tảng, kênh gần đây & Hover Card chỉ số kênh */}
                  {showChannelSearchDropdown && (
                    <div
                      onMouseLeave={() => setHoveredDropdownChannelId(null)}
                      className="absolute inset-x-3 sm:inset-x-auto sm:left-0 top-full mt-1.5 z-50 flex items-start gap-2 sm:max-w-[calc(100vw-1.5rem)]"
                    >
                      <div
                        role="listbox"
                        aria-label="Kết quả tìm kiếm kênh"
                        aria-busy={isChannelSearchBusy}
                        data-testid="header-channel-search-results"
                        className="w-full sm:w-[25rem] max-w-full bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl shadow-lg overflow-hidden"
                      >
                        {/* Ô tìm kiếm bên trong popover */}
                        <div className="p-2.5 border-b border-slate-200/80 dark:border-[#2A3240]/80 bg-white dark:bg-[#161B22]">
                          <div className="h-9 flex items-center bg-slate-50 dark:bg-[#1C222D] focus-within:bg-white dark:focus-within:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] focus-within:border-blue-600 focus-within:ring-2 focus-within:ring-blue-600/15 rounded-lg px-2.5 transition-colors">
                            {isChannelSearchBusy ? (
                              <Loader2
                                data-testid="header-channel-search-spinner"
                                className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0 mr-2 animate-spin pointer-events-none"
                              />
                            ) : (
                              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0 mr-2 pointer-events-none" />
                            )}
                            <input
                              ref={channelSearchInputRef}
                              id="top-channel-search"
                              data-testid="header-channel-search"
                              type="text"
                              role="searchbox"
                              aria-label="Tìm kiếm kênh theo tên, nền tảng hoặc loại kênh"
                              aria-keyshortcuts="Control+K Meta+K"
                              placeholder="Tìm tên kênh, nền tảng, ngách..."
                              value={channelSearchQuery}
                              onChange={(e) => {
                                setChannelSearchQuery(e.target.value);
                                setActiveChannelOptionIndex(-1);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                                  const nav = computeAutocompleteKeyNavigation({
                                    key: e.key,
                                    isOpen: showChannelSearchDropdown,
                                    activeIndex: activeChannelOptionIndex,
                                    itemCount: filteredActiveChannels.length
                                  });
                                  e.preventDefault();
                                  setActiveChannelOptionIndex(nav.nextActiveIndex);
                                  const highlighted = filteredActiveChannels[nav.nextActiveIndex];
                                  if (highlighted) {
                                    setHoveredDropdownChannelId(highlighted.id);
                                  }
                                  return;
                                }
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  const wasPendingDebounce =
                                    isChannelSearchDebouncing ||
                                    isChannelSearchDebouncePending(
                                      channelSearchQuery,
                                      debouncedChannelSearchQuery
                                    );
                                  const committedQuery = flushChannelSearchImmediate();
                                  if (wasPendingDebounce && activeChannelOptionIndex < 0) {
                                    return;
                                  }
                                  const immediateMatches = filterChannelsBySearchQuery(
                                    channels,
                                    platformProfiles,
                                    committedQuery,
                                    false,
                                    {
                                      platformId: channelFilterPlatformId,
                                      channelType: channelFilterChannelType
                                    }
                                  );
                                  const targetMatch =
                                    activeChannelOptionIndex >= 0 &&
                                    immediateMatches[activeChannelOptionIndex]
                                      ? immediateMatches[activeChannelOptionIndex]
                                      : immediateMatches[0];
                                  if (targetMatch) {
                                    setSelectedChannelId(targetMatch.id);
                                    setAgentErrors({});
                                    clearChannelSearchImmediately();
                                    setShowChannelSearchDropdown(false);
                                  }
                                } else if (e.key === 'Escape') {
                                  setShowChannelSearchDropdown(false);
                                  setActiveChannelOptionIndex(-1);
                                }
                              }}
                              className="w-full min-w-0 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 bg-transparent focus:outline-none"
                            />
                            {hasActiveChannelFilter && (
                              <div className="flex items-center gap-1 ml-1.5 shrink-0">
                                <span
                                  data-testid="header-channel-search-count"
                                  className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-[#8B98AB]"
                                >
                                  {filteredActiveChannels.length}/{activeChannelsList.length}
                                </span>
                                <button
                                  type="button"
                                  data-testid="header-channel-search-clear"
                                  aria-label="Xóa tìm kiếm kênh"
                                  onClick={() => {
                                    clearChannelSearchImmediately();
                                    setChannelFilterPlatformId('all');
                                    setChannelFilterChannelType('all');
                                  }}
                                  className="p-0.5 text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 rounded transition-colors"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>

                          {/* Bộ lọc nhanh theo nền tảng & loại kênh */}
                          <div
                            data-testid="header-channel-search-filters"
                            className="grid grid-cols-2 gap-1.5 mt-2"
                          >
                            <select
                              id="header-channel-filter-platform"
                              data-testid="header-channel-filter-platform"
                              aria-label="Lọc kênh theo nền tảng"
                              value={channelFilterPlatformId}
                              onChange={(e) => {
                                setChannelFilterPlatformId(e.target.value);
                                setChannelFilterChannelType('all');
                                triggerChannelSearchFilteringFeedback();
                              }}
                              className="w-full min-w-0 min-h-[38px] sm:min-h-[32px] px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-md focus:outline-none focus:border-blue-600 truncate"
                            >
                              <option value="all">
                                Tất cả nền tảng ({availableFilterPlatforms.length})
                              </option>
                              {availableFilterPlatforms.map((plat) => (
                                <option key={plat.id} value={plat.id}>
                                  {plat.name}
                                </option>
                              ))}
                            </select>

                            <select
                              id="header-channel-filter-type"
                              data-testid="header-channel-filter-type"
                              aria-label="Lọc kênh theo loại kênh"
                              value={channelFilterChannelType}
                              onChange={(e) => {
                                setChannelFilterChannelType(e.target.value);
                                triggerChannelSearchFilteringFeedback();
                              }}
                              className="w-full min-w-0 min-h-[38px] sm:min-h-[32px] px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-md focus:outline-none focus:border-blue-600 truncate"
                            >
                              <option value="all">
                                Tất cả loại kênh ({availableFilterChannelTypes.length})
                              </option>
                              {availableFilterChannelTypes.map((ct) => (
                                <option key={ct} value={ct}>
                                  {ct}
                                </option>
                              ))}
                            </select>
                          </div>

                          {(channelFilterPlatformId !== 'all' ||
                            channelFilterChannelType !== 'all') && (
                            <div className="mt-1.5 flex justify-end">
                              <button
                                type="button"
                                data-testid="header-channel-reset-filters"
                                onClick={() => {
                                  setChannelFilterPlatformId('all');
                                  setChannelFilterChannelType('all');
                                  triggerChannelSearchFilteringFeedback();
                                }}
                                className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-200 hover:underline"
                              >
                                Đặt lại bộ lọc
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="max-h-[min(20rem,calc(100dvh-13rem))] overflow-y-auto py-1">
                          {/* Kênh truy cập gần đây */}
                          {recentChannelsList.length > 0 && !hasActiveChannelFilter && (
                            <div
                              data-testid="header-recent-channels-section"
                              className="pb-1 mb-1 border-b border-slate-100 dark:border-[#212836]"
                            >
                              <div className="px-3 py-1 flex items-center justify-between text-[11px] font-medium text-slate-400 dark:text-slate-500">
                                <span className="flex items-center gap-1.5">
                                  <Clock className="w-3 h-3 shrink-0" />
                                  <span>Kênh gần đây</span>
                                </span>
                                <span
                                  data-testid="header-recent-channels-count"
                                  className="text-[10px] font-mono tabular-nums"
                                >
                                  {recentChannelsList.length}/3
                                </span>
                              </div>
                              {recentChannelsList.map((ch) => {
                                const p = platformProfiles.find((pl) => pl.id === ch.platformId);
                                const isSelected = ch.id === activeChannel?.id;
                                const hoverMeta = channelHoverMetadataMap.get(ch.id);
                                return (
                                  <button
                                    key={`recent-${ch.id}`}
                                    type="button"
                                    title={hoverMeta?.tooltipSummaryText}
                                    data-testid={`header-recent-channel-${ch.id}`}
                                    onMouseEnter={() => setHoveredDropdownChannelId(ch.id)}
                                    onFocus={() => setHoveredDropdownChannelId(ch.id)}
                                    onClick={() => {
                                      setSelectedChannelId(ch.id);
                                      setRecentChannelIds((prev) =>
                                        updateRecentChannelIds(prev, ch.id, 3)
                                      );
                                      setAgentErrors({});
                                      clearChannelSearchImmediately();
                                      setHoveredDropdownChannelId(null);
                                      setShowChannelSearchDropdown(false);
                                    }}
                                    className={`w-full px-3 py-2 min-h-[44px] sm:min-h-[38px] text-left flex items-center justify-between gap-2 text-xs transition-colors ${
                                      isSelected
                                        ? 'bg-blue-50/80 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-semibold'
                                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1F2631]'
                                    }`}
                                  >
                                    <div className="min-w-0 flex-1">
                                      <div className="truncate">{ch.name}</div>
                                      <div className="text-[11px] text-slate-500 dark:text-[#8B98AB] truncate">
                                        {p?.name || ch.platformId} · {ch.channelType}
                                      </div>
                                    </div>
                                    {isSelected && (
                                      <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          <div className="px-3 py-1 flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500 relative">
                            {isChannelSearchBusy ? (
                              <span
                                data-testid="header-channel-search-loading-status"
                                className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400 font-medium truncate"
                              >
                                <Loader2 className="w-3 h-3 animate-spin text-blue-600 dark:text-blue-400 shrink-0" />
                                <span className="truncate">
                                  {channelSearchLoadingMeta.statusLabel}
                                </span>
                              </span>
                            ) : (
                              <span>
                                {hasActiveChannelFilter
                                  ? `Kết quả lọc (${filteredActiveChannels.length}/${activeChannelsList.length})`
                                  : `Tất cả kênh (${activeChannelsList.length})`}
                              </span>
                            )}
                            {filteredActiveChannels.length > 0 && !isChannelSearchBusy && (
                              <span className="text-[10px] text-slate-400 dark:text-slate-500 shrink-0">
                                Enter để chọn
                              </span>
                            )}
                          </div>

                          {isChannelSearchBusy ? (
                            <div
                              data-testid="header-channel-search-skeleton"
                              aria-label="Đang lọc danh sách kênh"
                              className="divide-y divide-slate-100 dark:divide-[#212836] py-0.5"
                            >
                              {channelSearchLoadingMeta.skeletonRows.map((row) => (
                                <div
                                  key={row.id}
                                  data-testid={row.id}
                                  className="px-3 py-2 flex items-center justify-between gap-2 animate-pulse"
                                >
                                  <div className="min-w-0 flex-1 space-y-1.5">
                                    <div
                                      className={`h-3 bg-slate-200 dark:bg-[#2A3240] rounded ${row.titleWidthClass}`}
                                    />
                                    <div
                                      className={`h-2.5 bg-slate-100 dark:bg-[#1F2631] rounded ${row.subtitleWidthClass}`}
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : filteredActiveChannels.length === 0 ? (
                            <div
                              data-testid="header-channel-search-empty"
                              className="px-3 py-4 text-xs text-slate-500 dark:text-[#8B98AB] space-y-2 text-center"
                            >
                              <p>
                                Không tìm thấy kênh phù hợp
                                {debouncedChannelSearchQuery.trim() && (
                                  <>
                                    {' '}
                                    với{' '}
                                    <strong className="text-slate-800 dark:text-slate-200">
                                      "{debouncedChannelSearchQuery.trim()}"
                                    </strong>
                                  </>
                                )}
                                .
                              </p>
                              <button
                                type="button"
                                onClick={() => {
                                  clearChannelSearchImmediately();
                                  setChannelFilterPlatformId('all');
                                  setChannelFilterChannelType('all');
                                }}
                                className="px-2.5 py-1 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/15 hover:bg-blue-100 dark:hover:bg-blue-500/25 rounded-md transition-colors"
                              >
                                Xóa bộ lọc
                              </button>
                            </div>
                          ) : (
                            filteredActiveChannels.map((ch, idx) => {
                              const p = platformProfiles.find((pl) => pl.id === ch.platformId);
                              const isSelected = ch.id === activeChannel?.id;
                              const isKeyboardHighlighted = idx === activeChannelOptionIndex;
                              const hoverMeta = channelHoverMetadataMap.get(ch.id);
                              const matchFields = debouncedChannelSearchQuery.trim()
                                ? getChannelSearchMatchFields(
                                    ch,
                                    platformProfiles,
                                    debouncedChannelSearchQuery
                                  )
                                : [];
                              const matchLabelMap: Record<string, string> = {
                                name: 'Tên kênh',
                                platform: 'Nền tảng',
                                channelType: 'Loại kênh',
                                niche: 'Ngách'
                              };
                              return (
                                <button
                                  key={ch.id}
                                  type="button"
                                  role="option"
                                  aria-selected={isSelected}
                                  title={hoverMeta?.tooltipSummaryText}
                                  data-testid={`header-channel-option-${ch.id}`}
                                  onMouseEnter={() => {
                                    setHoveredDropdownChannelId(ch.id);
                                    setActiveChannelOptionIndex(idx);
                                  }}
                                  onFocus={() => {
                                    setHoveredDropdownChannelId(ch.id);
                                    setActiveChannelOptionIndex(idx);
                                  }}
                                  onClick={() => {
                                    setSelectedChannelId(ch.id);
                                    setAgentErrors({});
                                    clearChannelSearchImmediately();
                                    setHoveredDropdownChannelId(null);
                                    setShowChannelSearchDropdown(false);
                                  }}
                                  className={`w-full px-3 py-2 min-h-[44px] sm:min-h-[38px] text-left flex items-center justify-between gap-2 text-xs transition-colors ${
                                    isSelected
                                      ? 'bg-blue-50/80 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-semibold'
                                      : isKeyboardHighlighted
                                        ? 'bg-slate-100 dark:bg-[#1F2631] text-slate-900 dark:text-slate-100 font-medium'
                                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1F2631]'
                                  }`}
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate">{ch.name}</div>
                                    <div className="text-[11px] text-slate-500 dark:text-[#8B98AB] truncate">
                                      <span>
                                        {p?.name || ch.platformId} · {ch.channelType}
                                      </span>
                                      {matchFields.length > 0 && (
                                        <span
                                          data-testid={`header-channel-match-fields-${ch.id}`}
                                          className="ml-1.5 text-blue-600 dark:text-blue-400 font-medium"
                                        >
                                          · Khớp:{' '}
                                          {matchFields
                                            .map((f) => matchLabelMap[f] || f)
                                            .join(', ')}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  {isSelected && (
                                    <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                                  )}
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>

                      {/* Hover Card xem nhanh chỉ số kênh */}
                      {hoveredDropdownChannel &&
                        (() => {
                          const meta = channelHoverMetadataMap.get(hoveredDropdownChannel.id);
                          const plat = platformProfiles.find(
                            (pl) => pl.id === hoveredDropdownChannel.platformId
                          );
                          if (!meta) return null;
                          return (
                            <div
                              role="tooltip"
                              data-testid="header-channel-hover-card"
                              className="hidden lg:block w-64 bg-white dark:bg-[#161B22] text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-[#2A3240] rounded-xl shadow-lg p-3.5 text-xs space-y-2.5 pointer-events-none shrink-0"
                            >
                              <div className="border-b border-slate-100 dark:border-[#212836] pb-2">
                                <div
                                  data-testid="hover-card-channel-name"
                                  className="font-semibold text-slate-900 dark:text-slate-100 truncate"
                                >
                                  {hoveredDropdownChannel.name}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-[#8B98AB] truncate mt-0.5">
                                  {plat?.name || hoveredDropdownChannel.platformId} ·{' '}
                                  {hoveredDropdownChannel.channelType}
                                </div>
                              </div>

                              <dl className="space-y-1.5 text-[11px]">
                                <div className="flex items-center justify-between gap-2">
                                  <dt className="text-slate-500 dark:text-[#8B98AB]">Kết quả AI đã tạo</dt>
                                  <dd
                                    data-testid="hover-card-total-outputs"
                                    className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100"
                                  >
                                    {meta.totalOutputs}{' '}
                                    <span className="text-emerald-700 dark:text-emerald-300 font-normal">
                                      ({meta.approvedOutputs} duyệt)
                                    </span>
                                  </dd>
                                </div>

                                <div className="flex items-center justify-between gap-2">
                                  <dt className="text-slate-500 dark:text-[#8B98AB]">Mục lịch nội dung</dt>
                                  <dd
                                    data-testid="hover-card-calendar-count"
                                    className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100"
                                  >
                                    {meta.calendarItemsCount} mục
                                  </dd>
                                </div>

                                <div className="flex items-center justify-between gap-2">
                                  <dt className="text-slate-500 dark:text-[#8B98AB]">Hoạt động gần nhất</dt>
                                  <dd
                                    data-testid="hover-card-last-active"
                                    className="font-mono tabular-nums text-slate-700 dark:text-slate-300 text-right"
                                  >
                                    {meta.lastActiveFormatted}
                                  </dd>
                                </div>
                              </dl>

                              <div className="pt-1.5 border-t border-slate-100 dark:border-[#212836] text-[11px] text-slate-600 dark:text-slate-400">
                                <span className="text-slate-400 dark:text-slate-500">Ngách: </span>
                                <span className="line-clamp-2">{meta.nicheSummary}</span>
                              </div>
                            </div>
                          );
                        })()}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const defPlat =
                      platformProfiles.find((p) => p.isDefault) || platformProfiles[0];
                    setQuickPlatformId(defPlat?.id || '');
                    setQuickChannelName('');
                    setShowQuickCreateModal(true);
                  }}
                  aria-label="Tạo kênh mới"
                  title="Tạo kênh mới"
                  className="h-9 w-8 sm:w-auto sm:px-3 inline-flex items-center justify-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 bg-white dark:bg-[#161B22] hover:bg-slate-50 dark:hover:bg-[#1F2631] border border-slate-200 dark:border-[#2A3240] hover:border-slate-300 dark:hover:border-[#475569] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden md:inline">Tạo kênh</span>
                </button>
              </div>

              {/* Vùng 2: Ngữ cảnh màn hình hiện tại (tối giản, không khung pill) */}
              <div className="hidden lg:flex items-center gap-1.5 text-xs text-slate-500 dark:text-[#8B98AB] min-w-0 truncate">
                <span className="truncate">{activeSection?.label}</span>
                <span aria-hidden="true" className="text-slate-300">
                  /
                </span>
                <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                  {activeNavItem?.label}
                </span>
              </div>

              {/* Vùng 3: Bộ đếm Quota gọn + Chuyển Dark Mode + Cảnh báo phiên khẩn cấp + Menu Tài khoản */}
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                <ThemeSwitcherButton
                  onOpenPopover={() => {
                    setShowChannelSearchDropdown(false);
                    setShowAccountMenu(false);
                  }}
                />
                {initialUi.showHeaderQuotaBadge ? (
                  <button
                    type="button"
                    data-testid="header-gemini-quota-indicator"
                    data-quota-level={geminiQuotaSummary.level}
                    onClick={() =>
                      setActiveTab(activeTab === 'agent_settings' ? 'status' : 'agent_settings')
                    }
                    title={`${geminiQuotaSummary.labelVi} — Đã gọi ${geminiQuotaSummary.usedToday}/${geminiQuotaSummary.dailyRunLimit} lượt hôm nay (còn ${geminiQuotaSummary.remainingToday} lượt). Nhấn để mở Cài đặt Agent.`}
                    className={`hidden sm:inline-flex h-9 items-center gap-2 px-2.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      geminiQuotaSummary.level === 'critical'
                        ? 'bg-rose-50 dark:bg-rose-500/15 hover:bg-rose-100 dark:hover:bg-rose-500/25 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-500/35'
                        : geminiQuotaSummary.level === 'warning'
                          ? 'bg-amber-50 dark:bg-amber-500/15 hover:bg-amber-100 dark:hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/35'
                          : 'bg-white dark:bg-[#161B22] hover:bg-slate-50 dark:hover:bg-[#1F2631] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-[#2A3240]'
                    }`}
                  >
                    <span className="text-[11px] text-slate-500 dark:text-[#8B98AB] hidden xl:inline">Gemini</span>
                    <span
                      data-testid="header-gemini-quota-fraction"
                      className="font-mono tabular-nums font-semibold"
                    >
                      {geminiQuotaSummary.usedToday}/{geminiQuotaSummary.dailyRunLimit}
                    </span>
                    <span
                      aria-hidden="true"
                      className="w-8 h-1.5 bg-slate-100 dark:bg-[#1F2631] rounded-full overflow-hidden shrink-0 hidden md:inline-block"
                    >
                      <span
                        data-testid="header-gemini-quota-bar"
                        style={{ width: `${geminiQuotaSummary.barWidthPct}%` }}
                        className={`block h-full transition-all duration-200 ${
                          geminiQuotaSummary.level === 'critical'
                            ? 'bg-rose-600'
                            : geminiQuotaSummary.level === 'warning'
                              ? 'bg-amber-500'
                              : 'bg-blue-600'
                        }`}
                      />
                    </span>
                  </button>
                ) : (
                  <div
                    aria-hidden="true"
                    className="hidden sm:inline-flex h-9 w-[108px] md:w-[144px] items-center justify-center rounded-lg border border-slate-200/80 dark:border-[#2A3240]/80 bg-slate-50/70 dark:bg-[#1C222D]/70 shrink-0"
                  >
                    <span className="h-3 w-16 rounded bg-slate-200/80 dark:bg-[#2A3240] animate-pulse" />
                  </div>
                )}

                {/* Chỉ hiện nút cảnh báo Google Session trực tiếp trên thanh trên cùng khi sắp/đã hết hạn */}
                {initialUi.showGoogleSessionUrgentButton && (
                  <button
                    type="button"
                    data-testid="header-refresh-google-session-btn"
                    disabled={isRefreshingGoogleSession}
                    onClick={() => void handleRefreshGoogleSessionInPlace()}
                    aria-label={
                      googleSessionStatus.phase === 'expired'
                        ? 'Phiên đăng nhập Google đã hết hạn. Nhấn để làm mới phiên ngay'
                        : `Gia hạn phiên Google (${googleSessionStatus.formattedRemainingVi})`
                    }
                    title={
                      googleSessionStatus.phase === 'expired'
                        ? 'Phiên Google Drive đã hết hạn — nhấn để làm mới ngay mà không mất dữ liệu'
                        : `Phiên Google Drive sắp hết hạn (${googleSessionStatus.formattedRemainingVi}) — nhấn để gia hạn ngay`
                    }
                    className={`inline-flex h-9 items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 md:px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer ${
                      googleSessionStatus.phase === 'expired'
                        ? 'bg-rose-600 hover:bg-rose-700 text-white'
                        : 'bg-amber-600 hover:bg-amber-700 text-white'
                    }`}
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 shrink-0 ${isRefreshingGoogleSession ? 'animate-spin' : ''}`}
                    />
                    <span className="sm:hidden tabular-nums">
                      {isRefreshingGoogleSession
                        ? '...'
                        : googleSessionStatus.phase === 'expired'
                          ? 'Hết hạn'
                          : googleSessionStatus.remainingSeconds < 90
                            ? `${googleSessionStatus.remainingSeconds}s`
                            : `${googleSessionStatus.remainingMinutes}p`}
                    </span>
                    <span className="hidden sm:inline md:hidden tabular-nums">
                      {isRefreshingGoogleSession
                        ? 'Đang gia hạn...'
                        : googleSessionStatus.phase === 'expired'
                          ? 'Làm mới phiên'
                          : `Gia hạn (${googleSessionStatus.remainingMinutes}p)`}
                    </span>
                    <span className="hidden md:inline">
                      {isRefreshingGoogleSession
                        ? 'Đang gia hạn...'
                        : googleSessionStatus.phase === 'expired'
                          ? 'Phiên hết hạn · Làm mới'
                          : `Gia hạn (${googleSessionStatus.formattedRemainingVi})`}
                    </span>
                  </button>
                )}

                {!authReady ? (
                  <div
                    aria-hidden="true"
                    className="h-9 w-24 sm:w-32 rounded-lg border border-slate-200/80 dark:border-[#2A3240]/80 bg-slate-50/70 dark:bg-[#1C222D]/70 inline-flex items-center justify-center shrink-0"
                  >
                    <span className="h-3 w-16 rounded bg-slate-200/80 dark:bg-[#2A3240] animate-pulse" />
                  </div>
                ) : firebaseUser ? (
                  <div ref={accountMenuContainerRef} className="relative">
                    <button
                      type="button"
                      data-testid="header-account-menu-btn"
                      aria-haspopup="menu"
                      aria-expanded={showAccountMenu}
                      aria-label="Mở menu tài khoản và phiên Google"
                      onClick={() => {
                        setShowChannelSearchDropdown(false);
                        setShowAccountMenu((prev) => !prev);
                      }}
                      className="h-9 inline-flex items-center gap-1 sm:gap-2 px-1.5 sm:px-2.5 rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] hover:bg-slate-50 dark:hover:bg-[#1F2631] text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30"
                    >
                      <span className="w-5 h-5 rounded-full bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-500/35 inline-flex items-center justify-center text-[11px] font-semibold shrink-0">
                        {(firebaseUser.email || 'U').charAt(0).toUpperCase()}
                      </span>
                      <span className="hidden xl:inline max-w-[140px] truncate text-slate-700 dark:text-slate-300">
                        {firebaseUser.email?.split('@')[0] || 'Tài khoản'}
                      </span>
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                    </button>

                    {showAccountMenu && (
                      <div
                        role="menu"
                        data-testid="header-account-menu-popover"
                        className="absolute right-0 top-full mt-1.5 z-50 w-[min(18rem,calc(100vw-1.5rem))] sm:w-72 bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl shadow-lg p-3 space-y-3"
                      >
                        <div className="space-y-0.5 pb-2.5 border-b border-slate-100 dark:border-[#212836]">
                          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                            <UserIcon className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                            <span className="truncate">{firebaseUser.email}</span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-[#8B98AB] pl-5">
                            Đã đăng nhập · Đồng bộ đám mây
                          </p>
                        </div>

                        {googleSessionStatus.phase !== 'disconnected' && (
                          <div
                            data-testid="google-session-status-indicator"
                            data-session-phase={googleSessionStatus.phase}
                            className="space-y-2 pb-2.5 border-b border-slate-100 dark:border-[#212836]"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="text-slate-500 dark:text-[#8B98AB]">Phiên Google Drive</span>
                              <span
                                className={`font-mono tabular-nums font-medium ${
                                  googleSessionStatus.phase === 'expired'
                                    ? 'text-rose-700 dark:text-rose-300'
                                    : googleSessionStatus.phase === 'expiring_soon'
                                      ? 'text-amber-700 dark:text-amber-300'
                                      : 'text-emerald-700 dark:text-emerald-300'
                                }`}
                              >
                                {googleSessionStatus.phase === 'expired'
                                  ? 'Đã hết hạn'
                                  : googleSessionStatus.formattedRemainingVi}
                              </span>
                            </div>
                            <button
                              type="button"
                              data-testid="header-refresh-google-session-btn"
                              disabled={isRefreshingGoogleSession}
                              onClick={() => void handleRefreshGoogleSessionInPlace()}
                              className="w-full h-8 inline-flex items-center justify-center gap-1.5 px-3 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-[#1C222D] hover:bg-slate-100 dark:hover:bg-[#252E3D] border border-slate-200 dark:border-[#2A3240] transition-colors disabled:opacity-60"
                            >
                              <RefreshCw
                                className={`w-3.5 h-3.5 ${isRefreshingGoogleSession ? 'animate-spin' : ''}`}
                              />
                              <span>
                                {isRefreshingGoogleSession
                                  ? 'Đang gia hạn...'
                                  : 'Gia hạn phiên Google'}
                              </span>
                            </button>
                          </div>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            setShowAccountMenu(false);
                            void logoutFirebase();
                          }}
                          className="w-full h-8 inline-flex items-center justify-center gap-1.5 px-3 text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-rose-700 dark:hover:text-rose-200 bg-white dark:bg-[#161B22] hover:bg-rose-50 dark:hover:bg-rose-500/15 border border-slate-200 dark:border-[#2A3240] hover:border-rose-200 dark:hover:border-rose-500/35 rounded-lg transition-colors"
                        >
                          <LogOut className="w-3.5 h-3.5 shrink-0" />
                          <span>Đăng xuất</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        setAuthErrorMsg(null);
                        await loginWithGoogle();
                      } catch (err) {
                        setAuthErrorMsg(
                          err instanceof Error
                            ? err.message
                            : 'Không thể mở cửa sổ đăng nhập Google.'
                        );
                      }
                    }}
                    className="h-9 inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/40"
                  >
                    <LogIn className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">Đăng nhập Google</span>
                    <span className="sm:hidden">Đăng nhập</span>
                  </button>
                )}
              </div>
            </header>

            {/* Bố cục chính: Thanh bên 3 cụm rõ ràng + Vùng nội dung sạch thoáng */}
            <div className="flex-1 flex flex-col md:flex-row max-w-[1760px] w-full mx-auto items-start">
              <aside
                data-testid="app-left-sidebar"
                className={`hidden md:flex md:flex-col shrink-0 border-r border-slate-200/90 dark:border-[#2A3240]/90 bg-white dark:bg-[#161B22] sticky top-14 min-h-[calc(100vh-3.5rem)] transition-[width] duration-150 ${
                  isSidebarCollapsed
                    ? 'w-14 px-1.5 py-2.5'
                    : 'md:w-14 md:px-1.5 md:py-2.5 lg:w-52 lg:px-2.5 lg:py-3 xl:w-60 xl:px-3'
                }`}
              >
                <div
                  className={`hidden lg:flex items-center mb-2 ${
                    isSidebarCollapsed ? 'justify-center' : 'justify-between px-2'
                  }`}
                >
                  {!isSidebarCollapsed && (
                    <span className="text-xs font-medium text-slate-400 dark:text-slate-500">Điều hướng</span>
                  )}
                  <button
                    type="button"
                    data-testid="toggle-sidebar-collapse-btn"
                    title={
                      isSidebarCollapsed
                        ? 'Mở rộng thanh điều hướng trái'
                        : 'Thu gọn thanh điều hướng trái'
                    }
                    aria-label={
                      isSidebarCollapsed
                        ? 'Mở rộng thanh điều hướng trái'
                        : 'Thu gọn thanh điều hướng trái'
                    }
                    onClick={() => {
                      setIsSidebarCollapsed((prev) => {
                        const next = !prev;
                        try {
                          localStorage.setItem('channel_studio_sidebar_collapsed', String(next));
                        } catch {
                          // ignore
                        }
                        return next;
                      });
                    }}
                    className="p-1.5 text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#252E3D] rounded-md transition-colors"
                  >
                    {isSidebarCollapsed ? (
                      <PanelLeftOpen className="w-4 h-4" />
                    ) : (
                      <PanelLeftClose className="w-4 h-4" />
                    )}
                  </button>
                </div>

                <nav aria-label="Điều hướng chính" className="space-y-4">
                  {groupedNavSections.map((section, secIdx) => (
                    <div
                      key={section.id}
                      data-testid={`sidebar-nav-group-${section.id}`}
                      className={secIdx > 0 ? 'pt-3 border-t border-slate-100 dark:border-[#212836]' : ''}
                    >
                      {!isSidebarCollapsed && (
                        <div className="hidden lg:block px-2.5 pb-1.5 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                          {section.label}
                        </div>
                      )}
                      <div className="space-y-0.5">
                        {section.items.map((tab) => {
                          const Icon = tab.icon;
                          const isActive = activeTab === tab.id;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              title={tab.label}
                              aria-label={tab.label}
                              aria-current={isActive ? 'page' : undefined}
                              onClick={() => setActiveTab(tab.id)}
                              className={`w-full flex items-center ${
                                isSidebarCollapsed
                                  ? 'justify-center px-2 py-2'
                                  : 'justify-center px-2 py-2 lg:justify-start lg:gap-2.5 lg:px-2.5 lg:py-2'
                              } text-[13px] rounded-lg transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30 ${
                                isActive
                                  ? 'bg-blue-50/85 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-semibold'
                                  : 'text-slate-600 dark:text-slate-400 font-medium hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100/75 dark:hover:bg-[#252E3D]/75'
                              }`}
                            >
                              <Icon
                                className={`w-4 h-4 shrink-0 ${
                                  isActive ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'
                                }`}
                              />
                              {!isSidebarCollapsed && (
                                <span className="hidden lg:inline truncate">{tab.label}</span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </nav>
              </aside>

        {/* Nội dung chính cuộn theo trang tự nhiên (không có scrollbar lồng nhau) */}
        <main className="flex-1 p-3 sm:p-4 xl:p-6 pb-20 md:pb-10 space-y-4 sm:space-y-5 min-w-0 w-full">
          {!initialUi.showWorkspaceContent ? (
            <div
              data-testid="workspace-initial-hydration-shell"
              role="status"
              aria-live="polite"
              aria-label="Đang đồng bộ không gian làm việc"
              className="space-y-4"
            >
              <div className="bg-white dark:bg-[#161B22] border border-slate-200/90 dark:border-[#2A3240]/90 rounded-xl p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="h-5 w-48 rounded bg-slate-200/80 dark:bg-[#2A3240] animate-pulse" />
                  <div className="h-7 w-28 rounded-lg bg-slate-100 dark:bg-[#1F2631] animate-pulse" />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-1">
                  <div className="h-10 rounded-lg bg-slate-100/90 dark:bg-[#1F2631] animate-pulse" />
                  <div className="h-10 rounded-lg bg-slate-100/90 dark:bg-[#1F2631] animate-pulse" />
                  <div className="h-10 rounded-lg bg-slate-100/90 dark:bg-[#1F2631] animate-pulse" />
                  <div className="h-10 rounded-lg bg-slate-100/90 dark:bg-[#1F2631] animate-pulse" />
                </div>
              </div>
              <div className="bg-white dark:bg-[#161B22] border border-slate-200/90 dark:border-[#2A3240]/90 rounded-xl p-5 min-h-[320px] space-y-4">
                <div className="h-4 w-56 rounded bg-slate-200/75 dark:bg-[#2A3240] animate-pulse" />
                <div className="h-3 w-full max-w-2xl rounded bg-slate-100 dark:bg-[#1F2631] animate-pulse" />
                <div className="h-3 w-full max-w-xl rounded bg-slate-100 dark:bg-[#1F2631] animate-pulse" />
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
                  <div className="h-28 rounded-lg bg-slate-50 dark:bg-[#1C222D] border border-slate-100 dark:border-[#252E3D] animate-pulse" />
                  <div className="h-28 rounded-lg bg-slate-50 dark:bg-[#1C222D] border border-slate-100 dark:border-[#252E3D] animate-pulse" />
                  <div className="h-28 rounded-lg bg-slate-50 dark:bg-[#1C222D] border border-slate-100 dark:border-[#252E3D] animate-pulse" />
                </div>
              </div>
            </div>
          ) : (
            <>
          <ActiveAgentRunsBanner
            runs={bannerRunningItems}
            channels={channels}
            items={items}
            activeChannelId={activeChannel?.id || null}
            recoveredNotice={recoveredRunNotice}
            onDismissRecoveredNotice={() => setRecoveredRunNotice(null)}
            onJumpToRun={handleJumpToActiveRun}
            onCancelRun={(run) => handleCancelAgent(run.agentId, run.itemId, run.channelId)}
          />
          {activeTab === 'overview' && (
            <OverviewView
              channel={activeChannel}
              platformProfile={activePlatformProfile}
              outputs={outputs}
              items={items}
              metrics={metrics}
              onNavigateTab={setActiveTab}
            />
          )}

          {activeTab === 'channel_profile' && (
            <ChannelProfileView
              ownerId={getCurrentOwnerId()}
              channels={channels}
              activeChannel={activeChannel}
              platformProfiles={platformProfiles}
              channelCharacters={channelCharacters}
              onSaveCharacter={handleSaveCharacter}
              onDeleteCharacter={handleDeleteCharacter}
              channelLocations={channelLocations}
              onSaveLocation={handleSaveLocation}
              onDeleteLocation={handleDeleteLocation}
              styleLock={activeStyleLock}
              onSaveStyleLock={handleSaveStyleLock}
              getAuthHeaders={getFirebaseAuthHeaders}
              onSelectChannel={(id) => {
                setSelectedChannelId(id);
                setAgentErrors({});
              }}
              onCreateChannel={handleCreateChannel}
              onUpdateChannel={handleUpdateChannel}
              onDuplicateChannel={handleDuplicateChannel}
              onToggleArchiveChannel={handleToggleArchiveChannel}
              onDeleteChannel={handleDeleteChannel}
            />
          )}

          {activeTab === 'pipeline' && (
            <PipelineView
              channel={activeChannel}
              platformProfile={activePlatformProfile}
              outputs={outputs}
              items={items}
              runningAgents={runningAgents}
              runningAgentStartedAt={runningAgentStartedAt}
              activeStepTab={pipelineActiveStepTab}
              onActiveStepTabChange={setPipelineActiveStepTab}
              agentErrors={agentErrors}
              onRunAgent={handleRunAgent}
              onCancelAgent={handleCancelAgent}
              onApproveOutput={handleApproveOutput}
              onOpenImportJson={handleOpenImportJson}
              onSyncPlannerToCalendar={handleSyncPlannerToCalendar}
              onRebuildPipelineState={handleRebuildPipelineState}
              onLoadVersionHistory={handleLoadVersionHistory}
              onNavigateTab={setActiveTab}
            />
          )}

          {activeTab === 'calendar' && (
            <CalendarAndProductionView
              ownerId={getCurrentOwnerId()}
              channel={activeChannel}
              platformProfile={activePlatformProfile}
              items={items}
              outputs={outputs}
              winning={winning}
              channelCharacters={channelCharacters}
              onSaveCharacter={handleSaveCharacter}
              onDeleteCharacter={handleDeleteCharacter}
              channelLocations={channelLocations}
              onSaveLocation={handleSaveLocation}
              onDeleteLocation={handleDeleteLocation}
              styleLock={activeStyleLock}
              onSaveStyleLock={handleSaveStyleLock}
              runningAgents={runningAgents}
              agentErrors={agentErrors}
              onSaveCalendarItem={handleSaveCalendarItem}
              onDeleteCalendarItem={handleDeleteCalendarItem}
              onSyncPlannerToCalendar={handleSyncPlannerToCalendar}
              onRebuildPipelineState={handleRebuildPipelineState}
              onSuggestDayIdeas={handleSuggestDayIdeas}
              onRunItemAgent={handleRunItemAgent}
              onManualSurgicalRepairItemOutput={handleManualSurgicalRepairItemOutput}
              onCancelAgent={handleCancelAgent}
              onApproveOutput={handleApproveOutput}
              onOpenImportJson={handleOpenImportJson}
              onSaveManualScriptEdit={handleSaveManualScriptEdit}
              onCommitRawScreenplaySync={handleCommitRawScreenplaySync}
              onSaveOfflineSingleOutput={handleSaveOfflineSingleOutput}
              onSaveOfflineProductionChain={handleSaveOfflineProductionChain}
              onSaveWinningItem={handleSaveWinningItem}
              onNavigateTab={setActiveTab}
            />
          )}

          {activeTab === 'winning' && (
            <WinningLibraryView
              channel={activeChannel}
              winning={winning}
              items={items}
              onSaveWinningItem={handleSaveWinningItem}
              onDeleteWinningItem={handleDeleteWinningItem}
            />
          )}

          {activeTab === 'analytics' && (
            <AnalyticsView
              channel={activeChannel}
              platformProfile={activePlatformProfile}
              items={items}
              metrics={metrics}
              outputs={outputs}
              winning={winning}
              runningAgents={runningAgents}
              agentErrors={agentErrors}
              onSaveMetricEntry={handleSaveMetricEntry}
              onDeleteMetricEntry={handleDeleteMetricEntry}
              onRunAnalyticsAgent={handleRunAnalyticsAgent}
              onCancelAgent={handleCancelAgent}
              onApproveOutput={handleApproveOutput}
              onOpenImportJson={handleOpenImportJson}
              onSaveWinningItem={handleSaveWinningItem}
            />
          )}

          {activeTab === 'convert' && (
            <ConvertAdapterView
              channel={activeChannel}
              platformProfile={activePlatformProfile}
              platformProfiles={platformProfiles}
              channels={channels}
              items={items}
              outputs={outputs}
              winning={winning}
              runningAgents={runningAgents}
              agentErrors={agentErrors}
              onRunAdapterAgent={handleRunAdapterAgent}
              onCancelAgent={handleCancelAgent}
              onApproveOutput={handleApproveOutput}
              onOpenImportJson={handleOpenImportJson}
              onCreateMigratedChannelFromAdapter={handleCreateMigratedChannelFromAdapter}
              onSaveCalendarItem={handleSaveCalendarItem}
            />
          )}

          {activeTab === 'platforms' && (
            <PlatformProfilesView
              platformProfiles={platformProfiles}
              onSavePlatform={handleSavePlatform}
              onDeletePlatform={handleDeletePlatform}
              onRunPlatformDraftResearch={handleRunPlatformDraftResearch}
            />
          )}

          {activeTab === 'agent_settings' && (
            <AgentSettingsView
              agentConfigs={agentConfigs}
              economyMode={Boolean(statusData?.economyMode)}
              onToggleEconomyMode={async (next) => {
                const headers = await getAuthHeaders();
                await fetch('/api/admin/test-config', {
                  method: 'POST',
                  headers,
                  body: JSON.stringify({
                    optimizationFlags: { enableEconomyMode: next }
                  })
                });
                await fetchServerStatus();
              }}
              onSaveAgentConfig={handleSaveAgentConfig}
              onResetAgentConfig={handleResetAgentConfig}
              onRefreshStatus={fetchServerStatus}
              statusData={statusData}
              outputs={outputs}
              onNavigateTab={(tab) => setActiveTab(tab)}
            />
          )}

          {activeTab === 'status' && (
            <SystemStatusView
              statusData={statusData}
              firestoreStatus={firestoreStatus}
              activeChannel={activeChannel}
              channels={channels}
              outputs={outputs}
              onRepairChannelOwnership={async (targetChannelId) => {
                const authUid = getAuthenticatedUid();
                if (!authUid) return;
                const targetCh =
                  channels.find((c) => c.id === targetChannelId) || activeChannel;
                if (!targetCh) return;
                const { repairedChannel, repairedOutputs } =
                  await repairChannelOwnershipStructure({
                    uid: authUid,
                    channel: targetCh,
                    outputs
                  });
                setChannels((prev) =>
                  prev.map((c) => (c.id === repairedChannel.id ? repairedChannel : c))
                );
                setOutputs((prev) =>
                  prev.map((o) => {
                    const rep = repairedOutputs.find((r) => r.id === o.id);
                    return rep || o;
                  })
                );
              }}
              onRefreshStatus={fetchServerStatus}
              onPingGemini={async (modelType = 'all') => {
                try {
                  const headers = await getAuthHeaders();
                  const res = await fetch('/api/gemini/ping', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ modelType })
                  });
                  return (await safeParseJson(res)) as {
                    ok: boolean;
                    model?: string;
                    latencyMs?: number;
                    error?: string;
                    results?: Record<
                      'MODEL_PRO' | 'MODEL_FLASH' | 'MODEL_LITE',
                      {
                        ok: boolean;
                        model: string;
                        latencyMs?: number;
                        error?: string;
                      }
                    >;
                  };
                } catch (err) {
                  return {
                    ok: false,
                    error: err instanceof Error ? err.message : String(err)
                  };
                }
              }}
              onUpdateTestConfig={async (cfg) => {
                const headers = await getAuthHeaders();
                await fetch('/api/admin/test-config', {
                  method: 'POST',
                  headers,
                  body: JSON.stringify(cfg)
                });
                await fetchServerStatus();
              }}
            />
          )}

          {activeTab === 'backup' && (
            <BackupView
              activeChannel={activeChannel}
              channels={channels}
              outputs={outputs}
              items={items}
              winning={winning}
              metrics={metrics}
              platformProfiles={platformProfiles}
              agentConfigs={agentConfigs}
              onImportBackup={handleImportBackup}
              onClearAllChannelsForTest={handleClearAllChannelsForTest}
            />
          )}
            </>
          )}

          {/* Dòng nhắc bắt buộc ở mọi trang (Mục 12) */}
          <footer className="pt-4 border-t border-slate-200 dark:border-[#2A3240] text-center">
            <p
              data-testid="policy-reminder-footer"
              className="text-xs text-slate-500 dark:text-[#8B98AB]"
            >
              Chính sách, thuật toán và điều kiện kiếm tiền của các nền tảng thay đổi thường xuyên, hãy xác nhận lại trên trang chính thức.
            </p>
          </footer>
        </main>
      </div>

      {/* Thanh điều hướng dưới cùng trên điện thoại (< 768px): 4 Tab chính + Nút "Mở thêm" mở Bottom Sheet */}
      {(() => {
        const mobileNav = resolveMobileNavigationTabs(NAV_TABS, activeTab);
        return (
          <>
            <nav
              aria-label="Điều hướng di động"
              data-testid="mobile-bottom-nav"
              className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-[#161B22]/95 backdrop-blur-md border-t border-slate-200 dark:border-[#2A3240] px-1.5 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] grid grid-cols-5 gap-1"
            >
              {mobileNav.primaryTabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id && !showMobileMoreSheet;
                const mobileShortLabel =
                  tab.id === 'calendar'
                    ? 'Lịch'
                    : tab.id === 'channel_profile'
                      ? 'Hồ sơ'
                      : tab.label;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-label={tab.label}
                    title={tab.label}
                    data-testid={`mobile-nav-tab-${tab.id}`}
                    onClick={() => {
                      setActiveTab(tab.id);
                      setShowMobileMoreSheet(false);
                    }}
                    className={`flex flex-col items-center justify-center min-h-[44px] px-1 py-1 rounded-lg text-[11px] font-medium transition-colors truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30 ${
                      isActive
                        ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-semibold'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                    }`}
                  >
                    <Icon className={`w-4 h-4 mb-0.5 shrink-0 ${isActive ? 'text-blue-600 dark:text-blue-400' : ''}`} />
                    <span className="truncate max-w-full">{mobileShortLabel}</span>
                  </button>
                );
              })}

              <button
                type="button"
                data-testid="mobile-nav-more-btn"
                aria-expanded={showMobileMoreSheet}
                aria-label="Mở thêm các mục điều hướng"
                onClick={() => setShowMobileMoreSheet((prev) => !prev)}
                className={`flex flex-col items-center justify-center min-h-[44px] px-1 py-1 rounded-lg text-[11px] font-medium transition-colors truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30 ${
                  showMobileMoreSheet || mobileNav.isOverflowActive
                    ? 'bg-blue-600 text-white font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                }`}
              >
                <MoreHorizontal className="w-4 h-4 mb-0.5 shrink-0" />
                <span className="truncate max-w-full">
                  {mobileNav.activeOverflowTab ? mobileNav.activeOverflowTab.label : 'Thêm'}
                </span>
              </button>
            </nav>

            {showMobileMoreSheet && (
              <div
                data-testid="mobile-nav-more-sheet"
                role="dialog"
                aria-modal="true"
                aria-label="Danh sách các mục điều hướng mở rộng"
                className="md:hidden fixed inset-0 z-50 flex flex-col justify-end"
              >
                <div
                  aria-hidden="true"
                  onClick={() => setShowMobileMoreSheet(false)}
                  className="fixed inset-0 bg-slate-900/35 backdrop-blur-[1px]"
                />
                <div className="relative bg-white dark:bg-[#161B22] rounded-t-2xl border-t border-slate-200 dark:border-[#2A3240] px-4 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl space-y-3 z-10">
                  <div className="w-10 h-1 bg-slate-200 dark:bg-[#2A3240] rounded-full mx-auto" />
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Mục khác ({mobileNav.overflowTabs.length})
                    </span>
                    <button
                      type="button"
                      data-testid="close-mobile-more-sheet-btn"
                      onClick={() => setShowMobileMoreSheet(false)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[36px] text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 bg-slate-100 dark:bg-[#1F2631] rounded-lg"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Đóng</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {mobileNav.overflowTabs.map((tab) => {
                      const Icon = tab.icon;
                      const isActive = activeTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          data-testid={`mobile-more-tab-${tab.id}`}
                          onClick={() => {
                            setActiveTab(tab.id);
                            setShowMobileMoreSheet(false);
                          }}
                          className={`flex items-center gap-2.5 px-3 py-2.5 min-h-[44px] rounded-xl text-xs font-medium text-left border transition-colors ${
                            isActive
                              ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-500/35 font-semibold'
                              : 'bg-white dark:bg-[#161B22] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-[#2A3240] hover:bg-slate-50 dark:hover:bg-[#1F2631]'
                          }`}
                        >
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              isActive ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'
                            }`}
                          />
                          <span className="truncate">{tab.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </>
        );
      })()}

      {/* Hộp thoại Dùng lại kết quả theo inputHash / Bộ đệm Search 7 ngày (Mục 5 & O4) */}
      {reusePromptModal && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="result-reuse-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Đã có kết quả cho đúng đầu vào này ({formatDateTimeVN(reusePromptModal.existingOutput.createdAt)})
              </h3>
              <button
                type="button"
                onClick={() => setReusePromptModal(null)}
                className="p-1 text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed min-w-0 [overflow-wrap:anywhere]">
              Hệ thống phát hiện bản kết quả{' '}
              <strong>{DEFAULT_AGENTS_CONFIG[reusePromptModal.agentId]?.name}</strong> (v
              {reusePromptModal.existingOutput.version}) có mã băm đầu vào (
              <code className="break-all [overflow-wrap:anywhere]">{reusePromptModal.inputHash}</code>) hoặc bộ đệm tìm kiếm khớp với yêu cầu hiện tại.
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                data-testid="reuse-result-confirm-btn"
                onClick={() => void handleConfirmReuseOutput()}
                className={`w-full sm:w-auto min-h-[44px] sm:min-h-[36px] px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors ${
                  reusePromptModal.preferReuse
                    ? 'text-white bg-emerald-600 hover:bg-emerald-700'
                    : 'text-slate-800 dark:text-slate-200 bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] border border-slate-300 dark:border-[#394457]'
                }`}
              >
                Dùng lại (không tốn lượt)
              </button>
              <button
                type="button"
                data-testid="rerun-fresh-confirm-btn"
                onClick={() => {
                  const rerunFn = reusePromptModal.onConfirmRerun;
                  setReusePromptModal(null);
                  void rerunFn();
                }}
                className={`w-full sm:w-auto min-h-[44px] sm:min-h-[36px] px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35 ${
                  !reusePromptModal.preferReuse
                    ? 'text-white bg-blue-600 hover:bg-blue-700 shadow-2xs'
                    : 'text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] border border-slate-300 dark:border-[#394457]'
                }`}
              >
                Chạy lại (tốn 1 lượt)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal tạo kênh nhanh từ thanh trên cùng */}
      {showQuickCreateModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Tạo kênh mới nhanh"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!quickChannelName.trim()) return;
              const plat =
                platformProfiles.find((p) => p.id === quickPlatformId) ||
                platformProfiles.find((p) => p.isDefault) ||
                platformProfiles[0];
              if (!plat) return;
              const clampedQuickCustom =
                quickDurationPreset === 'custom'
                  ? clampCustomDurationSec(quickDurationCustomDraft, DEFAULT_CUSTOM_DURATION_SEC)
                  : undefined;
              await handleCreateChannel({
                name: quickChannelName.trim(),
                platformId: plat.id,
                channelType: plat.channelTypes[0] || 'Kênh tiêu chuẩn',
                ...(quickDurationPreset !== 'auto'
                  ? {
                      targetDurationPreset: quickDurationPreset,
                      ...(clampedQuickCustom !== undefined
                        ? { targetDurationCustomSec: clampedQuickCustom }
                        : {})
                    }
                  : {})
              });
              setQuickDurationPreset('auto');
              setQuickDurationCustomDraft(String(DEFAULT_CUSTOM_DURATION_SEC));
              setShowQuickCreateModal(false);
            }}
            className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl max-w-md w-full p-5 space-y-4 shadow-xl"
          >
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Tạo Kênh Mới</h3>
            <div>
              <label htmlFor="quick-channel-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Tên kênh *
              </label>
              <input
                id="quick-channel-name"
                type="text"
                required
                placeholder="Nhập tên kênh..."
                value={quickChannelName}
                onChange={(e) => setQuickChannelName(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="quick-channel-platform" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Nền tảng
              </label>
              <select
                id="quick-channel-platform"
                value={quickPlatformId}
                onChange={(e) => setQuickPlatformId(e.target.value)}
                className="w-full min-h-[42px] sm:min-h-[38px] min-w-0 max-w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 truncate"
              >
                {platformProfiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="quick-channel-duration" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Thời lượng video mặc định
              </label>
              <div className="flex items-center gap-2">
                <select
                  id="quick-channel-duration"
                  data-testid="quick-channel-duration-select"
                  value={quickDurationPreset}
                  onChange={(e) => {
                    const next = e.target.value as VideoDurationPreset;
                    setQuickDurationPreset(next);
                    if (next === 'custom') {
                      const prevPolicy = resolveEffectiveVideoDurationPolicy({
                        channelPreset: quickDurationPreset,
                        channelCustomSec: quickDurationCustomDraft
                      });
                      setQuickDurationCustomDraft(
                        String(prevPolicy.targetSec ?? DEFAULT_CUSTOM_DURATION_SEC)
                      );
                    }
                  }}
                  className="flex-1 min-h-[42px] sm:min-h-[38px] min-w-0 max-w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 truncate"
                >
                  {VIDEO_DURATION_PRESET_LIST.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.labelVi}
                    </option>
                  ))}
                </select>
                {quickDurationPreset === 'custom' && (
                  <div className="inline-flex items-center gap-1 shrink-0">
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label="Số giây tùy chỉnh"
                      value={quickDurationCustomDraft}
                      onChange={(e) => setQuickDurationCustomDraft(e.target.value)}
                      onBlur={() =>
                        setQuickDurationCustomDraft(
                          String(
                            clampCustomDurationSec(
                              quickDurationCustomDraft,
                              DEFAULT_CUSTOM_DURATION_SEC
                            )
                          )
                        )
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          setQuickDurationCustomDraft(
                            String(
                              clampCustomDurationSec(
                                quickDurationCustomDraft,
                                DEFAULT_CUSTOM_DURATION_SEC
                              )
                            )
                          );
                          e.currentTarget.blur();
                        }
                      }}
                      className="w-16 min-h-[42px] sm:min-h-[38px] px-2 py-2 text-sm tabular-nums text-center bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
                    />
                    <span className="text-xs text-slate-500 dark:text-[#8B98AB]">s</span>
                  </div>
                )}
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowQuickCreateModal(false)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-[#1F2631] rounded-lg"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35"
              >
                Tạo kênh
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Toast Notification cảnh báo khi phiên đăng nhập Google sắp hết hạn hoặc vừa hết hạn */}
      {(googleSessionStatus.expiringSoon || googleSessionStatus.expiredAfterConnect) &&
        dismissedSessionWarningPhase !== googleSessionStatus.phase && (
          <div
            role="status"
            aria-live="polite"
            data-testid="google-session-expiry-toast"
            data-session-phase={googleSessionStatus.phase}
            className={`fixed inset-x-3 sm:inset-x-auto sm:right-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-4 z-40 sm:w-full sm:max-w-md rounded-xl border p-3.5 sm:p-4 shadow-xl transition-all ${
              googleSessionStatus.phase === 'expired'
                ? 'bg-rose-950 text-white border-rose-700'
                : 'bg-amber-950 text-white border-amber-700'
            }`}
          >
            <div className="flex items-start justify-between gap-2.5 sm:gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <Clock
                  className={`w-5 h-5 shrink-0 mt-0.5 ${
                    googleSessionStatus.phase === 'expired' ? 'text-rose-300' : 'text-amber-300'
                  }`}
                />
                <div className="space-y-1 min-w-0">
                  <h4 className="text-xs font-bold tracking-wide uppercase leading-snug">
                    {googleSessionStatus.phase === 'expired'
                      ? 'Phiên đăng nhập Google đã hết hạn'
                      : `Phiên đăng nhập Google sắp hết hạn (${googleSessionStatus.formattedRemainingVi})`}
                  </h4>
                  <p className="text-xs text-slate-200 leading-relaxed">
                    Làm mới phiên ngay để tiếp tục đồng bộ Google Drive & đám mây mà{' '}
                    <strong className="text-white">
                      không bị mất dữ liệu, bản nháp hoặc tệp Media đang làm việc
                    </strong>
                    .
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Đóng thông báo hết hạn phiên"
                data-testid="toast-dismiss-google-session-btn"
                onClick={() => setDismissedSessionWarningPhase(googleSessionStatus.phase)}
                className="text-slate-300 hover:text-white p-1 rounded shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDismissedSessionWarningPhase(googleSessionStatus.phase)}
                className="px-3 py-1.5 text-xs font-medium text-slate-200 hover:text-white bg-white/10 hover:bg-white/15 rounded-lg transition-colors"
              >
                Để sau
              </button>
              <button
                type="button"
                data-testid="toast-refresh-google-session-btn"
                disabled={isRefreshingGoogleSession}
                onClick={() => void handleRefreshGoogleSessionInPlace()}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-lg transition-colors disabled:opacity-60 ${
                  googleSessionStatus.phase === 'expired'
                    ? 'bg-rose-500 hover:bg-rose-400 text-white'
                    : 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                }`}
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 shrink-0 ${isRefreshingGoogleSession ? 'animate-spin' : ''}`}
                />
                <span>
                  {isRefreshingGoogleSession ? 'Đang làm mới phiên...' : 'Làm mới phiên ngay'}
                </span>
              </button>
            </div>
          </div>
        )}

      {/* Toast xác nhận sau khi gia hạn phiên thành công */}
      {sessionRefreshToastMsg && (
        <div
          role="status"
          aria-live="polite"
          data-testid="google-session-refreshed-toast"
          className="fixed inset-x-3 sm:inset-x-auto sm:right-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-4 z-40 sm:w-full sm:max-w-md rounded-xl border border-emerald-600 bg-emerald-950 text-white p-3.5 shadow-xl flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 text-xs min-w-0">
            <Check className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{sessionRefreshToastMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setSessionRefreshToastMsg(null)}
            className="text-xs font-semibold text-emerald-300 hover:text-white shrink-0"
          >
            Đóng
          </button>
        </div>
      )}
      {/* Modal Import JSON trực tiếp dùng chung cho mọi Agent (Steps 1 → 9) */}
      {importJsonTarget && activeChannel && (
        <ImportJsonModal
          isOpen={Boolean(importJsonTarget)}
          agentId={importJsonTarget.agentId}
          item={
            importJsonTarget.item ??
            (importJsonTarget.itemId
              ? items.find(
                  (i) => i.channelId === activeChannel.id && i.id === importJsonTarget.itemId
                ) ?? null
              : null)
          }
          adapterMode={importJsonTarget.adapterMode}
          channel={activeChannel}
          platformProfile={activePlatformProfile}
          existingOutput={importJsonTarget.existingOutput ?? null}
          allChannelOutputs={outputs.filter((o) => o.channelId === activeChannel.id)}
          channelItemsCount={items.filter((i) => i.channelId === activeChannel.id).length}
          hasExistingItemOutputsOrMedia={outputs.some(
            (o) => o.channelId === activeChannel.id && o.itemId !== null
          )}
          channelCharacters={channelCharacters.filter((c) => c.channelId === activeChannel.id)}
          channelLocations={channelLocations.filter((l) => l.channelId === activeChannel.id)}
          runningAgents={runningAgents}
          isSaving={isImportingJson}
          onClose={() => {
            if (!isImportingJson) {
              setImportJsonTarget(null);
            }
          }}
          onApply={handleImportAgentJsonOutput}
        />
      )}
    </div>
  );
}
