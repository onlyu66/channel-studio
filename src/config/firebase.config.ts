export interface FirebaseOptimizationFlags {
  /** Bật bộ nhớ đệm trong phiên cho dữ liệu ít đổi (hồ sơ kênh, hồ sơ nền tảng, cài đặt agent) */
  enableSessionCache: boolean;
  /** Bật bộ nhớ đệm bền vững IndexedDB (persistentLocalCache + persistentMultipleTabManager) */
  enablePersistentLocalCache: boolean;
  /** Dùng tài liệu tóm tắt channels/{id}/state/pipeline thay vì đọc cả 4 subcollection khi mở kênh */
  enablePipelineStateSummaryDoc: boolean;
  /** Tính trạng thái lỗi thời (stale) lúc đọc dựa trên basedOn & platformIdAtCreation thay vì ghi đè hàng loạt */
  enableReadTimeStaleness: boolean;
  /** Gộp các lệnh ghi liên quan bằng writeBatch (duyệt Planner, nhập JSON, đồng bộ lần đầu) */
  enableBatchWrites: boolean;
  /** Debounce 1.5s + kiểm tra dirty (chỉ ghi khi thực sự đổi và chỉ gửi trường thay đổi) */
  enableFormSaveDebounce: boolean;
  /** Giới hạn tối đa 2 listener onSnapshot (danh sách kênh + state/pipeline kênh đang mở) */
  enableSelectiveListeners: boolean;
  /** Cảnh báo ngân sách đọc/ghi ở ngưỡng 70% và 90% (tạm dừng auto-save ở 90%) */
  enableBudgetWarning: boolean;
  /** Tắt việc ghi nhân 3 vào bộ sưu tập logs_diagnostic trên Firestore cho mỗi lệnh ghi thông thường */
  suppressDiagnosticWriteAmplification: boolean;
}

export const FIREBASE_BUDGET_CONSTANTS = {
  /** Hạn mức tham chiếu gói miễn phí theo ngày (múi giờ America/Los_Angeles) */
  DAILY_READ_LIMIT: 50_000,
  DAILY_WRITE_LIMIT: 20_000,
  DAILY_DELETE_LIMIT: 20_000,
  WARNING_THRESHOLD_PCT: 70,
  CRITICAL_PAUSE_AUTOSAVE_PCT: 90,
  /** Thời gian debounce khi lưu biểu mẫu (ms) */
  FORM_SAVE_DEBOUNCE_MS: 1500,
  /** Số lượng listener tối đa được phép mở đồng thời */
  MAX_CONCURRENT_LISTENERS: 2,
  /** Giới hạn phân trang mặc định cho truy vấn danh sách */
  DEFAULT_LIST_LIMIT: 20,
  CALENDAR_PAGE_LIMIT: 35,
  VERSION_HISTORY_LIMIT: 10,
  MAX_VERSIONS_PER_AGENT_STEP: 5,
  DIAGNOSTIC_LOG_TTL_DAYS: 14
} as const;

export const FIREBASE_OPTIMIZATION_CONSTANTS = FIREBASE_BUDGET_CONSTANTS;


export const DEFAULT_FIREBASE_OPTIMIZATION_FLAGS: FirebaseOptimizationFlags = {
  enableSessionCache: true,
  enablePersistentLocalCache: true,
  enablePipelineStateSummaryDoc: true,
  enableReadTimeStaleness: true,
  enableBatchWrites: true,
  enableFormSaveDebounce: true,
  enableSelectiveListeners: true,
  enableBudgetWarning: true,
  suppressDiagnosticWriteAmplification: true
};

export const BASELINE_FIREBASE_OPTIMIZATION_FLAGS: FirebaseOptimizationFlags = {
  enableSessionCache: false,
  enablePersistentLocalCache: false,
  enablePipelineStateSummaryDoc: false,
  enableReadTimeStaleness: false,
  enableBatchWrites: false,
  enableFormSaveDebounce: false,
  enableSelectiveListeners: false,
  enableBudgetWarning: true,
  suppressDiagnosticWriteAmplification: false
};

const FIREBASE_FLAGS_STORAGE_KEY = 'channel_studio_firebase_opt_flags_v1';

let runtimeFirebaseFlags: FirebaseOptimizationFlags = loadInitialFirebaseFlags();

function loadInitialFirebaseFlags(): FirebaseOptimizationFlags {
  try {
    if (typeof window !== 'undefined') {
      const raw = window.localStorage.getItem(FIREBASE_FLAGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<FirebaseOptimizationFlags>;
        return { ...DEFAULT_FIREBASE_OPTIMIZATION_FLAGS, ...parsed };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_FIREBASE_OPTIMIZATION_FLAGS };
}

const flagListeners = new Set<(flags: FirebaseOptimizationFlags) => void>();

export function getFirebaseOptimizationFlags(): FirebaseOptimizationFlags {
  return { ...runtimeFirebaseFlags };
}

export function setFirebaseOptimizationFlags(
  partial: Partial<FirebaseOptimizationFlags>
): FirebaseOptimizationFlags {
  runtimeFirebaseFlags = {
    ...runtimeFirebaseFlags,
    ...partial
  };
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(
        FIREBASE_FLAGS_STORAGE_KEY,
        JSON.stringify(runtimeFirebaseFlags)
      );
    }
  } catch {
    // ignore
  }
  for (const listener of flagListeners) {
    try {
      listener(getFirebaseOptimizationFlags());
    } catch {
      // ignore
    }
  }
  return getFirebaseOptimizationFlags();
}

export function setFirebaseBaselineMode(isBaseline: boolean): FirebaseOptimizationFlags {
  return setFirebaseOptimizationFlags(
    isBaseline ? BASELINE_FIREBASE_OPTIMIZATION_FLAGS : DEFAULT_FIREBASE_OPTIMIZATION_FLAGS
  );
}

export function subscribeFirebaseOptimizationFlags(
  listener: (flags: FirebaseOptimizationFlags) => void
): () => void {
  flagListeners.add(listener);
  return () => {
    flagListeners.delete(listener);
  };
}
