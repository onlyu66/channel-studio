import {
  AccountBudgetLedger,
  ChannelBudgetConfig,
  ChannelUsageBudgetLedger,
  MediaGenerationJob,
  SystemAppBudgetLedger
} from '../types/domain';
import { DEFAULT_PRODUCTION_MODE, ProductionModeId } from '../config/productionModes.config';

export type LedgerStorageBackend = 'admin_sdk' | 'memory_fallback';

let adminFirestoreInstance: FirebaseFirestore.Firestore | null = null;
let adminInitAttempted = false;
let activeBackend: LedgerStorageBackend = 'memory_fallback';

// Bộ nhớ đệm dự phòng (in-memory) khi môi trường dev cục bộ không cấu hình ADC/Service Account
const memoryBudgetConfigs = new Map<string, ChannelBudgetConfig>();
const memoryChannelLedgers = new Map<string, ChannelUsageBudgetLedger>();
const memoryAccountLedgers = new Map<string, AccountBudgetLedger>();
const memorySystemLedgers = new Map<string, SystemAppBudgetLedger>();
const memoryMediaJobs = new Map<string, MediaGenerationJob>();

// Khóa tuần tự hóa cục bộ cho chế độ memory_fallback để mô phỏng đúng hành vi atomic của runTransaction
let memoryTransactionQueue: Promise<unknown> = Promise.resolve();

function runInMemoryTransaction<T>(fn: () => Promise<T> | T): Promise<T> {
  const next = memoryTransactionQueue.then(() => fn());
  memoryTransactionQueue = next.catch(() => undefined);
  return next;
}

export async function getAdminFirestoreIfAvailable(): Promise<FirebaseFirestore.Firestore | null> {
  if (adminInitAttempted) {
    return adminFirestoreInstance;
  }
  adminInitAttempted = true;

  const hasCredentials = Boolean(
    process.env.GOOGLE_APPLICATION_CREDENTIALS ||
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
      process.env.K_SERVICE
  );

  if (!hasCredentials) {
    activeBackend = 'memory_fallback';
    return null;
  }

  try {
    const adminApp = await import('firebase-admin/app');
    const adminFirestore = await import('firebase-admin/firestore');
    let app: import('firebase-admin/app').App;
    if (adminApp.getApps().length === 0) {
      if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
        const certObj = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
        app = adminApp.initializeApp({
          credential: adminApp.cert(certObj)
        });
      } else {
        app = adminApp.initializeApp();
      }
    } else {
      app = adminApp.getApp();
    }
    let databaseId = process.env.FIRESTORE_DATABASE_ID || '(default)';
    try {
      const fs = await import('fs');
      const path = await import('path');
      const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
      if (fs.existsSync(cfgPath)) {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as {
          firestoreDatabaseId?: string;
        };
        if (parsed.firestoreDatabaseId) {
          databaseId = String(parsed.firestoreDatabaseId);
        }
      }
    } catch {
      // ignore config read error
    }
    const db =
      databaseId && databaseId !== '(default)'
        ? adminFirestore.getFirestore(app, databaseId)
        : adminFirestore.getFirestore(app);
    adminFirestoreInstance = db;
    activeBackend = 'admin_sdk';
    return db;
  } catch {
    activeBackend = 'memory_fallback';
    adminFirestoreInstance = null;
    return null;
  }
}

export function getLedgerBackendMode(): LedgerStorageBackend {
  return activeBackend;
}

