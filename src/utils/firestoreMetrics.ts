import {
  FIREBASE_BUDGET_CONSTANTS,
  getFirebaseOptimizationFlags
} from '../config/firebase.config';

export interface FirestoreOperationCounter {
  operationKey: string;
  label: string;
  screen: string;
  reads: number;
  writes: number;
  deletes: number;
  realtimeUpdates: number;
  cacheHits: number;
  lastUpdatedAt: string;
}

export interface FirestoreDailyMetricsSnapshot {
  /** Ngày theo múi giờ America/Los_Angeles (YYYY-MM-DD) */
  pacificDateId: string;
  dailyReads: number;
  dailyWrites: number;
  dailyDeletes: number;
  dailyRealtimeUpdates: number;
  dailyCacheHits: number;
  sessionReads: number;
  sessionWrites: number;
  sessionDeletes: number;
  sessionRealtimeUpdates: number;
  sessionCacheHits: number;
  activeListenersCount: number;
  activeListenerPaths: string[];
  currentScreen: string;
  currentOperation: string;
  readBudgetLimit: number;
  writeBudgetLimit: number;
  deleteBudgetLimit: number;
  readUsagePct: number;
  writeUsagePct: number;
  isWarning70Pct: boolean;
  isCritical90Pct: boolean;
  isAutoSavePaused: boolean;
  byOperation: FirestoreOperationCounter[];
}

export const SAMPLE_WORKFLOW_STEPS = [
  { key: 'step_1_login', label: '1. Đăng nhập & Tải Workspace' },
  { key: 'step_2_overview', label: '2. Mở Tổng quan' },
  { key: 'step_3_pipeline', label: '3. Mở Pipeline' },
  { key: 'step_4_switch_channel', label: '4. Đổi sang kênh khác rồi quay lại' },
  { key: 'step_5_research', label: '5. Chạy và duyệt Research' },
  { key: 'step_6_strategy', label: '6. Chạy và duyệt Strategy' },
  { key: 'step_7_calendar', label: '7. Mở Lịch nội dung' },
  { key: 'step_8_version_history', label: '8. Mở lịch sử phiên bản của một bước' },
  { key: 'step_9_channel_profile_save', label: '9. Sửa và lưu Hồ sơ kênh' },
  { key: 'step_10_export_json', label: '10. Xuất JSON' },
  { key: 'step_11_logout', label: '11. Đăng xuất' }
] as const;

import { trackFirestoreWriteForDevGuard } from './firestoreWriteGuard';

const METRICS_STORAGE_KEY = 'channel_studio_firestore_daily_metrics_v1';

export function getPacificDateId(date: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value || '2026';
    const m = parts.find((p) => p.type === 'month')?.value || '01';
    const d = parts.find((p) => p.type === 'day')?.value || '01';
    return `${y}-${m}-${d}`;
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

interface PersistedDailyTotals {
  pacificDateId: string;
  dailyReads: number;
  dailyWrites: number;
  dailyDeletes: number;
  dailyRealtimeUpdates: number;
  dailyCacheHits: number;
}

function loadPersistedDailyTotals(): PersistedDailyTotals {
  const todayPt = getPacificDateId();
  try {
    if (typeof window !== 'undefined') {
      const raw = window.localStorage.getItem(METRICS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedDailyTotals>;
        if (parsed && parsed.pacificDateId === todayPt) {
          return {
            pacificDateId: todayPt,
            dailyReads: Number(parsed.dailyReads) || 0,
            dailyWrites: Number(parsed.dailyWrites) || 0,
            dailyDeletes: Number(parsed.dailyDeletes) || 0,
            dailyRealtimeUpdates: Number(parsed.dailyRealtimeUpdates) || 0,
            dailyCacheHits: Number(parsed.dailyCacheHits) || 0
          };
        }
      }
    }
  } catch {
    // ignore
  }
  return {
    pacificDateId: todayPt,
    dailyReads: 0,
    dailyWrites: 0,
    dailyDeletes: 0,
    dailyRealtimeUpdates: 0,
    dailyCacheHits: 0
  };
}

function savePersistedDailyTotals(totals: PersistedDailyTotals): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(METRICS_STORAGE_KEY, JSON.stringify(totals));
    }
  } catch {
    // ignore
  }
}

let dailyTotals: PersistedDailyTotals = loadPersistedDailyTotals();
let sessionReads = 0;
let sessionWrites = 0;
let sessionDeletes = 0;
let sessionRealtimeUpdates = 0;
let sessionCacheHits = 0;
let currentScreen = 'pipeline';
let currentOperation = 'Khởi tạo ứng dụng';

const activeListenersMap = new Map<string, string>();
const operationCountersMap = new Map<string, FirestoreOperationCounter>();
const metricsListeners = new Set<(snapshot: FirestoreDailyMetricsSnapshot) => void>();

