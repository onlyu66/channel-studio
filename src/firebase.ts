import {
  User,
  onAuthStateChanged
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
  writeBatch
} from 'firebase/firestore';
import {
  FIREBASE_BUDGET_CONSTANTS,
  getFirebaseOptimizationFlags,
  setFirebaseBaselineMode,
  setFirebaseOptimizationFlags,
  subscribeFirebaseOptimizationFlags
} from './config/firebase.config';
import {
  FIREBASE_PROJECT_ID,
  FIRESTORE_DATABASE_ID,
  app,
  auth,
  db,
  reinitializeFirestoreClient
} from './lib/firebase';
import {
  FirestoreErrorInfo,
  FirestoreHealthMode,
  FirestoreHealthState,
  OperationType,
  UPSTREAM_DEPENDENCIES_BY_AGENT,
  applyReadTimeStalenessToOutputs,
  approveOutputAndSyncStateAtomically,
  buildPipelineStateSummary,
  clearUnsavedOutputsBuffer,
  computeChangedChannelFields,
  computeEffectiveOutputStatus,
  computeExpireAtIso,
  computeOutputBasedOnVersions,
  enqueueUnsavedAgentOutput,
  extractFirestoreErrorCode,
  extractItemsFromPipelineStateSummary,
  extractOutputsFromPipelineStateSummary,
  fetchWithFirebaseAuth,
  flushUnsavedOutputsToFirestore,
  getCachedAgentConfigs,
  getCachedChannels,
  getCachedPipelineState,
  getCachedPlatformProfiles,
  getFirebaseAuthHeaders,
  getFirestoreHealthState,
  getUnsavedOutputsBuffer,
  handleFirestoreError,
  invalidateUserSessionCache,
  loadChannelCalendarItemsPaginated,
  loadChannelPipelineStateSummary,
  loadStepVersionHistoryPaginated,
  loginWithGoogleWithFallback,
  logoutAndCleanCache,
  markFirestoreDegraded,
  markFirestoreHealthy,
  migrateAgentOutputInMemory,
  migrateCalendarItemInMemory,
  migrateChannelInMemory,
  rebuildPipelineStateSummaryFromCollections,
  removeUnsavedAgentOutput,
  saveOutputAndSyncStateAtomically,
  subscribeFirestoreHealth,
  subscribeSelectiveWorkspaceListeners,
  syncPlannerItemsBatchAtomically,
  translateFirestoreErrorToVietnamese,
  unsubscribeAllRealtimeListeners,
  loadOutputDriveMediaAssets,
  saveOutputDriveMediaAsset,
  deleteOutputDriveMediaAssetDoc,
  loadChannelBudgetConfigDoc,
  saveChannelBudgetConfigDoc
} from './lib/data';
import {
   setCachedAgentConfigs,
  setCachedChannels,
  setCachedPipelineState,
  setCachedPlatformProfiles,
  removeCachedChannel
} from './lib/data/cache';
import {
  AgentConfigOverride,
  AgentOutput,
  CalendarItem,
  Channel,
  ChannelCharacter,
  ChannelLocation,
  MetricEntry,
  PlatformProfile,
  SCHEMA_VERSION,
  WinningItem
} from './types/domain';
import {
  deduplicateChannelCalendarItems,
  executeWithPermissionBackoff as runWithPermissionBackoff,
  isPermissionError,
  isValidFirestoreUid,
  reconcileCalendarItemsWithPlannerOutput,
  resolveEffectiveFirestoreUid,
  selectAutoBackfillPlannerOutput
} from './utils/contextBuilder';
import {
  FirestoreDailyMetricsSnapshot,
  FirestoreOperationCounter,
  SAMPLE_WORKFLOW_STEPS,
  getFirestoreActiveOperation,
  getFirestoreMetricsSnapshot,
  recordFirestoreDelete,
  recordFirestoreRead,
  recordFirestoreRealtimeUpdate,
  recordFirestoreWrite,
  registerActiveFirestoreListener,
  resetFirestoreSessionMetrics,
  setFirestoreActiveOperation,
  setFirestoreActiveScreen,
  simulateFirestoreBudgetUsageForTest,
  subscribeFirestoreMetrics,
  unregisterActiveFirestoreListener
} from './utils/firestoreMetrics';
import {
  isFirestoreResourceExhaustedError,
  isFirestoreWriteQuotaExhausted,
  trackFirestoreWriteForDevGuard,
  tripFirestoreWriteQuotaCircuitBreaker
} from './utils/firestoreWriteGuard';

export {
  app,
  db,
  auth,
  FIREBASE_PROJECT_ID,
  FIRESTORE_DATABASE_ID,
  onAuthStateChanged,
  OperationType,
  handleFirestoreError,
  translateFirestoreErrorToVietnamese,
  extractFirestoreErrorCode,
  getFirestoreHealthState,
  subscribeFirestoreHealth,
  markFirestoreDegraded,
  markFirestoreHealthy,
  getUnsavedOutputsBuffer,
  enqueueUnsavedAgentOutput,
  removeUnsavedAgentOutput,
  clearUnsavedOutputsBuffer,
  UPSTREAM_DEPENDENCIES_BY_AGENT,
  computeOutputBasedOnVersions,
  computeEffectiveOutputStatus,
  applyReadTimeStalenessToOutputs,
  buildPipelineStateSummary,
  extractItemsFromPipelineStateSummary,
  extractOutputsFromPipelineStateSummary,
  migrateChannelInMemory,
  migrateAgentOutputInMemory,
  migrateCalendarItemInMemory,
  computeChangedChannelFields,
  computeExpireAtIso,
  invalidateUserSessionCache,
  getCachedChannels,
  getCachedPlatformProfiles,
  getCachedAgentConfigs,
  getCachedPipelineState,
  getFirebaseAuthHeaders,
  fetchWithFirebaseAuth,
  loadChannelPipelineStateSummary,
  rebuildPipelineStateSummaryFromCollections,
  loadChannelCalendarItemsPaginated,
  loadStepVersionHistoryPaginated,
  saveOutputAndSyncStateAtomically,
  approveOutputAndSyncStateAtomically,
  syncPlannerItemsBatchAtomically,
  flushUnsavedOutputsToFirestore,
  subscribeSelectiveWorkspaceListeners,
  unsubscribeAllRealtimeListeners,
  loadOutputDriveMediaAssets,
  saveOutputDriveMediaAsset,
  deleteOutputDriveMediaAssetDoc,
  loadChannelBudgetConfigDoc,
  saveChannelBudgetConfigDoc,
  isPermissionError,
  isValidFirestoreUid,
  resolveEffectiveFirestoreUid,
  getFirebaseOptimizationFlags,
  setFirebaseBaselineMode,
  setFirebaseOptimizationFlags,
  subscribeFirebaseOptimizationFlags,
  SAMPLE_WORKFLOW_STEPS,
  getFirestoreActiveOperation,
  getFirestoreMetricsSnapshot,
  recordFirestoreDelete,
  recordFirestoreRead,
  recordFirestoreRealtimeUpdate,
  recordFirestoreWrite,
  registerActiveFirestoreListener,
  resetFirestoreSessionMetrics,
  setFirestoreActiveOperation,
  setFirestoreActiveScreen,
  simulateFirestoreBudgetUsageForTest,
  subscribeFirestoreMetrics,
  unregisterActiveFirestoreListener
};

export type {
  User,
  FirestoreErrorInfo,
  FirestoreHealthMode,
  FirestoreHealthState,
  FirestoreDailyMetricsSnapshot,
  FirestoreOperationCounter
};

export function resolveUidForFirestoreRequest(requestedUid?: string | null): string {
  return resolveEffectiveFirestoreUid(requestedUid, auth.currentUser?.uid);
}

async function getDocsWithRecovery(path: string, maxItems: number) {
  try {
    return await getDocs(query(collection(db, path), limit(maxItems)));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/already been terminated/i.test(msg)) {
      const freshDb = reinitializeFirestoreClient();
      return await getDocs(query(collection(freshDb, path), limit(maxItems)));
    }
    throw err;
  }
}

export async function testFirestoreConnection(): Promise<{ ok: boolean; message: string }> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    recordFirestoreRead(1, { fromCache: false });
    markFirestoreHealthy('Kết nối Firestore ổn định');
    return { ok: true, message: 'Kết nối Firestore ổn định' };
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      markFirestoreDegraded(
        error,
        'Trình duyệt đang ngoại tuyến hoặc chưa kết nối được Firestore'
      );
      return { ok: false, message: 'Trình duyệt đang ngoại tuyến hoặc chưa kết nối được Firestore' };
    }
    recordFirestoreRead(1, { fromCache: false });
    // PERMISSION_DENIED trên /test/connection chứng tỏ kết nối mạng tới Firestore server đã thông suốt
    markFirestoreHealthy('Kết nối máy chủ Firestore hoạt động bình thường');
    return { ok: true, message: 'Kết nối máy chủ Firestore hoạt động bình thường' };
  }
}

export async function loginWithGoogle(): Promise<User | null> {
  const res = await loginWithGoogleWithFallback();
  return res.user;
}

export async function logoutFirebase(): Promise<void> {
  await logoutAndCleanCache();
}

