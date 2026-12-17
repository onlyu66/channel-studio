/**
 * Cấu hình công tắc tối ưu Gemini API (Mục 0 - Mục 7).
 * Mặc định BẬT cho các tối ưu Mục 2-6, trừ các mục được yêu cầu "mặc định TẮT":
 * - enableDailyTokenLimit: false (mặc định TẮT cho đến khi có baseline)
 * - enableExplicitCache: false (mặc định TẮT, chỉ dùng implicit caching tự động)
 * - enableEconomyMode: false (Chế độ tiết kiệm toàn cục, mặc định TẮT)
 * - enableFlexServiceTier: false (Mục 7, mặc định TẮT)
 * - enableBatchApi: false (Mục 7, mặc định TẮT)
 */

export interface OptimizationFlags {
  // Mục 1: Đo lường & hạn mức token
  enableUsageTracking: boolean;
  enableDailyTokenLimit: boolean; // Mặc định TẮT cho đến khi có baseline

  // Mục 2: Giảm token đầu vào (Context Projection & Minification)
  enableContextProjection: boolean;
  enableStripEmptyAndUpstreamMeta: boolean;
  enableCompactJson: boolean;
  enableStrictMaxInputGuard: boolean;

  // Mục 3: Sắp xếp prompt tận dụng Cache
  enableCacheFriendlyOrder: boolean;
  enableCanonicalByteOrder: boolean;
  enableExplicitCache: boolean; // Mặc định TẮT

  // Mục 4: Model, Thinking & Giới hạn đầu ra
  enableThinkingMapping: boolean;
  enableDynamicMaxOutputTokens: boolean;
  enableTruncatedOutputRecovery: boolean;
  enableEconomyMode: boolean; // Mặc định TẮT

  // Mục 5: Tránh gọi thừa
  enableDuplicateCallLock: boolean;
  enableResultReuseHash: boolean;
  enableLocalJsonRepair: boolean;
  enableQaSearchOffByDefault: boolean;
  enableSearchResultCache: boolean;
  enableSearchQueryCapHint: boolean;
  enableFirestoreChannelScope: boolean;

  // Mục 6: Độ tin cậy (tránh đốt hạn mức)
  enableSelectiveRetryWithJitter: boolean;
  enableConcurrencyQueue: boolean;
  enableCircuitBreaker: boolean;
  enableCancelAbort: boolean;

  // Mục 7: Tùy chọn chạy giá rẻ (Mặc định TẮT; chỉ làm khi Mục 8 đạt và người dùng yêu cầu)
  enableFlexServiceTier: boolean;
  enableBatchApi: boolean;
}

export const DEFAULT_OPTIMIZATION_FLAGS: OptimizationFlags = {
  // Mục 1
  enableUsageTracking: true,
  enableDailyTokenLimit: false, // Mặc định TẮT cho đến khi có baseline

  // Mục 2
  enableContextProjection: true,
  enableStripEmptyAndUpstreamMeta: true,
  enableCompactJson: true,
  enableStrictMaxInputGuard: true,

  // Mục 3
  enableCacheFriendlyOrder: true,
  enableCanonicalByteOrder: true,
  enableExplicitCache: false, // Mặc định TẮT

  // Mục 4
  enableThinkingMapping: true,
  enableDynamicMaxOutputTokens: true,
  enableTruncatedOutputRecovery: true,
  enableEconomyMode: false, // Mặc định TẮT

  // Mục 5
  enableDuplicateCallLock: true,
  enableResultReuseHash: true,
  enableLocalJsonRepair: true,
  enableQaSearchOffByDefault: true,
  enableSearchResultCache: true,
  enableSearchQueryCapHint: true,
  enableFirestoreChannelScope: true,

  // Mục 6
  enableSelectiveRetryWithJitter: true,
  enableConcurrencyQueue: true,
  enableCircuitBreaker: true,
  enableCancelAbort: true,

  // Mục 7
  enableFlexServiceTier: false, // Mặc định TẮT
  enableBatchApi: false // Mặc định TẮT
};

/**
 * Bộ hằng số ngưỡng cho các cơ chế tối ưu (Mục 1 - Mục 6).
 */