function ensureCurrentPacificDay(): void {
  const todayPt = getPacificDateId();
  if (dailyTotals.pacificDateId !== todayPt) {
    dailyTotals = {
      pacificDateId: todayPt,
      dailyReads: 0,
      dailyWrites: 0,
      dailyDeletes: 0,
      dailyRealtimeUpdates: 0,
      dailyCacheHits: 0
    };
    savePersistedDailyTotals(dailyTotals);
  }
}

function getOrCreateOperationEntry(opLabel?: string): FirestoreOperationCounter {
  const label = opLabel || currentOperation || `Màn hình: ${currentScreen}`;
  const key = `${currentScreen}::${label}`;
  const existing = operationCountersMap.get(key);
  if (existing) {
    return existing;
  }
  const created: FirestoreOperationCounter = {
    operationKey: key,
    label,
    screen: currentScreen,
    reads: 0,
    writes: 0,
    deletes: 0,
    realtimeUpdates: 0,
    cacheHits: 0,
    lastUpdatedAt: new Date().toISOString()
  };
  operationCountersMap.set(key, created);
  return created;
}

function notifyMetricsListeners(): void {
  const snap = getFirestoreMetricsSnapshot();
  for (const listener of metricsListeners) {
    try {
      listener(snap);
    } catch {
      // ignore
    }
  }
}

export function setFirestoreActiveScreen(screen: string, defaultOperationLabel?: string): void {
  currentScreen = screen || 'pipeline';
  if (defaultOperationLabel) {
    currentOperation = defaultOperationLabel;
  }
  notifyMetricsListeners();
}

export function setFirestoreActiveOperation(operationLabel: string): void {
  if (!operationLabel) return;
  currentOperation = operationLabel;
  getOrCreateOperationEntry(operationLabel);
  notifyMetricsListeners();
}

export function getFirestoreActiveOperation(): string {
  return currentOperation;
}

/**
 * Ghi nhận lượt đọc Firestore.
 * Nếu fromCache === true thì KHÔNG tính vào reads tính phí mà tính vào cacheHits.
 * Với truy vấn getDocs trả về rỗng (0 doc), Firestore vẫn tính tối thiểu 1 lượt đọc.
 */
export function recordFirestoreRead(
  docCount = 1,
  options?: { fromCache?: boolean; operationLabel?: string }
): void {
  ensureCurrentPacificDay();
  const entry = getOrCreateOperationEntry(options?.operationLabel);
  entry.lastUpdatedAt = new Date().toISOString();

  if (options?.fromCache) {
    const hits = Math.max(1, docCount);
    sessionCacheHits += hits;
    dailyTotals.dailyCacheHits += hits;
    entry.cacheHits += hits;
    savePersistedDailyTotals(dailyTotals);
    notifyMetricsListeners();
    return;
  }

  const effectiveReads = Math.max(1, docCount);
  sessionReads += effectiveReads;
  dailyTotals.dailyReads += effectiveReads;
  entry.reads += effectiveReads;
  savePersistedDailyTotals(dailyTotals);
  notifyMetricsListeners();
}

/**
 * Ghi nhận cập nhật realtime từ onSnapshot.
 * Bỏ qua các snapshot có metadata.fromCache === true.
 */
export function recordFirestoreRealtimeUpdate(
  changedDocsCount = 1,
  options?: { fromCache?: boolean; operationLabel?: string }
): void {
  ensureCurrentPacificDay();
  const entry = getOrCreateOperationEntry(options?.operationLabel);
  entry.lastUpdatedAt = new Date().toISOString();

  if (options?.fromCache) {
    const hits = Math.max(1, changedDocsCount);
    sessionCacheHits += hits;
    dailyTotals.dailyCacheHits += hits;
    entry.cacheHits += hits;
    savePersistedDailyTotals(dailyTotals);
    notifyMetricsListeners();
    return;
  }

  if (changedDocsCount <= 0) return;
  sessionRealtimeUpdates += changedDocsCount;
  sessionReads += changedDocsCount;
  dailyTotals.dailyRealtimeUpdates += changedDocsCount;
  dailyTotals.dailyReads += changedDocsCount;
  entry.realtimeUpdates += changedDocsCount;
  entry.reads += changedDocsCount;
  savePersistedDailyTotals(dailyTotals);
  notifyMetricsListeners();
}

export function recordFirestoreWrite(
  writeCount = 1,
  options?: { operationLabel?: string }
): void {
  if (writeCount <= 0) return;
  trackFirestoreWriteForDevGuard(options?.operationLabel || currentOperation || 'firestoreWrite', writeCount);
  ensureCurrentPacificDay();
  const entry = getOrCreateOperationEntry(options?.operationLabel);
  entry.lastUpdatedAt = new Date().toISOString();

  sessionWrites += writeCount;
  dailyTotals.dailyWrites += writeCount;
  entry.writes += writeCount;
  savePersistedDailyTotals(dailyTotals);
  notifyMetricsListeners();
}