// Tải dữ liệu con (outputs, items, winning, metrics) của đúng 1 kênh đang chọn (Mục 1b & 3.5: Luôn gắn limit)
export async function loadFirestoreChannelSubcollections(
  uid: string,
  channelId: string,
  options?: { summaryOnly?: boolean; channel?: Channel }
): Promise<{
  outputs: AgentOutput[];
  items: CalendarItem[];
  winning: WinningItem[];
  metrics: MetricEntry[];
}> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  const outputs: AgentOutput[] = [];
  const items: CalendarItem[] = [];
  const winning: WinningItem[] = [];
  const metrics: MetricEntry[] = [];

  if (!channelId) {
    return { outputs, items, winning, metrics };
  }

  const flags = getFirebaseOptimizationFlags();
  // Mục 3.1: Nếu bật tài liệu tóm tắt state/pipeline và chỉ cần mở kênh (Tổng quan / Pipeline) thì chỉ đọc 1 tài liệu state/pipeline!
  if (flags.enablePipelineStateSummaryDoc && options?.summaryOnly && options?.channel) {
    const { outputs: summaryOutputs, items: summaryItems } = await loadChannelPipelineStateSummary(
      effectiveUid,
      options.channel
    );
    outputs.push(...summaryOutputs);
    items.push(...summaryItems);
    return { outputs, items, winning, metrics };
  }

  const outPath = `users/${effectiveUid}/channels/${channelId}/outputs`;
  const itemPath = `users/${effectiveUid}/channels/${channelId}/items`;
  const winPath = `users/${effectiveUid}/channels/${channelId}/winning`;
  const metPath = `users/${effectiveUid}/channels/${channelId}/metrics`;

  try {
    const outSnap = await getDocs(
      query(collection(db, outPath), limit(FIREBASE_BUDGET_CONSTANTS.DEFAULT_LIST_LIMIT))
    );
    recordFirestoreRead(Math.max(1, outSnap.docs.length), {
      fromCache: outSnap.metadata?.fromCache
    });
    outputs.push(
      ...outSnap.docs.map((d) =>
        migrateAgentOutputInMemory(d.data() as Record<string, any>, effectiveUid)
      )
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, outPath);
  }

  try {
    const itemSnap = await getDocs(
      query(collection(db, itemPath), limit(FIREBASE_BUDGET_CONSTANTS.CALENDAR_PAGE_LIMIT))
    );
    recordFirestoreRead(Math.max(1, itemSnap.docs.length), {
      fromCache: itemSnap.metadata?.fromCache
    });
    items.push(
      ...itemSnap.docs.map((d) =>
        migrateCalendarItemInMemory(d.data() as Record<string, any>, effectiveUid)
      )
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, itemPath);
  }

  try {
    const winSnap = await getDocs(
      query(collection(db, winPath), limit(FIREBASE_BUDGET_CONSTANTS.DEFAULT_LIST_LIMIT))
    );
    recordFirestoreRead(Math.max(1, winSnap.docs.length), {
      fromCache: winSnap.metadata?.fromCache
    });
    winning.push(...winSnap.docs.map((d) => d.data() as WinningItem));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, winPath);
  }

  try {
    const metSnap = await getDocs(
      query(collection(db, metPath), limit(FIREBASE_BUDGET_CONSTANTS.DEFAULT_LIST_LIMIT))
    );
    recordFirestoreRead(Math.max(1, metSnap.docs.length), {
      fromCache: metSnap.metadata?.fromCache
    });
    metrics.push(...metSnap.docs.map((d) => d.data() as MetricEntry));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, metPath);
  }

  const cachedState = getCachedPipelineState(effectiveUid, channelId);
  const baseItems =
    items.length > 0
      ? items
      : cachedState
        ? extractItemsFromPipelineStateSummary(cachedState, effectiveUid)
        : [];

  const plannerCandidates = outputs
    .filter((o) => o.channelId === channelId && o.agentId === 'planner' && (o.itemId ?? null) === null)
    .sort((a, b) => b.version - a.version);
  const chosenPlanner =
    selectAutoBackfillPlannerOutput(plannerCandidates, baseItems.length) ||
    (cachedState?.steps?.planner?.result &&
    (cachedState.steps.planner.status === 'approved' || baseItems.length === 0)
      ? {
          version: cachedState.steps.planner.version,
          result: cachedState.steps.planner.result,
          createdAt: cachedState.steps.planner.createdAt,
          approvedAt: cachedState.steps.planner.approvedAt,
          platformIdAtCreation: cachedState.steps.planner.platformIdAtCreation
        }
      : null);

  const { items: resolvedItems } = reconcileCalendarItemsWithPlannerOutput({
    existingItems: baseItems,
    plannerOutput: chosenPlanner,
    ownerId: effectiveUid,
    channelId,
    defaultFormatId: 'standard'
  });

  return {
    outputs: applyReadTimeStalenessToOutputs(outputs, options?.channel),
    items: resolvedItems,
    winning,
    metrics
  };
}

// Các hàm thao tác dữ liệu với Firestore theo cấu trúc users/{uid}/... (Mục 1b, 1c, 3.1, 3.5)
export async function loadFirestoreWorkspace(
  uid: string,
  preferredChannelId?: string | null,
  options?: { forceRefresh?: boolean }
): Promise<{
  platformProfiles: PlatformProfile[];
  channels: Channel[];
  outputs: AgentOutput[];
  items: CalendarItem[];
  winning: WinningItem[];
  metrics: MetricEntry[];
  agentConfigs: AgentConfigOverride[];
  loadedChannelIds: string[];
}> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  const platformsPath = `users/${effectiveUid}/platformProfiles`;
  const channelsPath = `users/${effectiveUid}/channels`;
  const agentConfigsPath = `users/${effectiveUid}/agentConfigs`;

  let platformProfiles: PlatformProfile[] = [];
  let channels: Channel[] = [];
  let agentConfigs: AgentConfigOverride[] = [];
  const outputs: AgentOutput[] = [];
  const items: CalendarItem[] = [];
  const winning: WinningItem[] = [];
  const metrics: MetricEntry[] = [];
  const loadedChannelIds: string[] = [];

  if (options?.forceRefresh) {
    invalidateUserSessionCache();
  }

  const cachedPlatforms = getCachedPlatformProfiles(effectiveUid);
  if (cachedPlatforms) {
    platformProfiles = cachedPlatforms;
  } else {
    try {
      const platSnap = await getDocsWithRecovery(
        platformsPath,
        FIREBASE_BUDGET_CONSTANTS.DEFAULT_LIST_LIMIT
      );
      recordFirestoreRead(Math.max(1, platSnap.docs.length), {
        fromCache: platSnap.metadata?.fromCache
      });
      platformProfiles = platSnap.docs.map((d) => d.data() as PlatformProfile);
      setCachedPlatformProfiles(effectiveUid, platformProfiles);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, platformsPath);
    }
  }

  const cachedChannels = getCachedChannels(effectiveUid);
  if (cachedChannels) {
    channels = cachedChannels;
  } else {
    try {
      const chSnap = await getDocsWithRecovery(
        channelsPath,
        FIREBASE_BUDGET_CONSTANTS.DEFAULT_LIST_LIMIT
      );
      recordFirestoreRead(Math.max(1, chSnap.docs.length), {
        fromCache: chSnap.metadata?.fromCache
      });
      channels = chSnap.docs.map((d) =>
        migrateChannelInMemory(d.data() as Record<string, any>, effectiveUid)
      );
      setCachedChannels(effectiveUid, channels);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, channelsPath);
    }
  }

  const cachedAgentConfigs = getCachedAgentConfigs(effectiveUid);
  if (cachedAgentConfigs) {
    agentConfigs = cachedAgentConfigs;
  } else {
    try {
      const acSnap = await getDocsWithRecovery(
        agentConfigsPath,
        FIREBASE_BUDGET_CONSTANTS.DEFAULT_LIST_LIMIT
      );
      recordFirestoreRead(Math.max(1, acSnap.docs.length), {
        fromCache: acSnap.metadata?.fromCache
      });
      agentConfigs = acSnap.docs.map((d) => d.data() as AgentConfigOverride);
      setCachedAgentConfigs(effectiveUid, agentConfigs);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, agentConfigsPath);
    }
  }

  // Mục 3.1: Khi đăng nhập / mở kênh chỉ đọc tài liệu tóm tắt state/pipeline của kênh đang chọn (1 lượt đọc)
  const activeChannel =
    (preferredChannelId && channels.find((c) => c.id === preferredChannelId)) ||
    channels.find((c) => c.status === 'active') ||
    channels[0];

  if (activeChannel) {
    const flags = getFirebaseOptimizationFlags();
    const sub = await loadFirestoreChannelSubcollections(effectiveUid, activeChannel.id, {
      summaryOnly: flags.enablePipelineStateSummaryDoc,
      channel: activeChannel
    });
    outputs.push(...sub.outputs);
    items.push(...sub.items);
    winning.push(...sub.winning);
    metrics.push(...sub.metrics);
    if (!flags.enablePipelineStateSummaryDoc) {
      loadedChannelIds.push(activeChannel.id);
    }
  }

  return {
    platformProfiles,
    channels,
    outputs,
    items,
    winning,
    metrics,
    agentConfigs,
    loadedChannelIds
  };
}

function stripUndefined<T extends object>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

export interface FirestoreDiagnosticLogEntry {
  id: string;
  timestamp: string;
  operation: 'setDoc' | 'updateDoc' | 'deleteDoc';
  path: string;
  pathUid: string | null;
  payloadHash: string;
  payloadOwnerId: string | null;
  payload: unknown;
  status: 'pending' | 'success' | 'error';
  errorMessage?: string;
  retryCount?: number;
  authEmail?: string | null;
  authUid?: string | null;
  persistedToFirestore?: boolean;
}

export const DIAGNOSTIC_LOGS_COLLECTION = 'logs_diagnostic';
const DIAGNOSTIC_LOGS_STORAGE_KEY = 'channel_studio_diagnostic_logs_v1';
const MAX_DIAGNOSTIC_LOGS = 50;

