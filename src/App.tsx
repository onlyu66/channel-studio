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
  X
} from 'lucide-react';
import { getPresetPlatformProfiles } from './config/defaultPlatforms';
import {
  DEFAULT_AGENTS_CONFIG,
  SYSTEM_INSTRUCTION_VERSION,
  getEffectiveAgentConfig
} from './config/agents.config';
import {
  OPTIMIZATION_CONSTANTS,
  getOptimizationFlags
} from './config/optimization.config';
import { getFirebaseOptimizationFlags } from './config/firebase.config';
import { registerChannelCalendarItemsContext } from './services/driveUploadQueue';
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
  updateFirestoreChannelPartial
} from './firebase';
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
  formatDateTimeVN,
  getChannelSearchMatchFields,
  getDependentAgentsToMarkStale,
  isChannelSearchDebouncePending,
  isChannelSearchShortcutEvent,
  reconcileCalendarItemsWithPlannerOutput,
  reconcileWorkspaceForAuthenticatedUser,
  resolveMobileNavigationTabs,
  resolveRecentChannels,
  updateRecentChannelIds
} from './utils/contextBuilder';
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

  const [selectedChannelId, setSelectedChannelId] = useState<string>(() => {
    const initial = loadLocalWorkspace().channels;
    return initial[0]?.id || '';
  });

  const [runningAgents, setRunningAgents] = useState<Record<string, boolean>>({});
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
  const [isChannelSearchFiltering, setIsChannelSearchFiltering] = useState(false);
  const [hoveredDropdownChannelId, setHoveredDropdownChannelId] = useState<string | null>(null);
  const [activeChannelOptionIndex, setActiveChannelOptionIndex] = useState<number>(-1);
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

  // Phím tắt toàn cục (Ctrl+K hoặc Cmd+K) để tự động focus thanh tìm kiếm kênh trên Header
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (!isChannelSearchShortcutEvent(e)) return;
      e.preventDefault();
      if (channelSearchBlurTimeoutRef.current !== null) {
        window.clearTimeout(channelSearchBlurTimeoutRef.current);
        channelSearchBlurTimeoutRef.current = null;
      }
      setShowChannelSearchDropdown(true);
      const inputEl = channelSearchInputRef.current;
      if (inputEl) {
        inputEl.focus();
        inputEl.select();
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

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

  // Lưu tùy chọn giao diện (tab đang mở & 3 ID kênh truy cập gần đây nhất) vào localStorage
  useEffect(() => {
    try {
      localStorage.setItem(
        LOCAL_STORAGE_UI_PREFS_KEY,
        JSON.stringify({ activeTab, recentChannelIds })
      );
    } catch {
      // ignore
    }
  }, [activeTab, recentChannelIds]);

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
    const text = await res.text();
    if (!text) return {};
    try {
      return JSON.parse(text) as Record<string, any>;
    } catch {
      return {
        error:
          res.status === 403
            ? 'Tài khoản chưa được cấp quyền'
            : res.status === 401
            ? 'Chưa đăng nhập hoặc phiên đăng nhập không hợp lệ.'
            : `Máy chủ trả về phản hồi không phải JSON (HTTP ${res.status}).`,
        code: res.status === 403 ? 'FORBIDDEN_EMAIL' : undefined
      };
    }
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

  // Lắng nghe trạng thái đăng nhập Firebase Auth
  useEffect(() => {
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
            setAuthReady(true);
            return;
          }

          // Đảm bảo lấy đúng UID phiên xác thực hiện hành (firebaseUser.uid)
          const targetUid = auth.currentUser?.uid || user.uid;
          setFirestoreActiveOperation('1. Đăng nhập & Tải Workspace');

          // Tải dữ liệu từ Firestore của người dùng (users/{uid}/...) và dữ liệu local trước khi đăng nhập
          const ws = await loadFirestoreWorkspace(targetUid);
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

          for (const p of toPersist.platformProfiles) {
            try {
              await saveFirestorePlatformProfile(targetUid, p);
            } catch (e) {
              console.warn('Skipped syncing platformProfile on login:', e);
            }
          }
          for (const ch of toPersist.channels) {
            try {
              await saveFirestoreChannel(targetUid, ch);
            } catch (e) {
              console.warn('Skipped syncing channel on login:', e);
            }
          }
          for (const out of toPersist.outputs) {
            try {
              await saveFirestoreOutput(targetUid, out);
            } catch (e) {
              console.warn('Skipped syncing output on login:', e);
            }
          }
          for (const it of toPersist.items) {
            try {
              await saveFirestoreCalendarItem(targetUid, it);
            } catch (e) {
              console.warn('Skipped syncing item on login:', e);
            }
          }
          for (const win of toPersist.winning) {
            try {
              await saveFirestoreWinningItem(targetUid, win);
            } catch (e) {
              console.warn('Skipped syncing winning item on login:', e);
            }
          }
          for (const met of toPersist.metrics) {
            try {
              await saveFirestoreMetricEntry(targetUid, met);
            } catch (e) {
              console.warn('Skipped syncing metric on login:', e);
            }
          }
          for (const ac of toPersist.agentConfigs) {
            try {
              await saveFirestoreAgentConfig(targetUid, ac);
            } catch (e) {
              console.warn('Skipped syncing agentConfig on login:', e);
            }
          }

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
          if (reconciled.channels[0]) {
            setSelectedChannelId((prev) =>
              reconciled.channels.some((c) => c.id === prev) ? prev : reconciled.channels[0].id
            );
          }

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
        if (localWs.channels[0]) {
          setSelectedChannelId(localWs.channels[0].id);
        }
        await fetchServerStatus();
      }
      setAuthReady(true);
    });

    return () => unsub();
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
  useEffect(() => {
    const controller = new AbortController();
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
    fetchWithFirebaseAuth('/api/search/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channels,
        items,
        platformProfiles,
        outputs: lightweightOutputs
      }),
      signal: controller.signal
    }).catch(() => {
      // ignore background sync errors
    });
    return () => {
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
    if (!activeChannel?.id || activeChannel.status !== 'active') return;
    setRecentChannelIds((prev) => updateRecentChannelIds(prev, activeChannel.id, 3));
  }, [activeChannel?.id, activeChannel?.status]);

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

  // Mục 3.5: Quản lý tối đa 2 listener realtime có chọn lọc (danh sách kênh + state/pipeline của kênh đang mở)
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
        if (!summary || !activeChannel) return;
        const extracted = extractOutputsFromPipelineStateSummary(summary, activeChannel.platformId);
        if (extracted.length > 0) {
          setOutputs((prev) => {
            const other = prev.filter((o) => o.channelId !== summary.channelId);
            const mergedMap = new Map<string, AgentOutput>();
            for (const o of prev.filter((x) => x.channelId === summary.channelId)) mergedMap.set(o.id, o);
            for (const o of extracted) mergedMap.set(o.id, o);
            return [...other, ...Array.from(mergedMap.values())];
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
      }
    });
  }, [activeChannel?.id, activeChannel?.platformId, firebaseUser?.uid]);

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

  // Các hàm CRUD Kênh
  const handleCreateChannel = async (params: {
    name: string;
    platformId: string;
    channelType: string;
  }) => {
    const authUid = getAuthenticatedUid();
    const ownerId = authUid || 'local';
    const nowIso = new Date().toISOString();
    const newCh: Channel = {
      id: `ch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId,
      name: params.name,
      platformId: params.platformId,
      channelType: params.channelType,
      status: 'active',
      profile: createDefaultChannelProfile(),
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
      setSelectedChannelId(nextChannels[0]?.id || '');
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
    (agentId: AgentId, itemId: string | null = null) => {
      if (!activeChannel) return;
      const lockKey = `${activeChannel.id}:${agentId}:${itemId || 'channel'}`;
      const stepKey = itemId ? `${itemId}:${agentId}` : agentId;
      const ctrl = activeRunAbortRef.current.get(lockKey);
      if (ctrl) {
        ctrl.abort();
        activeRunAbortRef.current.delete(lockKey);
      }
      inFlightLocksRef.current.delete(lockKey);
      setRunningAgents((prev) => ({ ...prev, [stepKey]: false }));
      setAgentErrors((prev) => ({
        ...prev,
        [stepKey]: {
          message: 'Đã hủy yêu cầu chạy Agent theo lệnh người dùng.',
          retryable: true
        }
      }));
      void getAuthHeaders().then((headers) =>
        fetch('/api/agent/cancel', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            channelId: activeChannel.id,
            agentId,
            itemId
          })
        }).catch(() => {
          // ignore
        })
      );
    },
    [activeChannel, getAuthHeaders]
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
        basedOn: computeOutputBasedOnVersions(agentId, approvedOutputs),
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
    options?: { forceFresh?: boolean }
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
    const built = buildAgentContextXml({
      agentId,
      channel: activeChannel,
      platformProfile: activePlatformProfile,
      approvedOutputs,
      notes
    });

    if (built.exceedsLimit) {
      setAgentErrors((prev) => ({
        ...prev,
        [agentId]: {
          message:
            built.exceedsLimitReason ||
            'Ngữ cảnh đầu vào vượt quá giới hạn MAX_INPUT_CHARS (60.000 ký tự).',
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
      canonicalContext: built.canonicalPrefix || built.contextXml,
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
          onConfirmRerun: () => handleRunAgent(agentId, notes, { forceFresh: true })
        });
        return;
      }
    }

    inFlightLocksRef.current.add(lockKey);
    const abortCtrl = new AbortController();
    activeRunAbortRef.current.set(lockKey, abortCtrl);
    setRunningAgents((prev) => ({ ...prev, [agentId]: true }));
    setAgentErrors((prev) => ({ ...prev, [agentId]: null }));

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
        setForbiddenEmailInfo({
          email: String(data.email || firebaseUser?.email || ''),
          message: String(data.message || 'Tài khoản chưa được cấp quyền')
        });
        return;
      }

      if (!res.ok || !data || !data.result || typeof data.result !== 'object') {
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
        basedOn: computeOutputBasedOnVersions(agentId, approvedOutputs),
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
      setRunningAgents((prev) => ({ ...prev, [agentId]: false }));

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
      setAgentErrors((prev) => ({
        ...prev,
        [agentId]: {
          message: err instanceof Error ? err.message : String(err),
          retryable: true
        }
      }));
    } finally {
      inFlightLocksRef.current.delete(lockKey);
      activeRunAbortRef.current.delete(lockKey);
      setRunningAgents((prev) => ({ ...prev, [agentId]: false }));
    }
  };

  // Hàm chuẩn bị và đối soát danh sách 30 mục lịch từ kết quả Planner (dùng ID xác định item_{channelId}_d{day})
  const buildMergedPlannerCalendarItems = useCallback(
    (plannerOutput: AgentOutput, ownerId: string) => {
      if (!activeChannel || !activePlatformProfile) {
        return {
          mergedChannelItems: deduplicateChannelCalendarItems(
            items.filter((i) => i.channelId === plannerOutput.channelId)
          ).items,
          itemsToPersist: [] as CalendarItem[],
          duplicateIdsToDelete: [] as string[],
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
        availableFormatIds
      });

      return {
        mergedChannelItems: reconciled.items,
        itemsToPersist: reconciled.itemsToPersist,
        duplicateIdsToDelete: reconciled.duplicateIdsToDelete,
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
    const chosenPlanner =
      plannerOutputs.find((o) => o.status === 'approved') || plannerOutputs[0];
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

  // Mục 3.2 & 3.3: Duyệt kết quả Agent bằng writeBatch nguyên tử; nếu là Planner thì đồng bộ luôn 30 mục lịch trong cùng 1 batch
  const handleApproveOutput = async (targetOutput: AgentOutput) => {
    const authUid = getAuthenticatedUid();
    const ownerId = authUid || targetOutput.ownerId || 'local';
    const nowIso = new Date().toISOString();
    const fbFlags = getFirebaseOptimizationFlags();
    const dependentAgents = getDependentAgentsToMarkStale(targetOutput.agentId);

    const channelApprovedBefore = outputs.filter(
      (o) => o.channelId === targetOutput.channelId && o.status === 'approved'
    );
    const basedOn =
      targetOutput.basedOn ||
      computeOutputBasedOnVersions(targetOutput.agentId, channelApprovedBefore);

    const updatedOutputs = outputs.map((o) => {
      if (o.channelId !== targetOutput.channelId || o.itemId !== targetOutput.itemId) {
        return o;
      }
      // Bản được chọn chuyển sang approved
      if (o.id === targetOutput.id) {
        return {
          ...o,
          ownerId,
          status: 'approved' as const,
          approvedAt: nowIso,
          basedOn,
          platformIdAtCreation:
            o.platformIdAtCreation || activeChannel?.platformId || 'default',
          schemaVersion: SCHEMA_VERSION
        };
      }
      // Các bản đã duyệt cũ của cùng agentId chuyển về draft để bản mới là bản approved duy nhất
      if (o.agentId === targetOutput.agentId && o.status === 'approved') {
        return { ...o, ownerId, status: 'draft' as const };
      }
      // Các bước phụ thuộc phía sau gắn trạng thái "stale" trong bộ nhớ (hoặc tính lúc đọc qua basedOn)
      if (dependentAgents.includes(o.agentId) && o.status === 'approved') {
        return { ...o, ownerId, status: 'stale' as const };
      }
      return o;
    });

    const newlyApproved =
      updatedOutputs.find((o) => o.id === targetOutput.id) || {
        ...targetOutput,
        ownerId,
        status: 'approved' as const,
        approvedAt: nowIso,
        basedOn
      };

    const previousApprovedSameAgent = outputs.filter(
      (o) =>
        o.channelId === targetOutput.channelId &&
        o.itemId === targetOutput.itemId &&
        o.agentId === targetOutput.agentId &&
        o.status === 'approved' &&
        o.id !== targetOutput.id
    );

    const staleDownstreamOutputs = !fbFlags.enableReadTimeStaleness
      ? updatedOutputs.filter((o) => {
          const orig = outputs.find((x) => x.id === o.id);
          return orig && orig.status !== o.status && o.status === 'stale';
        })
      : [];

    const isPlannerStep =
      targetOutput.agentId === 'planner' && (targetOutput.itemId ?? null) === null;
    const plannerItemsSync = isPlannerStep
      ? buildMergedPlannerCalendarItems(newlyApproved, ownerId)
      : {
          mergedChannelItems: items.filter((i) => i.channelId === targetOutput.channelId),
          itemsToPersist: [] as CalendarItem[]
        };

    if (isPlannerStep && plannerItemsSync.mergedChannelItems.length > 0) {
      setItems((prev) => [
        ...prev.filter((i) => i.channelId !== targetOutput.channelId),
        ...plannerItemsSync.mergedChannelItems
      ]);
    }

    setOutputs(
      applyReadTimeStalenessToOutputs(
        updatedOutputs,
        activeChannel?.platformId || 'default'
      )
    );

    if (authUid && activeChannel) {
      setFirestoreActiveOperation(
        targetOutput.agentId === 'research'
          ? '5. Chạy và duyệt Research'
          : targetOutput.agentId === 'strategy'
          ? '6. Chạy và duyệt Strategy'
          : `Duyệt kết quả ${targetOutput.agentId}`
      );
      await approveOutputAndSyncStateAtomically({
        uid: authUid,
        channel: activeChannel,
        approvedOutput: newlyApproved,
        previousApprovedSameAgent,
        staleDownstreamOutputs,
        itemsToSave: plannerItemsSync.itemsToPersist,
        allChannelOutputsAfterApproval: updatedOutputs.filter(
          (o) => o.channelId === targetOutput.channelId
        ),
        allChannelItems: plannerItemsSync.mergedChannelItems,
        allChannelItemsCount: plannerItemsSync.mergedChannelItems.length
      });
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
      notes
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

    if (nextState.channels[0]) {
      setSelectedChannelId(nextState.channels[0].id);
    }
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
      notes: taskPrompt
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

  // Mục 3.3: Đồng bộ 30 mục lịch từ Planner bằng 1 writeBatch nguyên tử duy nhất (giữ nguyên trạng thái approved của Planner)
  const handleSyncPlannerToCalendar = async (plannerOutput: AgentOutput) => {
    if (!activeChannel || !activePlatformProfile) return;
    const authUid = getAuthenticatedUid();
    const ownerId = authUid || 'local';
    const nowIso = new Date().toISOString();

    const { mergedChannelItems, itemsToPersist } = buildMergedPlannerCalendarItems(
      plannerOutput,
      ownerId
    );
    if (mergedChannelItems.length === 0) return;

    const approvedPlanner: AgentOutput =
      plannerOutput.status === 'approved'
        ? plannerOutput
        : {
            ...plannerOutput,
            ownerId,
            status: 'approved',
            approvedAt: plannerOutput.approvedAt || nowIso,
            schemaVersion: SCHEMA_VERSION
          };

    const nextOutputs = outputs.map((o) => {
      if (o.channelId !== activeChannel.id || (o.itemId ?? null) !== null) return o;
      if (o.id === approvedPlanner.id) return approvedPlanner;
      if (o.agentId === 'planner' && o.status === 'approved') {
        return { ...o, ownerId, status: 'draft' as const };
      }
      return o;
    });

    const channelOutputsForState = nextOutputs
      .filter((o) => o.channelId === activeChannel.id)
      .some((o) => o.id === approvedPlanner.id)
      ? nextOutputs.filter((o) => o.channelId === activeChannel.id)
      : [...nextOutputs.filter((o) => o.channelId === activeChannel.id), approvedPlanner];

    setOutputs(nextOutputs);
    setItems((prev) => [
      ...prev.filter((i) => i.channelId !== activeChannel.id),
      ...mergedChannelItems
    ]);

    if (authUid) {
      setFirestoreActiveOperation('Đồng bộ 30 mục lịch từ Planner');
      await syncPlannerItemsBatchAtomically({
        uid: authUid,
        channel: activeChannel,
        itemsToSave: itemsToPersist.length > 0 ? itemsToPersist : mergedChannelItems,
        allChannelOutputs: channelOutputsForState,
        allChannelItems: mergedChannelItems,
        totalChannelItemsCount: mergedChannelItems.length,
        plannerOutput: approvedPlanner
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
    options?: { forceSearch?: boolean; forceFresh?: boolean }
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

    const built = buildAgentContextXml({
      agentId,
      channel: activeChannel,
      platformProfile: activePlatformProfile,
      approvedOutputs,
      itemId: item.id,
      calendarItem: item,
      winningItems: channelWins,
      notes
    });

    if (built.exceedsLimit) {
      setAgentErrors((prev) => ({
        ...prev,
        [stepKey]: {
          message:
            built.exceedsLimitReason ||
            'Ngữ cảnh đầu vào vượt quá giới hạn MAX_INPUT_CHARS (60.000 ký tự).',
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
    setRunningAgents((prev) => ({ ...prev, [stepKey]: true }));
    setAgentErrors((prev) => ({ ...prev, [stepKey]: null }));

    try {
      const res = await fetchWithFirebaseAuth('/api/agent/run', {
        method: 'POST',
        signal: abortCtrl.signal,
        body: JSON.stringify({
          agentId,
          mode: 'standard',
          channelId: activeChannel.id,
          itemId: item.id,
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
        return;
      }

      if (!res.ok || !data || !data.result || typeof data.result !== 'object') {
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
        basedOn: computeOutputBasedOnVersions(agentId, approvedOutputs),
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
      setRunningAgents((prev) => ({ ...prev, [stepKey]: false }));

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
      setRunningAgents((prev) => ({ ...prev, [stepKey]: false }));
    }
  };

  const handleRunAnalyticsAgent = async (
    notes: string,
    options?: { forceFresh?: boolean }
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

    const built = buildAgentContextXml({
      agentId: 'analytics',
      channel: activeChannel,
      platformProfile: activePlatformProfile,
      approvedOutputs,
      metricEntries: channelMetrics,
      winningItems: channelWins,
      notes
    });

    if (built.exceedsLimit) {
      setAgentErrors((prev) => ({
        ...prev,
        analytics: {
          message:
            built.exceedsLimitReason ||
            'Ngữ cảnh đầu vào vượt quá giới hạn MAX_INPUT_CHARS (60.000 ký tự).',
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
          onConfirmRerun: () => handleRunAnalyticsAgent(notes, { forceFresh: true })
        });
        return;
      }
    }

    inFlightLocksRef.current.add(lockKey);
    const abortCtrl = new AbortController();
    activeRunAbortRef.current.set(lockKey, abortCtrl);
    setRunningAgents((prev) => ({ ...prev, analytics: true }));
    setAgentErrors((prev) => ({ ...prev, analytics: null }));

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
      if (!res.ok || !data || !data.result || typeof data.result !== 'object') {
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
        basedOn: computeOutputBasedOnVersions('analytics', approvedOutputs),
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
      setRunningAgents((prev) => ({ ...prev, analytics: false }));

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
        analytics: {
          message: err instanceof Error ? err.message : String(err),
          retryable: true
        }
      }));
    } finally {
      inFlightLocksRef.current.delete(lockKey);
      activeRunAbortRef.current.delete(lockKey);
      setRunningAgents((prev) => ({ ...prev, analytics: false }));
    }
  };

  const handleRunAdapterAgent = async (
    params: {
      mode: 'REPURPOSE' | 'MIGRATE';
      targetPlatformId: string;
      sourceItemId?: string | null;
      notes: string;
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
            'Ngữ cảnh đầu vào vượt quá giới hạn MAX_INPUT_CHARS (60.000 ký tự).',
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
    setRunningAgents((prev) => ({ ...prev, adapter: true }));
    setAgentErrors((prev) => ({ ...prev, adapter: null }));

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
      if (!res.ok || !data || !data.result || typeof data.result !== 'object') {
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
        basedOn: computeOutputBasedOnVersions('adapter', approvedOutputs),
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
      setRunningAgents((prev) => ({ ...prev, adapter: false }));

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
        adapter: {
          message: err instanceof Error ? err.message : String(err),
          retryable: true
        }
      }));
    } finally {
      inFlightLocksRef.current.delete(lockKey);
      activeRunAbortRef.current.delete(lockKey);
      setRunningAgents((prev) => ({ ...prev, adapter: false }));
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
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div
          data-testid="forbidden-email-screen"
          className="max-w-md w-full bg-white border border-red-200 rounded-xl p-6 text-center space-y-4 shadow-sm"
        >
          <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto">
            <ShieldX className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-bold text-slate-900">Tài khoản chưa được cấp quyền</h1>
          <p className="text-xs text-slate-600 leading-relaxed">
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
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
            >
              Đăng xuất & Đổi tài khoản
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Banner bắt buộc khi chưa đăng nhập Firebase (Mục 3) */}
      {!firebaseUser && (
        <div
          data-testid="local-mode-banner"
          className="bg-amber-50 border-b border-amber-200 px-4 py-1 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2 shrink-0"
        >
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span>
              <strong>Chế độ cục bộ: dữ liệu chỉ nằm trên trình duyệt này, chưa có đăng nhập</strong>
            </span>
          </div>
          <span className="text-[11px] text-amber-800 hidden sm:inline">
            Đăng nhập bằng Google để đồng bộ Firestore và gọi Gemini API trên server.
          </span>
        </div>
      )}

      {authErrorMsg && (
        <div className="bg-red-50 border-b border-red-200 px-4 py-2 text-xs text-red-900 flex items-center justify-between">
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
      {(firestoreHealthState.mode === 'degraded' ||
        firestoreHealthState.unsavedOutputsCount > 0) && (
        <div
          data-testid="firestore-degraded-banner"
          className="bg-amber-50 border-b border-amber-300 px-4 py-2 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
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
              className="px-2.5 py-1 text-xs font-medium text-amber-900 bg-white border border-amber-300 hover:bg-amber-100 rounded-md"
            >
              Mở Kiểm toán & Tình trạng
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('backup')}
              className="px-2.5 py-1 text-xs font-medium text-amber-900 bg-white border border-amber-300 hover:bg-amber-100 rounded-md"
            >
              Mở Sao lưu JSON
            </button>
          </div>
        </div>
      )}

      {/* Thanh trên cùng (Top Bar): Bộ chọn kênh tức thì + Nhãn nền tảng + Đăng nhập Google */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 px-2 sm:px-3 lg:px-5 py-1.5 sm:py-2 min-h-[48px] flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 lg:gap-3 shrink-0">
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          <span className="text-xs sm:text-sm lg:text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            Channel Studio
          </span>
        </div>

        {/* Bộ chọn kênh có thanh tìm kiếm nhanh & nhãn nền tảng của kênh (Mục 6 & T1) */}
        <div
          data-testid="header-channel-selector-group"
          className="flex flex-wrap items-center gap-1 sm:gap-2 min-w-0"
        >
          <div className="flex items-center gap-1 sm:gap-2 min-w-0">
            <label htmlFor="top-channel-selector" className="hidden xl:inline text-xs font-medium text-slate-500 whitespace-nowrap">
              Kênh:
            </label>

            {/* Thanh tìm kiếm kênh nhanh trong Header (ẩn trên màn hình < 640px để giữ Header 1 dòng gọn gàng) */}
            <div className="hidden sm:block relative">
              <div className="h-8 flex items-center bg-slate-100 hover:bg-slate-200/70 focus-within:bg-white border border-slate-300 focus-within:ring-2 focus-within:ring-slate-900 rounded-lg px-2 lg:px-2.5 transition-colors">
                {isChannelSearchBusy ? (
                  <Loader2
                    data-testid="header-channel-search-spinner"
                    className="w-3.5 h-3.5 text-slate-600 shrink-0 mr-1.5 animate-spin pointer-events-none"
                  />
                ) : (
                  <Search className="w-3.5 h-3.5 text-slate-400 shrink-0 mr-1.5 pointer-events-none" />
                )}
                <input
                  ref={channelSearchInputRef}
                  id="top-channel-search"
                  data-testid="header-channel-search"
                  type="text"
                  role="searchbox"
                  aria-label="Tìm kiếm kênh theo tên, nền tảng hoặc loại kênh"
                  aria-keyshortcuts="Control+K Meta+K"
                  placeholder="Tìm tên, nền tảng, loại kênh..."
                  value={channelSearchQuery}
                  onFocus={() => {
                    if (channelSearchBlurTimeoutRef.current !== null) {
                      window.clearTimeout(channelSearchBlurTimeoutRef.current);
                      channelSearchBlurTimeoutRef.current = null;
                    }
                    setShowChannelSearchDropdown(true);
                  }}
                  onBlur={() => {
                    if (channelSearchBlurTimeoutRef.current !== null) {
                      window.clearTimeout(channelSearchBlurTimeoutRef.current);
                    }
                    channelSearchBlurTimeoutRef.current = window.setTimeout(() => {
                      if (document.activeElement !== channelSearchInputRef.current) {
                        setShowChannelSearchDropdown(false);
                      }
                      channelSearchBlurTimeoutRef.current = null;
                    }, 160);
                  }}
                  onChange={(e) => {
                    setChannelSearchQuery(e.target.value);
                    setActiveChannelOptionIndex(-1);
                    setShowChannelSearchDropdown(true);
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
                      setShowChannelSearchDropdown(nav.nextIsOpen);
                      setActiveChannelOptionIndex(nav.nextActiveIndex);
                      const highlighted = filteredActiveChannels[nav.nextActiveIndex];
                      if (highlighted) {
                        setHoveredDropdownChannelId(highlighted.id);
                      }
                      return;
                    }
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      // Nếu đang trong chu kỳ chờ debounce 300ms thì kích hoạt search ngay lập tức
                      const wasPendingDebounce =
                        isChannelSearchDebouncing ||
                        isChannelSearchDebouncePending(
                          channelSearchQuery,
                          debouncedChannelSearchQuery
                        );
                      const committedQuery = flushChannelSearchImmediate();
                      setShowChannelSearchDropdown(true);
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
                      channelSearchInputRef.current?.blur();
                    }
                  }}
                  className="w-24 md:w-28 lg:w-36 xl:w-44 min-w-0 text-xs text-slate-900 placeholder:text-slate-400 bg-transparent focus:outline-none"
                />
                {hasActiveChannelFilter ? (
                  <div className="flex items-center gap-1 ml-1 shrink-0">
                    <span
                      data-testid="header-channel-search-count"
                      className="text-[11px] font-mono tabular-nums text-slate-500"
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
                        setShowChannelSearchDropdown(false);
                      }}
                      className="p-0.5 text-slate-400 hover:text-slate-700 rounded transition-colors"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ) : (
                  <kbd
                    data-testid="header-channel-search-shortcut"
                    title="Phím tắt mở nhanh tìm kiếm kênh (Ctrl+K hoặc Cmd+K)"
                    className="hidden xl:inline-block ml-1.5 px-1.5 py-0.5 text-[10px] font-mono font-medium text-slate-500 bg-white/80 border border-slate-200 rounded shrink-0 pointer-events-none select-none"
                  >
                    Ctrl+K
                  </kbd>
                )}
              </div>

              {/* Danh sách kết quả tìm kiếm & chuyển kênh tức thì kèm Hover Card thông tin kênh */}
              {(showChannelSearchDropdown &&
                (hasActiveChannelFilter || activeChannelsList.length > 0)) && (
                <div
                  onMouseLeave={() => setHoveredDropdownChannelId(null)}
                  className="absolute left-0 top-full mt-1.5 z-50 flex items-start gap-2 max-w-[calc(100vw-1.5rem)]"
                >
                  <div
                    role="listbox"
                    aria-label="Kết quả tìm kiếm kênh"
                    aria-busy={isChannelSearchBusy}
                    data-testid="header-channel-search-results"
                    onMouseDown={() => {
                      if (channelSearchBlurTimeoutRef.current !== null) {
                        window.clearTimeout(channelSearchBlurTimeoutRef.current);
                        channelSearchBlurTimeoutRef.current = null;
                      }
                    }}
                    className="w-[min(20rem,calc(100vw-1.5rem))] sm:w-96 max-w-[calc(100vw-1.5rem)] bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 max-h-96 overflow-y-auto"
                  >
                    {/* Bộ lọc nhanh theo Tên nền tảng & Loại kênh */}
                    <div
                      data-testid="header-channel-search-filters"
                      className="px-3 py-1.5 border-b border-slate-200 bg-slate-50/70 space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <span>Lọc theo tên kênh, nền tảng hoặc loại kênh</span>
                        {(channelFilterPlatformId !== 'all' ||
                          channelFilterChannelType !== 'all') && (
                          <button
                            type="button"
                            data-testid="header-channel-reset-filters"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              setChannelFilterPlatformId('all');
                              setChannelFilterChannelType('all');
                              triggerChannelSearchFilteringFeedback();
                            }}
                            className="text-[11px] font-medium text-slate-700 hover:text-slate-900 underline"
                          >
                            Đặt lại bộ lọc
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          id="header-channel-filter-platform"
                          data-testid="header-channel-filter-platform"
                          aria-label="Lọc kênh theo nền tảng"
                          value={channelFilterPlatformId}
                          onFocus={() => {
                            if (channelSearchBlurTimeoutRef.current !== null) {
                              window.clearTimeout(channelSearchBlurTimeoutRef.current);
                              channelSearchBlurTimeoutRef.current = null;
                            }
                          }}
                          onChange={(e) => {
                            setChannelFilterPlatformId(e.target.value);
                            setChannelFilterChannelType('all');
                            setShowChannelSearchDropdown(true);
                            triggerChannelSearchFilteringFeedback();
                          }}
                          className="w-full min-w-0 max-w-full min-h-[34px] sm:min-h-[30px] px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-slate-900 truncate"
                        >
                          <option value="all">Tất cả nền tảng ({availableFilterPlatforms.length})</option>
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
                          onFocus={() => {
                            if (channelSearchBlurTimeoutRef.current !== null) {
                              window.clearTimeout(channelSearchBlurTimeoutRef.current);
                              channelSearchBlurTimeoutRef.current = null;
                            }
                          }}
                          onChange={(e) => {
                            setChannelFilterChannelType(e.target.value);
                            setShowChannelSearchDropdown(true);
                            triggerChannelSearchFilteringFeedback();
                          }}
                          className="w-full min-w-0 max-w-full min-h-[34px] sm:min-h-[30px] px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-1 focus:ring-slate-900 truncate"
                        >
                          <option value="all">Tất cả loại kênh ({availableFilterChannelTypes.length})</option>
                          {availableFilterChannelTypes.map((ct) => (
                            <option key={ct} value={ct}>
                              {ct}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* Mục Recent Channels: Hiển thị tối đa 3 ID kênh truy cập gần đây nhất ở trên cùng */}
                    {recentChannelsList.length > 0 && (
                      <div
                        data-testid="header-recent-channels-section"
                        className="pb-1.5 mb-1 border-b border-slate-200"
                      >
                        <div className="px-3 py-1 flex items-center justify-between text-[11px] font-semibold text-slate-600 bg-slate-50/80">
                          <span className="flex items-center gap-1.5">
                            <Clock className="w-3 h-3 text-slate-500 shrink-0" />
                            <span>Recent Channels · Kênh gần đây</span>
                          </span>
                          <span
                            data-testid="header-recent-channels-count"
                            className="text-[10px] font-mono tabular-nums text-slate-500"
                          >
                            Top {recentChannelsList.length}/3
                          </span>
                        </div>
                        <div className="divide-y divide-slate-100">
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
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  setSelectedChannelId(ch.id);
                                  setRecentChannelIds((prev) =>
                                    updateRecentChannelIds(prev, ch.id, 3)
                                  );
                                  setAgentErrors({});
                                  clearChannelSearchImmediately();
                                  setHoveredDropdownChannelId(null);
                                  setShowChannelSearchDropdown(false);
                                }}
                                className={`w-full px-3 py-1.5 text-left flex items-center justify-between gap-2 text-xs transition-colors ${
                                  isSelected
                                    ? 'bg-slate-900/5 text-slate-900 font-semibold'
                                    : 'text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate">{ch.name}</span>
                                    <code
                                      data-testid={`header-recent-channel-id-${ch.id}`}
                                      className="px-1.5 py-0.5 text-[10px] font-mono bg-slate-100 text-slate-600 border border-slate-200 rounded shrink-0"
                                    >
                                      {ch.id}
                                    </code>
                                  </div>
                                  <div className="text-[11px] text-slate-500 truncate">
                                    {p?.name || ch.platformId} · {ch.channelType}
                                  </div>
                                </div>
                                {isSelected && (
                                  <Check className="w-3.5 h-3.5 text-slate-900 shrink-0" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="px-3 py-1 border-b border-slate-100 flex items-center justify-between text-[11px] text-slate-500 relative overflow-hidden">
                      {isChannelSearchBusy ? (
                        <span
                          data-testid="header-channel-search-loading-status"
                          className="inline-flex items-center gap-1.5 text-slate-700 font-medium truncate"
                        >
                          <Loader2 className="w-3 h-3 animate-spin text-slate-600 shrink-0" />
                          <span className="truncate">{channelSearchLoadingMeta.statusLabel}</span>
                        </span>
                      ) : (
                        <span>
                          {hasActiveChannelFilter
                            ? `Kết quả lọc (${filteredActiveChannels.length}/${activeChannelsList.length})`
                            : `Tất cả kênh hoạt động (${activeChannelsList.length})`}
                        </span>
                      )}
                      {filteredActiveChannels.length > 0 && !isChannelSearchBusy && (
                        <span className="text-[10px] text-slate-400 shrink-0">
                          Di chuột để xem chi tiết · <kbd className="font-mono font-semibold text-slate-500">Enter</kbd> chọn
                        </span>
                      )}
                      {isChannelSearchBusy && (
                        <div
                          data-testid="header-channel-search-loading-bar"
                          className="absolute bottom-0 inset-x-0 h-0.5 bg-slate-200 overflow-hidden"
                        >
                          <div className="h-full w-1/2 bg-slate-900 animate-pulse rounded-full" />
                        </div>
                      )}
                    </div>

                    {isChannelSearchBusy ? (
                      <div
                        data-testid="header-channel-search-skeleton"
                        aria-label="Đang lọc danh sách kênh"
                        className="divide-y divide-slate-100 py-0.5"
                      >
                        {channelSearchLoadingMeta.skeletonRows.map((row) => (
                          <div
                            key={row.id}
                            data-testid={row.id}
                            className="px-3 py-2 flex items-center justify-between gap-2 animate-pulse"
                          >
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div
                                className={`h-3.5 bg-slate-200 rounded ${row.titleWidthClass}`}
                              />
                              <div
                                className={`h-2.5 bg-slate-100 rounded ${row.subtitleWidthClass}`}
                              />
                            </div>
                            <div className="w-4 h-4 bg-slate-100 rounded shrink-0" />
                          </div>
                        ))}
                      </div>
                    ) : filteredActiveChannels.length === 0 ? (
                      <div
                        data-testid="header-channel-search-empty"
                        className="px-3 py-3 text-xs text-slate-500 space-y-2 text-center"
                      >
                        <p>
                          Không tìm thấy kênh phù hợp
                          {debouncedChannelSearchQuery.trim() && (
                            <>
                              {' '}
                              với từ khóa{' '}
                              <strong className="text-slate-800">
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
                            setHoveredDropdownChannelId(null);
                            setShowChannelSearchDropdown(false);
                          }}
                          className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
                        >
                          Xóa bộ lọc tìm kiếm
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
                            onMouseDown={(e) => {
                              e.preventDefault();
                              setSelectedChannelId(ch.id);
                              setAgentErrors({});
                              clearChannelSearchImmediately();
                              setHoveredDropdownChannelId(null);
                              setShowChannelSearchDropdown(false);
                            }}
                            className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs transition-colors ${
                              isSelected
                                ? 'bg-slate-900 text-white font-semibold'
                                : isKeyboardHighlighted
                                ? 'bg-slate-200/80 text-slate-900 font-medium'
                                : 'text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate">{ch.name}</div>
                              <div
                                className={`text-[11px] truncate ${
                                  isSelected ? 'text-slate-300' : 'text-slate-500'
                                }`}
                              >
                                <span>
                                  {p?.name || ch.platformId} · {ch.channelType}
                                </span>
                                {matchFields.length > 0 && (
                                  <span
                                    data-testid={`header-channel-match-fields-${ch.id}`}
                                    className={`ml-1.5 ${
                                      isSelected ? 'text-emerald-300' : 'text-emerald-700 font-medium'
                                    }`}
                                  >
                                    · Khớp:{' '}
                                    {matchFields.map((f) => matchLabelMap[f] || f).join(', ')}
                                  </span>
                                )}
                              </div>
                            </div>
                            {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                          </button>
                        );
                      })
                    )}
                  </div>

                  {/* Hover Card / Tooltip hiển thị thông tin tổng kết quả AI đã tạo và ngày hoạt động gần nhất */}
                  {hoveredDropdownChannel && (() => {
                    const meta = channelHoverMetadataMap.get(hoveredDropdownChannel.id);
                    const plat = platformProfiles.find(
                      (pl) => pl.id === hoveredDropdownChannel.platformId
                    );
                    if (!meta) return null;
                    return (
                      <div
                        role="tooltip"
                        data-testid="header-channel-hover-card"
                        className="hidden lg:block w-64 bg-slate-900 text-white border border-slate-800 rounded-xl shadow-xl p-3.5 text-xs space-y-2.5 pointer-events-none shrink-0"
                      >
                        <div className="border-b border-slate-800 pb-2">
                          <div
                            data-testid="hover-card-channel-name"
                            className="font-semibold text-white truncate"
                          >
                            {hoveredDropdownChannel.name}
                          </div>
                          <div className="text-[11px] text-slate-400 flex items-center justify-between gap-1 mt-0.5">
                            <span className="truncate">
                              {plat?.name || hoveredDropdownChannel.platformId} ·{' '}
                              {hoveredDropdownChannel.channelType}
                            </span>
                            <code className="font-mono text-[10px] text-slate-300 bg-slate-800 px-1 py-0.5 rounded shrink-0">
                              {hoveredDropdownChannel.id}
                            </code>
                          </div>
                        </div>

                        <dl className="space-y-1.5 text-[11px]">
                          <div className="flex items-center justify-between gap-2">
                            <dt className="text-slate-400">Tổng kết quả AI đã tạo:</dt>
                            <dd
                              data-testid="hover-card-total-outputs"
                              className="font-mono tabular-nums font-semibold text-white"
                            >
                              {meta.totalOutputs}{' '}
                              <span className="text-emerald-400 font-normal">
                                ({meta.approvedOutputs} duyệt)
                              </span>
                            </dd>
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            <dt className="text-slate-400">Mục lịch nội dung:</dt>
                            <dd
                              data-testid="hover-card-calendar-count"
                              className="font-mono tabular-nums font-semibold text-white"
                            >
                              {meta.calendarItemsCount} mục
                            </dd>
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            <dt className="text-slate-400">Hoạt động gần nhất:</dt>
                            <dd
                              data-testid="hover-card-last-active"
                              className="font-mono tabular-nums text-slate-200 text-right"
                            >
                              {meta.lastActiveFormatted}
                            </dd>
                          </div>
                        </dl>

                        <div className="pt-1.5 border-t border-slate-800 text-[11px] text-slate-300">
                          <span className="text-slate-400">Ngách: </span>
                          <span className="line-clamp-2">{meta.nicheSummary}</span>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>

            <select
              id="top-channel-selector"
              aria-label="Bộ chọn kênh"
              value={
                filteredActiveChannels.some((c) => c.id === activeChannel?.id)
                  ? activeChannel?.id || ''
                  : filteredActiveChannels[0]?.id || ''
              }
              onChange={(e) => {
                if (!e.target.value) return;
                setSelectedChannelId(e.target.value);
                setAgentErrors({});
              }}
              className="h-8 pl-2 sm:pl-2.5 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200/80 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 max-w-[86px] min-[360px]:max-w-[120px] min-[390px]:max-w-[148px] sm:max-w-[200px] md:max-w-[155px] lg:max-w-[185px] xl:max-w-[240px] 2xl:max-w-[280px] truncate"
            >
              {activeChannelsList.length === 0 ? (
                <option value="">-- Chưa có kênh --</option>
              ) : filteredActiveChannels.length === 0 ? (
                <option value="">-- Không tìm thấy kênh phù hợp --</option>
              ) : (
                filteredActiveChannels.map((ch) => {
                  const p = platformProfiles.find((pl) => pl.id === ch.platformId);
                  return (
                    <option key={ch.id} value={ch.id}>
                      {ch.name} ({p?.name || ch.platformId})
                    </option>
                  );
                })
              )}
            </select>
          </div>

          {activeChannel && activePlatformProfile && (
            <div
              data-testid="active-platform-label"
              className="hidden 2xl:block text-xs text-slate-600 whitespace-nowrap"
            >
              <span>Nền tảng: </span>
              <strong className="text-slate-900">{activePlatformProfile.name}</strong>
              <span aria-hidden="true"> · </span>
              <span>{activeChannel.channelType}</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              const defPlat =
                platformProfiles.find((p) => p.isDefault) || platformProfiles[0];
              setQuickPlatformId(defPlat?.id || '');
              setQuickChannelName('');
              setShowQuickCreateModal(true);
            }}
            aria-label="Tạo kênh nhanh"
            title="Tạo kênh nhanh"
            className="h-8 w-8 sm:w-auto sm:px-2.5 inline-flex items-center justify-center gap-1 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-200/80 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Tạo kênh</span>
          </button>
        </div>

        {/* Khu vực chỉ báo hạn mức API Gemini, trạng thái phiên Google & tài khoản Firebase Auth */}
        <div className="flex flex-wrap items-center gap-1 sm:gap-1.5 lg:gap-2 shrink-0">
          {(() => {
            const geminiQuotaSummary = computeGeminiDailyQuotaSummary({
              statusData,
              fallbackOutputs: outputs
            });
            return (
              <button
                type="button"
                data-testid="header-gemini-quota-indicator"
                data-quota-level={geminiQuotaSummary.level}
                onClick={() =>
                  setActiveTab(activeTab === 'agent_settings' ? 'status' : 'agent_settings')
                }
                title={`${geminiQuotaSummary.labelVi} — Đã gọi ${geminiQuotaSummary.usedToday}/${geminiQuotaSummary.dailyRunLimit} lượt hôm nay (còn ${geminiQuotaSummary.remainingToday} lượt). Nhấn để mở Cài đặt Agent & quản lý hạn mức.`}
                className={`hidden sm:inline-flex h-8 items-center gap-1.5 lg:gap-2 px-2 lg:px-2.5 rounded-lg border text-xs font-semibold transition-colors ${
                  geminiQuotaSummary.level === 'critical'
                    ? 'bg-rose-50 hover:bg-rose-100 text-rose-950 border-rose-300'
                    : geminiQuotaSummary.level === 'warning'
                      ? 'bg-amber-50 hover:bg-amber-100 text-amber-950 border-amber-300'
                      : 'bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200'
                }`}
              >
                <Activity
                  className={`w-3.5 h-3.5 shrink-0 ${
                    geminiQuotaSummary.level === 'critical'
                      ? 'text-rose-600'
                      : geminiQuotaSummary.level === 'warning'
                        ? 'text-amber-600'
                        : 'text-emerald-600'
                  }`}
                />
                <span className="whitespace-nowrap font-mono tabular-nums">
                  <span className="hidden lg:inline">Gemini API: </span>
                  <strong data-testid="header-gemini-quota-fraction">
                    {geminiQuotaSummary.usedToday}/{geminiQuotaSummary.dailyRunLimit}
                  </strong>{' '}
                  <span className="hidden xl:inline font-sans font-normal text-[11px] opacity-85">
                    ({geminiQuotaSummary.remainingToday} còn lại)
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className="w-8 xl:w-12 h-1.5 bg-slate-200 rounded-full overflow-hidden shrink-0 hidden sm:inline-block"
                >
                  <span
                    data-testid="header-gemini-quota-bar"
                    style={{ width: `${geminiQuotaSummary.barWidthPct}%` }}
                    className={`block h-full transition-all duration-300 ${
                      geminiQuotaSummary.level === 'critical'
                        ? 'bg-rose-600'
                        : geminiQuotaSummary.level === 'warning'
                          ? 'bg-amber-500'
                          : 'bg-emerald-600'
                    }`}
                  />
                </span>
              </button>
            );
          })()}

          {googleSessionStatus.phase !== 'disconnected' && (
            <div
              data-testid="google-session-status-indicator"
              data-session-phase={googleSessionStatus.phase}
              className={`inline-flex h-8 items-center gap-1.5 px-2 rounded-lg border text-xs font-semibold transition-colors ${
                googleSessionStatus.phase === 'expiring_soon'
                  ? 'bg-amber-50 text-amber-950 border-amber-300'
                  : googleSessionStatus.phase === 'expired'
                    ? 'bg-rose-50 text-rose-950 border-rose-300'
                    : 'bg-emerald-50/80 text-emerald-900 border-emerald-200'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  googleSessionStatus.phase === 'expiring_soon'
                    ? 'bg-amber-500 animate-ping'
                    : googleSessionStatus.phase === 'expired'
                      ? 'bg-rose-500'
                      : 'bg-emerald-500'
                }`}
              />
              <span className="whitespace-nowrap hidden md:inline">
                {googleSessionStatus.phase === 'expiring_soon'
                  ? `Phiên Google sắp hết hạn (${googleSessionStatus.formattedRemainingVi})`
                  : googleSessionStatus.phase === 'expired'
                    ? 'Phiên Google đã hết hạn'
                    : `Phiên Google: ${googleSessionStatus.formattedRemainingVi}`}
              </span>
              <button
                type="button"
                data-testid="header-refresh-google-session-btn"
                disabled={isRefreshingGoogleSession}
                onClick={() => void handleRefreshGoogleSessionInPlace()}
                title="Làm mới phiên Google ngay mà không mất dữ liệu đang làm việc"
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold transition-colors disabled:opacity-60 ${
                  googleSessionStatus.phase === 'expiring_soon'
                    ? 'bg-amber-600 hover:bg-amber-700 text-white'
                    : googleSessionStatus.phase === 'expired'
                      ? 'bg-rose-600 hover:bg-rose-700 text-white'
                      : 'bg-white hover:bg-emerald-100 text-emerald-800 border border-emerald-200'
                }`}
              >
                <RefreshCw
                  className={`w-3 h-3 ${isRefreshingGoogleSession ? 'animate-spin' : ''}`}
                />
                <span>
                  {isRefreshingGoogleSession
                    ? 'Đang gia hạn...'
                    : googleSessionStatus.phase === 'active'
                      ? 'Gia hạn'
                      : 'Làm mới phiên'}
                </span>
              </button>
            </div>
          )}

          {!authReady ? (
            <span className="text-[11px] sm:text-xs text-slate-400 whitespace-nowrap">Đang kiểm tra...</span>
          ) : firebaseUser ? (
            <div className="flex items-center gap-1.5 sm:gap-2">
              <span className="text-xs text-slate-600 hidden xl:inline truncate max-w-[160px]">
                {firebaseUser.email}
              </span>
              <button
                type="button"
                onClick={logoutFirebase}
                className="h-8 inline-flex items-center gap-1 px-2 sm:px-3 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" />
                <span>Đăng xuất</span>
              </button>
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
                    err instanceof Error ? err.message : 'Không thể mở cửa sổ đăng nhập Google.'
                  );
                }
              }}
              className="h-8 inline-flex items-center gap-1 min-[360px]:gap-1.5 px-1.5 min-[360px]:px-2 sm:px-3 text-[11px] sm:text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <LogIn className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden lg:inline">Đăng nhập Google</span>
              <span className="lg:hidden">Đăng nhập</span>
            </button>
          )}
        </div>
      </header>

      {/* Bố cục chính: Một thanh cuộn toàn trang duy nhất + Thanh điều hướng bên trái hỗ trợ thu gọn Icon Rail từ Tablet (768px) trở lên */}
      <div className="flex-1 flex flex-col md:flex-row max-w-[1760px] w-full mx-auto items-start">
        <aside
          data-testid="app-left-sidebar"
          className={`hidden md:flex md:flex-col shrink-0 border-r border-slate-200 bg-white sticky top-12 min-h-[calc(100vh-3rem)] transition-all duration-150 ${
            isSidebarCollapsed ? 'w-14 p-1.5' : 'md:w-14 md:p-1.5 lg:w-56 lg:p-2.5'
          }`}
        >
          <div
            className={`hidden lg:flex items-center mb-1.5 pb-1.5 border-b border-slate-100 ${
              isSidebarCollapsed ? 'justify-center' : 'justify-between px-1.5'
            }`}
          >
            {!isSidebarCollapsed && (
              <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                Không gian làm việc
              </span>
            )}
            <button
              type="button"
              data-testid="toggle-sidebar-collapse-btn"
              title={
                isSidebarCollapsed
                  ? 'Mở rộng thanh điều hướng trái'
                  : 'Thu gọn thanh điều hướng trái để mở rộng không gian'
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
              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
            >
              {isSidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
          </div>

          <nav aria-label="Điều hướng chính" className="space-y-1">
            {NAV_TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  title={tab.label}
                  aria-label={tab.label}
                  onClick={() => setActiveTab(tab.id)}
                  className={`w-full flex items-center ${
                    isSidebarCollapsed
                      ? 'justify-center px-2 py-2.5'
                      : 'justify-center px-2 py-2.5 lg:justify-between lg:px-2.5 lg:py-2'
                  } text-xs font-medium rounded-lg transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                    isActive
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Icon className="w-4 h-4 shrink-0" />
                    {!isSidebarCollapsed && (
                      <span className="hidden lg:inline">{tab.label}</span>
                    )}
                  </span>
                  {!isSidebarCollapsed && tab.phase === 2 && (
                    <span
                      className={`hidden lg:inline text-[10px] ${
                        isActive ? 'text-slate-300' : 'text-slate-400'
                      }`}
                    >
                      GĐ2
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Nội dung chính cuộn theo trang tự nhiên (không có scrollbar lồng nhau) */}
        <main className="flex-1 p-3 sm:p-4 lg:p-5 pb-24 md:pb-8 space-y-4 min-w-0 w-full">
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
              channels={channels}
              activeChannel={activeChannel}
              platformProfiles={platformProfiles}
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
              runningAgents={runningAgents}
              agentErrors={agentErrors}
              onRunAgent={handleRunAgent}
              onCancelAgent={handleCancelAgent}
              onApproveOutput={handleApproveOutput}
              onSyncPlannerToCalendar={handleSyncPlannerToCalendar}
              onRebuildPipelineState={handleRebuildPipelineState}
              onLoadVersionHistory={handleLoadVersionHistory}
              onNavigateTab={setActiveTab}
            />
          )}

          {activeTab === 'calendar' && (
            <CalendarAndProductionView
              channel={activeChannel}
              platformProfile={activePlatformProfile}
              items={items}
              outputs={outputs}
              winning={winning}
              runningAgents={runningAgents}
              agentErrors={agentErrors}
              onSaveCalendarItem={handleSaveCalendarItem}
              onDeleteCalendarItem={handleDeleteCalendarItem}
              onSyncPlannerToCalendar={handleSyncPlannerToCalendar}
              onRebuildPipelineState={handleRebuildPipelineState}
              onSuggestDayIdeas={handleSuggestDayIdeas}
              onRunItemAgent={handleRunItemAgent}
              onCancelAgent={handleCancelAgent}
              onApproveOutput={handleApproveOutput}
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
              onPingGemini={async () => {
                try {
                  const headers = await getAuthHeaders();
                  const res = await fetch('/api/gemini/ping', {
                    method: 'POST',
                    headers
                  });
                  return (await safeParseJson(res)) as {
                    ok: boolean;
                    model?: string;
                    latencyMs?: number;
                    error?: string;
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

          {/* Dòng nhắc bắt buộc ở mọi trang (Mục 12) */}
          <footer className="pt-4 border-t border-slate-200 text-center">
            <p
              data-testid="policy-reminder-footer"
              className="text-xs text-slate-500"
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
              className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 px-1.5 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] grid grid-cols-5 gap-1 shadow-lg"
            >
              {mobileNav.primaryTabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id && !showMobileMoreSheet;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-testid={`mobile-nav-tab-${tab.id}`}
                    onClick={() => {
                      setActiveTab(tab.id);
                      setShowMobileMoreSheet(false);
                    }}
                    className={`flex flex-col items-center justify-center min-h-[44px] px-1 py-1 rounded-lg text-[11px] font-medium transition-colors truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      isActive
                        ? 'bg-slate-900 text-white font-semibold'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 mb-0.5 shrink-0" />
                    <span className="truncate max-w-full">{tab.label}</span>
                  </button>
                );
              })}

              <button
                type="button"
                data-testid="mobile-nav-more-btn"
                aria-expanded={showMobileMoreSheet}
                aria-label="Mở thêm các mục điều hướng"
                onClick={() => setShowMobileMoreSheet((prev) => !prev)}
                className={`flex flex-col items-center justify-center min-h-[44px] px-1 py-1 rounded-lg text-[11px] font-medium transition-colors truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  showMobileMoreSheet || mobileNav.isOverflowActive
                    ? 'bg-indigo-600 text-white font-semibold'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <MoreHorizontal className="w-4 h-4 mb-0.5 shrink-0" />
                <span className="truncate max-w-full">
                  {mobileNav.activeOverflowTab ? mobileNav.activeOverflowTab.label : 'Mở thêm'}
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
                  className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
                />
                <div className="relative bg-white rounded-t-2xl border-t border-slate-200 px-4 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl space-y-3 z-10">
                  <div className="w-10 h-1 bg-slate-300 rounded-full mx-auto" />
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                      Không gian làm việc & Cài đặt ({mobileNav.overflowTabs.length})
                    </span>
                    <button
                      type="button"
                      data-testid="close-mobile-more-sheet-btn"
                      onClick={() => setShowMobileMoreSheet(false)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[36px] text-xs font-semibold text-slate-600 hover:text-slate-900 bg-slate-100 rounded-lg"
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
                              ? 'bg-slate-900 text-white border-slate-900 font-semibold'
                              : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0" />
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
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Đã có kết quả cho đúng đầu vào này ({formatDateTimeVN(reusePromptModal.existingOutput.createdAt)})
              </h3>
              <button
                type="button"
                onClick={() => setReusePromptModal(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed min-w-0 [overflow-wrap:anywhere]">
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
                    : 'text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300'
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
                className={`w-full sm:w-auto min-h-[44px] sm:min-h-[36px] px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors ${
                  !reusePromptModal.preferReuse
                    ? 'text-white bg-slate-900 hover:bg-slate-800'
                    : 'text-slate-700 bg-white hover:bg-slate-100 border border-slate-300'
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
              await handleCreateChannel({
                name: quickChannelName.trim(),
                platformId: plat.id,
                channelType: plat.channelTypes[0] || 'Kênh tiêu chuẩn'
              });
              setShowQuickCreateModal(false);
            }}
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4 shadow-xl"
          >
            <h3 className="text-base font-semibold text-slate-900">Tạo Kênh Mới</h3>
            <div>
              <label htmlFor="quick-channel-name" className="block text-xs font-medium text-slate-700 mb-1">
                Tên kênh *
              </label>
              <input
                id="quick-channel-name"
                type="text"
                required
                placeholder="Nhập tên kênh..."
                value={quickChannelName}
                onChange={(e) => setQuickChannelName(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="quick-channel-platform" className="block text-xs font-medium text-slate-700 mb-1">
                Nền tảng
              </label>
              <select
                id="quick-channel-platform"
                value={quickPlatformId}
                onChange={(e) => setQuickPlatformId(e.target.value)}
                className="w-full min-h-[42px] sm:min-h-[38px] min-w-0 max-w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 truncate"
              >
                {platformProfiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowQuickCreateModal(false)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 rounded-lg"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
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
            className={`fixed bottom-4 right-4 z-50 max-w-md w-[calc(100vw-2rem)] rounded-xl border p-4 shadow-xl transition-all ${
              googleSessionStatus.phase === 'expired'
                ? 'bg-rose-950 text-white border-rose-700'
                : 'bg-amber-950 text-white border-amber-700'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Clock
                  className={`w-5 h-5 shrink-0 mt-0.5 ${
                    googleSessionStatus.phase === 'expired' ? 'text-rose-300' : 'text-amber-300'
                  }`}
                />
                <div className="space-y-1">
                  <h4 className="text-xs font-bold tracking-wide uppercase">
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
                className="text-slate-300 hover:text-white p-1 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="mt-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDismissedSessionWarningPhase(googleSessionStatus.phase)}
                className="px-3 py-1.5 text-xs font-medium text-slate-200 hover:text-white bg-white/10 hover:bg-white/15 rounded-lg"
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
                  className={`w-3.5 h-3.5 ${isRefreshingGoogleSession ? 'animate-spin' : ''}`}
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
          className="fixed bottom-4 right-4 z-50 max-w-md w-[calc(100vw-2rem)] rounded-xl border border-emerald-600 bg-emerald-950 text-white p-3.5 shadow-xl flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 text-xs">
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
    </div>
  );
}