export function recordFirestoreDelete(
  deleteCount = 1,
  options?: { operationLabel?: string }
): void {
  if (deleteCount <= 0) return;
  ensureCurrentPacificDay();
  const entry = getOrCreateOperationEntry(options?.operationLabel);
  entry.lastUpdatedAt = new Date().toISOString();

  sessionDeletes += deleteCount;
  dailyTotals.dailyDeletes += deleteCount;
  entry.deletes += deleteCount;
  savePersistedDailyTotals(dailyTotals);
  notifyMetricsListeners();
}

export function registerActiveFirestoreListener(listenerId: string, path: string): void {
  activeListenersMap.set(listenerId, path);
  notifyMetricsListeners();
}

export function unregisterActiveFirestoreListener(listenerId: string): void {
  activeListenersMap.delete(listenerId);
  notifyMetricsListeners();
}

export function clearAllTrackedListeners(): void {
  activeListenersMap.clear();
  notifyMetricsListeners();
}

export function resetFirestoreSessionMetrics(options?: { resetDaily?: boolean }): void {
  sessionReads = 0;
  sessionWrites = 0;
  sessionDeletes = 0;
  sessionRealtimeUpdates = 0;
  sessionCacheHits = 0;
  operationCountersMap.clear();
  if (options?.resetDaily) {
    dailyTotals = {
      pacificDateId: getPacificDateId(),
      dailyReads: 0,
      dailyWrites: 0,
      dailyDeletes: 0,
      dailyRealtimeUpdates: 0,
      dailyCacheHits: 0
    };
    savePersistedDailyTotals(dailyTotals);
  }
  notifyMetricsListeners();
}

/**
 * Cho phép kiểm thử ngưỡng cảnh báo ngân sách (70% / 90%) mà không cần tạo hàng chục nghìn lệnh thật
 */
export function simulateFirestoreBudgetUsageForTest(params: {
  dailyReads?: number;
  dailyWrites?: number;
}): FirestoreDailyMetricsSnapshot {
  ensureCurrentPacificDay();
  if (typeof params.dailyReads === 'number') {
    dailyTotals.dailyReads = Math.max(0, params.dailyReads);
  }
  if (typeof params.dailyWrites === 'number') {
    dailyTotals.dailyWrites = Math.max(0, params.dailyWrites);
  }
  savePersistedDailyTotals(dailyTotals);
  notifyMetricsListeners();
  return getFirestoreMetricsSnapshot();
}

export function getFirestoreMetricsSnapshot(): FirestoreDailyMetricsSnapshot {
  ensureCurrentPacificDay();
  const flags = getFirebaseOptimizationFlags();
  const readLimit = FIREBASE_BUDGET_CONSTANTS.DAILY_READ_LIMIT;
  const writeLimit = FIREBASE_BUDGET_CONSTANTS.DAILY_WRITE_LIMIT;
  const deleteLimit = FIREBASE_BUDGET_CONSTANTS.DAILY_DELETE_LIMIT;

  const readUsagePct = Number(((dailyTotals.dailyReads / readLimit) * 100).toFixed(2));
  const writeUsagePct = Number(((dailyTotals.dailyWrites / writeLimit) * 100).toFixed(2));
  const maxPct = Math.max(readUsagePct, writeUsagePct);

  const isWarning70Pct =
    flags.enableBudgetWarning && maxPct >= FIREBASE_BUDGET_CONSTANTS.WARNING_THRESHOLD_PCT;
  const isCritical90Pct =
    flags.enableBudgetWarning && maxPct >= FIREBASE_BUDGET_CONSTANTS.CRITICAL_PAUSE_AUTOSAVE_PCT;

  return {
    pacificDateId: dailyTotals.pacificDateId,
    dailyReads: dailyTotals.dailyReads,
    dailyWrites: dailyTotals.dailyWrites,
    dailyDeletes: dailyTotals.dailyDeletes,
    dailyRealtimeUpdates: dailyTotals.dailyRealtimeUpdates,
    dailyCacheHits: dailyTotals.dailyCacheHits,
    sessionReads,
    sessionWrites,
    sessionDeletes,
    sessionRealtimeUpdates,
    sessionCacheHits,
    activeListenersCount: activeListenersMap.size,
    activeListenerPaths: Array.from(activeListenersMap.values()),
    currentScreen,
    currentOperation,
    readBudgetLimit: readLimit,
    writeBudgetLimit: writeLimit,
    deleteBudgetLimit: deleteLimit,
    readUsagePct,
    writeUsagePct,
    isWarning70Pct,
    isCritical90Pct,
    isAutoSavePaused: isCritical90Pct,
    byOperation: Array.from(operationCountersMap.values())
  };
}

export function subscribeFirestoreMetrics(
  listener: (snapshot: FirestoreDailyMetricsSnapshot) => void
): () => void {
  metricsListeners.add(listener);
  return () => {
    metricsListeners.delete(listener);
  };
}