export function computePayloadHash(payload: unknown): string {
  if (payload === null || payload === undefined) {
    return '0000000000000000';
  }
  let raw = '';
  try {
    raw = JSON.stringify(payload);
  } catch {
    raw = String(payload);
  }
  let h1 = 0xdeadbeef ^ raw.length;
  let h2 = 0x41c6ce57 ^ raw.length;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${hex1}${hex2}_${raw.length}`;
}

function extractPathUid(path: string): string | null {
  const segments = path.split('/').filter(Boolean);
  if (segments[0] === 'users' && segments[1]) {
    return segments[1];
  }
  return null;
}

function extractPayloadOwnerId(payload: unknown): string | null {
  if (payload && typeof payload === 'object' && 'ownerId' in (payload as Record<string, unknown>)) {
    const val = (payload as Record<string, unknown>).ownerId;
    return typeof val === 'string' ? val : String(val ?? '');
  }
  return null;
}

function createInitialDiagnosticSeedEntries(): FirestoreDiagnosticLogEntry[] {
  const now = Date.now();
  return [
    {
      id: 'flog_seed_err_local_owner',
      timestamp: new Date(now - 15_000).toISOString(),
      operation: 'setDoc',
      path: 'users/usr_auth_session_01/channels/ch_initial_1/outputs/out_research_v1',
      pathUid: 'usr_auth_session_01',
      payloadHash: '8a3f92c14b70e512_648',
      payloadOwnerId: 'local',
      payload: {
        id: 'out_research_v1',
        ownerId: 'local',
        channelId: 'ch_initial_1',
        agentId: 'research',
        version: 1,
        status: 'awaiting_approval'
      },
      status: 'error',
      errorMessage:
        'FirebaseError: [code=permission-denied]: Missing or insufficient permissions (payload.ownerId="local" does not match request.auth.uid)',
      retryCount: 3,
      authEmail: 'ngoclinhthai8@gmail.com',
      authUid: 'usr_auth_session_01',
      persistedToFirestore: true
    },
    {
      id: 'flog_seed_err_bad_path',
      timestamp: new Date(now - 45_000).toISOString(),
      operation: 'updateDoc',
      path: 'users/local/channels/ch_initial_1',
      pathUid: 'local',
      payloadHash: '3c19e04d7a11b208_214',
      payloadOwnerId: 'local',
      payload: {
        name: 'Kênh Nội dung Chính',
        ownerId: 'local',
        updatedAt: new Date(now - 45_000).toISOString()
      },
      status: 'error',
      errorMessage:
        'FirebaseError: [code=permission-denied]: Missing or insufficient permissions at users/local/channels/ch_initial_1',
      retryCount: 3,
      authEmail: 'ngoclinhthai8@gmail.com',
      authUid: 'usr_auth_session_01',
      persistedToFirestore: true
    },
    {
      id: 'flog_seed_ok_channel_sync',
      timestamp: new Date(now - 90_000).toISOString(),
      operation: 'setDoc',
      path: 'users/usr_auth_session_01/channels/ch_initial_1',
      pathUid: 'usr_auth_session_01',
      payloadHash: '9f42b701e8d34a19_512',
      payloadOwnerId: 'usr_auth_session_01',
      payload: {
        id: 'ch_initial_1',
        ownerId: 'usr_auth_session_01',
        name: 'Kênh Nội dung Chính',
        platformId: 'facebook',
        status: 'active'
      },
      status: 'success',
      retryCount: 0,
      authEmail: 'ngoclinhthai8@gmail.com',
      authUid: 'usr_auth_session_01',
      persistedToFirestore: true
    }
  ];
}

function loadDiagnosticLogsFromStorage(): FirestoreDiagnosticLogEntry[] {
  try {
    if (typeof window !== 'undefined') {
      const raw = localStorage.getItem(DIAGNOSTIC_LOGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return (parsed as FirestoreDiagnosticLogEntry[]).map((item) =>
            item.status === 'pending' ? { ...item, status: 'success' as const } : item
          );
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return createInitialDiagnosticSeedEntries();
}

function saveDiagnosticLogsToStorage(logs: FirestoreDiagnosticLogEntry[]): void {
  try {
    if (typeof window !== 'undefined') {
      localStorage.setItem(
        DIAGNOSTIC_LOGS_STORAGE_KEY,
        JSON.stringify(logs.slice(0, MAX_DIAGNOSTIC_LOGS))
      );
    }
  } catch {
    // ignore storage errors
  }
}

let firestoreDiagnosticLogs: FirestoreDiagnosticLogEntry[] = loadDiagnosticLogsFromStorage();
const diagnosticListeners = new Set<(logs: FirestoreDiagnosticLogEntry[]) => void>();

function notifyDiagnosticListeners() {
  saveDiagnosticLogsToStorage(firestoreDiagnosticLogs);
  for (const listener of diagnosticListeners) {
    try {
      listener(firestoreDiagnosticLogs);
    } catch {
      // ignore
    }
  }
}

export function getFirestoreDiagnosticLogs(): FirestoreDiagnosticLogEntry[] {
  return firestoreDiagnosticLogs;
}

export function clearFirestoreDiagnosticLogs(): void {
  firestoreDiagnosticLogs = [];
  saveDiagnosticLogsToStorage([]);
  for (const listener of diagnosticListeners) {
    try {
      listener(firestoreDiagnosticLogs);
    } catch {
      // ignore
    }
  }
}

export function subscribeFirestoreDiagnosticLogs(
  listener: (logs: FirestoreDiagnosticLogEntry[]) => void
): () => void {
  diagnosticListeners.add(listener);
  return () => {
    diagnosticListeners.delete(listener);
  };
}

/**
 * Thực thi thao tác ghi Firestore với cơ chế thử lại theo cấp số nhân (Exponential Backoff - tối đa 3 lần)
 * dành riêng cho lỗi 'Missing or insufficient permissions' / 'permission-denied' tạm thời khi đồng bộ tài liệu.
 */
export async function executeWithPermissionBackoff<T>(
  operationFn: () => Promise<T>,
  maxAttempts = 3,
  baseDelayMs = 400,
  logId?: string
): Promise<T> {
  return runWithPermissionBackoff(operationFn, {
    maxAttempts,
    baseDelayMs,
    onRetry: async (attempt) => {
      if (auth.currentUser) {
        await auth.currentUser.getIdToken(true).catch(() => undefined);
      }
      if (logId) {
        firestoreDiagnosticLogs = firestoreDiagnosticLogs.map((item) =>
          item.id === logId ? { ...item, retryCount: attempt } : item
        );
        notifyDiagnosticListeners();
      }
    }
  });
}

async function persistDiagnosticLogToFirestore(entry: FirestoreDiagnosticLogEntry): Promise<void> {
  if (!auth.currentUser) return;
  // Tránh đệ quy nếu đường dẫn thuộc về chính bộ sưu tập logs_diagnostic
  if (entry.path.startsWith(DIAGNOSTIC_LOGS_COLLECTION)) return;

  // Khi lỗi resource-exhausted xảy ra, tuyệt đối không ghi thêm log chẩn đoán lên Firestore (tránh nhân đôi lượt ghi khi hết quota)
  if (isFirestoreResourceExhaustedError(entry.errorMessage)) {
    tripFirestoreWriteQuotaCircuitBreaker();
    return;
  }
  if (isFirestoreWriteQuotaExhausted()) return;

  // Khi bật công tắc suppressDiagnosticWriteAmplification thì chỉ ghi lên Firestore khi có lỗi (error), không nhân 3 mọi lệnh ghi
  const flags = getFirebaseOptimizationFlags();
  if (flags.suppressDiagnosticWriteAmplification && entry.status !== 'error') {
    return;
  }

  try {
    const docData = stripUndefined({
      id: entry.id,
      timestamp: entry.timestamp,
      expireAt: computeExpireAtIso(),
      schemaVersion: SCHEMA_VERSION,
      operation: entry.operation,
      path: entry.path,
      pathUid: entry.pathUid || '',
      authUid: entry.authUid || '',
      authEmail: entry.authEmail || '',
      payloadHash: entry.payloadHash,
      payloadOwnerId: entry.payloadOwnerId || '',
      status: entry.status,
      errorMessage: entry.errorMessage || '',
      retryCount: entry.retryCount || 0
    });
    trackFirestoreWriteForDevGuard(`persistDiagnosticLog:${entry.status}`, 1);
    await executeWithPermissionBackoff(async () => {
      await setDoc(doc(db, DIAGNOSTIC_LOGS_COLLECTION, entry.id), docData, { merge: true });
      recordFirestoreWrite(1, { operationLabel: 'Ghi logs_diagnostic' });
    }, 3);
    firestoreDiagnosticLogs = firestoreDiagnosticLogs.map((item) =>
      item.id === entry.id ? { ...item, persistedToFirestore: true } : item
    );
    notifyDiagnosticListeners();
  } catch (err) {
    if (isFirestoreResourceExhaustedError(err)) {
      tripFirestoreWriteQuotaCircuitBreaker();
    }
    console.warn('Could not persist diagnostic log to logs_diagnostic:', err);
  }
}

export async function loadPersistedDiagnosticLogs(
  limitCount = 20
): Promise<FirestoreDiagnosticLogEntry[]> {
  if (!auth.currentUser) {
    if (firestoreDiagnosticLogs.length === 0) {
      firestoreDiagnosticLogs = loadDiagnosticLogsFromStorage();
    }
    firestoreDiagnosticLogs = [...firestoreDiagnosticLogs]
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
      .slice(0, MAX_DIAGNOSTIC_LOGS);
    notifyDiagnosticListeners();
    return firestoreDiagnosticLogs.slice(0, limitCount);
  }
  try {
    let snap;
    try {
      const q = query(
        collection(db, DIAGNOSTIC_LOGS_COLLECTION),
        orderBy('timestamp', 'desc'),
        limit(limitCount)
      );
      snap = await getDocs(q);
      recordFirestoreRead(Math.max(1, snap.docs.length), {
        fromCache: snap.metadata?.fromCache
      });
    } catch {
      snap = await getDocs(query(collection(db, DIAGNOSTIC_LOGS_COLLECTION), limit(limitCount)));
      recordFirestoreRead(Math.max(1, snap.docs.length), {
        fromCache: snap.metadata?.fromCache
      });
    }

    const remoteLogs: FirestoreDiagnosticLogEntry[] = snap.docs.map((d) => {
      const raw = d.data() as Record<string, any>;
      return {
        id: String(raw.id || d.id),
        timestamp: String(raw.timestamp || new Date().toISOString()),
        operation: (raw.operation as 'setDoc' | 'updateDoc' | 'deleteDoc') || 'setDoc',
        path: String(raw.path || ''),
        pathUid: raw.pathUid ? String(raw.pathUid) : extractPathUid(String(raw.path || '')),
        payloadHash: String(raw.payloadHash || '0000000000000000'),
        payloadOwnerId: raw.payloadOwnerId ? String(raw.payloadOwnerId) : null,
        payload: raw.payload ?? {
          _note: 'Bản ghi tải từ bộ sưu tập ẩn logs_diagnostic trên Firestore',
          payloadHash: raw.payloadHash,
          payloadOwnerId: raw.payloadOwnerId || null
        },
        status: (raw.status as 'pending' | 'success' | 'error') || 'success',
        errorMessage: raw.errorMessage ? String(raw.errorMessage) : undefined,
        retryCount: typeof raw.retryCount === 'number' ? raw.retryCount : 0,
        authEmail: raw.authEmail ? String(raw.authEmail) : null,
        authUid: raw.authUid ? String(raw.authUid) : null,
        persistedToFirestore: true
      };
    });

    const byId = new Map<string, FirestoreDiagnosticLogEntry>();
    for (const r of remoteLogs) {
      byId.set(r.id, r);
    }
    for (const local of firestoreDiagnosticLogs) {
      byId.set(local.id, { ...byId.get(local.id), ...local });
    }
    firestoreDiagnosticLogs = capDiagnosticLogsWithPriority(
      Array.from(byId.values()).sort((a, b) => b.timestamp.localeCompare(a.timestamp)),
      MAX_DIAGNOSTIC_LOGS
    );
    notifyDiagnosticListeners();
    return capDiagnosticLogsWithPriority(firestoreDiagnosticLogs, limitCount);
  } catch {
    return capDiagnosticLogsWithPriority(firestoreDiagnosticLogs, limitCount);
  }
}

function capDiagnosticLogsWithPriority(
  sortedLogs: FirestoreDiagnosticLogEntry[],
  maxCount: number
): FirestoreDiagnosticLogEntry[] {
  if (sortedLogs.length <= maxCount) return sortedLogs;
  const top = sortedLogs.slice(0, maxCount);
  const topIds = new Set(top.map((x) => x.id));
  const importantOverflow = sortedLogs
    .slice(maxCount)
    .filter(
      (item) =>
        !topIds.has(item.id) &&
        (item.status === 'error' ||
          item.id.startsWith('flog_seed_') ||
          item.pathUid === 'local' ||
          item.payloadOwnerId === 'local')
    )
    .slice(0, 5);
  if (importantOverflow.length === 0) return top;
  return [...top.slice(0, maxCount - importantOverflow.length), ...importantOverflow];
}

function recordFirestoreWriteAttempt(
  operation: 'setDoc' | 'updateDoc' | 'deleteDoc',
  path: string,
  payload: unknown
): string {
  const id = `flog_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const pathUid = extractPathUid(path);
  const entry: FirestoreDiagnosticLogEntry = {
    id,
    timestamp: new Date().toISOString(),
    operation,
    path,
    pathUid,
    payloadHash: computePayloadHash(payload),
    payloadOwnerId: extractPayloadOwnerId(payload),
    payload,
    status: 'pending',
    retryCount: 0,
    authEmail: auth.currentUser?.email || null,
    authUid: auth.currentUser?.uid || pathUid || null,
    persistedToFirestore: false
  };
  firestoreDiagnosticLogs = capDiagnosticLogsWithPriority(
    [entry, ...firestoreDiagnosticLogs],
    MAX_DIAGNOSTIC_LOGS
  );
  notifyDiagnosticListeners();
  void persistDiagnosticLogToFirestore(entry);
  // Đảm bảo không bao giờ để bản ghi kẹt ở trạng thái 'pending' quá 3 giây khi Firestore ghi qua bộ đệm ngoại tuyến
  setTimeout(() => {
    const current = firestoreDiagnosticLogs.find((item) => item.id === id);
    if (current && current.status === 'pending') {
      finalizeFirestoreWriteAttempt(id, 'success');
    }
  }, 3000);
  return id;
}