export function getCurrentMonthIdVN(now: Date = new Date()): string {
  const vnTime = new Date(now.getTime() + 7 * 3600 * 1000);
  const y = vnTime.getUTCFullYear();
  const m = String(vnTime.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function getCurrentDateIdVN(now: Date = new Date()): string {
  const vnTime = new Date(now.getTime() + 7 * 3600 * 1000);
  const y = vnTime.getUTCFullYear();
  const m = String(vnTime.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vnTime.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function createDefaultChannelBudgetConfig(
  ownerId: string,
  channelId: string
): ChannelBudgetConfig {
  const nowIso = new Date().toISOString();
  return {
    id: 'current',
    ownerId,
    channelId,
    productionMode: DEFAULT_PRODUCTION_MODE,
    allowHighRes: false,
    allowPremiumTts: false,
    monthlyBudgetCapUsd: Number(process.env.DEFAULT_CHANNEL_MONTHLY_CAP_USD) || 15,
    singleVideoCapUsd: Number(process.env.DEFAULT_SINGLE_VIDEO_CAP_USD) || 2.5,
    dailyBudgetCapUsd: Number(process.env.DEFAULT_DAILY_CAP_USD) || 5,
    effectiveFrom: nowIso,
    updatedAt: nowIso
  };
}

export function createDefaultChannelUsageLedger(
  ownerId: string,
  channelId: string,
  monthId: string = getCurrentMonthIdVN()
): ChannelUsageBudgetLedger {
  return {
    id: monthId,
    ownerId,
    channelId,
    monthId,
    reservedUsd: 0,
    spentUsd: 0,
    byMediaKindUsd: {
      text: 0,
      image: 0,
      voice: 0,
      music: 0,
      video: 0
    },
    itemSpentUsdMap: {},
    updatedAt: new Date().toISOString()
  };
}

export function createDefaultAccountLedger(
  ownerId: string,
  monthId: string = getCurrentMonthIdVN()
): AccountBudgetLedger {
  return {
    id: monthId,
    ownerId,
    monthId,
    accountMonthlyCapUsd: Number(process.env.ACCOUNT_MONTHLY_HARD_CAP_USD) || 50,
    reservedUsd: 0,
    spentUsd: 0,
    updatedAt: new Date().toISOString()
  };
}

export function createDefaultSystemAppLedger(
  dateId: string = getCurrentDateIdVN()
): SystemAppBudgetLedger {
  return {
    id: dateId,
    dateId,
    appDailyCapUsd: Number(process.env.APP_DAILY_HARD_CAP_USD) || 25,
    reservedUsd: 0,
    spentUsd: 0,
    circuitBreakerTripped: false,
    updatedAt: new Date().toISOString()
  };
}

export async function getChannelBudgetConfigServer(
  ownerId: string,
  channelId: string
): Promise<ChannelBudgetConfig> {
  const key = `${ownerId}:${channelId}`;
  const db = await getAdminFirestoreIfAvailable();
  if (db) {
    try {
      const snap = await db
        .doc(`users/${ownerId}/channels/${channelId}/budgetConfig/current`)
        .get();
      if (snap.exists) {
        const data = snap.data() as Partial<ChannelBudgetConfig>;
        const def = createDefaultChannelBudgetConfig(ownerId, channelId);
        const merged: ChannelBudgetConfig = {
          ...def,
          ...data,
          id: 'current',
          ownerId,
          channelId
        };
        memoryBudgetConfigs.set(key, merged);
        return merged;
      }
    } catch {
      // Fallback sang bộ nhớ nếu không đọc được
    }
  }
  const existing = memoryBudgetConfigs.get(key);
  if (existing) return existing;
  const created = createDefaultChannelBudgetConfig(ownerId, channelId);
  memoryBudgetConfigs.set(key, created);
  return created;
}

export async function saveChannelBudgetConfigServer(
  ownerId: string,
  channelId: string,
  patch: Partial<{
    productionMode: ProductionModeId;
    allowHighRes: boolean;
    allowPremiumTts: boolean;
    monthlyBudgetCapUsd: number;
    singleVideoCapUsd: number;
    dailyBudgetCapUsd: number;
  }>
): Promise<ChannelBudgetConfig> {
  const current = await getChannelBudgetConfigServer(ownerId, channelId);
  const nowIso = new Date().toISOString();
  const modeChanged =
    patch.productionMode !== undefined && patch.productionMode !== current.productionMode;

  const updated: ChannelBudgetConfig = {
    ...current,
    ...(patch.productionMode !== undefined ? { productionMode: patch.productionMode } : {}),
    ...(patch.allowHighRes !== undefined ? { allowHighRes: Boolean(patch.allowHighRes) } : {}),
    ...(patch.allowPremiumTts !== undefined
      ? { allowPremiumTts: Boolean(patch.allowPremiumTts) }
      : {}),
    ...(typeof patch.monthlyBudgetCapUsd === 'number'
      ? { monthlyBudgetCapUsd: Math.max(0, patch.monthlyBudgetCapUsd) }
      : {}),
    ...(typeof patch.singleVideoCapUsd === 'number'
      ? { singleVideoCapUsd: Math.max(0, patch.singleVideoCapUsd) }
      : {}),
    ...(typeof patch.dailyBudgetCapUsd === 'number'
      ? { dailyBudgetCapUsd: Math.max(0, patch.dailyBudgetCapUsd) }
      : {}),
    effectiveFrom: modeChanged ? nowIso : current.effectiveFrom,
    updatedAt: nowIso
  };

  const key = `${ownerId}:${channelId}`;
  memoryBudgetConfigs.set(key, updated);

  const db = await getAdminFirestoreIfAvailable();
  if (db) {
    try {
      await db
        .doc(`users/${ownerId}/channels/${channelId}/budgetConfig/current`)
        .set(updated, { merge: true });
    } catch {
      // ignore fallback
    }
  }

  return updated;
}

export async function getChannelBudgetSummaryServer(
  ownerId: string,
  channelId: string
): Promise<{
  config: ChannelBudgetConfig;
  channelLedger: ChannelUsageBudgetLedger;
  accountLedger: AccountBudgetLedger;
  systemLedger: SystemAppBudgetLedger;
  backend: LedgerStorageBackend;
}> {
  const monthId = getCurrentMonthIdVN();
  const dateId = getCurrentDateIdVN();
  const config = await getChannelBudgetConfigServer(ownerId, channelId);

  const chKey = `${ownerId}:${channelId}:${monthId}`;
  const accKey = `${ownerId}:${monthId}`;

  const db = await getAdminFirestoreIfAvailable();
  if (db) {
    try {
      const [chSnap, accSnap, sysSnap] = await Promise.all([
        db.doc(`users/${ownerId}/channels/${channelId}/usageBudgets/${monthId}`).get(),
        db.doc(`users/${ownerId}/accountBudgets/${monthId}`).get(),
        db.doc(`system/appBudget_${dateId}`).get()
      ]);

      const chLedger = chSnap.exists
        ? ({
            ...createDefaultChannelUsageLedger(ownerId, channelId, monthId),
            ...(chSnap.data() as Partial<ChannelUsageBudgetLedger>)
          } as ChannelUsageBudgetLedger)
        : memoryChannelLedgers.get(chKey) ||
          createDefaultChannelUsageLedger(ownerId, channelId, monthId);

      const accLedger = accSnap.exists
        ? ({
            ...createDefaultAccountLedger(ownerId, monthId),
            ...(accSnap.data() as Partial<AccountBudgetLedger>)
          } as AccountBudgetLedger)
        : memoryAccountLedgers.get(accKey) || createDefaultAccountLedger(ownerId, monthId);

      const sysLedger = sysSnap.exists
        ? ({
            ...createDefaultSystemAppLedger(dateId),
            ...(sysSnap.data() as Partial<SystemAppBudgetLedger>)
          } as SystemAppBudgetLedger)
        : memorySystemLedgers.get(dateId) || createDefaultSystemAppLedger(dateId);

      return {
        config,
        channelLedger: chLedger,
        accountLedger: accLedger,
        systemLedger: sysLedger,
        backend: activeBackend
      };
    } catch {
      // fallback to memory
    }
  }

  const channelLedger =
    memoryChannelLedgers.get(chKey) ||
    createDefaultChannelUsageLedger(ownerId, channelId, monthId);
  const accountLedger =
    memoryAccountLedgers.get(accKey) || createDefaultAccountLedger(ownerId, monthId);
  const systemLedger =
    memorySystemLedgers.get(dateId) || createDefaultSystemAppLedger(dateId);

  return {
    config,
    channelLedger,
    accountLedger,
    systemLedger,
    backend: activeBackend
  };
}

export interface ReserveBudgetParams {
  ownerId: string;
  channelId: string;
  itemId: string;
  mediaKind: 'text' | 'image' | 'voice' | 'music' | 'video';
  estimatedUsd: number;
}

export interface ReserveBudgetResult {
  allowed: boolean;
  reservationId: string;
  reservedUsd: number;
  reasonVi?: string;
  exceededScope?: 'single_video' | 'channel_monthly' | 'account_monthly' | 'app_daily';
  channelLedger: ChannelUsageBudgetLedger;
}

/**
 * Đặt chỗ ngân sách nguyên tử (Reserve) trước khi gọi Gemini Media API.
 * Kiểm tra đồng thời 4 ngưỡng:
 * 1. Trần chi phí mỗi video (`singleVideoCapUsd`)
 * 2. Trần tháng của kênh (`monthlyBudgetCapUsd`)
 * 3. Trần tháng của tài khoản (`accountMonthlyCapUsd`)
 * 4. Cầu chì tổng chi toàn ứng dụng theo ngày (`appDailyCapUsd`)
 */
export async function reserveBudgetTransactional(
  params: ReserveBudgetParams
): Promise<ReserveBudgetResult> {
  const { ownerId, channelId, itemId, estimatedUsd } = params;
  const amount = Math.max(0, Number(estimatedUsd.toFixed(6)));
  const monthId = getCurrentMonthIdVN();
  const dateId = getCurrentDateIdVN();
  const reservationId = `res_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const config = await getChannelBudgetConfigServer(ownerId, channelId);

  return runInMemoryTransaction(async () => {
    const chKey = `${ownerId}:${channelId}:${monthId}`;
    const accKey = `${ownerId}:${monthId}`;

    const chLedger =
      memoryChannelLedgers.get(chKey) ||
      createDefaultChannelUsageLedger(ownerId, channelId, monthId);
    const accLedger =
      memoryAccountLedgers.get(accKey) || createDefaultAccountLedger(ownerId, monthId);
    const sysLedger =
      memorySystemLedgers.get(dateId) || createDefaultSystemAppLedger(dateId);

    const currentItemSpent = chLedger.itemSpentUsdMap[itemId] || 0;
    if (
      config.singleVideoCapUsd > 0 &&
      currentItemSpent + amount > config.singleVideoCapUsd + 1e-6
    ) {
      return {
        allowed: false,
        reservationId,
        reservedUsd: 0,
        exceededScope: 'single_video',
        reasonVi: `Vượt trần chi phí cho 1 video ($${(currentItemSpent + amount).toFixed(
          4
        )} > $${config.singleVideoCapUsd.toFixed(
          2
        )}). Bạn có thể tạo miễn phí bằng Google AI Pro (Gemini Web / Google Flow) rồi kéo thả vào ứng dụng.`,
        channelLedger: chLedger
      };
    }

    if (
      config.monthlyBudgetCapUsd > 0 &&
      chLedger.spentUsd + chLedger.reservedUsd + amount > config.monthlyBudgetCapUsd + 1e-6
    ) {
      return {
        allowed: false,
        reservationId,
        reservedUsd: 0,
        exceededScope: 'channel_monthly',
        reasonVi: `Vượt ngân sách tháng của kênh ($${(
          chLedger.spentUsd +
          chLedger.reservedUsd +
          amount
        ).toFixed(4)} > $${config.monthlyBudgetCapUsd.toFixed(
          2
        )}). Hãy chuyển sang chế độ "Tận dụng 100% Gói Google AI Pro ($0 phí Media API)" hoặc nâng hạn mức kênh.`,
        channelLedger: chLedger
      };
    }

    if (
      accLedger.accountMonthlyCapUsd > 0 &&
      accLedger.spentUsd + accLedger.reservedUsd + amount > accLedger.accountMonthlyCapUsd + 1e-6
    ) {
      return {
        allowed: false,
        reservationId,
        reservedUsd: 0,
        exceededScope: 'account_monthly',
        reasonVi: `Vượt trần ngân sách tháng của toàn tài khoản ($${accLedger.accountMonthlyCapUsd.toFixed(
          2
        )}).`,
        channelLedger: chLedger
      };
    }

    if (
      sysLedger.circuitBreakerTripped ||
      (sysLedger.appDailyCapUsd > 0 &&
        sysLedger.spentUsd + sysLedger.reservedUsd + amount > sysLedger.appDailyCapUsd + 1e-6)
    ) {
      sysLedger.circuitBreakerTripped = true;
      memorySystemLedgers.set(dateId, sysLedger);
      return {
        allowed: false,
        reservationId,
        reservedUsd: 0,
        exceededScope: 'app_daily',
        reasonVi: `Cầu chì bảo vệ ngân sách ngày của toàn hệ thống ($${sysLedger.appDailyCapUsd.toFixed(
          2
        )}/ngày) đã kích hoạt. Vui lòng sử dụng luồng Google AI Pro Thủ công.`,
        channelLedger: chLedger
      };
    }

    const nowIso = new Date().toISOString();
    chLedger.reservedUsd = Number((chLedger.reservedUsd + amount).toFixed(6));
    chLedger.updatedAt = nowIso;
    memoryChannelLedgers.set(chKey, chLedger);

    accLedger.reservedUsd = Number((accLedger.reservedUsd + amount).toFixed(6));
    accLedger.updatedAt = nowIso;
    memoryAccountLedgers.set(accKey, accLedger);

    sysLedger.reservedUsd = Number((sysLedger.reservedUsd + amount).toFixed(6));
    sysLedger.updatedAt = nowIso;
    memorySystemLedgers.set(dateId, sysLedger);

    const db = await getAdminFirestoreIfAvailable();
    if (db) {
      try {
        await Promise.all([
          db
            .doc(`users/${ownerId}/channels/${channelId}/usageBudgets/${monthId}`)
            .set(chLedger, { merge: true }),
          db.doc(`users/${ownerId}/accountBudgets/${monthId}`).set(accLedger, { merge: true }),
          db.doc(`system/appBudget_${dateId}`).set(sysLedger, { merge: true })
        ]);
      } catch {
        // ignore fallback
      }
    }

    return {
      allowed: true,
      reservationId,
      reservedUsd: amount,
      channelLedger: { ...chLedger }
    };
  });
}

/**
 * Quyết toán (Settle) sau khi cuộc gọi Gemini Media API thành công:
 * Giải phóng `reservedUsd` và cộng `actualUsd` vào `spentUsd`, `byMediaKindUsd` và `itemSpentUsdMap`.
 */
export async function settleBudgetTransactional(params: {
  ownerId: string;
  channelId: string;
  itemId: string;
  mediaKind: 'text' | 'image' | 'voice' | 'music' | 'video';
  reservedUsd: number;
  actualUsd: number;
}): Promise<ChannelUsageBudgetLedger> {
  const { ownerId, channelId, itemId, mediaKind, reservedUsd, actualUsd } = params;
  const monthId = getCurrentMonthIdVN();
  const dateId = getCurrentDateIdVN();

  return runInMemoryTransaction(async () => {
    const chKey = `${ownerId}:${channelId}:${monthId}`;
    const accKey = `${ownerId}:${monthId}`;

    const chLedger =
      memoryChannelLedgers.get(chKey) ||
      createDefaultChannelUsageLedger(ownerId, channelId, monthId);
    const accLedger =
      memoryAccountLedgers.get(accKey) || createDefaultAccountLedger(ownerId, monthId);
    const sysLedger =
      memorySystemLedgers.get(dateId) || createDefaultSystemAppLedger(dateId);

    const safeReserved = Math.max(0, reservedUsd);
    const safeActual = Math.max(0, actualUsd);
    const nowIso = new Date().toISOString();

    chLedger.reservedUsd = Number(Math.max(0, chLedger.reservedUsd - safeReserved).toFixed(6));
    chLedger.spentUsd = Number((chLedger.spentUsd + safeActual).toFixed(6));
    chLedger.byMediaKindUsd[mediaKind] = Number(
      ((chLedger.byMediaKindUsd[mediaKind] || 0) + safeActual).toFixed(6)
    );
    chLedger.itemSpentUsdMap[itemId] = Number(
      ((chLedger.itemSpentUsdMap[itemId] || 0) + safeActual).toFixed(6)
    );
    chLedger.updatedAt = nowIso;
    memoryChannelLedgers.set(chKey, chLedger);

    accLedger.reservedUsd = Number(Math.max(0, accLedger.reservedUsd - safeReserved).toFixed(6));
    accLedger.spentUsd = Number((accLedger.spentUsd + safeActual).toFixed(6));
    accLedger.updatedAt = nowIso;
    memoryAccountLedgers.set(accKey, accLedger);

    sysLedger.reservedUsd = Number(Math.max(0, sysLedger.reservedUsd - safeReserved).toFixed(6));
    sysLedger.spentUsd = Number((sysLedger.spentUsd + safeActual).toFixed(6));
    sysLedger.updatedAt = nowIso;
    memorySystemLedgers.set(dateId, sysLedger);

    const db = await getAdminFirestoreIfAvailable();
    if (db) {
      try {
        await Promise.all([
          db
            .doc(`users/${ownerId}/channels/${channelId}/usageBudgets/${monthId}`)
            .set(chLedger, { merge: true }),
          db.doc(`users/${ownerId}/accountBudgets/${monthId}`).set(accLedger, { merge: true }),
          db.doc(`system/appBudget_${dateId}`).set(sysLedger, { merge: true })
        ]);
      } catch {
        // ignore
      }
    }

    return { ...chLedger };
  });
}

/**
 * Hoàn trả toàn bộ `reservedUsd` (Release) khi cuộc gọi Gemini Media API gặp lỗi hoặc bị hủy.
 */
export async function releaseBudgetTransactional(params: {
  ownerId: string;
  channelId: string;
  reservedUsd: number;
}): Promise<ChannelUsageBudgetLedger> {
  const { ownerId, channelId, reservedUsd } = params;
  const monthId = getCurrentMonthIdVN();
  const dateId = getCurrentDateIdVN();

  return runInMemoryTransaction(async () => {
    const chKey = `${ownerId}:${channelId}:${monthId}`;
    const accKey = `${ownerId}:${monthId}`;

    const chLedger =
      memoryChannelLedgers.get(chKey) ||
      createDefaultChannelUsageLedger(ownerId, channelId, monthId);
    const accLedger =
      memoryAccountLedgers.get(accKey) || createDefaultAccountLedger(ownerId, monthId);
    const sysLedger =
      memorySystemLedgers.get(dateId) || createDefaultSystemAppLedger(dateId);

    const safeReserved = Math.max(0, reservedUsd);
    const nowIso = new Date().toISOString();

    chLedger.reservedUsd = Number(Math.max(0, chLedger.reservedUsd - safeReserved).toFixed(6));
    chLedger.updatedAt = nowIso;
    memoryChannelLedgers.set(chKey, chLedger);

    accLedger.reservedUsd = Number(Math.max(0, accLedger.reservedUsd - safeReserved).toFixed(6));
    accLedger.updatedAt = nowIso;
    memoryAccountLedgers.set(accKey, accLedger);

    sysLedger.reservedUsd = Number(Math.max(0, sysLedger.reservedUsd - safeReserved).toFixed(6));
    sysLedger.updatedAt = nowIso;
    memorySystemLedgers.set(dateId, sysLedger);

    const db = await getAdminFirestoreIfAvailable();
    if (db) {
      try {
        await Promise.all([
          db
            .doc(`users/${ownerId}/channels/${channelId}/usageBudgets/${monthId}`)
            .set(chLedger, { merge: true }),
          db.doc(`users/${ownerId}/accountBudgets/${monthId}`).set(accLedger, { merge: true }),
          db.doc(`system/appBudget_${dateId}`).set(sysLedger, { merge: true })
        ]);
      } catch {
        // ignore
      }
    }

    return { ...chLedger };
  });
}

export async function saveMediaJobServer(job: MediaGenerationJob): Promise<MediaGenerationJob> {
  memoryMediaJobs.set(job.id, job);
  const db = await getAdminFirestoreIfAvailable();
  if (db) {
    try {
      await db
        .doc(`users/${job.ownerId}/channels/${job.channelId}/mediaJobs/${job.id}`)
        .set(job, { merge: true });
    } catch {
      // ignore
    }
  }
  return job;
}

export async function getMediaJobServer(
  ownerId: string,
  channelId: string,
  jobId: string
): Promise<MediaGenerationJob | null> {
  const cached = memoryMediaJobs.get(jobId);
  if (cached && cached.ownerId === ownerId) return cached;
  const db = await getAdminFirestoreIfAvailable();
  if (db) {
    try {
      const snap = await db.doc(`users/${ownerId}/channels/${channelId}/mediaJobs/${jobId}`).get();
      if (snap.exists) {
        const job = snap.data() as MediaGenerationJob;
        memoryMediaJobs.set(job.id, job);
        return job;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export async function listChannelMediaJobsServer(
  ownerId: string,
  channelId: string,
  itemId?: string
): Promise<MediaGenerationJob[]> {
  const list: MediaGenerationJob[] = [];
  for (const job of memoryMediaJobs.values()) {
    if (
      job.ownerId === ownerId &&
      job.channelId === channelId &&
      (!itemId || job.itemId === itemId)
    ) {
      list.push(job);
    }
  }
  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function resetMemoryLedgersForTest(): void {
  memoryBudgetConfigs.clear();
  memoryChannelLedgers.clear();
  memoryAccountLedgers.clear();
  memorySystemLedgers.clear();
  memoryMediaJobs.clear();
}