export const OPTIMIZATION_CONSTANTS = {
  /** Ngưỡng ký tự đầu vào tối đa sau khi chiếu ngữ cảnh (Mục 2 & 12 — khớp MAX_INPUT_CHARS trong .env.example) */
  MAX_INPUT_CHARS: 60000,
  /** Ngưỡng token tối thiểu của phần tiền tố tĩnh khi tạo explicit cache (Mục 3) */
  CACHE_MIN_TOKENS: 4096,
  /** Số ngày lưu kết quả Search theo (nền tảng, ngách, ngôn ngữ, chế độ) cho research & adapter (Mục 5b) */
  SEARCH_CACHE_DAYS: 7,
  /** Số truy vấn tìm kiếm tối đa gợi ý trong system instruction khi bật Search (Mục 5c) */
  MAX_SEARCH_QUERIES_HINT: 6,
  MAX_SEARCH_QUERIES_PER_CALL: 6,
  /** Số mục tối đa lấy từ Thư viện thắng đưa vào ngữ cảnh script & analytics (Mục 2) */
  MAX_WINNING_ITEMS_IN_CONTEXT: 3,
  WINNING_LIBRARY_MAX_ITEMS: 3,
  /** Giới hạn số lệnh gọi Gemini chạy song song trên toàn server (Mục 6) */
  MAX_CONCURRENT_CALLS: 3,
  /** Số lần thử lại tối đa cho lỗi tạm thời 429/5xx/TIMEOUT (Mục 6) */
  MAX_TRANSIENT_RETRIES: 1,
  /** Số lỗi tạm thời liên tiếp kích hoạt Circuit Breaker (Mục 6) */
  CIRCUIT_BREAKER_THRESHOLD: 5,
  CIRCUIT_BREAKER_FAILURE_THRESHOLD: 5,
  /** Cửa sổ thời gian theo dõi lỗi liên tiếp của Circuit Breaker: 2 phút (Mục 6) */
  CIRCUIT_BREAKER_WINDOW_MS: 2 * 60 * 1000,
  /** Thời gian tạm ngưng gọi khi Circuit Breaker mở: 60 giây (Mục 6) */
  CIRCUIT_BREAKER_PAUSE_MS: 60 * 1000,
  CIRCUIT_BREAKER_COOLDOWN_MS: 60 * 1000,
  /** Trần thời gian chờ tối đa khi retry lỗi 429/5xx: 20 giây (Mục 6) */
  MAX_RETRY_DELAY_MS: 20 * 1000,
  /** Hệ số nhân maxOutputTokens khi thử lại do bị cắt MAX_TOKENS (Mục 4) */
  TRUNCATED_TOKEN_MULTIPLIER: 1.5,
  /** Sàn và trần cho MAX_OUTPUT_TOKENS của các agent theo modelKey (Gemini 4 gộp thinking + output) */
  MIN_OUTPUT_TOKENS_FLOOR: 1024,
  MAX_OUTPUT_TOKENS_CEILING: {
    MODEL_LITE: 8192,
    MODEL_FLASH: 12288,
    MODEL_PRIMARY: 12288,
    MODEL_PRO: 16384
  },
  /** Hạn mức lượt chạy mặc định mỗi ngày (Mục 12) */
  DEFAULT_DAILY_RUN_LIMIT: 40,
  DEFAULT_GLOBAL_DAILY_RUN_LIMIT: 200,
  /** Hạn mức token/ngày mặc định mỗi người khi bật DAILY_TOKEN_LIMIT (Mục 1) */
  DEFAULT_DAILY_TOKEN_LIMIT: 500000,
  /** Ngưỡng cảnh báo % hạn mức token/ngày (Mục 1) */
  DAILY_TOKEN_WARN_RATIO: 0.8,
  /** Ngưỡng ký tự tối đa cho riêng khối <approved_context> để không bao giờ gây phình/cắt cụt tầng ràng buộc cứng */
  MAX_APPROVED_CONTEXT_CHARS: 16000,
  /** Phiên bản cấu trúc system instruction phục vụ tính khóa băm dùng lại kết quả (Mục 5) */
  SYSTEM_INSTRUCTION_VERSION: 'v8-precision-craft'
} as const;

let currentOptimizationFlags: OptimizationFlags = { ...DEFAULT_OPTIMIZATION_FLAGS };

export function getOptimizationFlags(): OptimizationFlags {
  return { ...currentOptimizationFlags };
}

export function updateOptimizationFlags(patch: Partial<OptimizationFlags>): OptimizationFlags {
  currentOptimizationFlags = {
    ...currentOptimizationFlags,
    ...patch
  };
  return { ...currentOptimizationFlags };
}

export function resetOptimizationFlagsToDefault(): OptimizationFlags {
  currentOptimizationFlags = { ...DEFAULT_OPTIMIZATION_FLAGS };
  return { ...currentOptimizationFlags };
}

/**
 * Chuyển nhanh toàn bộ công tắc Mục 2-6 sang chế độ BASELINE (tắt tối ưu prompt/model/cache, giữ đo lường Mục 1)
 * hoặc chế độ OPTIMIZED (bật mặc định Mục 2-6) để đo kiểm chứng công bằng.
 */
export function setBaselineMeasurementMode(isBaseline: boolean): OptimizationFlags {
  if (isBaseline) {
    currentOptimizationFlags = {
      ...DEFAULT_OPTIMIZATION_FLAGS,
      enableUsageTracking: true,
      enableContextProjection: false,
      enableStripEmptyAndUpstreamMeta: false,
      enableCompactJson: false,
      enableCacheFriendlyOrder: false,
      enableCanonicalByteOrder: false,
      enableThinkingMapping: false,
      enableDynamicMaxOutputTokens: false,
      enableQaSearchOffByDefault: false,
      enableSearchQueryCapHint: false
    };
  } else {
    currentOptimizationFlags = { ...DEFAULT_OPTIMIZATION_FLAGS };
  }
  return { ...currentOptimizationFlags };
}