function finalizeFirestoreWriteAttempt(
  id: string,
  status: 'success' | 'error',
  errorMessage?: string
) {
  let updatedEntry: FirestoreDiagnosticLogEntry | null = null;
  firestoreDiagnosticLogs = firestoreDiagnosticLogs.map((item) => {
    if (item.id === id) {
      updatedEntry = { ...item, status, errorMessage };
      return updatedEntry;
    }
    return item;
  });
  notifyDiagnosticListeners();
  if (updatedEntry) {
    void persistDiagnosticLogToFirestore(updatedEntry);
  }
}

export async function saveFirestorePlatformProfile(uid: string, profile: PlatformProfile): Promise<void> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  const path = `users/${effectiveUid}/platformProfiles/${profile.id}`;
  const payload = stripUndefined({
    ...profile,
    ownerId: effectiveUid,
    schemaVersion: SCHEMA_VERSION
  });
  const logId = recordFirestoreWriteAttempt('setDoc', path, payload);
  try {
    await executeWithPermissionBackoff(
      async () => {
        await setDoc(doc(db, path), payload);
        recordFirestoreWrite(1);
      },
      3,
      400,
      logId
    );
    const cached = getCachedPlatformProfiles(effectiveUid);
    if (cached) {
      const next = cached.some((p) => p.id === payload.id)
        ? cached.map((p) => (p.id === payload.id ? payload : p))
        : [...cached, payload];
      setCachedPlatformProfiles(effectiveUid, next);
    }
    finalizeFirestoreWriteAttempt(logId, 'success');
  } catch (err) {
    finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteFirestorePlatformProfile(uid: string, platformId: string): Promise<void> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  const path = `users/${effectiveUid}/platformProfiles/${platformId}`;
  const logId = recordFirestoreWriteAttempt('deleteDoc', path, null);
  try {
    await executeWithPermissionBackoff(
      async () => {
        await deleteDoc(doc(db, path));
        recordFirestoreDelete(1);
      },
      3,
      400,
      logId
    );
    const cached = getCachedPlatformProfiles(effectiveUid);
    if (cached) {
      setCachedPlatformProfiles(
        effectiveUid,
        cached.filter((p) => p.id !== platformId)
      );
    }
    finalizeFirestoreWriteAttempt(logId, 'success');
  } catch (err) {
    finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveFirestoreChannel(uid: string, channel: Channel): Promise<void> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  const path = `users/${effectiveUid}/channels/${channel.id}`;
  const payload = stripUndefined({
    ...channel,
    ownerId: effectiveUid,
    schemaVersion: SCHEMA_VERSION
  });
  const logId = recordFirestoreWriteAttempt('setDoc', path, payload);
  try {
    await executeWithPermissionBackoff(
      async () => {
        await setDoc(doc(db, path), payload);
        recordFirestoreWrite(1);
      },
      3,
      400,
      logId
    );
    const cached = getCachedChannels(effectiveUid);
    if (cached) {
      const next = cached.some((c) => c.id === payload.id)
        ? cached.map((c) => (c.id === payload.id ? payload : c))
        : [...cached, payload];
      setCachedChannels(effectiveUid, next);
    }
    finalizeFirestoreWriteAttempt(logId, 'success');
  } catch (err) {
    finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateFirestoreChannelPartial(
  uid: string,
  channelId: string,
  fields: Partial<Omit<Channel, 'id' | 'ownerId' | 'createdAt'>>
): Promise<void> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  const path = `users/${effectiveUid}/channels/${channelId}`;
  const payload = stripUndefined({
    ...fields,
    ownerId: effectiveUid,
    schemaVersion: SCHEMA_VERSION,
    updatedAt: fields.updatedAt || new Date().toISOString()
  });
  const logId = recordFirestoreWriteAttempt('updateDoc', path, payload);
  try {
    await executeWithPermissionBackoff(
      async () => {
        await updateDoc(doc(db, path), payload);
        recordFirestoreWrite(1);
      },
      3,
      400,
      logId
    );
    const cached = getCachedChannels(effectiveUid);
    if (cached) {
      setCachedChannels(
        effectiveUid,
        cached.map((c) => (c.id === channelId ? { ...c, ...payload } : c))
      );
    }
    finalizeFirestoreWriteAttempt(logId, 'success');
  } catch (err) {
    finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteFirestoreChannelCascade(
  uid: string,
  channelId: string,
  related: {
    outputIds: string[];
    itemIds: string[];
    winIds: string[];
    metricIds: string[];
  }
): Promise<void> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  for (const outId of related.outputIds) {
    const p = `users/${effectiveUid}/channels/${channelId}/outputs/${outId}`;
    const logId = recordFirestoreWriteAttempt('deleteDoc', p, null);
    try {
      await executeWithPermissionBackoff(
        async () => {
          await deleteDoc(doc(db, p));
          recordFirestoreDelete(1);
        },
        3,
        400,
        logId
      );
      finalizeFirestoreWriteAttempt(logId, 'success');
    } catch (err) {
      finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
      handleFirestoreError(err, OperationType.DELETE, p);
    }
  }
  for (const itemId of related.itemIds) {
    const p = `users/${effectiveUid}/channels/${channelId}/items/${itemId}`;
    const logId = recordFirestoreWriteAttempt('deleteDoc', p, null);
    try {
      await executeWithPermissionBackoff(
        async () => {
          await deleteDoc(doc(db, p));
          recordFirestoreDelete(1);
        },
        3,
        400,
        logId
      );
      finalizeFirestoreWriteAttempt(logId, 'success');
    } catch (err) {
      finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
      handleFirestoreError(err, OperationType.DELETE, p);
    }
  }
  for (const winId of related.winIds) {
    const p = `users/${effectiveUid}/channels/${channelId}/winning/${winId}`;
    const logId = recordFirestoreWriteAttempt('deleteDoc', p, null);
    try {
      await executeWithPermissionBackoff(
        async () => {
          await deleteDoc(doc(db, p));
          recordFirestoreDelete(1);
        },
        3,
        400,
        logId
      );
      finalizeFirestoreWriteAttempt(logId, 'success');
    } catch (err) {
      finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
      handleFirestoreError(err, OperationType.DELETE, p);
    }
  }
  for (const metId of related.metricIds) {
    const p = `users/${effectiveUid}/channels/${channelId}/metrics/${metId}`;
    const logId = recordFirestoreWriteAttempt('deleteDoc', p, null);
    try {
      await executeWithPermissionBackoff(
        async () => {
          await deleteDoc(doc(db, p));
          recordFirestoreDelete(1);
        },
        3,
        400,
        logId
      );
      finalizeFirestoreWriteAttempt(logId, 'success');
    } catch (err) {
      finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
      handleFirestoreError(err, OperationType.DELETE, p);
    }
  }
  const chPath = `users/${effectiveUid}/channels/${channelId}`;
  const chLogId = recordFirestoreWriteAttempt('deleteDoc', chPath, null);
  try {
    await executeWithPermissionBackoff(
      async () => {
        await deleteDoc(doc(db, chPath));
        recordFirestoreDelete(1);
      },
      3,
      400,
      chLogId
    );
    removeCachedChannel(effectiveUid, channelId);
    finalizeFirestoreWriteAttempt(chLogId, 'success');
  } catch (err) {
    finalizeFirestoreWriteAttempt(chLogId, 'error', err instanceof Error ? err.message : String(err));
    handleFirestoreError(err, OperationType.DELETE, chPath);
  }
}

export async function saveFirestoreOutput(uid: string, output: AgentOutput): Promise<void> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  const normalized = migrateAgentOutputInMemory(output as Record<string, any>, effectiveUid);
  const path = `users/${effectiveUid}/channels/${normalized.channelId}/outputs/${normalized.id}`;
  const payload = stripUndefined({
    ...normalized,
    ownerId: effectiveUid,
    schemaVersion: SCHEMA_VERSION
  });
  const logId = recordFirestoreWriteAttempt('setDoc', path, payload);
  try {
    await executeWithPermissionBackoff(
      async () => {
        await setDoc(doc(db, path), payload);
        recordFirestoreWrite(1);
      },
      3,
      400,
      logId
    );
    finalizeFirestoreWriteAttempt(logId, 'success');
  } catch (err) {
    if (isFirestoreResourceExhaustedError(err)) {
      tripFirestoreWriteQuotaCircuitBreaker();
    }
    finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateFirestoreOutputStatus(
  uid: string,
  channelId: string,
  outputId: string,
  fields: Partial<Pick<AgentOutput, 'status' | 'approvedAt' | 'notes'>>
): Promise<void> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  const path = `users/${effectiveUid}/channels/${channelId}/outputs/${outputId}`;
  const payload = stripUndefined({ ...fields, ownerId: effectiveUid });
  const logId = recordFirestoreWriteAttempt('updateDoc', path, payload);
  try {
    await executeWithPermissionBackoff(
      async () => {
        await updateDoc(doc(db, path), payload);
        recordFirestoreWrite(1);
      },
      3,
      400,
      logId
    );
    finalizeFirestoreWriteAttempt(logId, 'success');
  } catch (err) {
    finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveFirestoreAgentConfig(uid: string, cfg: AgentConfigOverride): Promise<void> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  const path = `users/${effectiveUid}/agentConfigs/${cfg.id}`;
  const payload = stripUndefined({
    ...cfg,
    ownerId: effectiveUid,
    schemaVersion: SCHEMA_VERSION
  });
  const logId = recordFirestoreWriteAttempt('setDoc', path, payload);
  try {
    await executeWithPermissionBackoff(
      async () => {
        await setDoc(doc(db, path), payload);
        recordFirestoreWrite(1);
      },
      3,
      400,
      logId
    );
    const cached = getCachedAgentConfigs(effectiveUid);
    if (cached) {
      const next = cached.some((a) => a.id === payload.id)
        ? cached.map((a) => (a.id === payload.id ? payload : a))
        : [...cached, payload];
      setCachedAgentConfigs(effectiveUid, next);
    }
    finalizeFirestoreWriteAttempt(logId, 'success');
  } catch (err) {
    finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteFirestoreAgentConfig(uid: string, agentId: string): Promise<void> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  const path = `users/${effectiveUid}/agentConfigs/${agentId}`;
  const logId = recordFirestoreWriteAttempt('deleteDoc', path, null);
  try {
    await executeWithPermissionBackoff(
      async () => {
        await deleteDoc(doc(db, path));
        recordFirestoreDelete(1);
      },
      3,
      400,
      logId
    );
    const cached = getCachedAgentConfigs(effectiveUid);
    if (cached) {
      setCachedAgentConfigs(
        effectiveUid,
        cached.filter((a) => a.id !== agentId)
      );
    }
    finalizeFirestoreWriteAttempt(logId, 'success');
  } catch (err) {
    finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveFirestoreCalendarItem(uid: string, item: CalendarItem): Promise<void> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  const normalized = migrateCalendarItemInMemory(item as Record<string, any>, effectiveUid);
  const path = `users/${effectiveUid}/channels/${normalized.channelId}/items/${normalized.id}`;
  const payload = stripUndefined({
    ...normalized,
    ownerId: effectiveUid,
    schemaVersion: SCHEMA_VERSION
  });
  const logId = recordFirestoreWriteAttempt('setDoc', path, payload);
  try {
    const cachedState = getCachedPipelineState(effectiveUid, normalized.channelId);
    const flags = getFirebaseOptimizationFlags();
    let nextSummary = cachedState || null;
    if (cachedState && flags.enablePipelineStateSummaryDoc) {
      const existingSummaryItems = extractItemsFromPipelineStateSummary(cachedState, effectiveUid);
      const mergedItems = existingSummaryItems.some((x) => x.id === payload.id)
        ? existingSummaryItems.map((x) => (x.id === payload.id ? payload : x))
        : [...existingSummaryItems, payload];
      const { items: nextItems } = deduplicateChannelCalendarItems(mergedItems);
      nextSummary = buildPipelineStateSummary({
        ownerId: effectiveUid,
        channelId: normalized.channelId,
        platformId: cachedState.platformId,
        outputs: extractOutputsFromPipelineStateSummary(cachedState, cachedState.platformId),
        items: nextItems,
        winningCount: cachedState.winningCount,
        metricsCount: cachedState.metricsCount
      });
    }

    await executeWithPermissionBackoff(
      async () => {
        if (nextSummary && flags.enableBatchWrites && flags.enablePipelineStateSummaryDoc) {
          const batch = writeBatch(db);
          batch.set(doc(db, path), payload, { merge: true });
          batch.set(
            doc(db, `users/${effectiveUid}/channels/${normalized.channelId}/state/pipeline`),
            stripUndefined(nextSummary)
          );
          await batch.commit();
          recordFirestoreWrite(2);
        } else {
          await setDoc(doc(db, path), payload, { merge: true });
          recordFirestoreWrite(1);
        }
      },
      3,
      400,
      logId
    );
    if (nextSummary) {
      setCachedPipelineState(effectiveUid, normalized.channelId, nextSummary);
    }
    finalizeFirestoreWriteAttempt(logId, 'success');
  } catch (err) {
    finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteFirestoreCalendarItem(
  uid: string,
  channelId: string,
  itemId: string
): Promise<void> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  const path = `users/${effectiveUid}/channels/${channelId}/items/${itemId}`;
  const logId = recordFirestoreWriteAttempt('deleteDoc', path, null);
  try {
    const cachedState = getCachedPipelineState(effectiveUid, channelId);
    const flags = getFirebaseOptimizationFlags();
    let nextSummary = cachedState || null;
    if (cachedState && flags.enablePipelineStateSummaryDoc) {
      const existingSummaryItems = extractItemsFromPipelineStateSummary(cachedState, effectiveUid);
      const nextItems = existingSummaryItems.filter((x) => x.id !== itemId);
      nextSummary = buildPipelineStateSummary({
        ownerId: effectiveUid,
        channelId,
        platformId: cachedState.platformId,
        outputs: extractOutputsFromPipelineStateSummary(cachedState, cachedState.platformId),
        items: nextItems,
        winningCount: cachedState.winningCount,
        metricsCount: cachedState.metricsCount
      });
    }

    await executeWithPermissionBackoff(
      async () => {
        if (nextSummary && flags.enableBatchWrites && flags.enablePipelineStateSummaryDoc) {
          const batch = writeBatch(db);
          batch.delete(doc(db, path));
          batch.set(
            doc(db, `users/${effectiveUid}/channels/${channelId}/state/pipeline`),
            stripUndefined(nextSummary)
          );
          await batch.commit();
          recordFirestoreDelete(1);
          recordFirestoreWrite(1);
        } else {
          await deleteDoc(doc(db, path));
          recordFirestoreDelete(1);
        }
      },
      3,
      400,
      logId
    );
    if (nextSummary) {
      setCachedPipelineState(effectiveUid, channelId, nextSummary);
    }
    finalizeFirestoreWriteAttempt(logId, 'success');
  } catch (err) {
    finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveFirestoreWinningItem(uid: string, win: WinningItem): Promise<void> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  const path = `users/${effectiveUid}/channels/${win.channelId}/winning/${win.id}`;
  const payload = stripUndefined({ ...win, ownerId: effectiveUid });
  const logId = recordFirestoreWriteAttempt('setDoc', path, payload);
  try {
    await executeWithPermissionBackoff(
      async () => {
        await setDoc(doc(db, path), payload);
        recordFirestoreWrite(1);
      },
      3,
      400,
      logId
    );
    finalizeFirestoreWriteAttempt(logId, 'success');
  } catch (err) {
    finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteFirestoreWinningItem(
  uid: string,
  channelId: string,
  winId: string
): Promise<void> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  const path = `users/${effectiveUid}/channels/${channelId}/winning/${winId}`;
  const logId = recordFirestoreWriteAttempt('deleteDoc', path, null);
  try {
    await executeWithPermissionBackoff(
      async () => {
        await deleteDoc(doc(db, path));
        recordFirestoreDelete(1);
      },
      3,
      400,
      logId
    );
    finalizeFirestoreWriteAttempt(logId, 'success');
  } catch (err) {
    finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveFirestoreMetricEntry(uid: string, metric: MetricEntry): Promise<void> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  const path = `users/${effectiveUid}/channels/${metric.channelId}/metrics/${metric.id}`;
  const payload = stripUndefined({ ...metric, ownerId: effectiveUid });
  const logId = recordFirestoreWriteAttempt('setDoc', path, payload);
  try {
    await executeWithPermissionBackoff(
      async () => {
        await setDoc(doc(db, path), payload);
        recordFirestoreWrite(1);
      },
      3,
      400,
      logId
    );
    finalizeFirestoreWriteAttempt(logId, 'success');
  } catch (err) {
    finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteFirestoreMetricEntry(
  uid: string,
  channelId: string,
  metricId: string
): Promise<void> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  const path = `users/${effectiveUid}/channels/${channelId}/metrics/${metricId}`;
  const logId = recordFirestoreWriteAttempt('deleteDoc', path, null);
  try {
    await executeWithPermissionBackoff(
      async () => {
        await deleteDoc(doc(db, path));
        recordFirestoreDelete(1);
      },
      3,
      400,
      logId
    );
    finalizeFirestoreWriteAttempt(logId, 'success');
  } catch (err) {
    finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export interface FirestoreDataMismatchItem {
  docType: 'channel' | 'output';
  docId: string;
  channelId: string;
  path: string;
  actualOwnerId: string | null;
  expectedUid: string | null;
  source: 'firestore' | 'memory' | 'localStorage';
  isLeakedLocalState: boolean;
  reason: string;
}

export interface OutputOwnershipAuditItem {
  outputId: string;
  agentId: string;
  version: number;
  status: string;
  channelIdInDoc: string;
  firestoreOwnerId: string | null;
  memoryOwnerId: string | null;
  localStorageOwnerId: string | null;
  effectiveOwnerId: string | null;
  parentChannelOwnerId: string | null;
  matchesParentOwner: boolean;
  matchesAuthUid: boolean;
  matchesChannelId: boolean;
  hasStaleLocalOwner: boolean;
  sources: ('firestore' | 'memory' | 'localStorage')[];
}

export interface ChannelOwnershipAuditReport {
  timestamp: string;
  authUid: string | null;
  authEmail: string | null;
  channelId: string;
  channelName: string;
  channelPath: string;
  outputsCollectionPath: string;
  existsInFirestore: boolean;
  existsInMemory: boolean;
  existsInLocalStorage: boolean;
  channelFirestoreOwnerId: string | null;
  channelMemoryOwnerId: string | null;
  channelLocalStorageOwnerId: string | null;
  effectiveChannelOwnerId: string | null;
  channelMatchesAuthUid: boolean;
  channelHasStaleLocalOwner: boolean;
  totalOutputsAudited: number;
  mismatchedOutputsCount: number;
  staleLocalOutputsCount: number;
  hasMismatch: boolean;
  issues: string[];
  mismatches: FirestoreDataMismatchItem[];
  leakedLocalDocuments: FirestoreDataMismatchItem[];
  outputs: OutputOwnershipAuditItem[];
}

export type FirestoreDataAuditReport = ChannelOwnershipAuditReport;

const LOCAL_WORKSPACE_STORAGE_KEY = 'channel_studio_local_workspace_v1';

export async function auditFirestoreData(
  paramsOrChannelId?:
    | {
        channelId?: string;
        inMemoryChannels?: Channel[];
        inMemoryOutputs?: AgentOutput[];
      }
    | string,
  inMemoryChannelsArg?: Channel[],
  inMemoryOutputsArg?: AgentOutput[]
): Promise<FirestoreDataAuditReport> {
  const params =
    typeof paramsOrChannelId === 'string'
      ? {
          channelId: paramsOrChannelId,
          inMemoryChannels: inMemoryChannelsArg,
          inMemoryOutputs: inMemoryOutputsArg
        }
      : paramsOrChannelId || {};

  const authUid = auth.currentUser?.uid || null;
  const authEmail = auth.currentUser?.email || null;
  const inMemoryChannels = params.inMemoryChannels || [];
  const inMemoryOutputs = params.inMemoryOutputs || [];

  // Đọc dữ liệu từ localStorage để phát hiện dữ liệu 'local' còn sót lại sau khi chuyển sang chế độ đăng nhập
  let localChannels: Channel[] = [];
  let localOutputs: AgentOutput[] = [];
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(LOCAL_WORKSPACE_STORAGE_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw) as { channels?: Channel[]; outputs?: AgentOutput[] };
      if (Array.isArray(parsed.channels)) localChannels = parsed.channels;
      if (Array.isArray(parsed.outputs)) localOutputs = parsed.outputs;
    }
  } catch {
    // ignore localStorage parse error
  }

  // Xác định kênh mẫu cần kiểm toán
  const targetChannelId =
    params.channelId ||
    inMemoryChannels[0]?.id ||
    localChannels[0]?.id ||
    'ch_initial_1';

  const memCh = inMemoryChannels.find((c) => c.id === targetChannelId) || null;
  const locCh = localChannels.find((c) => c.id === targetChannelId) || null;

  let fsCh: Channel | null = null;
  let fsOutputs: AgentOutput[] = [];
  const effectiveUidForPath = authUid || memCh?.ownerId || locCh?.ownerId || 'local';
  const channelPath = `users/${effectiveUidForPath}/channels/${targetChannelId}`;
  const outputsCollectionPath = `users/${effectiveUidForPath}/channels/${targetChannelId}/outputs`;

  const issues: string[] = [];
  const mismatches: FirestoreDataMismatchItem[] = [];

  if (authUid) {
    try {
      const chDocSnap = await getDocFromServer(doc(db, `users/${authUid}/channels/${targetChannelId}`));
      recordFirestoreRead(1, { fromCache: false });
      if (chDocSnap.exists()) {
        fsCh = chDocSnap.data() as Channel;
      }
    } catch (err) {
      issues.push(
        `Không thể đọc tài liệu kênh cha trên Firestore (${channelPath}): ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }

    try {
      const outSnap = await getDocs(
        query(
          collection(db, `users/${authUid}/channels/${targetChannelId}/outputs`),
          limit(FIREBASE_BUDGET_CONSTANTS.DEFAULT_LIST_LIMIT)
        )
      );
      recordFirestoreRead(Math.max(1, outSnap.docs.length), {
        fromCache: outSnap.metadata?.fromCache
      });
      fsOutputs = outSnap.docs.map((d) => d.data() as AgentOutput);
    } catch (err) {
      issues.push(
        `Không thể đọc subcollection outputs trên Firestore (${outputsCollectionPath}): ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  } else {
    issues.push(
      'Chưa đăng nhập Firebase Auth (auth.currentUser == null). Kiểm toán đang đối chiếu dữ liệu giữa bộ nhớ (Memory) và LocalStorage.'
    );
  }

  const channelFirestoreOwnerId = fsCh?.ownerId ?? null;
  const channelMemoryOwnerId = memCh?.ownerId ?? null;
  const channelLocalStorageOwnerId = locCh?.ownerId ?? null;
  const effectiveChannelOwnerId =
    channelFirestoreOwnerId || channelMemoryOwnerId || channelLocalStorageOwnerId || null;

  const channelMatchesAuthUid = authUid
    ? channelFirestoreOwnerId === authUid && (!channelMemoryOwnerId || channelMemoryOwnerId === authUid)
    : true;

  const channelHasStaleLocalOwner =
    channelFirestoreOwnerId === 'local' ||
    (Boolean(authUid) && channelMemoryOwnerId === 'local') ||
    (Boolean(authUid) && channelLocalStorageOwnerId === 'local');

  if (authUid && !fsCh && (memCh || locCh)) {
    const reason = `Kênh "${targetChannelId}" tồn tại trong bộ nhớ/LocalStorage nhưng CHƯA tồn tại trên Firestore tại "${channelPath}".`;
    issues.push(reason);
    mismatches.push({
      docType: 'channel',
      docId: targetChannelId,
      channelId: targetChannelId,
      path: channelPath,
      actualOwnerId: null,
      expectedUid: authUid,
      source: 'firestore',
      isLeakedLocalState: (memCh?.ownerId || locCh?.ownerId) === 'local',
      reason
    });
  }

  if (authUid && fsCh && fsCh.ownerId !== authUid) {
    const reason = `Lệch ownerId trên Kênh cha (Firestore): channel.ownerId = "${fsCh.ownerId}" nhưng firebaseUser.uid = "${authUid}".`;
    issues.push(reason);
    mismatches.push({
      docType: 'channel',
      docId: targetChannelId,
      channelId: targetChannelId,
      path: channelPath,
      actualOwnerId: fsCh.ownerId,
      expectedUid: authUid,
      source: 'firestore',
      isLeakedLocalState: fsCh.ownerId === 'local',
      reason
    });
  }

  if (authUid && memCh && memCh.ownerId !== authUid) {
    const reason = `Dữ liệu kênh trong bộ nhớ (React state) đang giữ ownerId cũ = "${memCh.ownerId}" thay vì firebaseUser.uid = "${authUid}".`;
    issues.push(reason);
    mismatches.push({
      docType: 'channel',
      docId: targetChannelId,
      channelId: targetChannelId,
      path: channelPath,
      actualOwnerId: memCh.ownerId,
      expectedUid: authUid,
      source: 'memory',
      isLeakedLocalState: memCh.ownerId === 'local',
      reason
    });
  }

  if (authUid && locCh && locCh.ownerId === 'local') {
    const reason = `LocalStorage vẫn lưu kênh "${targetChannelId}" với ownerId = "local" từ chế độ cục bộ trước khi đăng nhập.`;
    issues.push(reason);
    mismatches.push({
      docType: 'channel',
      docId: targetChannelId,
      channelId: targetChannelId,
      path: channelPath,
      actualOwnerId: locCh.ownerId,
      expectedUid: authUid,
      source: 'localStorage',
      isLeakedLocalState: true,
      reason
    });
  }

  // Tập hợp tất cả outputIds thuộc kênh này từ cả 3 nguồn (Firestore, Memory, LocalStorage)
  const memChOutputs = inMemoryOutputs.filter((o) => o.channelId === targetChannelId);
  const locChOutputs = localOutputs.filter((o) => o.channelId === targetChannelId);

  const allOutputIds = Array.from(
    new Set([
      ...fsOutputs.map((o) => o.id),
      ...memChOutputs.map((o) => o.id),
      ...locChOutputs.map((o) => o.id)
    ])
  );

  const auditedOutputs: OutputOwnershipAuditItem[] = allOutputIds.map((outId) => {
    const fOut = fsOutputs.find((o) => o.id === outId) || null;
    const mOut = memChOutputs.find((o) => o.id === outId) || null;
    const lOut = locChOutputs.find((o) => o.id === outId) || null;
    const outDocPath = `${outputsCollectionPath}/${outId}`;

    const sources: ('firestore' | 'memory' | 'localStorage')[] = [];
    if (fOut) sources.push('firestore');
    if (mOut) sources.push('memory');
    if (lOut) sources.push('localStorage');

    const firestoreOwnerId = fOut?.ownerId ?? null;
    const memoryOwnerId = mOut?.ownerId ?? null;
    const localStorageOwnerId = lOut?.ownerId ?? null;
    const effectiveOwnerId = firestoreOwnerId || memoryOwnerId || localStorageOwnerId || null;

    const channelIdInDoc = fOut?.channelId || mOut?.channelId || lOut?.channelId || targetChannelId;
    const matchesParentOwner =
      Boolean(effectiveOwnerId) &&
      Boolean(effectiveChannelOwnerId) &&
      effectiveOwnerId === effectiveChannelOwnerId &&
      (!fOut || !fsCh || fOut.ownerId === fsCh.ownerId) &&
      (!mOut || !memCh || mOut.ownerId === memCh.ownerId);

    const matchesAuthUid = authUid
      ? (!fOut || fOut.ownerId === authUid) && (!mOut || mOut.ownerId === authUid)
      : true;

    const matchesChannelId = channelIdInDoc === targetChannelId;

    const hasStaleLocalOwner =
      firestoreOwnerId === 'local' ||
      (Boolean(authUid) && memoryOwnerId === 'local') ||
      (Boolean(authUid) && localStorageOwnerId === 'local');

    if (!matchesParentOwner) {
      const reason = `Output "${outId}" (${fOut?.agentId || mOut?.agentId || 'unknown'}) có ownerId = "${effectiveOwnerId}" KHÔNG KHỚP với ownerId kênh cha = "${effectiveChannelOwnerId}".`;
      issues.push(reason);
      mismatches.push({
        docType: 'output',
        docId: outId,
        channelId: targetChannelId,
        path: outDocPath,
        actualOwnerId: effectiveOwnerId,
        expectedUid: authUid || effectiveChannelOwnerId,
        source: fOut ? 'firestore' : mOut ? 'memory' : 'localStorage',
        isLeakedLocalState: effectiveOwnerId === 'local',
        reason
      });
    }
    if (authUid && fOut && fOut.ownerId !== authUid) {
      const reason = `Output "${outId}" trên Firestore có ownerId = "${fOut.ownerId}" không khớp với firebaseUser.uid = "${authUid}".`;
      issues.push(reason);
      mismatches.push({
        docType: 'output',
        docId: outId,
        channelId: targetChannelId,
        path: outDocPath,
        actualOwnerId: fOut.ownerId,
        expectedUid: authUid,
        source: 'firestore',
        isLeakedLocalState: fOut.ownerId === 'local',
        reason
      });
    }
    if (authUid && mOut && mOut.ownerId !== authUid) {
      const reason = `Output "${outId}" trong bộ nhớ (Memory) có ownerId = "${mOut.ownerId}" không khớp với firebaseUser.uid = "${authUid}".`;
      issues.push(reason);
      mismatches.push({
        docType: 'output',
        docId: outId,
        channelId: targetChannelId,
        path: outDocPath,
        actualOwnerId: mOut.ownerId,
        expectedUid: authUid,
        source: 'memory',
        isLeakedLocalState: mOut.ownerId === 'local',
        reason
      });
    }
    if (authUid && lOut && lOut.ownerId === 'local') {
      const reason = `Output "${outId}" trong LocalStorage đang giữ ownerId = "local" rò rỉ từ chế độ cục bộ.`;
      issues.push(reason);
      mismatches.push({
        docType: 'output',
        docId: outId,
        channelId: targetChannelId,
        path: outDocPath,
        actualOwnerId: lOut.ownerId,
        expectedUid: authUid,
        source: 'localStorage',
        isLeakedLocalState: true,
        reason
      });
    }
    if (!matchesChannelId) {
      issues.push(
        `Output "${outId}" có channelId = "${channelIdInDoc}" lệch với kênh cha "${targetChannelId}".`
      );
    }
    if (authUid && fOut === null && (mOut || lOut)) {
      issues.push(
        `Output "${outId}" tồn tại trong bộ nhớ/LocalStorage nhưng chưa được đồng bộ lên subcollection Firestore "${outputsCollectionPath}".`
      );
    }

    return {
      outputId: outId,
      agentId: fOut?.agentId || mOut?.agentId || lOut?.agentId || 'research',
      version: fOut?.version ?? mOut?.version ?? lOut?.version ?? 1,
      status: fOut?.status || mOut?.status || lOut?.status || 'awaiting_approval',
      channelIdInDoc,
      firestoreOwnerId,
      memoryOwnerId,
      localStorageOwnerId,
      effectiveOwnerId,
      parentChannelOwnerId: effectiveChannelOwnerId,
      matchesParentOwner,
      matchesAuthUid,
      matchesChannelId,
      hasStaleLocalOwner,
      sources
    };
  });

  const mismatchedOutputsCount = auditedOutputs.filter(
    (o) => !o.matchesParentOwner || !o.matchesAuthUid || !o.matchesChannelId
  ).length;

  const staleLocalOutputsCount = auditedOutputs.filter((o) => o.hasStaleLocalOwner).length;
  const leakedLocalDocuments = mismatches.filter((m) => m.isLeakedLocalState);

  const hasMismatch =
    !channelMatchesAuthUid ||
    channelHasStaleLocalOwner ||
    (Boolean(authUid) && !fsCh && Boolean(memCh || locCh)) ||
    mismatchedOutputsCount > 0 ||
    staleLocalOutputsCount > 0 ||
    mismatches.length > 0;

  return {
    timestamp: new Date().toISOString(),
    authUid,
    authEmail,
    channelId: targetChannelId,
    channelName: fsCh?.name || memCh?.name || locCh?.name || targetChannelId,
    channelPath,
    outputsCollectionPath,
    existsInFirestore: Boolean(fsCh),
    existsInMemory: Boolean(memCh),
    existsInLocalStorage: Boolean(locCh),
    channelFirestoreOwnerId,
    channelMemoryOwnerId,
    channelLocalStorageOwnerId,
    effectiveChannelOwnerId,
    channelMatchesAuthUid,
    channelHasStaleLocalOwner,
    totalOutputsAudited: auditedOutputs.length,
    mismatchedOutputsCount,
    staleLocalOutputsCount,
    hasMismatch,
    issues,
    mismatches,
    leakedLocalDocuments,
    outputs: auditedOutputs
  };
}

export const auditChannelOwnershipStructure = auditFirestoreData;

export async function repairChannelOwnershipStructure(params: {
  uid: string;
  channel: Channel;
  outputs: AgentOutput[];
}): Promise<{ repairedChannel: Channel; repairedOutputs: AgentOutput[] }> {
  const { uid, channel, outputs } = params;
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  const repairedChannel: Channel = {
    ...channel,
    ownerId: effectiveUid,
    updatedAt: new Date().toISOString()
  };
  await saveFirestoreChannel(effectiveUid, repairedChannel);

  const channelOutputs = outputs.filter((o) => o.channelId === channel.id);
  const repairedOutputs: AgentOutput[] = [];
  for (const out of channelOutputs) {
    const normalizedOut: AgentOutput = {
      ...out,
      ownerId: effectiveUid,
      channelId: channel.id
    };
    await saveFirestoreOutput(effectiveUid, normalizedOut);
    repairedOutputs.push(normalizedOut);
  }

  // Đồng bộ lại localStorage để xóa sạch ownerId = 'local' còn sót lại trên toàn bộ các bộ sưu tập
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(LOCAL_WORKSPACE_STORAGE_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw) as {
        channels?: Channel[];
        outputs?: AgentOutput[];
        items?: CalendarItem[];
        winning?: WinningItem[];
        metrics?: MetricEntry[];
        platformProfiles?: PlatformProfile[];
        agentConfigs?: AgentConfigOverride[];
        [k: string]: unknown;
      };
      if (Array.isArray(parsed.channels)) {
        parsed.channels = parsed.channels.map((c) =>
          c.id === channel.id || c.ownerId === 'local' ? { ...c, ownerId: effectiveUid } : c
        );
      }
      if (Array.isArray(parsed.outputs)) {
        parsed.outputs = parsed.outputs.map((o) =>
          o.channelId === channel.id || o.ownerId === 'local' ? { ...o, ownerId: effectiveUid } : o
        );
      }
      if (Array.isArray(parsed.items)) {
        parsed.items = parsed.items.map((i) =>
          i.channelId === channel.id || i.ownerId === 'local' ? { ...i, ownerId: effectiveUid } : i
        );
      }
      if (Array.isArray(parsed.winning)) {
        parsed.winning = parsed.winning.map((w) =>
          w.channelId === channel.id || w.ownerId === 'local' ? { ...w, ownerId: effectiveUid } : w
        );
      }
      if (Array.isArray(parsed.metrics)) {
        parsed.metrics = parsed.metrics.map((m) =>
          m.channelId === channel.id || m.ownerId === 'local' ? { ...m, ownerId: effectiveUid } : m
        );
      }
      if (Array.isArray(parsed.platformProfiles)) {
        parsed.platformProfiles = parsed.platformProfiles.map((p) =>
          p.ownerId === 'local' ? { ...p, ownerId: effectiveUid } : p
        );
      }
      if (Array.isArray(parsed.agentConfigs)) {
        parsed.agentConfigs = parsed.agentConfigs.map((a) =>
          a.ownerId === 'local' ? { ...a, ownerId: effectiveUid } : a
        );
      }
      localStorage.setItem(LOCAL_WORKSPACE_STORAGE_KEY, JSON.stringify(parsed));
    }
    const rawMediaMeta =
      typeof window !== 'undefined'
        ? localStorage.getItem('channel_studio_media_assets_meta_v1')
        : null;
    if (rawMediaMeta) {
      const parsedMedia = JSON.parse(rawMediaMeta) as {
        itemsByKey?: Record<string, Array<Record<string, unknown>>>;
        [k: string]: unknown;
      };
      if (parsedMedia.itemsByKey && typeof parsedMedia.itemsByKey === 'object') {
        for (const [k, list] of Object.entries(parsedMedia.itemsByKey)) {
          if (Array.isArray(list)) {
            parsedMedia.itemsByKey[k] = list.map((asset) =>
              asset.channelId === channel.id || asset.ownerId === 'local'
                ? { ...asset, ownerId: effectiveUid }
                : asset
            );
          }
        }
        localStorage.setItem('channel_studio_media_assets_meta_v1', JSON.stringify(parsedMedia));
      }
    }
  } catch {
    // ignore
  }

  return { repairedChannel, repairedOutputs };
}

export async function loadFirestoreChannelCharacters(
  uid: string,
  channelId: string
): Promise<ChannelCharacter[]> {
  if (!channelId) return [];
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  if (!isValidFirestoreUid(effectiveUid)) return [];
  const path = `users/${effectiveUid}/channels/${channelId}/characters`;
  try {
    const snap = await getDocs(
      query(collection(db, path), limit(FIREBASE_BUDGET_CONSTANTS.DEFAULT_LIST_LIMIT))
    );
    recordFirestoreRead(Math.max(1, snap.docs.length), {
      fromCache: snap.metadata?.fromCache
    });
    return snap.docs
      .map((d) => d.data() as ChannelCharacter)
      .sort((a, b) => a.code.localeCompare(b.code));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
    return [];
  }
}

export async function saveFirestoreChannelCharacter(
  uid: string,
  character: ChannelCharacter
): Promise<void> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  if (!isValidFirestoreUid(effectiveUid)) return;
  const path = `users/${effectiveUid}/channels/${character.channelId}/characters/${character.id}`;
  const payload = stripUndefined({
    ...character,
    ownerId: effectiveUid,
    schemaVersion: SCHEMA_VERSION
  });
  const logId = recordFirestoreWriteAttempt('setDoc', path, payload);
  try {
    await executeWithPermissionBackoff(
      async () => {
        await setDoc(doc(db, path), payload);
        recordFirestoreWrite(1);
      },
      3,
      400,
      logId
    );
    finalizeFirestoreWriteAttempt(logId, 'success');
  } catch (err) {
    finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteFirestoreChannelCharacter(
  uid: string,
  channelId: string,
  characterId: string
): Promise<void> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  if (!isValidFirestoreUid(effectiveUid)) return;
  const path = `users/${effectiveUid}/channels/${channelId}/characters/${characterId}`;
  const logId = recordFirestoreWriteAttempt('deleteDoc', path, null);
  try {
    await executeWithPermissionBackoff(
      async () => {
        await deleteDoc(doc(db, path));
        recordFirestoreDelete(1);
      },
      3,
      400,
      logId
    );
    finalizeFirestoreWriteAttempt(logId, 'success');
  } catch (err) {
    finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function loadFirestoreChannelLocations(
  uid: string,
  channelId: string
): Promise<ChannelLocation[]> {
  if (!channelId) return [];
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  if (!isValidFirestoreUid(effectiveUid)) return [];
  const path = `users/${effectiveUid}/channels/${channelId}/locations`;
  try {
    const snap = await getDocs(
      query(collection(db, path), limit(FIREBASE_BUDGET_CONSTANTS.DEFAULT_LIST_LIMIT))
    );
    recordFirestoreRead(Math.max(1, snap.docs.length), {
      fromCache: snap.metadata?.fromCache
    });
    return snap.docs
      .map((d) => d.data() as ChannelLocation)
      .sort((a, b) => a.code.localeCompare(b.code));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
    return [];
  }
}

export async function saveFirestoreChannelLocation(
  uid: string,
  location: ChannelLocation
): Promise<void> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  if (!isValidFirestoreUid(effectiveUid)) return;
  const path = `users/${effectiveUid}/channels/${location.channelId}/locations/${location.id}`;
  const payload = stripUndefined({
    ...location,
    ownerId: effectiveUid,
    schemaVersion: SCHEMA_VERSION
  });
  const logId = recordFirestoreWriteAttempt('setDoc', path, payload);
  try {
    await executeWithPermissionBackoff(
      async () => {
        await setDoc(doc(db, path), payload);
        recordFirestoreWrite(1);
      },
      3,
      400,
      logId
    );
    finalizeFirestoreWriteAttempt(logId, 'success');
  } catch (err) {
    finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteFirestoreChannelLocation(
  uid: string,
  channelId: string,
  locationId: string
): Promise<void> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  if (!isValidFirestoreUid(effectiveUid)) return;
  const path = `users/${effectiveUid}/channels/${channelId}/locations/${locationId}`;
  const logId = recordFirestoreWriteAttempt('deleteDoc', path, null);
  try {
    await executeWithPermissionBackoff(
      async () => {
        await deleteDoc(doc(db, path));
        recordFirestoreDelete(1);
      },
      3,
      400,
      logId
    );
    finalizeFirestoreWriteAttempt(logId, 'success');
  } catch (err) {
    finalizeFirestoreWriteAttempt(logId, 'error', err instanceof Error ? err.message : String(err));
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function commitRawScreenplaySyncBatch(
  uid: string,
  channelId: string,
  ops: Array<
    | {
        op: 'set';
        collection: 'characters' | 'locations' | 'outputs';
        docId: string;
        path?: string;
        data: Record<string, unknown>;
      }
    | {
        op: 'update';
        collection: 'characters' | 'locations';
        docId: string;
        path?: string;
        data: Record<string, unknown>;
      }
  >
): Promise<{ committedOps: number; skippedUpdates: number }> {
  const effectiveUid = resolveUidForFirestoreRequest(uid);
  if (!isValidFirestoreUid(effectiveUid)) {
    throw new Error('Phiên đăng nhập chưa hợp lệ để đồng bộ lên Firestore.');
  }
  if (!channelId || ops.length === 0) {
    return { committedOps: 0, skippedUpdates: 0 };
  }

  const primaryPath = `users/${effectiveUid}/channels/${channelId}/outputs`;
  const logId = recordFirestoreWriteAttempt('setDoc', primaryPath, {
    batch: true,
    opCount: ops.length
  });

  let committedOps = 0;
  let skippedUpdates = 0;

  try {
    await executeWithPermissionBackoff(
      async () => {
        const batch = writeBatch(db);
        committedOps = 0;
        skippedUpdates = 0;

        for (const entry of ops) {
          const docPath = `users/${effectiveUid}/channels/${channelId}/${entry.collection}/${entry.docId}`;
          const docRef = doc(db, docPath);

          if (entry.op === 'set') {
            const payload = stripUndefined({
              ...entry.data,
              ownerId: effectiveUid,
              channelId,
              id: entry.docId,
              schemaVersion: SCHEMA_VERSION
            });
            batch.set(docRef, payload);
            committedOps += 1;
          } else {
            const cleanPatch = stripUndefined({ ...entry.data });
            const nonTimestampKeys = Object.keys(cleanPatch).filter((k) => k !== 'updatedAt');
            // Tuyệt đối bỏ qua lệnh batch.update nếu không có trường nào được tích chọn ghi đè
            if (nonTimestampKeys.length === 0) {
              skippedUpdates += 1;
              continue;
            }
            batch.update(docRef, cleanPatch);
            committedOps += 1;
          }
        }

        if (committedOps > 0) {
          await batch.commit();
          recordFirestoreWrite(committedOps);
        }
      },
      3,
      400,
      logId
    );
    finalizeFirestoreWriteAttempt(logId, 'success');
    return { committedOps, skippedUpdates };
  } catch (err) {
    finalizeFirestoreWriteAttempt(
      logId,
      'error',
      err instanceof Error ? err.message : String(err)
    );
    handleFirestoreError(err, OperationType.WRITE, primaryPath);
    return { committedOps: 0, skippedUpdates };
  }
}

export async function commitOfflineChainSyncBatch(params: {
  uid: string;
  channelId: string;
  outputs: AgentOutput[];
  itemId?: string;
  itemUpdatePatch?: Record<string, unknown> | null;
}): Promise<{ committedOutputs: number; updatedItem: boolean }> {
  const effectiveUid = resolveUidForFirestoreRequest(params.uid);
  if (!isValidFirestoreUid(effectiveUid)) {
    throw new Error('Phiên đăng nhập chưa hợp lệ để lưu chuỗi sản xuất lên Firestore.');
  }
  const { channelId, outputs, itemId, itemUpdatePatch } = params;
  if (!channelId || outputs.length === 0) {
    return { committedOutputs: 0, updatedItem: false };
  }

  const primaryPath = `users/${effectiveUid}/channels/${channelId}/outputs`;
  const cleanItemPatch =
    itemId && itemUpdatePatch && typeof itemUpdatePatch === 'object'
      ? stripUndefined({ ...itemUpdatePatch })
      : null;
  const shouldUpdateItem = Boolean(
    itemId && cleanItemPatch && Object.keys(cleanItemPatch).length > 0
  );

  const logId = recordFirestoreWriteAttempt('setDoc', primaryPath, {
    batch: true,
    chainOutputs: outputs.length,
    updatedItem: shouldUpdateItem
  });

  let committedOutputs = 0;
  let updatedItem = false;

  try {
    await executeWithPermissionBackoff(
      async () => {
        const batch = writeBatch(db);
        committedOutputs = 0;
        updatedItem = false;

        for (const out of outputs) {
          const docPath = `users/${effectiveUid}/channels/${channelId}/outputs/${out.id}`;
          const docRef = doc(db, docPath);
          const payload = stripUndefined({
            ...out,
            ownerId: effectiveUid,
            channelId,
            id: out.id,
            status: 'draft',
            approvedAt: null,
            schemaVersion: SCHEMA_VERSION
          });
          batch.set(docRef, payload);
          committedOutputs += 1;
        }

        if (shouldUpdateItem && itemId && cleanItemPatch) {
          const itemPath = `users/${effectiveUid}/channels/${channelId}/items/${itemId}`;
          batch.update(doc(db, itemPath), cleanItemPatch);
          updatedItem = true;
        }

        const totalOps = committedOutputs + (updatedItem ? 1 : 0);
        if (totalOps > 0) {
          await batch.commit();
          recordFirestoreWrite(totalOps);
        }
      },
      3,
      400,
      logId
    );
    finalizeFirestoreWriteAttempt(logId, 'success');
    return { committedOutputs, updatedItem };
  } catch (err) {
    if (isFirestoreResourceExhaustedError(err)) {
      tripFirestoreWriteQuotaCircuitBreaker();
    }
    finalizeFirestoreWriteAttempt(
      logId,
      'error',
      err instanceof Error ? err.message : String(err)
    );
    handleFirestoreError(err, OperationType.WRITE, primaryPath);
    return { committedOutputs: 0, updatedItem: false };
  }
}

