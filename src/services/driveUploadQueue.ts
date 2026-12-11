import { DriveFileTypeFolderKey, DriveMediaAsset } from '../types/domain';
import {
  DRIVE_FILE_TYPE_FOLDERS,
  DriveContentStatusPrefix,
  DriveDuplicateFolderGroup,
  DriveFileTypeFolderMeta,
  DriveRemoteFolderState,
  DriveSubfolderMetadata,
  ROOT_STUDIO_FOLDER_NAME,
  buildDriveAssetHierarchyPreview,
  buildStandardizedDriveFileName,
  clearVerifiedSessionFolderIds,
  discoverExistingRemoteDriveFileForAsset,
  downloadDriveFileBlob,
  ensureChannelItemDriveFolderHierarchy,
  formatDriveDateFolderName,
  formatDriveSubfolderWithStatusPrefix,
  getCachedDriveFolderId,
  getDriveFolderStructure,
  hasValidDriveToken,
  inspectChannelDriveDuplicateFolders,
  invalidateCachedFolderId,
  loadDriveFileAsBlobUrl,
  mergeAndTrashDuplicateDriveFolderGroup,
  moveDriveFileToFolder,
  moveDriveFileToTrash,
  prewarmChannelDayDriveFolders,
  registerChannelDriveName,
  rememberLocalBlobUrlForDriveFile,
  requestGoogleDriveAccessToken,
  resolveDriveContentStatusMeta,
  resolveDriveFileTypeFolder,
  resolveRegisteredChannelDriveName,
  resolveRemoteDriveFolderTypeKey,
  revokeDriveFileBlobCache,
  uploadBlobToGoogleDrive,
  verifyDriveFileExistsOnDrive,
  verifyDriveFolderStillAliveRemote
} from './googleDriveService';
import {
  auth,
  deleteOutputDriveMediaAssetDoc,
  loadOutputDriveMediaAssets,
  saveOutputDriveMediaAsset
} from '../firebase';
import {
  ChannelDriveSyncAuditReport,
  DriveAssetAuditRow,
  classifyDriveAssetAuditRow,
  extractDayNumberFromFileName,
  summarizeDriveSyncAuditRows
} from '../utils/driveSyncAuditHelper';

export const MEDIA_ASSETS_META_STORAGE_KEY = 'channel_studio_media_assets_meta_v1';
export const MEDIA_SMALL_BLOBS_STORAGE_KEY = 'channel_studio_media_small_blobs_v1';
const MEDIA_IDB_NAME = 'channel_studio_media_idb_v1';
const MEDIA_IDB_STORE = 'media_blobs';
const MAX_SMALL_BLOB_BYTES = 192 * 1024; // 192 KB cho bộ đệm khôi phục tức thì (sync) & môi trường test

export interface QueuedDriveUploadItem {
  asset: DriveMediaAsset;
  blob: Blob;
  channelName: string;
  day: number;
  topic: string;
  date?: string;
  contentStatus?: string | null;
  retries: number;
}

interface PersistedQueueContext {
  channelName: string;
  day: number;
  topic: string;
  date?: string;
  contentStatus?: string | null;
}

const IDB_OPERATION_TIMEOUT_MS = 4000;
const FIRESTORE_META_SAVE_TIMEOUT_MS = 4000;

function withTimeout<T>(promise: Promise<T>, ms: number, timeoutMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function persistAssetMetaToFirestoreSafe(asset: DriveMediaAsset): Promise<void> {
  const effectiveUid = auth.currentUser?.uid || asset.ownerId;
  if (!auth.currentUser || !effectiveUid || effectiveUid === 'local') return;
  try {
    await withTimeout(
      saveOutputDriveMediaAsset({
        uid: effectiveUid,
        channelId: asset.channelId,
        outputId: asset.outputId,
        asset: { ...asset, ownerId: effectiveUid },
        silent: true
      }),
      FIRESTORE_META_SAVE_TIMEOUT_MS,
      'Lưu siêu dữ liệu Firestore quá thời gian chờ.'
    );
  } catch {
    // Không chặn hoặc làm hỏng luồng đồng bộ Google Drive khi Firestore chậm/ngoại tuyến
  }
}

interface PersistedPendingReplaceEntry {
  driveFileId: string;
  driveFolderId?: string | null;
  extraFileIds?: string[];
}

interface PersistedMetaPayload {
  itemsByKey: Record<string, DriveMediaAsset[]>;
  queueContextBySlot: Record<string, PersistedQueueContext>;
  deletedSlotsByKey?: Record<string, number>;
  pendingReplaceBySlot?: Record<string, PersistedPendingReplaceEntry>;
}

interface PersistedSmallBlobEntry {
  mimeType: string;
  base64: string;
  updatedAt: string;
}

interface IndexedDbBlobRecord {
  slotStoreKey: string;
  assetId: string;
  channelId: string;
  itemId: string;
  slotKey: string;
  mimeType: string;
  fileName: string;
  bytes: Uint8Array;
  updatedAt: string;
}

type QueueSubscriber = (items: QueuedDriveUploadItem[]) => void;
type ItemMediaSubscriber = (
  assets: DriveMediaAsset[],
  previewUrls: Record<string, string>
) => void;
type ChannelMediaSubscriber = (assets: DriveMediaAsset[]) => void;

const uploadQueue = new Map<string, QueuedDriveUploadItem>();
const localPreviewUrls = new Map<string, string>();
const localPreviewBlobs = new Map<string, Blob>();
const itemAssetsStore = new Map<string, DriveMediaAsset[]>();
const queueContextStore = new Map<string, PersistedQueueContext>();
const calendarItemContextRegistry = new Map<string, PersistedQueueContext>();
const deletedSlotTombstones = new Map<string, number>();
const deletedAssetIdTombstones = new Set<string>();
const pendingReplaceDriveBySlot = new Map<string, PersistedPendingReplaceEntry>();
const hydratedItemKeys = new Set<string>();
const pendingHydrations = new Map<string, Promise<DriveMediaAsset[]>>();
const inFlightReconciliations = new Map<string, Promise<DriveReconciliationResult>>();
const lastReconciliationAtMs = new Map<string, number>();
const itemSubscribers = new Map<string, Set<ItemMediaSubscriber>>();
const channelSubscribers = new Map<string, Set<ChannelMediaSubscriber>>();
const subscribers = new Set<QueueSubscriber>();
let isProcessingQueue = false;
let hasLoadedMetaFromStorage = false;
let hasRegisteredStorageListener = false;

function getItemStoreKey(channelId: string, itemId: string): string {
  return `${channelId}::${itemId}`;
}

/**
 * Đăng ký ngữ cảnh lịch sản xuất (`day`, `topic`, `date`, `contentStatus`) cho toàn bộ mục lịch của kênh
 * để cơ chế đối soát 2 chiều & kiểm toán Drive luôn tính đúng tên tệp chuẩn (`D01_<slotKey>`) kể cả sau khi F5 tải lại trang.
 */
export function registerChannelCalendarItemsContext(
  channelId: string,
  channelName: string,
  items?: Array<{
    id: string;
    day: number;
    topic: string;
    status?: string | null;
    publishedAt?: string | null;
    createdAt?: string | null;
  }>
): void {
  if (!channelId || !Array.isArray(items) || items.length === 0) return;
  if (channelName) {
    registerChannelDriveName(channelId, channelName);
  }
  for (const item of items) {
    if (!item?.id) continue;
    calendarItemContextRegistry.set(getItemStoreKey(channelId, item.id), {
      channelName: channelName || resolveRegisteredChannelDriveName(channelId),
      day: Number(item.day) || 1,
      topic: item.topic || '',
      date: formatDriveDateFolderName(item.publishedAt || item.createdAt),
      contentStatus: item.status ?? null
    });
  }
}

function resolveAssetCalendarContext(
  asset: DriveMediaAsset,
  override?: {
    channelName?: string;
    day?: number;
    topic?: string;
    date?: Date | string | number | null;
    contentStatus?: string | null;
  }
): {
  channelName: string;
  day: number;
  topic: string;
  date: string;
  contentStatus: string | null;
} {
  const slotStoreKey = getSlotPreviewKey(asset.channelId, asset.itemId, asset.slotKey);
  const savedSlotCtx = queueContextStore.get(slotStoreKey);
  const queuedEntry = uploadQueue.get(asset.id);
  const registeredItemCtx = calendarItemContextRegistry.get(
    getItemStoreKey(asset.channelId, asset.itemId)
  );
  const extractedDay =
    extractDayNumberFromFileName(asset.driveFileName) ||
    extractDayNumberFromFileName(asset.fileName) ||
    1;

  const channelName = resolveRegisteredChannelDriveName(
    asset.channelId,
    override?.channelName ||
      queuedEntry?.channelName ||
      savedSlotCtx?.channelName ||
      registeredItemCtx?.channelName
  );
  const day =
    (typeof override?.day === 'number' && override.day > 0 ? override.day : 0) ||
    queuedEntry?.day ||
    savedSlotCtx?.day ||
    registeredItemCtx?.day ||
    extractedDay;
  const topic =
    override?.topic ||
    queuedEntry?.topic ||
    savedSlotCtx?.topic ||
    registeredItemCtx?.topic ||
    asset.fileName;
  const date = formatDriveDateFolderName(
    override?.date ||
      queuedEntry?.date ||
      savedSlotCtx?.date ||
      registeredItemCtx?.date ||
      asset.createdAt
  );
  const contentStatus =
    override?.contentStatus !== undefined
      ? override.contentStatus
      : queuedEntry?.contentStatus ??
        savedSlotCtx?.contentStatus ??
        registeredItemCtx?.contentStatus ??
        null;

  return { channelName, day, topic, date, contentStatus };
}

function getSlotPreviewKey(channelId: string, itemId: string, slotKey: string): string {
  return `slot::${channelId}::${itemId}::${slotKey}`;
}

function getBrowserLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore
  }
  return null;
}

function encodeBytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return typeof btoa === 'function' ? btoa(binary) : '';
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }
  if (typeof atob === 'function') {
    const binary = atob(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }
  return new Uint8Array(0);
}

function ensureCrossTabStorageSyncListener(): void {
  if (hasRegisteredStorageListener) return;
  try {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
      return;
    }
    hasRegisteredStorageListener = true;
    window.addEventListener('storage', (event: StorageEvent) => {
      if (event.key !== MEDIA_ASSETS_META_STORAGE_KEY) return;
      itemAssetsStore.clear();
      queueContextStore.clear();
      deletedSlotTombstones.clear();
      pendingReplaceDriveBySlot.clear();
      hasLoadedMetaFromStorage = false;
      ensureMetaLoadedFromStorage();

      for (const itemKey of Array.from(itemSubscribers.keys())) {
        const sepIdx = itemKey.indexOf('::');
        if (sepIdx > 0) {
          notifyItemSubscribers(itemKey.slice(0, sepIdx), itemKey.slice(sepIdx + 2));
        }
      }
      for (const [cid, subs] of channelSubscribers.entries()) {
        if (subs && subs.size > 0) {
          const all = getAllChannelMediaAssets(cid);
          for (const cb of subs) {
            try {
              cb(all);
            } catch {
              // ignore
            }
          }
        }
      }
      notifySubscribers();
    });
  } catch {
    // ignore in non-DOM test envs
  }
}

function ensureMetaLoadedFromStorage(): void {
  ensureCrossTabStorageSyncListener();
  if (hasLoadedMetaFromStorage) return;
  hasLoadedMetaFromStorage = true;
  const storage = getBrowserLocalStorage();
  if (!storage) return;
  try {
    const raw = storage.getItem(MEDIA_ASSETS_META_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<PersistedMetaPayload>;
    if (parsed.itemsByKey && typeof parsed.itemsByKey === 'object') {
      for (const [key, list] of Object.entries(parsed.itemsByKey)) {
        if (Array.isArray(list) && list.length > 0 && !itemAssetsStore.has(key)) {
          itemAssetsStore.set(key, list);
        }
      }
    }
    if (parsed.queueContextBySlot && typeof parsed.queueContextBySlot === 'object') {
      for (const [slotKey, ctx] of Object.entries(parsed.queueContextBySlot)) {
        if (ctx && typeof ctx === 'object') {
          queueContextStore.set(slotKey, ctx);
        }
      }
    }
    if (parsed.deletedSlotsByKey && typeof parsed.deletedSlotsByKey === 'object') {
      for (const [slotKey, deletedAt] of Object.entries(parsed.deletedSlotsByKey)) {
        if (typeof deletedAt === 'number' && Number.isFinite(deletedAt)) {
          deletedSlotTombstones.set(slotKey, deletedAt);
        }
      }
    }
    if (parsed.pendingReplaceBySlot && typeof parsed.pendingReplaceBySlot === 'object') {
      for (const [slotKey, entry] of Object.entries(parsed.pendingReplaceBySlot)) {
        if (entry && typeof entry === 'object' && typeof entry.driveFileId === 'string' && entry.driveFileId) {
          pendingReplaceDriveBySlot.set(slotKey, {
            driveFileId: entry.driveFileId,
            driveFolderId: entry.driveFolderId || null,
            extraFileIds: Array.isArray(entry.extraFileIds) ? entry.extraFileIds : undefined
          });
        }
      }
    }
  } catch {
    // ignore malformed storage
  }
}

function persistMetaToStorage(): void {
  const storage = getBrowserLocalStorage();
  if (!storage) return;
  try {
    const itemsByKey: Record<string, DriveMediaAsset[]> = {};
    for (const [key, list] of itemAssetsStore.entries()) {
      if (list.length > 0) {
        itemsByKey[key] = list;
      }
    }
    const queueContextBySlot: Record<string, PersistedQueueContext> = {};
    for (const [slotKey, ctx] of queueContextStore.entries()) {
      queueContextBySlot[slotKey] = ctx;
    }
    const deletedSlotsByKey: Record<string, number> = {};
    for (const [slotKey, deletedAt] of deletedSlotTombstones.entries()) {
      deletedSlotsByKey[slotKey] = deletedAt;
    }
    const pendingReplaceBySlot: Record<string, PersistedPendingReplaceEntry> = {};
    for (const [slotKey, entry] of pendingReplaceDriveBySlot.entries()) {
      if (entry && entry.driveFileId) {
        pendingReplaceBySlot[slotKey] = entry;
      }
    }
    const payload: PersistedMetaPayload = {
      itemsByKey,
      queueContextBySlot,
      deletedSlotsByKey,
      pendingReplaceBySlot
    };
    storage.setItem(MEDIA_ASSETS_META_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore quota error
  }
}

function readSmallBlobsMapFromStorage(): Record<string, PersistedSmallBlobEntry> {
  const storage = getBrowserLocalStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(MEDIA_SMALL_BLOBS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, PersistedSmallBlobEntry>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeSmallBlobsMapToStorage(map: Record<string, PersistedSmallBlobEntry>): void {
  const storage = getBrowserLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(MEDIA_SMALL_BLOBS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Nếu đầy bộ nhớ localStorage, giữ lại 6 tệp mới nhất
    try {
      const entries = Object.entries(map).sort((a, b) =>
        String(b[1]?.updatedAt || '').localeCompare(String(a[1]?.updatedAt || ''))
      );
      const trimmed = Object.fromEntries(entries.slice(0, 6));
      storage.setItem(MEDIA_SMALL_BLOBS_STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      // ignore
    }
  }
}

function tryRestoreSmallBlobSynchronously(
  assetId: string,
  slotLookup?: { channelId: string; itemId: string; slotKey: string }
): string | null {
  const map = readSmallBlobsMapFromStorage();
  const slotPreviewKey = slotLookup
    ? getSlotPreviewKey(slotLookup.channelId, slotLookup.itemId, slotLookup.slotKey)
    : '';
  const entry = (slotPreviewKey && map[slotPreviewKey]) || map[assetId];
  if (!entry || !entry.base64) return null;
  try {
    const bytes = decodeBase64ToBytes(entry.base64);
    if (bytes.byteLength === 0) return null;
    const blob = new Blob([bytes as unknown as BlobPart], {
      type: entry.mimeType || 'application/octet-stream'
    });
    return setLocalPreviewBlobForAsset(assetId, blob, slotLookup);
  } catch {
    return null;
  }
}

function openMediaIndexedDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(db);
    };
    const timer = setTimeout(() => finish(null), IDB_OPERATION_TIMEOUT_MS);
    try {
      const req = indexedDB.open(MEDIA_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(MEDIA_IDB_STORE)) {
          db.createObjectStore(MEDIA_IDB_STORE, { keyPath: 'slotStoreKey' });
        }
      };
      req.onsuccess = () => finish(req.result);
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

async function persistBlobForAssetToDisk(asset: DriveMediaAsset, blob: Blob): Promise<void> {
  const slotStoreKey = getSlotPreviewKey(asset.channelId, asset.itemId, asset.slotKey);
  try {
    const ab = await blob.arrayBuffer();
    const bytes = new Uint8Array(ab);

    // 1. Nếu kích thước nhỏ (<= 192KB), lưu thêm bản sao base64 vào localStorage để khôi phục đồng bộ tức thì
    if (bytes.byteLength > 0 && bytes.byteLength <= MAX_SMALL_BLOB_BYTES) {
      const base64 = encodeBytesToBase64(bytes);
      if (base64) {
        const map = readSmallBlobsMapFromStorage();
        const entry: PersistedSmallBlobEntry = {
          mimeType: blob.type || asset.mimeType || 'application/octet-stream',
          base64,
          updatedAt: asset.updatedAt || new Date().toISOString()
        };
        map[slotStoreKey] = entry;
        map[asset.id] = entry;
        writeSmallBlobsMapToStorage(map);
      }
    }

    // 2. Lưu nhị phân gốc vào IndexedDB (hỗ trợ tệp Video MP4, Audio WAV/MP3 và Ảnh lớn hàng trăm MB)
    const db = await openMediaIndexedDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          db.close();
        } catch {
          // ignore
        }
        resolve();
      };
      const timer = setTimeout(done, IDB_OPERATION_TIMEOUT_MS);
      try {
        const tx = db.transaction(MEDIA_IDB_STORE, 'readwrite');
        const store = tx.objectStore(MEDIA_IDB_STORE);
        const record: IndexedDbBlobRecord = {
          slotStoreKey,
          assetId: asset.id,
          channelId: asset.channelId,
          itemId: asset.itemId,
          slotKey: asset.slotKey,
          mimeType: blob.type || asset.mimeType || 'application/octet-stream',
          fileName: asset.fileName,
          bytes,
          updatedAt: asset.updatedAt || new Date().toISOString()
        };
        store.put(record);
        tx.oncomplete = done;
        tx.onerror = done;
        tx.onabort = done;
      } catch {
        done();
      }
    });
  } catch {
    // ignore
  }
}

async function loadBlobForAssetFromDisk(asset: DriveMediaAsset): Promise<Blob | null> {
  const slotStoreKey = getSlotPreviewKey(asset.channelId, asset.itemId, asset.slotKey);

  // 1. Thử đọc từ IndexedDB trước
  const db = await openMediaIndexedDb();
  if (db) {
    const idbRecord = await new Promise<IndexedDbBlobRecord | null>((resolve) => {
      let settled = false;
      let result: IndexedDbBlobRecord | null = null;
      const done = (val: IndexedDbBlobRecord | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          db.close();
        } catch {
          // ignore
        }
        resolve(val);
      };
      const timer = setTimeout(() => done(result), IDB_OPERATION_TIMEOUT_MS);
      try {
        const tx = db.transaction(MEDIA_IDB_STORE, 'readonly');
        const store = tx.objectStore(MEDIA_IDB_STORE);
        const req = store.get(slotStoreKey);
        req.onsuccess = () => {
          result = (req.result as IndexedDbBlobRecord) || null;
          done(result);
        };
        req.onerror = () => done(null);
        tx.onabort = () => done(null);
      } catch {
        done(null);
      }
    });

    if (idbRecord && idbRecord.bytes && idbRecord.bytes.byteLength > 0) {
      return new Blob([idbRecord.bytes as unknown as BlobPart], {
        type: idbRecord.mimeType || asset.mimeType || 'application/octet-stream'
      });
    }
  }

  // 2. Fallback đọc từ bộ đệm small blobs trong localStorage
  const map = readSmallBlobsMapFromStorage();
  const smallEntry = map[slotStoreKey] || map[asset.id];
  if (smallEntry && smallEntry.base64) {
    const bytes = decodeBase64ToBytes(smallEntry.base64);
    if (bytes.byteLength > 0) {
      return new Blob([bytes as unknown as BlobPart], {
        type: smallEntry.mimeType || asset.mimeType || 'application/octet-stream'
      });
    }
  }

  return null;
}

async function deleteBlobForSlotFromDisk(
  channelId: string,
  itemId: string,
  slotKey: string,
  assetId?: string
): Promise<void> {
  const slotStoreKey = getSlotPreviewKey(channelId, itemId, slotKey);
  const map = readSmallBlobsMapFromStorage();
  let changed = false;
  if (map[slotStoreKey]) {
    delete map[slotStoreKey];
    changed = true;
  }
  if (assetId && map[assetId]) {
    delete map[assetId];
    changed = true;
  }
  if (changed) {
    writeSmallBlobsMapToStorage(map);
  }

  const db = await openMediaIndexedDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve();
    };
    const timer = setTimeout(done, IDB_OPERATION_TIMEOUT_MS);
    try {
      const tx = db.transaction(MEDIA_IDB_STORE, 'readwrite');
      tx.objectStore(MEDIA_IDB_STORE).delete(slotStoreKey);
      tx.oncomplete = done;
      tx.onerror = done;
      tx.onabort = done;
    } catch {
      done();
    }
  });
}

function buildPreviewUrlsSnapshotForAssets(assets: DriveMediaAsset[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const a of assets) {
    const slotLookup = { channelId: a.channelId, itemId: a.itemId, slotKey: a.slotKey };
    const byId = localPreviewUrls.get(a.id);
    const bySlot = localPreviewUrls.get(getSlotPreviewKey(a.channelId, a.itemId, a.slotKey));
    const resolved =
      byId || bySlot || tryRestoreSmallBlobSynchronously(a.id, slotLookup) || null;
    if (resolved) {
      map[a.id] = resolved;
      map[a.slotKey] = resolved;
    }
  }
  return map;
}

function notifyItemSubscribers(channelId: string, itemId: string): void {
  const key = getItemStoreKey(channelId, itemId);
  const subs = itemSubscribers.get(key);
  if (subs && subs.size > 0) {
    const assets = itemAssetsStore.get(key) || [];
    const previewSnapshot = buildPreviewUrlsSnapshotForAssets(assets);
    for (const cb of subs) {
      try {
        cb(assets, previewSnapshot);
      } catch {
        // ignore subscriber error
      }
    }
  }
  const channelSubs = channelSubscribers.get(channelId);
  if (channelSubs && channelSubs.size > 0) {
    const channelAssets = getAllChannelMediaAssets(channelId);
    for (const cb of channelSubs) {
      try {
        cb(channelAssets);
      } catch {
        // ignore subscriber error
      }
    }
  }
}

function notifySubscribers(): void {
  const snapshot = Array.from(uploadQueue.values());
  for (const sub of subscribers) {
    try {
      sub(snapshot);
    } catch {
      // ignore subscriber error
    }
  }
}

export function subscribeDriveUploadQueue(cb: QueueSubscriber): () => void {
  subscribers.add(cb);
  cb(Array.from(uploadQueue.values()));
  return () => {
    subscribers.delete(cb);
  };
}

export function getAllChannelMediaAssets(channelId: string): DriveMediaAsset[] {
  ensureMetaLoadedFromStorage();
  if (!channelId) return [];
  const prefix = `${channelId}::`;
  const result: DriveMediaAsset[] = [];
  for (const [key, list] of itemAssetsStore.entries()) {
    if (key.startsWith(prefix) && Array.isArray(list)) {
      result.push(...list);
    }
  }
  return result.sort((a, b) =>
    String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''))
  );
}

export function subscribeChannelMediaAssets(
  channelId: string,
  cb: ChannelMediaSubscriber
): () => void {
  ensureMetaLoadedFromStorage();
  let set = channelSubscribers.get(channelId);
  if (!set) {
    set = new Set<ChannelMediaSubscriber>();
    channelSubscribers.set(channelId, set);
  }
  set.add(cb);
  cb(getAllChannelMediaAssets(channelId));
  return () => {
    set?.delete(cb);
  };
}

export function getItemMediaAssets(channelId: string, itemId: string): DriveMediaAsset[] {
  ensureMetaLoadedFromStorage();
  return itemAssetsStore.get(getItemStoreKey(channelId, itemId)) || [];
}

export function getItemPreviewUrlsMap(
  channelId: string,
  itemId: string
): Record<string, string> {
  const assets = getItemMediaAssets(channelId, itemId);
  return buildPreviewUrlsSnapshotForAssets(assets);
}

/**
 * Khôi phục bất đồng bộ toàn bộ tệp nhị phân (Ảnh, Video, Âm thanh) từ IndexedDB / LocalStorage / Google Drive
 * cho một mục lịch `(channelId, itemId)` sau khi tải lại trang (F5 / Reload).
 */
export async function hydrateItemMediaAssetsFromStorage(
  channelId: string,
  itemId: string
): Promise<DriveMediaAsset[]> {
  ensureMetaLoadedFromStorage();
  const key = getItemStoreKey(channelId, itemId);
  const inFlight = pendingHydrations.get(key);
  if (inFlight) return inFlight;

  const task = (async () => {
    const assets = itemAssetsStore.get(key) || [];
    if (assets.length === 0) {
      hydratedItemKeys.add(key);
      return [];
    }

    let updatedAny = false;
    for (const asset of assets) {
      const slotLookup = {
        channelId: asset.channelId,
        itemId: asset.itemId,
        slotKey: asset.slotKey
      };
      const existingBlob = localPreviewBlobs.get(asset.id);
      const existingUrl = getLocalPreviewUrlForAsset(asset.id, slotLookup);

      if (!existingBlob || !existingUrl) {
        const diskBlob = await loadBlobForAssetFromDisk(asset);
        if (diskBlob) {
          setLocalPreviewBlobForAsset(asset.id, diskBlob, slotLookup);
          updatedAny = true;

          // Khôi phục vào hàng đợi Google Drive nếu tệp chưa đồng bộ lên Drive
          if (asset.driveSyncStatus !== 'synced' && !uploadQueue.has(asset.id)) {
            const slotPreviewKey = getSlotPreviewKey(
              asset.channelId,
              asset.itemId,
              asset.slotKey
            );
            const ctx = queueContextStore.get(slotPreviewKey) || {
              channelName: asset.channelId,
              day: 1,
              topic: asset.fileName
            };
            uploadQueue.set(asset.id, {
              asset,
              blob: diskBlob,
              channelName: ctx.channelName,
              day: ctx.day,
              topic: ctx.topic,
              retries: 0
            });
          }
          continue;
        }

        // Nếu mở trên trình duyệt mới chưa có IndexedDB nhưng tệp đã có trên Google Drive và phiên Drive đang hợp lệ
        if (asset.driveFileId && hasValidDriveToken()) {
          try {
            const driveUrl = await loadDriveFileAsBlobUrl(asset.driveFileId);
            if (driveUrl) {
              localPreviewUrls.set(asset.id, driveUrl);
              localPreviewUrls.set(
                getSlotPreviewKey(asset.channelId, asset.itemId, asset.slotKey),
                driveUrl
              );
              updatedAny = true;
            }
          } catch (err) {
            const status = (err as { status?: number })?.status;
            if (status === 404) {
              await downgradeMissingDriveAssets([asset]);
              updatedAny = true;
            }
          }
        }
      }
    }

    hydratedItemKeys.add(key);
    if (updatedAny) {
      notifyItemSubscribers(channelId, itemId);
      notifySubscribers();
    }
    return itemAssetsStore.get(key) || [];
  })();

  pendingHydrations.set(key, task);
  try {
    return await task;
  } finally {
    pendingHydrations.delete(key);
  }
}

export function subscribeItemMediaAssets(
  channelId: string,
  itemId: string,
  cb: ItemMediaSubscriber
): () => void {
  ensureMetaLoadedFromStorage();
  const key = getItemStoreKey(channelId, itemId);
  let set = itemSubscribers.get(key);
  if (!set) {
    set = new Set<ItemMediaSubscriber>();
    itemSubscribers.set(key, set);
  }
  set.add(cb);
  const currentAssets = itemAssetsStore.get(key) || [];
  cb(currentAssets, buildPreviewUrlsSnapshotForAssets(currentAssets));

  if (!hydratedItemKeys.has(key)) {
    void hydrateItemMediaAssetsFromStorage(channelId, itemId);
  }

  return () => {
    set?.delete(cb);
  };
}

export function setExplicitPreviewUrlForAsset(
  asset: Pick<DriveMediaAsset, 'id' | 'channelId' | 'itemId' | 'slotKey'>,
  url: string
): void {
  if (!url) return;
  localPreviewUrls.set(asset.id, url);
  localPreviewUrls.set(getSlotPreviewKey(asset.channelId, asset.itemId, asset.slotKey), url);
  notifyItemSubscribers(asset.channelId, asset.itemId);
}

export function mergeLoadedItemMediaAssets(
  channelId: string,
  itemId: string,
  loadedAssets: DriveMediaAsset[]
): DriveMediaAsset[] {
  ensureMetaLoadedFromStorage();
  const key = getItemStoreKey(channelId, itemId);
  const existing = itemAssetsStore.get(key) || [];
  const bySlot = new Map<string, DriveMediaAsset>();
  for (const a of loadedAssets) {
    if (deletedAssetIdTombstones.has(a.id)) continue;
    const slotKey = getSlotPreviewKey(a.channelId, a.itemId, a.slotKey);
    const deletedAt = deletedSlotTombstones.get(slotKey);
    if (deletedAt) {
      const updatedMs = Date.parse(a.updatedAt || a.createdAt || '') || 0;
      if (updatedMs <= deletedAt) {
        continue;
      }
    }
    bySlot.set(a.slotKey, a);
  }
  // Ưu tiên tài sản đã lưu cục bộ nếu mới hơn hoặc vừa phát hiện xóa trên Drive;
  // nhưng nếu bản từ Firestore (`prev`) đã `synced` (có `driveFileId`) còn bản cục bộ (`cur`) đang `local_only`/`failed`
  // mà KHÔNG phải do phát hiện xóa trên Drive mới hơn, phải giữ nguyên trạng thái `synced` từ Firestore và gắn kèm URL xem trước cục bộ.
  for (const cur of existing) {
    const prev = bySlot.get(cur.slotKey);
    if (!prev) {
      bySlot.set(cur.slotKey, cur);
      continue;
    }

    const wasDowngradedAfterDriveDelete =
      cur.driveSyncStatus !== 'synced' &&
      !cur.driveFileId &&
      Boolean(cur.driveError && cur.driveError.includes('đã bị xóa'));

    const prevIsSynced = prev.driveSyncStatus === 'synced' && Boolean(prev.driveFileId);
    const curIsSynced = cur.driveSyncStatus === 'synced' && Boolean(cur.driveFileId);

    if (prevIsSynced && !curIsSynced) {
      const explicitDeleteNewer =
        wasDowngradedAfterDriveDelete && cur.updatedAt >= prev.updatedAt;
      const replacedWithNewerLocalAsset =
        !wasDowngradedAfterDriveDelete &&
        cur.id !== prev.id &&
        cur.updatedAt > prev.updatedAt;

      if (explicitDeleteNewer || replacedWithNewerLocalAsset) {
        bySlot.set(cur.slotKey, cur);
      } else {
        const curPreview = localPreviewUrls.get(cur.id);
        if (curPreview) {
          localPreviewUrls.set(prev.id, curPreview);
          localPreviewUrls.set(getSlotPreviewKey(prev.channelId, prev.itemId, prev.slotKey), curPreview);
        }
        const curBlob = localPreviewBlobs.get(cur.id);
        if (curBlob && !localPreviewBlobs.has(prev.id)) {
          localPreviewBlobs.set(prev.id, curBlob);
        }
        uploadQueue.delete(cur.id);
        uploadQueue.delete(prev.id);
        bySlot.set(cur.slotKey, {
          ...cur,
          ...prev,
          driveSyncStatus: 'synced',
          driveError: null
        });
      }
      continue;
    }

    if (
      curIsSynced && !prevIsSynced
        ? !(
            prev.driveSyncStatus !== 'synced' &&
            !prev.driveFileId &&
            Boolean(prev.driveError && prev.driveError.includes('đã bị xóa')) &&
            prev.updatedAt > cur.updatedAt
          )
        : cur.updatedAt >= prev.updatedAt || localPreviewUrls.has(cur.id)
    ) {
      bySlot.set(cur.slotKey, cur);
    }
  }
  const merged = Array.from(bySlot.values()).sort((a, b) =>
    String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''))
  );
  itemAssetsStore.set(key, merged);
  persistMetaToStorage();
  notifyItemSubscribers(channelId, itemId);
  void hydrateItemMediaAssetsFromStorage(channelId, itemId);
  return merged;
}

export function getLocalPreviewUrlForAsset(
  assetId: string,
  slotLookup?: { channelId: string; itemId: string; slotKey: string }
): string | null {
  const direct = localPreviewUrls.get(assetId);
  if (direct) return direct;
  if (slotLookup) {
    const bySlot = localPreviewUrls.get(
      getSlotPreviewKey(slotLookup.channelId, slotLookup.itemId, slotLookup.slotKey)
    );
    if (bySlot) return bySlot;
  }
  return tryRestoreSmallBlobSynchronously(assetId, slotLookup);
}

/**
 * Lấy Blob gốc (RAM hoặc IndexedDB / localStorage) của một tài sản media để các Studio
 * (ví dụ Phonic Studio) khôi phục trình phát âm thanh sau khi tải lại trang.
 */
export async function loadLocalBlobForAsset(asset: DriveMediaAsset): Promise<Blob | null> {
  const cached = localPreviewBlobs.get(asset.id);
  if (cached && cached.size > 0) return cached;
  const diskBlob = await loadBlobForAssetFromDisk(asset);
  if (diskBlob && diskBlob.size > 0) {
    setLocalPreviewBlobForAsset(asset.id, diskBlob, {
      channelId: asset.channelId,
      itemId: asset.itemId,
      slotKey: asset.slotKey
    });
    return diskBlob;
  }
  return null;
}

export function setLocalPreviewBlobForAsset(
  assetId: string,
  blob: Blob,
  slotLookup?: { channelId: string; itemId: string; slotKey: string }
): string {
  const existingUrl = localPreviewUrls.get(assetId);
  const existingBlob = localPreviewBlobs.get(assetId);

  // Không thu hồi (revoke) nếu cùng một Blob đã được tạo Object URL cho assetId này
  if (existingUrl && existingBlob === blob) {
    if (slotLookup) {
      localPreviewUrls.set(
        getSlotPreviewKey(slotLookup.channelId, slotLookup.itemId, slotLookup.slotKey),
        existingUrl
      );
    }
    return existingUrl;
  }

  if (existingUrl && existingBlob !== blob) {
    try {
      URL.revokeObjectURL(existingUrl);
    } catch {
      // ignore
    }
  }

  const url = URL.createObjectURL(blob);
  localPreviewUrls.set(assetId, url);
  localPreviewBlobs.set(assetId, blob);
  if (slotLookup) {
    localPreviewUrls.set(
      getSlotPreviewKey(slotLookup.channelId, slotLookup.itemId, slotLookup.slotKey),
      url
    );
  }
  return url;
}

export function upsertItemMediaAsset(
  asset: DriveMediaAsset,
  blob?: Blob
): { asset: DriveMediaAsset; previewUrl: string | null } {
  ensureMetaLoadedFromStorage();
  const slotLookup = {
    channelId: asset.channelId,
    itemId: asset.itemId,
    slotKey: asset.slotKey
  };
  const slotStoreKey = getSlotPreviewKey(asset.channelId, asset.itemId, asset.slotKey);
  deletedSlotTombstones.delete(slotStoreKey);
  deletedAssetIdTombstones.delete(asset.id);

  const previewUrl = blob
    ? setLocalPreviewBlobForAsset(asset.id, blob, slotLookup)
    : getLocalPreviewUrlForAsset(asset.id, slotLookup);

  const key = getItemStoreKey(asset.channelId, asset.itemId);
  const existing = itemAssetsStore.get(key) || [];
  const replacedAssets = existing.filter((a) => a.slotKey === asset.slotKey);

  // Bảo toàn driveFileId cũ của cùng slotKey khi người dùng nạp/kết xuất tệp mới đè lên ô cũ
  // (vì asset mới tạo có driveFileId = null). Nhờ đó lần đồng bộ tiếp theo sẽ ghi đè trực tiếp (PATCH) lên Google Drive.
  const existingPending = pendingReplaceDriveBySlot.get(slotStoreKey);
  const candidateOldEntries: Array<{ driveFileId: string; driveFolderId: string | null }> = [];
  for (const old of replacedAssets) {
    if (
      old.driveFileId &&
      !old.driveFileId.startsWith('sim_drive_') &&
      old.driveFileId !== asset.driveFileId
    ) {
      candidateOldEntries.push({
        driveFileId: old.driveFileId,
        driveFolderId: old.driveFolderId || null
      });
    }
    // Dọn bản metadata Firestore cũ nếu sinh asset ID mới khác bản cũ
    if (old.id !== asset.id && old.ownerId && old.ownerId !== 'local' && old.outputId) {
      void withTimeout(
        deleteOutputDriveMediaAssetDoc({
          uid: old.ownerId,
          channelId: old.channelId,
          outputId: old.outputId,
          assetId: old.id
        }),
        FIRESTORE_META_SAVE_TIMEOUT_MS,
        'Xóa siêu dữ liệu Firestore bản cũ quá thời gian chờ.'
      ).catch(() => undefined);
    }
  }
  if (
    existingPending?.driveFileId &&
    existingPending.driveFileId !== asset.driveFileId &&
    !candidateOldEntries.some((e) => e.driveFileId === existingPending.driveFileId)
  ) {
    candidateOldEntries.push({
      driveFileId: existingPending.driveFileId,
      driveFolderId: existingPending.driveFolderId || null
    });
  }

  if (candidateOldEntries.length > 0 && asset.driveSyncStatus !== 'synced') {
    const primaryOld = candidateOldEntries[0];
    const extraIds = Array.from(
      new Set([
        ...candidateOldEntries.slice(1).map((e) => e.driveFileId),
        ...(existingPending?.extraFileIds || [])
      ])
    ).filter((id) => id && id !== primaryOld.driveFileId && id !== asset.driveFileId);
    pendingReplaceDriveBySlot.set(slotStoreKey, {
      driveFileId: primaryOld.driveFileId,
      driveFolderId: primaryOld.driveFolderId,
      ...(extraIds.length > 0 ? { extraFileIds: extraIds } : {})
    });
  }

  const next = [asset, ...existing.filter((a) => a.slotKey !== asset.slotKey)];
  itemAssetsStore.set(key, next);
  persistMetaToStorage();

  if (blob) {
    void persistBlobForAssetToDisk(asset, blob);
  }

  notifyItemSubscribers(asset.channelId, asset.itemId);

  return { asset, previewUrl };
}

export async function removeItemMediaAsset(
  channelId: string,
  itemId: string,
  slotKey: string,
  options?: { skipRemoteTrash?: boolean }
): Promise<void> {
  ensureMetaLoadedFromStorage();
  const key = getItemStoreKey(channelId, itemId);
  const existing = itemAssetsStore.get(key) || [];
  const targets = existing.filter((a) => a.slotKey === slotKey);
  const next = existing.filter((a) => a.slotKey !== slotKey);
  itemAssetsStore.set(key, next);

  const slotStoreKey = getSlotPreviewKey(channelId, itemId, slotKey);
  const prevPendingReplace = pendingReplaceDriveBySlot.get(slotStoreKey);
  queueContextStore.delete(slotStoreKey);
  deletedSlotTombstones.set(slotStoreKey, Date.now());
  for (const t of targets) {
    deletedAssetIdTombstones.add(t.id);
  }

  // Nếu có thể xóa ngay trên Google Drive, dọn cả file cũ đang chờ ghi đè;
  // ngược lại nếu chưa có token Drive thì giữ ID vào pendingReplaceDriveBySlot để lần tải mới sau ghi đè/dọn sạch.
  const canTrashRemoteNow = !options?.skipRemoteTrash && hasValidDriveToken();
  const driveIdsToTrash = Array.from(
    new Set(
      [
        ...targets.map((t) => t.driveFileId),
        prevPendingReplace?.driveFileId,
        ...(prevPendingReplace?.extraFileIds || [])
      ].filter((id): id is string => Boolean(id && !id.startsWith('sim_drive_')))
    )
  );

  if (canTrashRemoteNow) {
    pendingReplaceDriveBySlot.delete(slotStoreKey);
  } else if (driveIdsToTrash.length > 0 && !prevPendingReplace) {
    const syncedTargetWithFolder = targets.find((t) => t.driveFileId === driveIdsToTrash[0]);
    pendingReplaceDriveBySlot.set(slotStoreKey, {
      driveFileId: driveIdsToTrash[0],
      driveFolderId: syncedTargetWithFolder?.driveFolderId || null,
      ...(driveIdsToTrash.length > 1 ? { extraFileIds: driveIdsToTrash.slice(1) } : {})
    });
  }

  persistMetaToStorage();

  const slotUrl = localPreviewUrls.get(slotStoreKey);
  if (slotUrl) {
    try {
      URL.revokeObjectURL(slotUrl);
    } catch {
      // ignore
    }
    localPreviewUrls.delete(slotStoreKey);
  }

  for (const target of targets) {
    const idUrl = localPreviewUrls.get(target.id);
    if (idUrl && idUrl !== slotUrl) {
      try {
        URL.revokeObjectURL(idUrl);
      } catch {
        // ignore
      }
    }
    localPreviewUrls.delete(target.id);
    localPreviewBlobs.delete(target.id);
    uploadQueue.delete(target.id);
    if (target.driveFileId) {
      revokeDriveFileBlobCache(target.driveFileId);
    }
  }

  // Đồng bộ thanh tiến trình ngay lập tức khi tệp bị xóa
  if (
    !currentUploadProgressSnapshot.isActive ||
    currentUploadProgressSnapshot.activeSlotKey === slotKey ||
    (currentUploadProgressSnapshot.itemId === itemId && next.length === 0)
  ) {
    resetDriveUploadProgressForTest();
  } else if (currentUploadProgressSnapshot.itemsBySlot[slotKey]) {
    const nextItemsBySlot = { ...currentUploadProgressSnapshot.itemsBySlot };
    delete nextItemsBySlot[slotKey];
    emitUploadProgressSnapshot({
      ...currentUploadProgressSnapshot,
      itemsBySlot: nextItemsBySlot,
      updatedAtMs: Date.now()
    });
  }

  // Phát sự kiện cập nhật đồng bộ tới mọi UI (6a, 6b, 7b, Banner Pipeline/Calendar, ProgressBar)
  notifyItemSubscribers(channelId, itemId);
  notifySubscribers();

  await deleteBlobForSlotFromDisk(channelId, itemId, slotKey, targets[0]?.id);
  if (targets.length > 1) {
    for (const extra of targets.slice(1)) {
      await deleteBlobForSlotFromDisk(channelId, itemId, slotKey, extra.id);
    }
  }

  // Xóa đồng bộ trên Firestore & chuyển tệp cũ trên Google Drive vào thùng rác (không chặn UI)
  const remoteCleanupTasks: Promise<unknown>[] = [];
  for (const target of targets) {
    if (target.ownerId && target.ownerId !== 'local' && target.outputId) {
      remoteCleanupTasks.push(
        withTimeout(
          deleteOutputDriveMediaAssetDoc({
            uid: target.ownerId,
            channelId: target.channelId,
            outputId: target.outputId,
            assetId: target.id
          }),
          FIRESTORE_META_SAVE_TIMEOUT_MS,
          'Xóa siêu dữ liệu Firestore quá thời gian chờ.'
        ).catch(() => undefined)
      );
    }
  }
  if (canTrashRemoteNow) {
    for (const driveId of driveIdsToTrash) {
      remoteCleanupTasks.push(
        moveDriveFileToTrash(driveId, { retryOn401: false }).catch(() => undefined)
      );
    }
  }
  if (remoteCleanupTasks.length > 0) {
    await Promise.allSettled(remoteCleanupTasks);
  }
}

/**
 * Dọn sạch toàn bộ siêu dữ liệu & bộ đệm ảnh/video/audio cục bộ (RAM, localStorage, IndexedDB và metadata Firestore)
 * cho danh sách mục lịch vừa bị đặt lại/xóa khi đồng bộ sang bản Kế hoạch Planner mới.
 * Không xóa tệp đã lưu trên Google Drive cá nhân của người dùng (skipRemoteTrash = true).
 */
export async function clearItemsMediaAssetsForReplan(
  channelId: string,
  itemIds: Iterable<string>
): Promise<number> {
  ensureMetaLoadedFromStorage();
  const targetItemIds = Array.from(new Set(Array.from(itemIds).filter(Boolean)));
  if (!channelId || targetItemIds.length === 0) return 0;

  let removedCount = 0;
  for (const itemId of targetItemIds) {
    const key = getItemStoreKey(channelId, itemId);
    const existing = itemAssetsStore.get(key) || [];
    if (existing.length === 0) continue;
    const slotKeys = Array.from(new Set(existing.map((a) => a.slotKey)));
    for (const slotKey of slotKeys) {
      await removeItemMediaAsset(channelId, itemId, slotKey, { skipRemoteTrash: true });
      removedCount += 1;
    }
    itemAssetsStore.delete(key);
  }
  if (removedCount > 0) {
    persistMetaToStorage();
    notifySubscribers();
  }
  return removedCount;
}

export function clearLocalMediaStoreForTest(): void {
  uploadQueue.clear();
  localPreviewUrls.clear();
  localPreviewBlobs.clear();
  itemAssetsStore.clear();
  queueContextStore.clear();
  deletedSlotTombstones.clear();
  deletedAssetIdTombstones.clear();
  pendingReplaceDriveBySlot.clear();
  hydratedItemKeys.clear();
  pendingHydrations.clear();
  inFlightReconciliations.clear();
  lastReconciliationAtMs.clear();
  itemSubscribers.clear();
  channelSubscribers.clear();
  hasLoadedMetaFromStorage = false;
  const storage = getBrowserLocalStorage();
  if (storage) {
    try {
      storage.removeItem(MEDIA_ASSETS_META_STORAGE_KEY);
      storage.removeItem(MEDIA_SMALL_BLOBS_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}

/**
 * Mô phỏng việc trình duyệt bị F5 / Reload trang: xóa toàn bộ bộ nhớ RAM (Map, Blob URLs)
 * nhưng giữ nguyên dữ liệu đã lưu trong LocalStorage & IndexedDB để kiểm chứng khôi phục sau reload.
 */
export function simulateBrowserReloadMediaMemoryForTest(): void {
  for (const url of localPreviewUrls.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
  uploadQueue.clear();
  localPreviewUrls.clear();
  localPreviewBlobs.clear();
  itemAssetsStore.clear();
  queueContextStore.clear();
  deletedSlotTombstones.clear();
  deletedAssetIdTombstones.clear();
  hydratedItemKeys.clear();
  pendingHydrations.clear();
  inFlightReconciliations.clear();
  lastReconciliationAtMs.clear();
  hasLoadedMetaFromStorage = false;
}

export const DEFAULT_CHANNEL_STORAGE_QUOTA_BYTES = 500 * 1024 * 1024; // 500 MB hạn mức lưu trữ khuyến nghị mỗi Dự án Kênh
export const GOOGLE_DRIVE_PRO_STORAGE_QUOTA_BYTES = 2 * 1024 * 1024 * 1024 * 1024; // 2 TB Google AI Pro

export const DEFAULT_TYPE_FOLDER_STORAGE_QUOTA_BYTES: Record<DriveFileTypeFolderKey, number> = {
  '01_Hinh_Anh': 50 * 1024 * 1024, // 50 MB
  '02_Video_Canh_Quay': 350 * 1024 * 1024, // 350 MB
  '03_Am_Thanh': 80 * 1024 * 1024, // 80 MB
  '04_Phu_De_Va_Ban_Dung': 20 * 1024 * 1024 // 20 MB
};

export type DriveStorageQuotaHealth = 'normal' | 'warning' | 'critical';

export interface DriveFolderStorageMetrics {
  totalSizeBytes: number;
  syncedSizeBytes: number;
  pendingSizeBytes: number;
  formattedTotalSizeVi: string;
  formattedSyncedSizeVi: string;
  formattedPendingSizeVi: string;
  quotaBytes: number;
  formattedQuotaVi: string;
  remainingQuotaBytes: number;
  formattedRemainingQuotaVi: string;
  quotaUsagePercent: number;
  formattedQuotaUsagePercentVi: string;
  shareOfParentPercent: number;
  quotaHealth: DriveStorageQuotaHealth;
}

export function formatDriveStorageQuotaVi(bytes: number): string {
  const safeBytes = Math.max(0, Number(bytes) || 0);
  if (safeBytes < 1024) {
    return `${Math.round(safeBytes)} B`;
  }
  const kb = safeBytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }
  const mb = kb / 1024;
  if (mb < 1024) {
    return Number.isInteger(mb) ? `${mb} MB` : `${mb.toFixed(2)} MB`;
  }
  const gb = mb / 1024;
  if (gb < 1024) {
    return Number.isInteger(gb) ? `${gb} GB` : `${gb.toFixed(2)} GB`;
  }
  const tb = gb / 1024;
  return Number.isInteger(tb) ? `${tb} TB` : `${tb.toFixed(2)} TB`;
}

export function computeDriveFolderStorageMetrics(params: {
  assets: Array<Pick<DriveMediaAsset, 'sizeBytes' | 'driveSyncStatus'>>;
  quotaBytes: number;
  parentTotalBytes?: number;
}): DriveFolderStorageMetrics {
  const totalSizeBytes = params.assets.reduce(
    (sum, a) => sum + Math.max(0, Number(a.sizeBytes) || 0),
    0
  );
  const syncedSizeBytes = params.assets
    .filter((a) => a.driveSyncStatus === 'synced')
    .reduce((sum, a) => sum + Math.max(0, Number(a.sizeBytes) || 0), 0);
  const pendingSizeBytes = Math.max(0, totalSizeBytes - syncedSizeBytes);

  const quotaBytes = Math.max(
    1024,
    Number(params.quotaBytes) || DEFAULT_CHANNEL_STORAGE_QUOTA_BYTES
  );
  const remainingQuotaBytes = Math.max(0, quotaBytes - totalSizeBytes);
  const rawQuotaPercent = (totalSizeBytes / quotaBytes) * 100;

  const quotaUsagePercent =
    totalSizeBytes === 0
      ? 0
      : Math.min(100, Number(rawQuotaPercent.toFixed(1)));

  const formattedQuotaUsagePercentVi =
    totalSizeBytes === 0
      ? '0%'
      : rawQuotaPercent < 0.1
        ? '<0.1%'
        : Number.isInteger(quotaUsagePercent)
          ? `${quotaUsagePercent}%`
          : `${quotaUsagePercent.toFixed(1)}%`;

  const parentTotal =
    typeof params.parentTotalBytes === 'number' && params.parentTotalBytes > 0
      ? params.parentTotalBytes
      : totalSizeBytes;
  const shareOfParentPercent =
    totalSizeBytes === 0 || parentTotal <= 0
      ? 0
      : Math.min(100, Math.round((totalSizeBytes / parentTotal) * 100));

  const quotaHealth: DriveStorageQuotaHealth =
    rawQuotaPercent >= 90 ? 'critical' : rawQuotaPercent >= 75 ? 'warning' : 'normal';

  return {
    totalSizeBytes,
    syncedSizeBytes,
    pendingSizeBytes,
    formattedTotalSizeVi: formatDriveStorageQuotaVi(totalSizeBytes),
    formattedSyncedSizeVi: formatDriveStorageQuotaVi(syncedSizeBytes),
    formattedPendingSizeVi: formatDriveStorageQuotaVi(pendingSizeBytes),
    quotaBytes,
    formattedQuotaVi: formatDriveStorageQuotaVi(quotaBytes),
    remainingQuotaBytes,
    formattedRemainingQuotaVi: formatDriveStorageQuotaVi(remainingQuotaBytes),
    quotaUsagePercent,
    formattedQuotaUsagePercentVi,
    shareOfParentPercent,
    quotaHealth
  };
}

export interface DriveTypeFolderGroupSummary {
  meta: DriveFileTypeFolderMeta;
  folderId: string | null;
  folderWebViewLink: string | null;
  statusPrefix: DriveContentStatusPrefix;
  prefixedTypeFolderName: string;
  /** Đường dẫn 3 tầng chuẩn: `Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp` */
  structurePath: string;
  /** Đường dẫn kèm tiền tố trạng thái: `Tên_Dự_Án_Kênh / YYYY-MM-DD / <01_Idea|02_Draft|03_Final>_Loại_Tệp` */
  statusPrefixedStructurePath: string;
  /** Đường dẫn đầy đủ tính từ thư mục gốc: `Channel Studio Assets / Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp` */
  relativeFolderPath: string;
  folderMetadata: DriveSubfolderMetadata;
  assets: DriveMediaAsset[];
  totalCount: number;
  syncedCount: number;
  pendingCount: number;
  uploadingCount: number;
  failedCount: number;
  totalSizeBytes: number;
  syncedSizeBytes: number;
  pendingSizeBytes: number;
  formattedTotalSizeVi: string;
  formattedSyncedSizeVi: string;
  formattedPendingSizeVi: string;
  folderQuotaBytes: number;
  formattedFolderQuotaVi: string;
  remainingQuotaBytes: number;
  formattedRemainingQuotaVi: string;
  quotaUsagePercent: number;
  formattedQuotaUsagePercentVi: string;
  shareOfChannelPercent: number;
  quotaHealth: DriveStorageQuotaHealth;
}

export interface ChannelItemDriveSyncSummary {
  rootFolderName: string;
  channelFolderName: string;
  dateFolderName: string;
  dayFolderName: string;
  enableMetadataPrefix: boolean;
  statusPrefix: DriveContentStatusPrefix;
  statusLabelVi: string;
  statusShortLabelVi: string;
  prefixedDateFolderName: string;
  /** Đường dẫn chuẩn 3 tầng mẫu: `Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp` */
  structureFormulaSample: string;
  /** Đường dẫn mẫu kèm tiền tố trạng thái: `Tên_Dự_Án_Kênh / YYYY-MM-DD / <01_Idea|02_Draft|03_Final>_Loại_Tệp` */
  statusPrefixedFormulaSample: string;
  channelFolderId: string | null;
  channelFolderWebViewLink: string | null;
  dayFolderId: string | null;
  dayFolderWebViewLink: string | null;
  totalCount: number;
  syncedCount: number;
  pendingCount: number;
  uploadingCount: number;
  failedCount: number;
  allSynced: boolean;
  totalSizeBytes: number;
  syncedSizeBytes: number;
  pendingSizeBytes: number;
  formattedTotalSizeVi: string;
  formattedSyncedSizeVi: string;
  formattedPendingSizeVi: string;
  storageQuotaBytes: number;
  formattedStorageQuotaVi: string;
  remainingStorageQuotaBytes: number;
  formattedRemainingStorageQuotaVi: string;
  quotaUsagePercent: number;
  formattedQuotaUsagePercentVi: string;
  quotaHealth: DriveStorageQuotaHealth;
  cloudDriveProQuotaVi: string;
  folders: DriveTypeFolderGroupSummary[];
}

/**
 * Tổng hợp trạng thái đồng bộ Google Drive, dung lượng lưu trữ từng thư mục và hạn mức lưu trữ
 * theo cấu trúc chuẩn hóa `getDriveFolderStructure(channelId, date)`:
 * `Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp` kèm nhãn tiền tố trạng thái (`01_Idea`, `02_Draft`, `03_Final`).
 */
export function buildChannelItemDriveSyncSummary(params: {
  assets: DriveMediaAsset[];
  channelId?: string;
  channelName: string;
  date?: Date | string | number | null;
  day: number;
  topic: string;
  contentStatus?: string | null;
  enableMetadataPrefix?: boolean;
  storageQuotaBytes?: number;
}): ChannelItemDriveSyncSummary {
  const effectiveChannelId =
    params.channelId || params.assets[0]?.channelId || params.channelName;
  if (effectiveChannelId && params.channelName) {
    registerChannelDriveName(effectiveChannelId, params.channelName);
  }
  const effectiveDate = params.date || params.assets[0]?.createdAt || undefined;

  const baseStructure = getDriveFolderStructure(effectiveChannelId, effectiveDate, {
    channelName: params.channelName,
    day: params.day,
    topic: params.topic,
    contentStatus: params.contentStatus,
    enableMetadataPrefix: params.enableMetadataPrefix
  });

  const channelFolderName = baseStructure.channelFolderName;
  const dateFolderName = baseStructure.dateFolderName;

  let channelFolderId: string | null = null;
  let dayFolderId: string | null = null;

  const enrichedAssets = params.assets.map((asset) => {
    if (asset.driveChannelFolderId && !channelFolderId) {
      channelFolderId = asset.driveChannelFolderId;
    }
    if (asset.driveDayFolderId && !dayFolderId) {
      dayFolderId = asset.driveDayFolderId;
    }
    const preview = buildDriveAssetHierarchyPreview({
      channelId: effectiveChannelId,
      channelName: params.channelName,
      date: effectiveDate || asset.createdAt,
      day: params.day,
      topic: params.topic,
      kind: asset.kind,
      slotKey: asset.slotKey,
      originalFileName: asset.fileName,
      contentStatus: params.contentStatus
    });
    return {
      ...asset,
      driveFileName: asset.driveFileName || preview.driveFileName,
      driveTypeFolderName: asset.driveTypeFolderName || preview.typeFolderKey,
      driveRelativePath: asset.driveRelativePath || preview.relativePath
    };
  });

  const overallStorage = computeDriveFolderStorageMetrics({
    assets: enrichedAssets,
    quotaBytes: params.storageQuotaBytes || DEFAULT_CHANNEL_STORAGE_QUOTA_BYTES
  });

  const folders: DriveTypeFolderGroupSummary[] = DRIVE_FILE_TYPE_FOLDERS.map((meta) => {
    const matching = enrichedAssets.filter(
      (a) => (a.driveTypeFolderName || resolveDriveFileTypeFolder(a.kind, a.slotKey).key) === meta.key
    );
    const folderId = matching.find((a) => a.driveFolderId)?.driveFolderId || null;
    const syncedCount = matching.filter((a) => a.driveSyncStatus === 'synced').length;
    const uploadingCount = matching.filter((a) => a.driveSyncStatus === 'uploading').length;
    const failedCount = matching.filter((a) => a.driveSyncStatus === 'failed').length;
    const pendingCount = matching.filter(
      (a) => a.driveSyncStatus === 'local_only' || a.driveSyncStatus === 'queued'
    ).length;

    const byTypeEntry = baseStructure.byFileType[meta.key];
    const folderQuotaBytes = DEFAULT_TYPE_FOLDER_STORAGE_QUOTA_BYTES[meta.key];
    const folderStorage = computeDriveFolderStorageMetrics({
      assets: matching,
      quotaBytes: folderQuotaBytes,
      parentTotalBytes: overallStorage.totalSizeBytes
    });

    return {
      meta,
      folderId,
      folderWebViewLink: folderId
        ? `https://drive.google.com/drive/folders/${folderId}`
        : null,
      statusPrefix: byTypeEntry.statusPrefix,
      prefixedTypeFolderName: byTypeEntry.prefixedTypeFolderName,
      structurePath: byTypeEntry.structurePath,
      statusPrefixedStructurePath: byTypeEntry.statusPrefixedStructurePath,
      relativeFolderPath: byTypeEntry.fullDrivePath,
      folderMetadata: byTypeEntry.folderMetadata,
      assets: matching,
      totalCount: matching.length,
      syncedCount,
      pendingCount,
      uploadingCount,
      failedCount,
      totalSizeBytes: folderStorage.totalSizeBytes,
      syncedSizeBytes: folderStorage.syncedSizeBytes,
      pendingSizeBytes: folderStorage.pendingSizeBytes,
      formattedTotalSizeVi: folderStorage.formattedTotalSizeVi,
      formattedSyncedSizeVi: folderStorage.formattedSyncedSizeVi,
      formattedPendingSizeVi: folderStorage.formattedPendingSizeVi,
      folderQuotaBytes: folderStorage.quotaBytes,
      formattedFolderQuotaVi: folderStorage.formattedQuotaVi,
      remainingQuotaBytes: folderStorage.remainingQuotaBytes,
      formattedRemainingQuotaVi: folderStorage.formattedRemainingQuotaVi,
      quotaUsagePercent: folderStorage.quotaUsagePercent,
      formattedQuotaUsagePercentVi: folderStorage.formattedQuotaUsagePercentVi,
      shareOfChannelPercent: folderStorage.shareOfParentPercent,
      quotaHealth: folderStorage.quotaHealth
    };
  });

  const totalCount = enrichedAssets.length;
  const syncedCount = enrichedAssets.filter((a) => a.driveSyncStatus === 'synced').length;
  const uploadingCount = enrichedAssets.filter((a) => a.driveSyncStatus === 'uploading').length;
  const failedCount = enrichedAssets.filter((a) => a.driveSyncStatus === 'failed').length;
  const pendingCount = enrichedAssets.filter(
    (a) => a.driveSyncStatus === 'local_only' || a.driveSyncStatus === 'queued'
  ).length;

  return {
    rootFolderName: ROOT_STUDIO_FOLDER_NAME,
    channelFolderName,
    dateFolderName,
    dayFolderName: dateFolderName,
    enableMetadataPrefix: baseStructure.enableMetadataPrefix,
    statusPrefix: baseStructure.statusPrefix,
    statusLabelVi: baseStructure.statusLabelVi,
    statusShortLabelVi: baseStructure.statusShortLabelVi,
    prefixedDateFolderName: baseStructure.prefixedDateFolderName,
    structureFormulaSample: `${channelFolderName} / ${dateFolderName} / Loại_Tệp`,
    statusPrefixedFormulaSample: baseStructure.enableMetadataPrefix
      ? `${channelFolderName} / ${dateFolderName} / ${baseStructure.statusPrefix}_Loại_Tệp`
      : `${channelFolderName} / ${dateFolderName} / Loại_Tệp`,
    channelFolderId,
    channelFolderWebViewLink: channelFolderId
      ? `https://drive.google.com/drive/folders/${channelFolderId}`
      : null,
    dayFolderId,
    dayFolderWebViewLink: dayFolderId
      ? `https://drive.google.com/drive/folders/${dayFolderId}`
      : null,
    totalCount,
    syncedCount,
    pendingCount,
    uploadingCount,
    failedCount,
    allSynced: totalCount > 0 && syncedCount === totalCount,
    totalSizeBytes: overallStorage.totalSizeBytes,
    syncedSizeBytes: overallStorage.syncedSizeBytes,
    pendingSizeBytes: overallStorage.pendingSizeBytes,
    formattedTotalSizeVi: overallStorage.formattedTotalSizeVi,
    formattedSyncedSizeVi: overallStorage.formattedSyncedSizeVi,
    formattedPendingSizeVi: overallStorage.formattedPendingSizeVi,
    storageQuotaBytes: overallStorage.quotaBytes,
    formattedStorageQuotaVi: overallStorage.formattedQuotaVi,
    remainingStorageQuotaBytes: overallStorage.remainingQuotaBytes,
    formattedRemainingStorageQuotaVi: overallStorage.formattedRemainingQuotaVi,
    quotaUsagePercent: overallStorage.quotaUsagePercent,
    formattedQuotaUsagePercentVi: overallStorage.formattedQuotaUsagePercentVi,
    quotaHealth: overallStorage.quotaHealth,
    cloudDriveProQuotaVi: formatDriveStorageQuotaVi(GOOGLE_DRIVE_PRO_STORAGE_QUOTA_BYTES),
    folders
  };
}

export interface ChannelDriveTypeFolderOverviewEntry {
  meta: DriveFileTypeFolderMeta;
  enableMetadataPrefix: boolean;
  statusPrefix: DriveContentStatusPrefix;
  prefixedTypeFolderName: string;
  structurePath: string;
  statusPrefixedStructurePath: string;
  fullDrivePath: string;
  folderMetadata: DriveSubfolderMetadata;
  folderId: string | null;
  folderWebViewLink: string | null;
  totalCount: number;
  syncedCount: number;
  pendingCount: number;
  failedCount: number;
  totalSizeBytes: number;
  syncedSizeBytes: number;
  pendingSizeBytes: number;
  formattedTotalSizeVi: string;
  formattedSyncedSizeVi: string;
  formattedPendingSizeVi: string;
  folderQuotaBytes: number;
  formattedFolderQuotaVi: string;
  remainingQuotaBytes: number;
  formattedRemainingQuotaVi: string;
  quotaUsagePercent: number;
  formattedQuotaUsagePercentVi: string;
  shareOfChannelPercent: number;
  quotaHealth: DriveStorageQuotaHealth;
  sampleFileName: string;
}

export interface ChannelDriveDateFolderSummaryEntry {
  dateFolderName: string;
  prefixedDateFolderName: string;
  statusPrefix: DriveContentStatusPrefix;
  statusShortLabelVi: string;
  structurePrefixPath: string;
  fullDateFolderPath: string;
  dayLabelVi: string;
  dateFolderId: string | null;
  dateFolderWebViewLink: string | null;
  totalCount: number;
  syncedCount: number;
  pendingCount: number;
  failedCount: number;
  totalSizeBytes: number;
  syncedSizeBytes: number;
  pendingSizeBytes: number;
  formattedTotalSizeVi: string;
  formattedSyncedSizeVi: string;
  shareOfChannelPercent: number;
}

export interface ChannelDriveStructureOverview {
  rootFolderName: string;
  channelId: string;
  channelName: string;
  channelFolderName: string;
  activeDateFolderName: string;
  enableMetadataPrefix: boolean;
  statusPrefix: DriveContentStatusPrefix;
  statusLabelVi: string;
  statusShortLabelVi: string;
  prefixedActiveDateFolderName: string;
  /** Mẫu công thức 3 tầng: `Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp` */
  structureFormula: string;
  /** Mẫu công thức 3 tầng kèm nhãn tiền tố trạng thái: `Tên_Dự_Án_Kênh / YYYY-MM-DD / <01_Idea|02_Draft|03_Final>_Loại_Tệp` */
  statusPrefixedFormula: string;
  /** Đường dẫn thư mục Kênh từ gốc: `Channel Studio Assets / Tên_Dự_Án_Kênh` */
  fullChannelPath: string;
  /** Đường dẫn thư mục Ngày đang chọn từ gốc: `Channel Studio Assets / Tên_Dự_Án_Kênh / YYYY-MM-DD` */
  fullActiveDatePath: string;
  rootFolderId: string | null;
  rootFolderWebViewLink: string | null;
  channelFolderId: string | null;
  channelFolderWebViewLink: string | null;
  activeDateFolderId: string | null;
  activeDateFolderWebViewLink: string | null;
  totalAssetsCount: number;
  syncedCount: number;
  pendingCount: number;
  uploadingCount: number;
  failedCount: number;
  allSynced: boolean;
  totalSizeBytes: number;
  syncedSizeBytes: number;
  pendingSizeBytes: number;
  formattedTotalSizeVi: string;
  formattedSyncedSizeVi: string;
  formattedPendingSizeVi: string;
  storageQuotaBytes: number;
  formattedStorageQuotaVi: string;
  remainingStorageQuotaBytes: number;
  formattedRemainingStorageQuotaVi: string;
  quotaUsagePercent: number;
  formattedQuotaUsagePercentVi: string;
  quotaHealth: DriveStorageQuotaHealth;
  cloudDriveProQuotaVi: string;
  activeDateTotalSizeBytes: number;
  formattedActiveDateTotalSizeVi: string;
  typeFolders: ChannelDriveTypeFolderOverviewEntry[];
  dateFolders: ChannelDriveDateFolderSummaryEntry[];
}

/**
 * Xây dựng dữ liệu tổng quan cấu trúc thư mục Google Drive cho Kênh đang chọn
 * (dùng chung cho thành phần UI trên tab 'Pipeline' và 'Calendar'):
 * `Channel Studio Assets / Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp / <Tệp_Chuẩn_Hóa>`
 * kèm tự động gán nhãn tiền tố trạng thái (`01_Idea`, `02_Draft`, `03_Final`)
 * và tổng dung lượng sử dụng / hạn mức lưu trữ của từng thư mục.
 */
export function buildChannelDriveStructureOverview(params: {
  channelId: string;
  channelName: string;
  referenceDate?: Date | string | number | null;
  contentStatus?: string | null;
  enableMetadataPrefix?: boolean;
  storageQuotaBytes?: number;
  assets?: DriveMediaAsset[];
  calendarItems?: Array<{
    id: string;
    day: number;
    topic: string;
    status?: string;
    publishedAt?: string | null;
    createdAt?: string;
  }>;
}): ChannelDriveStructureOverview {
  const { channelId, channelName } = params;
  if (channelId && channelName) {
    registerChannelDriveName(channelId, channelName);
  }

  const allChannelAssets = params.assets ?? getAllChannelMediaAssets(channelId);
  const targetDateName = formatDriveDateFolderName(params.referenceDate);

  // Tự động suy luận trạng thái từ mục lịch trùng ngày (hoặc mục lịch đầu tiên) nếu chưa truyền contentStatus
  const matchingCalendarItem = params.calendarItems?.find(
    (it) => formatDriveDateFolderName(it.publishedAt || it.createdAt) === targetDateName
  );
  const inferredStatus =
    params.contentStatus ||
    matchingCalendarItem?.status ||
    params.calendarItems?.[0]?.status ||
    (allChannelAssets.some((a) => a.driveSyncStatus === 'synced')
      ? '02_Draft'
      : '01_Idea');

  const baseStructure = getDriveFolderStructure(channelId, params.referenceDate, {
    channelName,
    contentStatus: inferredStatus,
    enableMetadataPrefix: params.enableMetadataPrefix
  });

  const channelFolderName = baseStructure.channelFolderName;
  const activeDateFolderName = baseStructure.dateFolderName;

  const rootFolderId = getCachedDriveFolderId(ROOT_STUDIO_FOLDER_NAME);
  const cachedChannelFolderId = rootFolderId
    ? getCachedDriveFolderId(channelFolderName, rootFolderId)
    : null;
  const assetChannelFolderId =
    allChannelAssets.find((a) => a.driveChannelFolderId)?.driveChannelFolderId || null;
  const channelFolderId = assetChannelFolderId || cachedChannelFolderId;

  const cachedDateFolderId = channelFolderId
    ? getCachedDriveFolderId(activeDateFolderName, channelFolderId)
    : null;
  const activeDateFolderId = cachedDateFolderId;

  const itemById = new Map<
    string,
    { id: string; day: number; topic: string; status?: string; dateFolderName: string }
  >();
  if (Array.isArray(params.calendarItems)) {
    for (const item of params.calendarItems) {
      const dName = formatDriveDateFolderName(
        item.publishedAt || item.createdAt || params.referenceDate
      );
      itemById.set(item.id, {
        id: item.id,
        day: item.day,
        topic: item.topic,
        status: item.status,
        dateFolderName: dName
      });
    }
  }

  const channelStorageMetrics = computeDriveFolderStorageMetrics({
    assets: allChannelAssets,
    quotaBytes: params.storageQuotaBytes || DEFAULT_CHANNEL_STORAGE_QUOTA_BYTES
  });

  const sampleFilesByType: Record<DriveFileTypeFolderKey, string> = {
    '01_Hinh_Anh': buildStandardizedDriveFileName({
      day: 1,
      slotKey: 'cover_image',
      originalFileName: 'anh_bia.png',
      kind: 'image'
    }),
    '02_Video_Canh_Quay': buildStandardizedDriveFileName({
      day: 1,
      slotKey: 'scene_1_video',
      originalFileName: 'canh_1.mp4',
      kind: 'video'
    }),
    '03_Am_Thanh': buildStandardizedDriveFileName({
      day: 1,
      slotKey: 'master_voiceover',
      originalFileName: 'giong_doc.wav',
      kind: 'audio'
    }),
    '04_Phu_De_Va_Ban_Dung': buildStandardizedDriveFileName({
      day: 1,
      slotKey: 'subtitles_srt',
      originalFileName: 'day_1_subtitles.srt',
      kind: 'subtitle'
    })
  };

  const typeFolders: ChannelDriveTypeFolderOverviewEntry[] = DRIVE_FILE_TYPE_FOLDERS.map(
    (meta) => {
      const matching = allChannelAssets.filter(
        (a) =>
          (a.driveTypeFolderName || resolveDriveFileTypeFolder(a.kind, a.slotKey).key) ===
          meta.key
      );
      const syncedCount = matching.filter((a) => a.driveSyncStatus === 'synced').length;
      const failedCount = matching.filter((a) => a.driveSyncStatus === 'failed').length;
      const pendingCount = matching.filter(
        (a) => a.driveSyncStatus === 'local_only' || a.driveSyncStatus === 'queued'
      ).length;

      const byTypeEntry = baseStructure.byFileType[meta.key];
      const cachedTypeFolderId = activeDateFolderId
        ? getCachedDriveFolderId(meta.key, activeDateFolderId)
        : null;
      const folderId =
        matching.find((a) => a.driveFolderId)?.driveFolderId || cachedTypeFolderId || null;
      const latestAssetFileName = matching[0]?.driveFileName || matching[0]?.fileName;

      const folderQuotaBytes = DEFAULT_TYPE_FOLDER_STORAGE_QUOTA_BYTES[meta.key];
      const folderStorage = computeDriveFolderStorageMetrics({
        assets: matching,
        quotaBytes: folderQuotaBytes,
        parentTotalBytes: channelStorageMetrics.totalSizeBytes
      });

      return {
        meta,
        enableMetadataPrefix: byTypeEntry.enableMetadataPrefix,
        statusPrefix: byTypeEntry.statusPrefix,
        prefixedTypeFolderName: byTypeEntry.prefixedTypeFolderName,
        structurePath: byTypeEntry.structurePath,
        statusPrefixedStructurePath: byTypeEntry.statusPrefixedStructurePath,
        fullDrivePath: byTypeEntry.fullDrivePath,
        folderMetadata: byTypeEntry.folderMetadata,
        folderId,
        folderWebViewLink: folderId
          ? `https://drive.google.com/drive/folders/${folderId}`
          : null,
        totalCount: matching.length,
        syncedCount,
        pendingCount,
        failedCount,
        totalSizeBytes: folderStorage.totalSizeBytes,
        syncedSizeBytes: folderStorage.syncedSizeBytes,
        pendingSizeBytes: folderStorage.pendingSizeBytes,
        formattedTotalSizeVi: folderStorage.formattedTotalSizeVi,
        formattedSyncedSizeVi: folderStorage.formattedSyncedSizeVi,
        formattedPendingSizeVi: folderStorage.formattedPendingSizeVi,
        folderQuotaBytes: folderStorage.quotaBytes,
        formattedFolderQuotaVi: folderStorage.formattedQuotaVi,
        remainingQuotaBytes: folderStorage.remainingQuotaBytes,
        formattedRemainingQuotaVi: folderStorage.formattedRemainingQuotaVi,
        quotaUsagePercent: folderStorage.quotaUsagePercent,
        formattedQuotaUsagePercentVi: folderStorage.formattedQuotaUsagePercentVi,
        shareOfChannelPercent: folderStorage.shareOfParentPercent,
        quotaHealth: folderStorage.quotaHealth,
        sampleFileName: latestAssetFileName || sampleFilesByType[meta.key]
      };
    }
  );

  // Tập hợp danh sách các thư mục Ngày (YYYY-MM-DD) của kênh
  const dateGroupMap = new Map<
    string,
    {
      dateFolderName: string;
      days: Set<number>;
      statuses: string[];
      assets: DriveMediaAsset[];
      dateFolderId: string | null;
    }
  >();

  const ensureDateGroup = (dName: string) => {
    let g = dateGroupMap.get(dName);
    if (!g) {
      const cachedId = channelFolderId ? getCachedDriveFolderId(dName, channelFolderId) : null;
      g = {
        dateFolderName: dName,
        days: new Set<number>(),
        statuses: [],
        assets: [],
        dateFolderId: cachedId
      };
      dateGroupMap.set(dName, g);
    }
    return g;
  };

  ensureDateGroup(activeDateFolderName);

  for (const item of itemById.values()) {
    const g = ensureDateGroup(item.dateFolderName);
    g.days.add(item.day);
    if (item.status) {
      g.statuses.push(item.status);
    }
  }

  for (const asset of allChannelAssets) {
    const itemInfo = itemById.get(asset.itemId);
    const slotKey = getSlotPreviewKey(asset.channelId, asset.itemId, asset.slotKey);
    const ctx = queueContextStore.get(slotKey);
    const dName =
      itemInfo?.dateFolderName ||
      (ctx?.date ? formatDriveDateFolderName(ctx.date) : null) ||
      formatDriveDateFolderName(asset.createdAt || activeDateFolderName);
    const g = ensureDateGroup(dName);
    if (itemInfo?.day) {
      g.days.add(itemInfo.day);
    } else if (ctx?.day) {
      g.days.add(ctx.day);
    }
    if (asset.driveDayFolderId && !g.dateFolderId) {
      g.dateFolderId = asset.driveDayFolderId;
    }
    g.assets.push(asset);
  }

  const dateFolders: ChannelDriveDateFolderSummaryEntry[] = Array.from(dateGroupMap.values())
    .sort((a, b) => {
      if (a.dateFolderName === activeDateFolderName) return -1;
      if (b.dateFolderName === activeDateFolderName) return 1;
      return b.dateFolderName.localeCompare(a.dateFolderName);
    })
    .map((g) => {
      const sortedDays = Array.from(g.days).sort((x, y) => x - y);
      const dayLabelVi =
        sortedDays.length > 0
          ? sortedDays.length <= 3
            ? `Ngày ${sortedDays.join(', ')}`
            : `Ngày ${sortedDays.slice(0, 3).join(', ')} (+${sortedDays.length - 3})`
          : 'Hôm nay / Mặc định';
      const syncedCount = g.assets.filter((a) => a.driveSyncStatus === 'synced').length;
      const failedCount = g.assets.filter((a) => a.driveSyncStatus === 'failed').length;
      const pendingCount = g.assets.filter(
        (a) => a.driveSyncStatus === 'local_only' || a.driveSyncStatus === 'queued'
      ).length;

      const resolvedDayStatusMeta = resolveDriveContentStatusMeta(
        g.dateFolderName === activeDateFolderName && params.contentStatus
          ? params.contentStatus
          : g.statuses[0] || inferredStatus
      );

      const dateStorage = computeDriveFolderStorageMetrics({
        assets: g.assets,
        quotaBytes: channelStorageMetrics.quotaBytes,
        parentTotalBytes: channelStorageMetrics.totalSizeBytes
      });

      return {
        dateFolderName: g.dateFolderName,
        prefixedDateFolderName: formatDriveSubfolderWithStatusPrefix(
          g.dateFolderName,
          resolvedDayStatusMeta.prefix,
          baseStructure.enableMetadataPrefix
        ),
        statusPrefix: resolvedDayStatusMeta.prefix,
        statusShortLabelVi: resolvedDayStatusMeta.shortLabelVi,
        structurePrefixPath: `${channelFolderName} / ${g.dateFolderName}`,
        fullDateFolderPath: `${ROOT_STUDIO_FOLDER_NAME} / ${channelFolderName} / ${g.dateFolderName}`,
        dayLabelVi,
        dateFolderId: g.dateFolderId,
        dateFolderWebViewLink: g.dateFolderId
          ? `https://drive.google.com/drive/folders/${g.dateFolderId}`
          : null,
        totalCount: g.assets.length,
        syncedCount,
        pendingCount,
        failedCount,
        totalSizeBytes: dateStorage.totalSizeBytes,
        syncedSizeBytes: dateStorage.syncedSizeBytes,
        pendingSizeBytes: dateStorage.pendingSizeBytes,
        formattedTotalSizeVi: dateStorage.formattedTotalSizeVi,
        formattedSyncedSizeVi: dateStorage.formattedSyncedSizeVi,
        shareOfChannelPercent: dateStorage.shareOfParentPercent
      };
    });

  const activeDateEntry = dateFolders.find((d) => d.dateFolderName === activeDateFolderName);
  const activeDateTotalSizeBytes =
    activeDateEntry && dateFolders.length > 1
      ? activeDateEntry.totalSizeBytes
      : channelStorageMetrics.totalSizeBytes;

  const totalAssetsCount = allChannelAssets.length;
  const syncedCount = allChannelAssets.filter((a) => a.driveSyncStatus === 'synced').length;
  const uploadingCount = allChannelAssets.filter((a) => a.driveSyncStatus === 'uploading').length;
  const failedCount = allChannelAssets.filter((a) => a.driveSyncStatus === 'failed').length;
  const pendingCount = allChannelAssets.filter(
    (a) => a.driveSyncStatus === 'local_only' || a.driveSyncStatus === 'queued'
  ).length;

  return {
    rootFolderName: ROOT_STUDIO_FOLDER_NAME,
    channelId,
    channelName,
    channelFolderName,
    activeDateFolderName,
    enableMetadataPrefix: baseStructure.enableMetadataPrefix,
    statusPrefix: baseStructure.statusPrefix,
    statusLabelVi: baseStructure.statusLabelVi,
    statusShortLabelVi: baseStructure.statusShortLabelVi,
    prefixedActiveDateFolderName: baseStructure.prefixedDateFolderName,
    structureFormula: `${channelFolderName} / ${activeDateFolderName} / Loại_Tệp`,
    statusPrefixedFormula: baseStructure.enableMetadataPrefix
      ? `${channelFolderName} / ${activeDateFolderName} / ${baseStructure.statusPrefix}_Loại_Tệp`
      : `${channelFolderName} / ${activeDateFolderName} / Loại_Tệp`,
    fullChannelPath: `${ROOT_STUDIO_FOLDER_NAME} / ${channelFolderName}`,
    fullActiveDatePath: `${ROOT_STUDIO_FOLDER_NAME} / ${channelFolderName} / ${activeDateFolderName}`,
    rootFolderId,
    rootFolderWebViewLink: rootFolderId
      ? `https://drive.google.com/drive/folders/${rootFolderId}`
      : null,
    channelFolderId,
    channelFolderWebViewLink: channelFolderId
      ? `https://drive.google.com/drive/folders/${channelFolderId}`
      : null,
    activeDateFolderId,
    activeDateFolderWebViewLink: activeDateFolderId
      ? `https://drive.google.com/drive/folders/${activeDateFolderId}`
      : null,
    totalAssetsCount,
    syncedCount,
    pendingCount,
    uploadingCount,
    failedCount,
    allSynced: totalAssetsCount > 0 && syncedCount === totalAssetsCount,
    totalSizeBytes: channelStorageMetrics.totalSizeBytes,
    syncedSizeBytes: channelStorageMetrics.syncedSizeBytes,
    pendingSizeBytes: channelStorageMetrics.pendingSizeBytes,
    formattedTotalSizeVi: channelStorageMetrics.formattedTotalSizeVi,
    formattedSyncedSizeVi: channelStorageMetrics.formattedSyncedSizeVi,
    formattedPendingSizeVi: channelStorageMetrics.formattedPendingSizeVi,
    storageQuotaBytes: channelStorageMetrics.quotaBytes,
    formattedStorageQuotaVi: channelStorageMetrics.formattedQuotaVi,
    remainingStorageQuotaBytes: channelStorageMetrics.remainingQuotaBytes,
    formattedRemainingStorageQuotaVi: channelStorageMetrics.formattedRemainingQuotaVi,
    quotaUsagePercent: channelStorageMetrics.quotaUsagePercent,
    formattedQuotaUsagePercentVi: channelStorageMetrics.formattedQuotaUsagePercentVi,
    quotaHealth: channelStorageMetrics.quotaHealth,
    cloudDriveProQuotaVi: formatDriveStorageQuotaVi(GOOGLE_DRIVE_PRO_STORAGE_QUOTA_BYTES),
    activeDateTotalSizeBytes,
    formattedActiveDateTotalSizeVi: formatDriveStorageQuotaVi(activeDateTotalSizeBytes),
    typeFolders,
    dateFolders
  };
}

/**
 * Đưa tệp Media (Ảnh đã chèn chữ tiếng Việt, Voiceover WAV, Video clip MP4, Phụ đề .srt, Manifest .json)
 * vào hàng đợi đồng bộ lên Google Drive (2TB Google AI Pro), lưu bền vững vào IndexedDB/LocalStorage
 * và lưu metadata gọn nhẹ vào Firestore.
 */
export async function enqueueDriveMediaUpload(params: {
  asset: DriveMediaAsset;
  blob: Blob;
  channelName: string;
  day: number;
  topic: string;
  date?: Date | string | number | null;
  contentStatus?: string | null;
  syncImmediately?: boolean;
}): Promise<DriveMediaAsset> {
  const { asset, blob, channelName, day, topic, contentStatus, syncImmediately = false } = params;
  if (asset.channelId && channelName) {
    registerChannelDriveName(asset.channelId, channelName);
  }
  const normalizedDate = formatDriveDateFolderName(params.date || asset.createdAt);
  const slotStoreKey = getSlotPreviewKey(asset.channelId, asset.itemId, asset.slotKey);
  queueContextStore.set(slotStoreKey, {
    channelName,
    day,
    topic,
    date: normalizedDate,
    contentStatus: contentStatus || null
  });

  setLocalPreviewBlobForAsset(asset.id, blob, {
    channelId: asset.channelId,
    itemId: asset.itemId,
    slotKey: asset.slotKey
  });

  const hierarchyPreview = buildDriveAssetHierarchyPreview({
    channelId: asset.channelId,
    channelName,
    date: normalizedDate,
    day,
    topic,
    kind: asset.kind,
    slotKey: asset.slotKey,
    originalFileName: asset.fileName,
    contentStatus
  });

  const queuedAsset: DriveMediaAsset = {
    ...asset,
    driveFileName: hierarchyPreview.driveFileName,
    driveTypeFolderName: hierarchyPreview.typeFolderKey,
    driveRelativePath: hierarchyPreview.relativePath,
    sizeBytes: blob.size || asset.sizeBytes,
    driveSyncStatus: syncImmediately ? 'queued' : asset.driveSyncStatus || 'local_only',
    updatedAt: new Date().toISOString()
  };

  upsertItemMediaAsset(queuedAsset, blob);
  await persistBlobForAssetToDisk(queuedAsset, blob);
  await persistAssetMetaToFirestoreSafe(queuedAsset);

  uploadQueue.set(queuedAsset.id, {
    asset: queuedAsset,
    blob,
    channelName,
    day,
    topic,
    date: normalizedDate,
    contentStatus: contentStatus || null,
    retries: 0
  });
  notifySubscribers();

  if (syncImmediately) {
    return flushSingleDriveUpload(queuedAsset.id, {
      channelName,
      day,
      topic,
      date: normalizedDate,
      contentStatus
    });
  }

  return queuedAsset;
}

async function resolveOrRecoverQueueEntry(
  assetId: string,
  fallbackContext?: {
    channelName?: string;
    day?: number;
    topic?: string;
    date?: Date | string | number | null;
    contentStatus?: string | null;
  }
): Promise<QueuedDriveUploadItem | null> {
  const existing = uploadQueue.get(assetId);
  if (existing) {
    if (fallbackContext?.date) {
      existing.date = formatDriveDateFolderName(fallbackContext.date);
    }
    if (fallbackContext?.channelName) {
      existing.channelName = fallbackContext.channelName;
    }
    if (typeof fallbackContext?.day === 'number' && fallbackContext.day > 0) {
      existing.day = fallbackContext.day;
    }
    if (fallbackContext?.topic) {
      existing.topic = fallbackContext.topic;
    }
    if (fallbackContext?.contentStatus !== undefined) {
      existing.contentStatus = fallbackContext.contentStatus;
    }
    return existing;
  }

  ensureMetaLoadedFromStorage();
  for (const list of itemAssetsStore.values()) {
    const foundAsset = list.find((a) => a.id === assetId);
    if (foundAsset) {
      let blob = localPreviewBlobs.get(foundAsset.id) || null;
      if (!blob) {
        blob = await loadBlobForAssetFromDisk(foundAsset);
      }
      if (!blob) return null;

      const resolvedCtx = resolveAssetCalendarContext(foundAsset, fallbackContext);
      const entry: QueuedDriveUploadItem = {
        asset: foundAsset,
        blob,
        channelName: resolvedCtx.channelName,
        day: resolvedCtx.day,
        topic: resolvedCtx.topic,
        date: resolvedCtx.date,
        contentStatus: resolvedCtx.contentStatus,
        retries: 0
      };
      uploadQueue.set(assetId, entry);
      return entry;
    }
  }
  return null;
}

export type DriveUploadProgressPhase =
  | 'idle'
  | 'preparing'
  | 'uploading'
  | 'completed'
  | 'failed';

export interface DriveUploadItemProgress {
  assetId: string;
  slotKey: string;
  fileName: string;
  driveFileName: string;
  targetFolderPath: string;
  kind: DriveMediaAsset['kind'];
  sizeBytes: number;
  uploadedBytes: number;
  percent: number;
  phase: DriveUploadProgressPhase;
  etaSeconds: number;
  formattedEtaVi: string;
  error?: string | null;
}

export interface DriveUploadProgressSnapshot {
  phase: DriveUploadProgressPhase;
  isActive: boolean;
  channelId: string | null;
  itemId: string | null;
  operationLabelVi: string;
  totalFiles: number;
  completedFiles: number;
  failedFiles: number;
  activeFileIndex: number;
  activeFileName: string | null;
  activeSlotKey: string | null;
  activeFolderPath: string | null;
  totalBytes: number;
  uploadedBytes: number;
  overallPercent: number;
  speedBytesPerSec: number;
  formattedSpeedVi: string;
  elapsedSeconds: number;
  etaSeconds: number;
  formattedEtaVi: string;
  statusMessageVi: string;
  itemsBySlot: Record<string, DriveUploadItemProgress>;
  startedAtMs: number;
  updatedAtMs: number;
}

const DEFAULT_UPLOAD_BANDWIDTH_BYTES_PER_SEC = 512 * 1024; // ~512 KB/s ước tính mặc định

export function formatUploadBytesVi(bytes: number): string {
  const safeBytes = Math.max(0, Number(bytes) || 0);
  if (safeBytes < 1024) {
    return `${Math.round(safeBytes)} B`;
  }
  const kb = safeBytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

export function formatUploadSpeedVi(bytesPerSec: number): string {
  const safe = Math.max(0, Number(bytesPerSec) || 0);
  if (safe <= 0) return '0 KB/s';
  if (safe < 1024 * 1024) {
    return `${Math.max(1, Math.round(safe / 1024))} KB/s`;
  }
  return `${(safe / (1024 * 1024)).toFixed(2)} MB/s`;
}

export function formatUploadEtaVi(
  etaSeconds: number,
  phase: DriveUploadProgressPhase = 'uploading'
): string {
  if (phase === 'completed') {
    return 'Đã hoàn tất 100%';
  }
  if (phase === 'failed') {
    return 'Tạm dừng do lỗi tải lên';
  }
  const safeSec = Math.max(0, Math.ceil(Number(etaSeconds) || 0));
  if (safeSec <= 0) {
    return phase === 'uploading' || phase === 'preparing'
      ? 'Sắp hoàn tất (< 1 giây)'
      : 'Đã hoàn tất';
  }
  if (safeSec < 60) {
    return `Còn khoảng ${safeSec} giây`;
  }
  const mins = Math.floor(safeSec / 60);
  const remSec = safeSec % 60;
  return remSec > 0
    ? `Còn khoảng ${mins} phút ${remSec} giây`
    : `Còn khoảng ${mins} phút`;
}

export function computeDriveUploadProgressMetrics(params: {
  totalFiles: number;
  completedFiles: number;
  failedFiles?: number;
  totalBytes: number;
  uploadedBytes: number;
  elapsedMs: number;
  currentFileFraction?: number;
  phase?: DriveUploadProgressPhase;
  defaultBandwidthBytesPerSec?: number;
}): {
  overallPercent: number;
  speedBytesPerSec: number;
  etaSeconds: number;
  formattedEtaVi: string;
  formattedSpeedVi: string;
  formattedBytesProgressVi: string;
} {
  const totalFiles = Math.max(0, Number(params.totalFiles) || 0);
  const completedFiles = Math.min(totalFiles, Math.max(0, Number(params.completedFiles) || 0));
  const currentFraction = Math.min(
    1,
    Math.max(0, Number(params.currentFileFraction) || 0)
  );
  const totalBytes = Math.max(0, Number(params.totalBytes) || 0);
  const uploadedBytes = Math.min(totalBytes, Math.max(0, Number(params.uploadedBytes) || 0));
  const phase = params.phase || 'uploading';
  const fallbackSpeed =
    params.defaultBandwidthBytesPerSec || DEFAULT_UPLOAD_BANDWIDTH_BYTES_PER_SEC;

  let overallPercent = 0;
  if (phase === 'completed') {
    overallPercent = 100;
  } else if (totalBytes > 0 && uploadedBytes > 0) {
    const byteRatio = (uploadedBytes / totalBytes) * 100;
    const fileRatio =
      totalFiles > 0 ? ((completedFiles + currentFraction) / totalFiles) * 100 : byteRatio;
    overallPercent = Math.round(Math.max(byteRatio, fileRatio));
  } else if (totalFiles > 0) {
    overallPercent = Math.round(((completedFiles + currentFraction) / totalFiles) * 100);
  }
  if (phase === 'preparing' && overallPercent < 8 && totalFiles > 0) {
    overallPercent = 8;
  }
  if (phase === 'uploading' && overallPercent >= 100 && completedFiles < totalFiles) {
    overallPercent = 96;
  }
  overallPercent = Math.min(100, Math.max(0, overallPercent));

  const elapsedSec = Math.max(0.15, (Number(params.elapsedMs) || 0) / 1000);
  const measuredSpeed = uploadedBytes > 0 ? uploadedBytes / elapsedSec : 0;
  const speedBytesPerSec =
    measuredSpeed > 16 * 1024 ? measuredSpeed : fallbackSpeed;

  const remainingBytes = Math.max(0, totalBytes - uploadedBytes);
  const remainingFiles = Math.max(0, totalFiles - completedFiles - currentFraction);

  let etaSeconds = 0;
  if (phase === 'completed') {
    etaSeconds = 0;
  } else if (remainingBytes > 0) {
    const byteEta = remainingBytes / Math.max(1024, speedBytesPerSec);
    // Cộng thêm ~0.8s mỗi tệp cho bước kiểm tra/tạo thư mục và xác thực Drive API
    const overheadSec = remainingFiles * 0.8;
    etaSeconds = Math.max(1, Math.ceil(byteEta + overheadSec));
  } else if (remainingFiles > 0) {
    etaSeconds = Math.max(1, Math.ceil(remainingFiles * 1.5));
  }

  return {
    overallPercent,
    speedBytesPerSec: Math.round(speedBytesPerSec),
    etaSeconds,
    formattedEtaVi: formatUploadEtaVi(etaSeconds, phase),
    formattedSpeedVi: formatUploadSpeedVi(speedBytesPerSec),
    formattedBytesProgressVi: `${formatUploadBytesVi(uploadedBytes)} / ${formatUploadBytesVi(
      totalBytes
    )}`
  };
}

let currentUploadProgressSnapshot: DriveUploadProgressSnapshot = {
  phase: 'idle',
  isActive: false,
  channelId: null,
  itemId: null,
  operationLabelVi: 'Chưa có tiến trình tải lên',
  totalFiles: 0,
  completedFiles: 0,
  failedFiles: 0,
  activeFileIndex: 0,
  activeFileName: null,
  activeSlotKey: null,
  activeFolderPath: null,
  totalBytes: 0,
  uploadedBytes: 0,
  overallPercent: 0,
  speedBytesPerSec: 0,
  formattedSpeedVi: '0 KB/s',
  elapsedSeconds: 0,
  etaSeconds: 0,
  formattedEtaVi: 'Chưa có tệp đang tải',
  statusMessageVi: 'Sẵn sàng tải tệp lên Google Drive',
  itemsBySlot: {},
  startedAtMs: 0,
  updatedAtMs: 0
};

type UploadProgressSubscriber = (snapshot: DriveUploadProgressSnapshot) => void;
const uploadProgressSubscribers = new Set<UploadProgressSubscriber>();

function emitUploadProgressSnapshot(next: DriveUploadProgressSnapshot): void {
  currentUploadProgressSnapshot = next;
  for (const cb of uploadProgressSubscribers) {
    try {
      cb(next);
    } catch {
      // ignore subscriber error
    }
  }
}

export function getDriveUploadProgressSnapshot(): DriveUploadProgressSnapshot {
  return currentUploadProgressSnapshot;
}

export function subscribeDriveUploadProgress(
  cb: UploadProgressSubscriber
): () => void {
  uploadProgressSubscribers.add(cb);
  cb(currentUploadProgressSnapshot);
  return () => {
    uploadProgressSubscribers.delete(cb);
  };
}

export function resetDriveUploadProgressForTest(): void {
  emitUploadProgressSnapshot({
    phase: 'idle',
    isActive: false,
    channelId: null,
    itemId: null,
    operationLabelVi: 'Chưa có tiến trình tải lên',
    totalFiles: 0,
    completedFiles: 0,
    failedFiles: 0,
    activeFileIndex: 0,
    activeFileName: null,
    activeSlotKey: null,
    activeFolderPath: null,
    totalBytes: 0,
    uploadedBytes: 0,
    overallPercent: 0,
    speedBytesPerSec: 0,
    formattedSpeedVi: '0 KB/s',
    elapsedSeconds: 0,
    etaSeconds: 0,
    formattedEtaVi: 'Chưa có tệp đang tải',
    statusMessageVi: 'Sẵn sàng tải tệp lên Google Drive',
    itemsBySlot: {},
    startedAtMs: 0,
    updatedAtMs: Date.now()
  });
}

export interface ChannelDriveUploadSummaryProgress {
  phase: DriveUploadProgressPhase;
  isActive: boolean;
  percent: number;
  totalFiles: number;
  completedFiles: number;
  pendingFiles: number;
  failedFiles: number;
  totalBytes: number;
  uploadedBytes: number;
  formattedBytesVi: string;
  etaSeconds: number;
  formattedEtaVi: string;
  formattedSpeedVi: string;
  activeFileName: string | null;
  activeSlotKey: string | null;
  activeFolderPath: string | null;
  headlineVi: string;
  detailVi: string;
}

/**
 * Tổng hợp dữ liệu thanh tiến trình (progress bar) và thời gian hoàn tất dự kiến (ETA)
 * cho tab 'Pipeline', 'Calendar' hoặc khung 'Media Studio Workspace'.
 */
export function buildChannelDriveUploadSummaryProgress(params: {
  channelId: string;
  itemId?: string | null;
  assets?: DriveMediaAsset[];
  activeSnapshot?: DriveUploadProgressSnapshot | null;
}): ChannelDriveUploadSummaryProgress {
  const snap = params.activeSnapshot ?? currentUploadProgressSnapshot;
  const allAssets = params.assets ?? getAllChannelMediaAssets(params.channelId);
  const filteredAssets = params.itemId
    ? allAssets.filter((a) => a.itemId === params.itemId)
    : allAssets;

  const isMatchingActiveSession =
    snap.phase !== 'idle' &&
    (!snap.channelId || snap.channelId === params.channelId) &&
    (!params.itemId || !snap.itemId || snap.itemId === params.itemId);

  const isSimulatedSnap = Boolean(snap.operationLabelVi?.includes('mô phỏng'));
  const hasAssetStateDrift =
    !snap.isActive &&
    !isSimulatedSnap &&
    snap.phase === 'completed' &&
    filteredAssets.length > 0 &&
    (filteredAssets.some((a) => a.driveSyncStatus !== 'synced') ||
      (snap.totalFiles > 0 && filteredAssets.length !== snap.totalFiles) ||
      Boolean(
        snap.activeSlotKey && !filteredAssets.some((a) => a.slotKey === snap.activeSlotKey)
      ));

  if (
    isMatchingActiveSession &&
    !hasAssetStateDrift &&
    (snap.isActive || snap.totalFiles > 0)
  ) {
    const pendingFiles = Math.max(
      0,
      snap.totalFiles - snap.completedFiles - snap.failedFiles
    );
    return {
      phase: snap.phase,
      isActive: snap.isActive,
      percent: snap.overallPercent,
      totalFiles: snap.totalFiles,
      completedFiles: snap.completedFiles,
      pendingFiles,
      failedFiles: snap.failedFiles,
      totalBytes: snap.totalBytes,
      uploadedBytes: snap.uploadedBytes,
      formattedBytesVi: `${formatUploadBytesVi(snap.uploadedBytes)} / ${formatUploadBytesVi(
        snap.totalBytes
      )}`,
      etaSeconds: snap.etaSeconds,
      formattedEtaVi: snap.formattedEtaVi,
      formattedSpeedVi: snap.formattedSpeedVi,
      activeFileName: snap.activeFileName,
      activeSlotKey: snap.activeSlotKey,
      activeFolderPath: snap.activeFolderPath,
      headlineVi: snap.operationLabelVi,
      detailVi: snap.statusMessageVi
    };
  }

  const totalFiles = filteredAssets.length;
  const completedFiles = filteredAssets.filter((a) => a.driveSyncStatus === 'synced').length;
  const failedFiles = filteredAssets.filter((a) => a.driveSyncStatus === 'failed').length;
  const uploadingFiles = filteredAssets.filter(
    (a) => a.driveSyncStatus === 'uploading'
  ).length;
  const pendingFiles = filteredAssets.filter(
    (a) => a.driveSyncStatus === 'local_only' || a.driveSyncStatus === 'queued'
  ).length;

  const totalBytes = filteredAssets.reduce(
    (acc, a) => acc + Math.max(1024, Number(a.sizeBytes) || 0),
    0
  );
  const uploadedBytes = filteredAssets
    .filter((a) => a.driveSyncStatus === 'synced')
    .reduce((acc, a) => acc + Math.max(1024, Number(a.sizeBytes) || 0), 0);

  if (totalFiles === 0) {
    return {
      phase: 'idle',
      isActive: false,
      percent: 0,
      totalFiles: 0,
      completedFiles: 0,
      pendingFiles: 0,
      failedFiles: 0,
      totalBytes: 0,
      uploadedBytes: 0,
      formattedBytesVi: '0 B / 0 B',
      etaSeconds: 0,
      formattedEtaVi: 'Sẵn sàng tải lên (~1–3 giây/tệp)',
      formattedSpeedVi: formatUploadSpeedVi(DEFAULT_UPLOAD_BANDWIDTH_BYTES_PER_SEC),
      activeFileName: null,
      activeSlotKey: null,
      activeFolderPath: null,
      headlineVi: 'Tiến trình tải tệp lên Google Drive: Chưa có tệp trong hàng đợi',
      detailVi:
        'Khi bạn nhập Ảnh/Video/Âm thanh hoặc bấm Đồng bộ Drive, thanh tiến trình sẽ hiển thị % hoàn tất và thời gian dự kiến (ETA).'
    };
  }

  if (completedFiles === totalFiles) {
    return {
      phase: 'completed',
      isActive: false,
      percent: 100,
      totalFiles,
      completedFiles,
      pendingFiles: 0,
      failedFiles: 0,
      totalBytes,
      uploadedBytes: totalBytes,
      formattedBytesVi: `${formatUploadBytesVi(totalBytes)} / ${formatUploadBytesVi(totalBytes)}`,
      etaSeconds: 0,
      formattedEtaVi: 'Đã hoàn tất 100%',
      formattedSpeedVi: formatUploadSpeedVi(DEFAULT_UPLOAD_BANDWIDTH_BYTES_PER_SEC),
      activeFileName: filteredAssets[0]?.driveFileName || filteredAssets[0]?.fileName || null,
      activeSlotKey: filteredAssets[0]?.slotKey || null,
      activeFolderPath: filteredAssets[0]?.driveTypeFolderName || null,
      headlineVi: `Đã đồng bộ hoàn tất ${completedFiles}/${totalFiles} tệp (100%) lên Google Drive`,
      detailVi: 'Toàn bộ tệp đã nằm đúng thư mục phân loại và sẵn sàng sử dụng.'
    };
  }

  const metrics = computeDriveUploadProgressMetrics({
    totalFiles,
    completedFiles,
    failedFiles,
    totalBytes,
    uploadedBytes,
    elapsedMs: 1000,
    currentFileFraction: uploadingFiles > 0 ? 0.5 : 0,
    phase: uploadingFiles > 0 ? 'uploading' : failedFiles > 0 ? 'failed' : 'preparing'
  });

  const nextUnsynced = filteredAssets.find((a) => a.driveSyncStatus !== 'synced');
  const phase: DriveUploadProgressPhase =
    uploadingFiles > 0 ? 'uploading' : failedFiles > 0 ? 'failed' : 'idle';

  return {
    phase,
    isActive: uploadingFiles > 0,
    percent: Math.round((completedFiles / totalFiles) * 100),
    totalFiles,
    completedFiles,
    pendingFiles,
    failedFiles,
    totalBytes,
    uploadedBytes,
    formattedBytesVi: `${formatUploadBytesVi(uploadedBytes)} / ${formatUploadBytesVi(totalBytes)}`,
    etaSeconds: metrics.etaSeconds,
    formattedEtaVi:
      uploadingFiles > 0
        ? metrics.formattedEtaVi
        : `Ước tính ~${metrics.etaSeconds} giây cho ${pendingFiles + failedFiles} tệp chờ`,
    formattedSpeedVi: metrics.formattedSpeedVi,
    activeFileName: nextUnsynced?.driveFileName || nextUnsynced?.fileName || null,
    activeSlotKey: nextUnsynced?.slotKey || null,
    activeFolderPath: nextUnsynced?.driveTypeFolderName || null,
    headlineVi:
      uploadingFiles > 0
        ? `Đang tải tệp lên Google Drive (${completedFiles}/${totalFiles} tệp)`
        : `Đã lưu Drive ${completedFiles}/${totalFiles} tệp · Còn ${
            pendingFiles + failedFiles
          } tệp chờ tải lên`,
    detailVi: nextUnsynced
      ? `Tệp tiếp theo: ${nextUnsynced.driveFileName || nextUnsynced.fileName} (${formatUploadBytesVi(
          nextUnsynced.sizeBytes
        )})`
      : 'Sẵn sàng đồng bộ lên Google Drive.'
  };
}

/**
 * Báo cáo tiến trình tức thì khi người dùng vừa chọn/kéo-thả một tệp Media từ máy tính vào ô vị trí.
 */
export function reportManualFileImportProgress(params: {
  channelId: string;
  itemId: string;
  slotKey: string;
  fileName: string;
  driveFileName?: string;
  targetFolderPath?: string;
  kind: DriveMediaAsset['kind'];
  sizeBytes: number;
  phase: 'preparing' | 'uploading' | 'completed' | 'failed';
  percent?: number;
  error?: string;
}): DriveUploadProgressSnapshot {
  const now = Date.now();
  const safeBytes = Math.max(1024, Number(params.sizeBytes) || 1024);
  const pct =
    typeof params.percent === 'number'
      ? Math.min(100, Math.max(0, Math.round(params.percent)))
      : params.phase === 'completed'
        ? 100
        : params.phase === 'uploading'
          ? 65
          : 25;
  const uploadedBytes = Math.round((safeBytes * pct) / 100);
  const metrics = computeDriveUploadProgressMetrics({
    totalFiles: 1,
    completedFiles: params.phase === 'completed' ? 1 : 0,
    totalBytes: safeBytes,
    uploadedBytes,
    elapsedMs: 350,
    currentFileFraction: pct / 100,
    phase: params.phase
  });

  const itemProg: DriveUploadItemProgress = {
    assetId: `import_${params.slotKey}`,
    slotKey: params.slotKey,
    fileName: params.fileName,
    driveFileName: params.driveFileName || params.fileName,
    targetFolderPath: params.targetFolderPath || params.kind,
    kind: params.kind,
    sizeBytes: safeBytes,
    uploadedBytes,
    percent: pct,
    phase: params.phase,
    etaSeconds: metrics.etaSeconds,
    formattedEtaVi: metrics.formattedEtaVi,
    error: params.error || null
  };

  const snap: DriveUploadProgressSnapshot = {
    phase: params.phase,
    isActive: params.phase === 'preparing' || params.phase === 'uploading',
    channelId: params.channelId,
    itemId: params.itemId,
    operationLabelVi:
      params.phase === 'completed'
        ? `Đã tải & lưu xong tệp "${params.fileName}" (100%)`
        : `Đang xử lý & chuẩn bị tải tệp "${params.fileName}" (${pct}%)`,
    totalFiles: 1,
    completedFiles: params.phase === 'completed' ? 1 : 0,
    failedFiles: params.phase === 'failed' ? 1 : 0,
    activeFileIndex: 1,
    activeFileName: params.driveFileName || params.fileName,
    activeSlotKey: params.slotKey,
    activeFolderPath: params.targetFolderPath || null,
    totalBytes: safeBytes,
    uploadedBytes,
    overallPercent: pct,
    speedBytesPerSec: metrics.speedBytesPerSec,
    formattedSpeedVi: metrics.formattedSpeedVi,
    elapsedSeconds: 0.4,
    etaSeconds: metrics.etaSeconds,
    formattedEtaVi: metrics.formattedEtaVi,
    statusMessageVi:
      params.phase === 'completed'
        ? `Đã nạp "${params.fileName}" vào bộ nhớ bền vững IndexedDB & định tuyến tới ${
            params.targetFolderPath || 'thư mục chuẩn'
          }.`
        : `Đang đọc luồng nhị phân "${params.fileName}" (${formatUploadBytesVi(
            uploadedBytes
          )} / ${formatUploadBytesVi(safeBytes)})...`,
    itemsBySlot: {
      ...currentUploadProgressSnapshot.itemsBySlot,
      [params.slotKey]: itemProg
    },
    startedAtMs: currentUploadProgressSnapshot.startedAtMs || now,
    updatedAtMs: now
  };

  emitUploadProgressSnapshot(snap);
  return snap;
}

/**
 * Mô phỏng trực quan tiến trình tải tệp lên Google Drive (dùng khi người dùng bấm kiểm tra tiến trình
 * trên tab Pipeline hoặc ở Chế độ Cục bộ chưa đăng nhập OAuth).
 */
export async function runSimulatedDriveUploadProgress(params: {
  channelId: string;
  channelName: string;
  itemId?: string | null;
  stepDelayMs?: number;
}): Promise<DriveUploadProgressSnapshot> {
  const stepDelay = typeof params.stepDelayMs === 'number' ? params.stepDelayMs : 140;
  const allAssets = getAllChannelMediaAssets(params.channelId);
  const sampleFiles =
    allAssets.length > 0
      ? allAssets.map((a) => ({
          slotKey: a.slotKey,
          fileName: a.fileName,
          driveFileName: a.driveFileName || a.fileName,
          folderPath: a.driveTypeFolderName || resolveDriveFileTypeFolder(a.kind, a.slotKey).key,
          kind: a.kind,
          sizeBytes: Math.max(48 * 1024, a.sizeBytes || 128 * 1024)
        }))
      : [
          {
            slotKey: 'cover_image',
            fileName: 'anh_bia.png',
            driveFileName: 'Ngay01_cover_image_anh_bia.png',
            folderPath: '01_Hinh_Anh',
            kind: 'image' as const,
            sizeBytes: 240 * 1024
          },
          {
            slotKey: 'scene_1_video',
            fileName: 'canh_1.mp4',
            driveFileName: 'Ngay01_scene_1_video_canh_1.mp4',
            folderPath: '02_Video_Canh_Quay',
            kind: 'video' as const,
            sizeBytes: 680 * 1024
          },
          {
            slotKey: 'master_voiceover',
            fileName: 'giong_doc.wav',
            driveFileName: 'Ngay01_master_voiceover_giong_doc.wav',
            folderPath: '03_Am_Thanh',
            kind: 'audio' as const,
            sizeBytes: 320 * 1024
          },
          {
            slotKey: 'subtitles_srt',
            fileName: 'day_1_subtitles.srt',
            driveFileName: 'Ngay01_subtitles_srt_day_1_subtitles.srt',
            folderPath: '04_Phu_De_Va_Ban_Dung',
            kind: 'subtitle' as const,
            sizeBytes: 24 * 1024
          }
        ];

  const totalFiles = sampleFiles.length;
  const totalBytes = sampleFiles.reduce((acc, f) => acc + f.sizeBytes, 0);
  const startedAtMs = Date.now();
  const itemsBySlot: Record<string, DriveUploadItemProgress> = {};

  for (let i = 0; i < sampleFiles.length; i += 1) {
    const file = sampleFiles[i];
    const priorBytes = sampleFiles.slice(0, i).reduce((acc, f) => acc + f.sizeBytes, 0);

    for (const frac of [0.35, 0.85]) {
      const uploadedBytes = Math.round(priorBytes + file.sizeBytes * frac);
      const elapsedMs = Math.max(120, Date.now() - startedAtMs + (i * 2 + 1) * 180);
      const metrics = computeDriveUploadProgressMetrics({
        totalFiles,
        completedFiles: i,
        totalBytes,
        uploadedBytes,
        elapsedMs,
        currentFileFraction: frac,
        phase: 'uploading'
      });

      itemsBySlot[file.slotKey] = {
        assetId: `sim_${file.slotKey}`,
        slotKey: file.slotKey,
        fileName: file.fileName,
        driveFileName: file.driveFileName,
        targetFolderPath: file.folderPath,
        kind: file.kind,
        sizeBytes: file.sizeBytes,
        uploadedBytes: Math.round(file.sizeBytes * frac),
        percent: Math.round(frac * 100),
        phase: 'uploading',
        etaSeconds: metrics.etaSeconds,
        formattedEtaVi: metrics.formattedEtaVi
      };

      emitUploadProgressSnapshot({
        phase: 'uploading',
        isActive: true,
        channelId: params.channelId,
        itemId: params.itemId || null,
        operationLabelVi: `Đang tải tệp ${i + 1}/${totalFiles} lên Google Drive (${metrics.overallPercent}%)`,
        totalFiles,
        completedFiles: i,
        failedFiles: 0,
        activeFileIndex: i + 1,
        activeFileName: file.driveFileName,
        activeSlotKey: file.slotKey,
        activeFolderPath: file.folderPath,
        totalBytes,
        uploadedBytes,
        overallPercent: metrics.overallPercent,
        speedBytesPerSec: metrics.speedBytesPerSec,
        formattedSpeedVi: metrics.formattedSpeedVi,
        elapsedSeconds: Number((elapsedMs / 1000).toFixed(1)),
        etaSeconds: metrics.etaSeconds,
        formattedEtaVi: metrics.formattedEtaVi,
        statusMessageVi: `Đang tải "${file.driveFileName}" vào thư mục ${file.folderPath} (${metrics.formattedBytesProgressVi})`,
        itemsBySlot: { ...itemsBySlot },
        startedAtMs,
        updatedAtMs: Date.now()
      });

      if (stepDelay > 0) {
        await new Promise((r) => setTimeout(r, stepDelay));
      }
    }

    itemsBySlot[file.slotKey] = {
      ...itemsBySlot[file.slotKey],
      uploadedBytes: file.sizeBytes,
      percent: 100,
      phase: 'completed',
      etaSeconds: 0,
      formattedEtaVi: 'Đã hoàn tất 100%'
    };
  }

  const finalElapsedMs = Math.max(300, Date.now() - startedAtMs);
  const finalMetrics = computeDriveUploadProgressMetrics({
    totalFiles,
    completedFiles: totalFiles,
    totalBytes,
    uploadedBytes: totalBytes,
    elapsedMs: finalElapsedMs,
    currentFileFraction: 0,
    phase: 'completed'
  });

  const completedSnap: DriveUploadProgressSnapshot = {
    phase: 'completed',
    isActive: false,
    channelId: params.channelId,
    itemId: params.itemId || null,
    operationLabelVi: `Đã tải hoàn tất ${totalFiles}/${totalFiles} tệp (100%) lên Google Drive`,
    totalFiles,
    completedFiles: totalFiles,
    failedFiles: 0,
    activeFileIndex: totalFiles,
    activeFileName: sampleFiles[sampleFiles.length - 1]?.driveFileName || null,
    activeSlotKey: sampleFiles[sampleFiles.length - 1]?.slotKey || null,
    activeFolderPath: sampleFiles[sampleFiles.length - 1]?.folderPath || null,
    totalBytes,
    uploadedBytes: totalBytes,
    overallPercent: 100,
    speedBytesPerSec: finalMetrics.speedBytesPerSec,
    formattedSpeedVi: finalMetrics.formattedSpeedVi,
    elapsedSeconds: Number((finalElapsedMs / 1000).toFixed(1)),
    etaSeconds: 0,
    formattedEtaVi: 'Đã hoàn tất 100%',
    statusMessageVi: `Hoàn tất phân bổ ${totalFiles} tệp (${formatUploadBytesVi(
      totalBytes
    )}) vào cấu trúc thư mục của kênh "${params.channelName}".`,
    itemsBySlot: { ...itemsBySlot },
    startedAtMs,
    updatedAtMs: Date.now()
  };

  emitUploadProgressSnapshot(completedSnap);
  return completedSnap;
}

/**
 * Chuyển đổi các mục tiến trình tải mô phỏng (hoặc đang tải) sang danh sách tài sản xem trước
 * khi kênh chưa có tài sản thực tế, giúp các thẻ thư mục hiển thị trực quan dung lượng tăng dần theo thời gian thực.
 */
export function buildSimulatedPreviewAssetsFromProgressSnapshot(
  channelId: string,
  snapshot: DriveUploadProgressSnapshot | null = currentUploadProgressSnapshot
): DriveMediaAsset[] {
  if (!snapshot || snapshot.phase === 'idle') return [];
  if (snapshot.channelId && snapshot.channelId !== channelId) return [];
  const entries = Object.values(snapshot.itemsBySlot || {});
  if (entries.length === 0) return [];

  const nowIso = new Date().toISOString();
  return entries.map((item, idx) => ({
    id: item.assetId || `sim_asset_${idx}`,
    ownerId: 'local',
    channelId,
    itemId: snapshot.itemId || 'sim_item_1',
    outputId: 'sim_output_1',
    agentId: item.kind === 'image' ? 'image_gen' : 'video_gen',
    sceneNumber: idx === 0 ? 0 : 1,
    slotKey: item.slotKey,
    kind: item.kind,
    source: 'manual_imported',
    productionModeAtCreation: 'manual_all',
    fileName: item.fileName,
    driveFileName: item.driveFileName,
    driveTypeFolderName: resolveDriveFileTypeFolder(
      item.targetFolderPath || item.kind,
      item.slotKey
    ).key,
    mimeType:
      item.kind === 'image'
        ? 'image/png'
        : item.kind === 'video'
          ? 'video/mp4'
          : item.kind === 'audio'
            ? 'audio/wav'
            : 'text/plain',
    sizeBytes:
      item.phase === 'completed'
        ? item.sizeBytes
        : Math.max(1024, item.uploadedBytes || item.sizeBytes),
    driveFileId: item.phase === 'completed' ? `sim_drive_${item.slotKey}` : null,
    driveFolderId: null,
    driveWebViewLink: null,
    driveSyncStatus:
      item.phase === 'completed'
        ? 'synced'
        : item.phase === 'failed'
          ? 'failed'
          : 'uploading',
    createdAt: nowIso,
    updatedAt: nowIso
  }));
}

export async function flushSingleDriveUpload(
  assetId: string,
  fallbackContext?: {
    channelName?: string;
    day?: number;
    topic?: string;
    date?: Date | string | number | null;
    contentStatus?: string | null;
  }
): Promise<DriveMediaAsset> {
  const entry = await resolveOrRecoverQueueEntry(assetId, fallbackContext);
  if (!entry) {
    // Nếu trình duyệt không còn giữ Blob cục bộ nhưng tệp thực tế đã tồn tại sẵn trên Google Drive,
    // tự động đối soát & khôi phục trạng thái `synced` thay vì báo lỗi giả.
    ensureMetaLoadedFromStorage();
    let existingAsset: DriveMediaAsset | undefined;
    for (const list of itemAssetsStore.values()) {
      existingAsset = list.find((a) => a.id === assetId);
      if (existingAsset) break;
    }
    if (existingAsset && hasValidDriveToken()) {
      await reconcileChannelDriveAssets({
        channelId: existingAsset.channelId,
        itemId: existingAsset.itemId,
        force: true,
        contextHint: fallbackContext
      });
      const refreshed = getItemMediaAssets(
        existingAsset.channelId,
        existingAsset.itemId
      ).find((a) => a.id === assetId || a.slotKey === existingAsset!.slotKey);
      if (refreshed && refreshed.driveSyncStatus === 'synced' && refreshed.driveFileId) {
        return refreshed;
      }
    }
    throw new Error('Không tìm thấy tệp trong hàng đợi hoặc bộ nhớ đệm trình duyệt để tải lên Google Drive.');
  }

  const resolvedDate = formatDriveDateFolderName(
    fallbackContext?.date || entry.date || entry.asset.createdAt
  );
  const resolvedContentStatus =
    fallbackContext?.contentStatus !== undefined
      ? fallbackContext.contentStatus
      : entry.contentStatus ?? null;

  const hierarchyPreview = buildDriveAssetHierarchyPreview({
    channelId: entry.asset.channelId,
    channelName: entry.channelName,
    date: resolvedDate,
    day: entry.day,
    topic: entry.topic,
    kind: entry.asset.kind,
    slotKey: entry.asset.slotKey,
    originalFileName: entry.asset.fileName,
    contentStatus: resolvedContentStatus
  });

  const uploadingAsset: DriveMediaAsset = {
    ...entry.asset,
    driveFileName: hierarchyPreview.driveFileName,
    driveTypeFolderName: hierarchyPreview.typeFolderKey,
    driveRelativePath: hierarchyPreview.relativePath,
    driveSyncStatus: 'uploading',
    driveError: null,
    updatedAt: new Date().toISOString()
  };
  entry.asset = uploadingAsset;
  upsertItemMediaAsset(uploadingAsset, entry.blob);
  notifySubscribers();

  const fileBytes = Math.max(1024, entry.blob.size || uploadingAsset.sizeBytes || 1024);
  const isPartOfBatch =
    currentUploadProgressSnapshot.isActive && currentUploadProgressSnapshot.totalFiles > 1;
  const singleStartedAtMs = isPartOfBatch
    ? currentUploadProgressSnapshot.startedAtMs
    : Date.now();

  const updateItemProgressInSnapshot = (
    phase: DriveUploadProgressPhase,
    fraction: number,
    statusText: string,
    errText?: string | null
  ) => {
    const prevSnapshot = currentUploadProgressSnapshot;
    const totalFiles = isPartOfBatch ? prevSnapshot.totalFiles : 1;
    const prevItem = prevSnapshot.itemsBySlot[uploadingAsset.slotKey];

    const itemProgress: DriveUploadItemProgress = {
      assetId: uploadingAsset.id,
      slotKey: uploadingAsset.slotKey,
      fileName: uploadingAsset.fileName,
      driveFileName: hierarchyPreview.driveFileName,
      targetFolderPath: hierarchyPreview.structurePath,
      kind: uploadingAsset.kind,
      sizeBytes: fileBytes,
      uploadedBytes:
        phase === 'completed'
          ? fileBytes
          : phase === 'failed'
            ? 0
            : Math.round(fileBytes * fraction),
      percent:
        phase === 'completed'
          ? 100
          : phase === 'failed'
            ? 0
            : Math.round(fraction * 100),
      phase,
      etaSeconds: 0,
      formattedEtaVi: '',
      error: errText || null
    };

    const nextItemsBySlot: Record<string, DriveUploadItemProgress> = {
      ...(isPartOfBatch ? prevSnapshot.itemsBySlot : {}),
      [uploadingAsset.slotKey]: itemProgress
    };

    const wasAlreadyCountedDone =
      prevItem?.phase === 'completed' || prevItem?.phase === 'failed';
    const completedFiles = isPartOfBatch
      ? phase === 'completed' && prevItem?.phase !== 'completed'
        ? Math.min(totalFiles, prevSnapshot.completedFiles + 1)
        : prevSnapshot.completedFiles
      : phase === 'completed'
        ? 1
        : 0;
    const failedFiles = isPartOfBatch
      ? phase === 'failed' && !wasAlreadyCountedDone
        ? Math.min(totalFiles, prevSnapshot.failedFiles + 1)
        : prevSnapshot.failedFiles
      : phase === 'failed'
        ? 1
        : 0;

    const totalBytes = isPartOfBatch
      ? Math.max(fileBytes, prevSnapshot.totalBytes)
      : fileBytes;
    const sumUploadedAcrossSlots = Object.values(nextItemsBySlot).reduce(
      (acc, it) => acc + (Number(it.uploadedBytes) || 0),
      0
    );
    const uploadedBytes = Math.min(totalBytes, sumUploadedAcrossSlots);
    const elapsedMs = Math.max(100, Date.now() - singleStartedAtMs);

    const metrics = computeDriveUploadProgressMetrics({
      totalFiles,
      completedFiles,
      failedFiles,
      totalBytes,
      uploadedBytes,
      elapsedMs,
      currentFileFraction: phase === 'completed' || phase === 'failed' ? 0 : fraction,
      phase
    });

    itemProgress.etaSeconds = metrics.etaSeconds;
    itemProgress.formattedEtaVi = metrics.formattedEtaVi;

    const batchStillGoing = isPartOfBatch && completedFiles + failedFiles < totalFiles;

    emitUploadProgressSnapshot({
      phase: batchStillGoing ? 'uploading' : phase,
      isActive:
        phase === 'preparing' || phase === 'uploading' || batchStillGoing,
      channelId: uploadingAsset.channelId,
      itemId: uploadingAsset.itemId,
      operationLabelVi:
        phase === 'completed' && !batchStillGoing
          ? `Đã tải hoàn tất ${completedFiles}/${totalFiles} tệp (100%)`
          : phase === 'failed' && !batchStillGoing
            ? `Lỗi tải tệp "${hierarchyPreview.driveFileName}"`
            : `Đang tải lên Google Drive (${metrics.overallPercent}%)`,
      totalFiles,
      completedFiles,
      failedFiles,
      activeFileIndex: Math.min(totalFiles, completedFiles + failedFiles + 1),
      activeFileName: hierarchyPreview.driveFileName,
      activeSlotKey: uploadingAsset.slotKey,
      activeFolderPath: hierarchyPreview.structurePath,
      totalBytes,
      uploadedBytes,
      overallPercent: metrics.overallPercent,
      speedBytesPerSec: metrics.speedBytesPerSec,
      formattedSpeedVi: metrics.formattedSpeedVi,
      elapsedSeconds: Number((elapsedMs / 1000).toFixed(1)),
      etaSeconds: metrics.etaSeconds,
      formattedEtaVi: metrics.formattedEtaVi,
      statusMessageVi: statusText,
      itemsBySlot: nextItemsBySlot,
      startedAtMs: singleStartedAtMs,
      updatedAtMs: Date.now()
    });
  };

  updateItemProgressInSnapshot(
    'preparing',
    0.2,
    `Đang kiểm tra & tạo thư mục ${hierarchyPreview.structurePath}...`
  );

  try {
    // Tìm định danh file cũ trên Google Drive của cùng ô vị trí (kể cả khi user vừa nạp/kết xuất file mới
    // có driveFileId = null đè lên slot cũ đã đồng bộ trước đó) để ghi đè trực tiếp (PATCH).
    const currentItemAssets = getItemMediaAssets(uploadingAsset.channelId, uploadingAsset.itemId);
    const slotStoreKey = getSlotPreviewKey(
      uploadingAsset.channelId,
      uploadingAsset.itemId,
      uploadingAsset.slotKey
    );
    const pendingReplace = pendingReplaceDriveBySlot.get(slotStoreKey);
    const matchingExistingSynced = currentItemAssets.find(
      (a) => a.slotKey === uploadingAsset.slotKey && a.driveFileId && !a.driveFileId.startsWith('sim_drive_')
    );
    const previousDriveFileId =
      (uploadingAsset.driveFileId && !uploadingAsset.driveFileId.startsWith('sim_drive_')
        ? uploadingAsset.driveFileId
        : null) ||
      matchingExistingSynced?.driveFileId ||
      pendingReplace?.driveFileId ||
      null;
    const previousDriveFolderId =
      uploadingAsset.driveFolderId ||
      matchingExistingSynced?.driveFolderId ||
      pendingReplace?.driveFolderId ||
      null;

    // Tự động kiểm tra sự tồn tại / khởi tạo đầy đủ cây thư mục 4 tầng theo getDriveFolderStructure(channelId, date)
    const hierarchy = await ensureChannelItemDriveFolderHierarchy({
      channelId: uploadingAsset.channelId,
      channelName: entry.channelName,
      date: resolvedDate,
      day: entry.day,
      topic: entry.topic,
      kindOrSubfolder:
        uploadingAsset.driveTypeFolderName ||
        resolveDriveFileTypeFolder(uploadingAsset.kind, uploadingAsset.slotKey).key,
      contentStatus: resolvedContentStatus
    });

    const standardizedFileName = hierarchyPreview.driveFileName;

    updateItemProgressInSnapshot(
      'uploading',
      0.65,
      `Đang tải "${standardizedFileName}" lên ${hierarchy.structurePath}...`
    );

    const uploaded = await uploadBlobToGoogleDrive({
      blob: entry.blob,
      fileName: standardizedFileName,
      mimeType: uploadingAsset.mimeType,
      folderId: hierarchy.typeFolderId,
      channelId: uploadingAsset.channelId,
      channelName: entry.channelName,
      date: resolvedDate,
      day: entry.day,
      topic: entry.topic,
      fileType: hierarchy.typeFolderKey,
      contentStatus: resolvedContentStatus,
      description: `Channel Studio · Cấu trúc: ${hierarchy.structurePath} · Ô: ${uploadingAsset.slotKey} · Tên gốc: ${uploadingAsset.fileName}`,
      slotKey: uploadingAsset.slotKey,
      replaceExistingFileId: previousDriveFileId,
      replaceExistingParentFolderId: previousDriveFolderId,
      additionalCleanupFileIds: pendingReplace?.extraFileIds
    });

    const driveCachedUrl = rememberLocalBlobUrlForDriveFile(uploaded.driveFileId, entry.blob, {
      forceReplace: true
    });

    const syncedAsset: DriveMediaAsset = {
      ...uploadingAsset,
      driveFileName: uploaded.name || standardizedFileName,
      driveTypeFolderName: hierarchy.typeFolderKey,
      driveRelativePath: `${hierarchy.relativeFolderPath} / ${uploaded.name || standardizedFileName}`,
      driveFileId: uploaded.driveFileId,
      driveFolderId: uploaded.folderId || hierarchy.typeFolderId,
      driveChannelFolderId: uploaded.channelFolderId || hierarchy.channelFolderId,
      driveDayFolderId: uploaded.dayFolderId || hierarchy.dayFolderId,
      driveFolderWebViewLink: `https://drive.google.com/drive/folders/${uploaded.folderId || hierarchy.typeFolderId}`,
      driveWebViewLink: `https://drive.google.com/file/d/${uploaded.driveFileId}/view`,
      driveSyncStatus: 'synced',
      driveError: null,
      sizeBytes: uploaded.sizeBytes,
      updatedAt: new Date().toISOString()
    };

    pendingReplaceDriveBySlot.delete(slotStoreKey);
    entry.asset = syncedAsset;
    upsertItemMediaAsset(syncedAsset, entry.blob);
    setExplicitPreviewUrlForAsset(syncedAsset, driveCachedUrl);
    uploadQueue.delete(assetId);
    notifySubscribers();

    updateItemProgressInSnapshot(
      'completed',
      1,
      `Đã lưu "${syncedAsset.driveFileName}" vào ${hierarchy.structurePath}.`
    );

    await persistAssetMetaToFirestoreSafe(syncedAsset);

    return syncedAsset;
  } catch (err) {
    entry.retries += 1;
    const errMsg = err instanceof Error ? err.message : 'Lỗi tải tệp lên Google Drive.';
    const failedAsset: DriveMediaAsset = {
      ...uploadingAsset,
      driveSyncStatus: 'failed',
      driveError: errMsg,
      updatedAt: new Date().toISOString()
    };
    entry.asset = failedAsset;
    upsertItemMediaAsset(failedAsset, entry.blob);
    notifySubscribers();

    updateItemProgressInSnapshot('failed', 0, `Lỗi tải tệp: ${errMsg}`, errMsg);

    await persistAssetMetaToFirestoreSafe(failedAsset);
    throw err;
  }
}

export interface DriveReconciliationResult {
  checkedCount: number;
  deletedCount: number;
  stillSyncedCount: number;
  restoredCount?: number;
  invalidatedFoldersCount: number;
  skippedReason?: 'no_token' | 'cooldown' | 'nothing_to_check';
}

export const DRIVE_RECONCILE_COOLDOWN_MS = 60_000;

async function downgradeMissingDriveAssets(missingAssets: DriveMediaAsset[]): Promise<number> {
  if (missingAssets.length === 0) return 0;
  ensureMetaLoadedFromStorage();

  const touchedItemKeys = new Set<string>();
  const firestoreUpdates: Promise<void>[] = [];
  let downgradedCount = 0;

  for (const asset of missingAssets) {
    if (asset.driveFolderId) invalidateCachedFolderId(asset.driveFolderId);
    if (asset.driveDayFolderId) invalidateCachedFolderId(asset.driveDayFolderId);
    if (asset.driveChannelFolderId) invalidateCachedFolderId(asset.driveChannelFolderId);
    if (asset.driveFileId) {
      revokeDriveFileBlobCache(asset.driveFileId);
    }

    const slotLookup = {
      channelId: asset.channelId,
      itemId: asset.itemId,
      slotKey: asset.slotKey
    };

    let localBlob = localPreviewBlobs.get(asset.id) || null;
    if (!localBlob) {
      localBlob = await loadBlobForAssetFromDisk(asset);
    }

    if (localBlob) {
      setLocalPreviewBlobForAsset(asset.id, localBlob, slotLookup);
    } else {
      const slotPreviewKey = getSlotPreviewKey(asset.channelId, asset.itemId, asset.slotKey);
      const staleIdUrl = localPreviewUrls.get(asset.id);
      if (staleIdUrl) localPreviewUrls.delete(asset.id);
      const staleSlotUrl = localPreviewUrls.get(slotPreviewKey);
      if (staleSlotUrl) localPreviewUrls.delete(slotPreviewKey);
    }

    const nextAsset: DriveMediaAsset = {
      ...asset,
      driveFileId: null,
      driveFolderId: null,
      driveChannelFolderId: null,
      driveDayFolderId: null,
      driveFolderWebViewLink: null,
      driveWebViewLink: null,
      driveSyncStatus: localBlob ? 'local_only' : 'failed',
      driveError: localBlob
        ? 'Tệp hoặc thư mục trên Google Drive đã bị xóa. Sẵn sàng đồng bộ lại từ bản lưu trình duyệt.'
        : 'Tệp trên Google Drive đã bị xóa và không còn bản lưu cục bộ trên trình duyệt.',
      updatedAt: new Date().toISOString()
    };

    const itemKey = getItemStoreKey(asset.channelId, asset.itemId);
    const existingList = itemAssetsStore.get(itemKey) || [];
    const updatedList = existingList.some((a) => a.id === asset.id)
      ? existingList.map((a) => (a.id === asset.id ? nextAsset : a))
      : [nextAsset, ...existingList];
    itemAssetsStore.set(itemKey, updatedList);
    touchedItemKeys.add(itemKey);
    downgradedCount += 1;

    if (localBlob && !uploadQueue.has(nextAsset.id)) {
      const slotStoreKey = getSlotPreviewKey(asset.channelId, asset.itemId, asset.slotKey);
      const savedCtx = queueContextStore.get(slotStoreKey);
      uploadQueue.set(nextAsset.id, {
        asset: nextAsset,
        blob: localBlob,
        channelName: resolveRegisteredChannelDriveName(asset.channelId, savedCtx?.channelName),
        day: savedCtx?.day || 1,
        topic: savedCtx?.topic || asset.fileName,
        date: savedCtx?.date || formatDriveDateFolderName(asset.createdAt),
        contentStatus: savedCtx?.contentStatus ?? null,
        retries: 0
      });
    }

    firestoreUpdates.push(persistAssetMetaToFirestoreSafe(nextAsset));
  }

  if (downgradedCount > 0) {
    persistMetaToStorage();
    for (const itemKey of touchedItemKeys) {
      const sepIdx = itemKey.indexOf('::');
      if (sepIdx > 0) {
        const cId = itemKey.slice(0, sepIdx);
        const iId = itemKey.slice(sepIdx + 2);
        notifyItemSubscribers(cId, iId);
      }
    }
    notifySubscribers();
    if (!currentUploadProgressSnapshot.isActive) {
      resetDriveUploadProgressForTest();
    }
    await Promise.allSettled(firestoreUpdates);
  }

  return downgradedCount;
}

async function upgradeDiscoveredDriveAssets(
  discoveredList: Array<{
    asset: DriveMediaAsset;
    driveFileId: string;
    name?: string;
    sizeBytes?: number;
    folderId?: string | null;
    driveRelativePath?: string;
    driveTypeFolderName?: DriveFileTypeFolderKey;
  }>
): Promise<number> {
  if (discoveredList.length === 0) return 0;
  ensureMetaLoadedFromStorage();

  const touchedItemKeys = new Set<string>();
  const firestoreUpdates: Promise<void>[] = [];
  let upgradedCount = 0;

  for (const item of discoveredList) {
    const { asset, driveFileId } = item;
    if (!driveFileId) continue;

    const effectiveFolderId = item.folderId || asset.driveFolderId || null;
    const effectiveFileName = item.name || asset.driveFileName || asset.fileName;
    const nextAsset: DriveMediaAsset = {
      ...asset,
      driveFileId,
      driveFileName: effectiveFileName,
      driveTypeFolderName:
        item.driveTypeFolderName ||
        asset.driveTypeFolderName ||
        resolveDriveFileTypeFolder(asset.kind, asset.slotKey).key,
      driveRelativePath: item.driveRelativePath || asset.driveRelativePath,
      driveFolderId: effectiveFolderId,
      driveFolderWebViewLink: effectiveFolderId
        ? `https://drive.google.com/drive/folders/${effectiveFolderId}`
        : asset.driveFolderWebViewLink || null,
      driveWebViewLink: `https://drive.google.com/file/d/${driveFileId}/view`,
      driveSyncStatus: 'synced',
      driveError: null,
      sizeBytes: item.sizeBytes || asset.sizeBytes,
      updatedAt: new Date().toISOString()
    };

    const itemKey = getItemStoreKey(asset.channelId, asset.itemId);
    const existingList = itemAssetsStore.get(itemKey) || [];
    const updatedList = existingList.some((a) => a.id === asset.id)
      ? existingList.map((a) => (a.id === asset.id ? nextAsset : a))
      : [nextAsset, ...existingList];
    itemAssetsStore.set(itemKey, updatedList);
    touchedItemKeys.add(itemKey);
    uploadQueue.delete(asset.id);
    upgradedCount += 1;

    firestoreUpdates.push(persistAssetMetaToFirestoreSafe(nextAsset));
  }

  if (upgradedCount > 0) {
    persistMetaToStorage();
    for (const itemKey of touchedItemKeys) {
      const sepIdx = itemKey.indexOf('::');
      if (sepIdx > 0) {
        const cId = itemKey.slice(0, sepIdx);
        const iId = itemKey.slice(sepIdx + 2);
        notifyItemSubscribers(cId, iId);
      }
    }
    notifySubscribers();
    if (!currentUploadProgressSnapshot.isActive) {
      resetDriveUploadProgressForTest();
    }
    await Promise.allSettled(firestoreUpdates);
  }

  return upgradedCount;
}

/**
 * Đối soát hai chiều danh sách tệp trong ứng dụng với Google Drive thực tế:
 * 1. Nếu tệp đang báo `synced` nhưng đã bị xóa (hoặc thư mục cha bị xóa) trên Google Drive -> hạ về `local_only` để tải lại.
 * 2. Nếu tệp đang báo `local_only` / `queued` / `failed` nhưng thực tế đã có sẵn bản sống (`trashed = false`) trên Google Drive -> tự động khôi phục về `synced` (Đã đồng bộ).
 */
export async function reconcileChannelDriveAssets(params: {
  channelId: string;
  itemId?: string | null;
  force?: boolean;
  promptConsent?: boolean;
  contextHint?: {
    channelName?: string;
    day?: number;
    topic?: string;
    date?: Date | string | number | null;
    contentStatus?: string | null;
  };
}): Promise<DriveReconciliationResult> {
  ensureMetaLoadedFromStorage();
  const scopeKey = `${params.channelId || '*'}::${params.itemId || '*'}`;

  const existingTask = inFlightReconciliations.get(scopeKey);
  if (existingTask) {
    return existingTask;
  }

  const lastAt = lastReconciliationAtMs.get(scopeKey) || 0;
  if (!params.force && Date.now() - lastAt < DRIVE_RECONCILE_COOLDOWN_MS) {
    return {
      checkedCount: 0,
      deletedCount: 0,
      stillSyncedCount: 0,
      restoredCount: 0,
      invalidatedFoldersCount: 0,
      skippedReason: 'cooldown'
    };
  }

  if (!hasValidDriveToken()) {
    if (params.promptConsent) {
      await requestGoogleDriveAccessToken({ promptConsent: false });
    } else {
      return {
        checkedCount: 0,
        deletedCount: 0,
        stillSyncedCount: 0,
        restoredCount: 0,
        invalidatedFoldersCount: 0,
        skippedReason: 'no_token'
      };
    }
  }

  const task = (async (): Promise<DriveReconciliationResult> => {
    lastReconciliationAtMs.set(scopeKey, Date.now());
    const channelAssets = params.channelId
      ? params.itemId
        ? getItemMediaAssets(params.channelId, params.itemId)
        : getAllChannelMediaAssets(params.channelId)
      : Array.from(itemAssetsStore.values()).flat();

    const syncedAssets = channelAssets.filter(
      (a) => a.driveSyncStatus === 'synced' && Boolean(a.driveFileId)
    );
    const unsyncedAssets = channelAssets.filter(
      (a) => a.driveSyncStatus !== 'synced' || !a.driveFileId
    );

    const checkedFolderStates = new Map<string, DriveRemoteFolderState>();
    let invalidatedFoldersCount = 0;

    // Kiểm tra thêm thư mục gốc `Channel Studio Assets` nếu đã có trong cache
    const cachedRootId = getCachedDriveFolderId(ROOT_STUDIO_FOLDER_NAME, null);
    let activeRootIdForFallback: string | null = cachedRootId;
    if (cachedRootId && (params.force || syncedAssets.length > 0)) {
      const rootState = await verifyDriveFolderStillAliveRemote(cachedRootId, {
        retryOn401: Boolean(params.promptConsent),
        promptConsent: Boolean(params.promptConsent)
      });
      checkedFolderStates.set(cachedRootId, rootState);
      if (rootState === 'deleted') {
        invalidatedFoldersCount += 1;
        clearVerifiedSessionFolderIds();
        activeRootIdForFallback = null;
      }
    }

    if (syncedAssets.length === 0 && unsyncedAssets.length === 0) {
      return {
        checkedCount: 0,
        deletedCount: 0,
        stillSyncedCount: 0,
        restoredCount: 0,
        invalidatedFoldersCount,
        skippedReason: invalidatedFoldersCount > 0 ? undefined : 'nothing_to_check'
      };
    }

    const deletedAssets: DriveMediaAsset[] = [];
    let stillSyncedCount = 0;

    const BATCH_SIZE = 4;
    for (let i = 0; i < syncedAssets.length; i += BATCH_SIZE) {
      const chunk = syncedAssets.slice(i, i + BATCH_SIZE);
      const results = await Promise.all(
        chunk.map(async (asset) => {
          const folderIdsToVerify = [
            asset.driveFolderId,
            asset.driveDayFolderId,
            asset.driveChannelFolderId,
            activeRootIdForFallback
          ];
          const verification = await verifyDriveFileExistsOnDrive(asset.driveFileId!, {
            folderIdsToVerify,
            retryOn401: Boolean(params.promptConsent),
            promptConsent: Boolean(params.promptConsent),
            checkedFolderStates
          });
          return { asset, verification };
        })
      );

      for (const { asset, verification } of results) {
        if (!verification.exists) {
          deletedAssets.push(asset);
          if (verification.trashedFolderIds?.length) {
            invalidatedFoldersCount += verification.trashedFolderIds.length;
          }
        } else {
          stillSyncedCount += 1;
        }
      }
    }

    const deletedCount =
      deletedAssets.length > 0 ? await downgradeMissingDriveAssets(deletedAssets) : 0;

    // Bước 2: Đối soát chiều ngược lại cho các tệp đang ở trạng thái `local_only` / `queued` / `failed`
    // xem tệp thực tế đã tồn tại sẵn trên Google Drive hay chưa.
    const discoveredToUpgrade: Array<{
      asset: DriveMediaAsset;
      driveFileId: string;
      name?: string;
      sizeBytes?: number;
      folderId?: string | null;
      driveRelativePath?: string;
      driveTypeFolderName?: DriveFileTypeFolderKey;
    }> = [];

    for (let i = 0; i < unsyncedAssets.length; i += BATCH_SIZE) {
      const chunk = unsyncedAssets.slice(i, i + BATCH_SIZE);
      const discoveryResults = await Promise.all(
        chunk.map(async (asset) => {
          if (asset.driveFileId && !asset.driveFileId.startsWith('sim_drive_')) {
            const verifyExistingId = await verifyDriveFileExistsOnDrive(asset.driveFileId, {
              folderIdsToVerify: [
                asset.driveFolderId,
                asset.driveDayFolderId,
                asset.driveChannelFolderId
              ],
              retryOn401: Boolean(params.promptConsent),
              promptConsent: Boolean(params.promptConsent),
              checkedFolderStates
            });
            if (verifyExistingId.exists && !verifyExistingId.uncertain) {
              return {
                asset,
                driveFileId: asset.driveFileId,
                name: verifyExistingId.fileMeta?.name || asset.driveFileName || asset.fileName,
                sizeBytes: verifyExistingId.fileMeta?.sizeBytes || asset.sizeBytes,
                folderId: verifyExistingId.fileMeta?.parentFolderId || asset.driveFolderId || null
              };
            }
          }

          const resolvedCtx = resolveAssetCalendarContext(asset, params.contextHint);
          const computedPreview = buildDriveAssetHierarchyPreview({
            channelId: asset.channelId,
            channelName: resolvedCtx.channelName,
            date: resolvedCtx.date,
            day: resolvedCtx.day,
            topic: resolvedCtx.topic,
            kind: asset.kind,
            slotKey: asset.slotKey,
            originalFileName: asset.fileName,
            contentStatus: resolvedCtx.contentStatus
          });

          const candidateFileNames = [
            asset.driveFileName,
            computedPreview?.driveFileName,
            asset.fileName
          ];

          const discovered = await discoverExistingRemoteDriveFileForAsset({
            candidateFileNames,
            slotKey: asset.slotKey,
            originalFileName: asset.fileName,
            structureHint: computedPreview?.structurePath || null,
            preferredFolderId: asset.driveFolderId || null,
            retryOn401: Boolean(params.promptConsent),
            promptConsent: Boolean(params.promptConsent),
            checkedFolderStates
          });

          if (!discovered) return null;

          return {
            asset,
            driveFileId: discovered.driveFileId,
            name: discovered.name,
            sizeBytes: discovered.sizeBytes,
            folderId: discovered.folderId,
            driveRelativePath:
              computedPreview && discovered.name
                ? `${computedPreview.relativeFolderPath} / ${discovered.name}`
                : asset.driveRelativePath,
            driveTypeFolderName:
              computedPreview?.typeFolderKey || asset.driveTypeFolderName
          };
        })
      );

      for (const found of discoveryResults) {
        if (found) {
          discoveredToUpgrade.push(found);
        }
      }
    }

    const restoredCount =
      discoveredToUpgrade.length > 0
        ? await upgradeDiscoveredDriveAssets(discoveredToUpgrade)
        : 0;

    return {
      checkedCount: syncedAssets.length + unsyncedAssets.length,
      deletedCount,
      stillSyncedCount: stillSyncedCount + restoredCount,
      restoredCount,
      invalidatedFoldersCount
    };
  })().finally(() => {
    if (inFlightReconciliations.get(scopeKey) === task) {
      inFlightReconciliations.delete(scopeKey);
    }
  });

  inFlightReconciliations.set(scopeKey, task);
  return task;
}

/**
 * Đồng bộ toàn bộ tài sản Media của một mục lịch `(channelId, itemId)` lên cây thư mục chuẩn `Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp`:
 * - Trước khi đồng bộ, đối soát hai chiều với Google Drive (phát hiện tệp vừa xóa trên Drive VÀ nhận diện tệp đã có sẵn trên Drive).
 * - Tự động pre-warm kiểm tra/tạo trước thư mục `Tên_Dự_Án_Kênh -> YYYY-MM-DD -> Các loại tệp` (`01_Hinh_Anh`, `02_Video_Canh_Quay`, `03_Am_Thanh`, `04_Phu_De_Va_Ban_Dung`).
 * - Tự động khôi phục các tệp đang ở trạng thái `local_only`, `queued`, hoặc `failed` từ IndexedDB/RAM và tải lên.
 */
export async function syncChannelItemAssetsToDrive(params: {
  channelId: string;
  itemId: string;
  channelName: string;
  date?: Date | string | number | null;
  day: number;
  topic: string;
  contentStatus?: string | null;
}): Promise<{
  syncedCount: number;
  failedCount: number;
  alreadySyncedCount: number;
  channelFolderId: string | null;
  dayFolderId: string | null;
  lastError: string | null;
}> {
  if (params.channelId && params.channelName) {
    registerChannelDriveName(params.channelId, params.channelName);
  }
  await hydrateItemMediaAssetsFromStorage(params.channelId, params.itemId);

  const preCheckAssets = getItemMediaAssets(params.channelId, params.itemId);
  const resolvedDate = formatDriveDateFolderName(params.date || preCheckAssets[0]?.createdAt);

  // Lưu ngữ cảnh ngày/chủ đề vào queueContextStore cho toàn bộ tài sản của mục lịch này
  // để bước đối soát hai chiều tính được chính xác tên tệp chuẩn trên Google Drive.
  for (const a of preCheckAssets) {
    const slotStoreKey = getSlotPreviewKey(a.channelId, a.itemId, a.slotKey);
    queueContextStore.set(slotStoreKey, {
      channelName: params.channelName,
      day: params.day,
      topic: params.topic,
      date: resolvedDate,
      contentStatus: params.contentStatus ?? null
    });
  }

  const shouldPreReconcile =
    hasValidDriveToken() &&
    (preCheckAssets.some(
      (a) =>
        a.driveSyncStatus === 'synced' ||
        a.driveSyncStatus === 'failed' ||
        Boolean(a.driveFileId) ||
        Boolean(a.driveError)
    ) ||
      Boolean(getCachedDriveFolderId(ROOT_STUDIO_FOLDER_NAME, null)));

  if (shouldPreReconcile) {
    await reconcileChannelDriveAssets({
      channelId: params.channelId,
      itemId: params.itemId,
      force: true,
      contextHint: {
        channelName: params.channelName,
        day: params.day,
        topic: params.topic,
        date: resolvedDate,
        contentStatus: params.contentStatus ?? null
      }
    });
  }

  const allAssets = getItemMediaAssets(params.channelId, params.itemId);
  const unsyncedAssets = allAssets.filter((a) => a.driveSyncStatus !== 'synced');
  const alreadySyncedCount = allAssets.length - unsyncedAssets.length;

  let channelFolderId: string | null =
    allAssets.find((a) => a.driveChannelFolderId)?.driveChannelFolderId || null;
  let dayFolderId: string | null =
    allAssets.find((a) => a.driveDayFolderId)?.driveDayFolderId || null;

  if (unsyncedAssets.length === 0) {
    return {
      syncedCount: 0,
      failedCount: 0,
      alreadySyncedCount,
      channelFolderId,
      dayFolderId,
      lastError: null
    };
  }

  const batchStartedAtMs = Date.now();
  const totalBatchBytes = unsyncedAssets.reduce(
    (acc, a) => acc + Math.max(1024, Number(a.sizeBytes) || 1024),
    0
  );
  const initialMetrics = computeDriveUploadProgressMetrics({
    totalFiles: unsyncedAssets.length,
    completedFiles: 0,
    totalBytes: totalBatchBytes,
    uploadedBytes: 0,
    elapsedMs: 100,
    currentFileFraction: 0.08,
    phase: 'preparing'
  });

  emitUploadProgressSnapshot({
    phase: 'preparing',
    isActive: true,
    channelId: params.channelId,
    itemId: params.itemId,
    operationLabelVi: `Đang khởi tạo thư mục & tải 0/${unsyncedAssets.length} tệp lên Google Drive...`,
    totalFiles: unsyncedAssets.length,
    completedFiles: 0,
    failedFiles: 0,
    activeFileIndex: 1,
    activeFileName: unsyncedAssets[0]?.driveFileName || unsyncedAssets[0]?.fileName || null,
    activeSlotKey: unsyncedAssets[0]?.slotKey || null,
    activeFolderPath: `${params.channelName} / ${resolvedDate}`,
    totalBytes: totalBatchBytes,
    uploadedBytes: 0,
    overallPercent: initialMetrics.overallPercent,
    speedBytesPerSec: initialMetrics.speedBytesPerSec,
    formattedSpeedVi: initialMetrics.formattedSpeedVi,
    elapsedSeconds: 0.1,
    etaSeconds: initialMetrics.etaSeconds,
    formattedEtaVi: initialMetrics.formattedEtaVi,
    statusMessageVi: `Đang chuẩn bị cấu trúc thư mục ngày ${resolvedDate} cho ${unsyncedAssets.length} tệp...`,
    itemsBySlot: {},
    startedAtMs: batchStartedAtMs,
    updatedAtMs: batchStartedAtMs
  });

  let syncedCount = 0;
  let failedCount = 0;
  let lastError: string | null = null;

  try {
    try {
      const prewarmed = await prewarmChannelDayDriveFolders({
        channelId: params.channelId,
        channelName: params.channelName,
        date: resolvedDate,
        day: params.day,
        topic: params.topic,
        assetDescriptors: unsyncedAssets.map((a) => ({
          kind: a.kind,
          slotKey: a.slotKey,
          driveTypeFolderName: a.driveTypeFolderName
        })),
        contentStatus: params.contentStatus
      });
      channelFolderId = prewarmed.channelFolderId;
      dayFolderId = prewarmed.dayFolderId;
    } catch (err) {
      lastError =
        err instanceof Error ? err.message : 'Không thể khởi tạo thư mục trên Google Drive.';
    }

    for (const asset of unsyncedAssets) {
      try {
        const synced = await flushSingleDriveUpload(asset.id, {
          channelName: params.channelName,
          date: resolvedDate,
          day: params.day,
          topic: params.topic,
          contentStatus: params.contentStatus
        });
        if (synced.driveChannelFolderId) channelFolderId = synced.driveChannelFolderId;
        if (synced.driveDayFolderId) dayFolderId = synced.driveDayFolderId;
        syncedCount += 1;
      } catch (err) {
        failedCount += 1;
        lastError = err instanceof Error ? err.message : 'Lỗi tải tệp lên Google Drive.';
        // Đảm bảo tệp bị lỗi trước khi vào vòng try của flushSingleDriveUpload (ví dụ thiếu blob) vẫn được cập nhật trạng thái rõ ràng & không treo snapshot
        if (asset.driveSyncStatus !== 'failed') {
          const markedFailed: DriveMediaAsset = {
            ...asset,
            driveSyncStatus: 'failed',
            driveError: lastError,
            updatedAt: new Date().toISOString()
          };
          upsertItemMediaAsset(markedFailed);
        }
      }
    }
  } finally {
    const totalCount = unsyncedAssets.length;
    const elapsedMs = Math.max(150, Date.now() - batchStartedAtMs);
    const prevSnap = currentUploadProgressSnapshot;
    const finalPhase: DriveUploadProgressPhase =
      failedCount > 0 && syncedCount === 0
        ? 'failed'
        : syncedCount + failedCount > 0
          ? 'completed'
          : 'idle';
    const sumUploaded = Object.values(prevSnap.itemsBySlot).reduce(
      (acc, it) => acc + (Number(it.uploadedBytes) || 0),
      0
    );
    const finalUploadedBytes =
      failedCount === 0 ? totalBatchBytes : Math.min(totalBatchBytes, sumUploaded);
    const finalMetrics = computeDriveUploadProgressMetrics({
      totalFiles: totalCount,
      completedFiles: syncedCount,
      failedFiles: failedCount,
      totalBytes: totalBatchBytes,
      uploadedBytes: finalUploadedBytes,
      elapsedMs,
      currentFileFraction: 0,
      phase: finalPhase
    });

    emitUploadProgressSnapshot({
      phase: finalPhase,
      isActive: false,
      channelId: params.channelId,
      itemId: params.itemId,
      operationLabelVi:
        failedCount > 0
          ? `Đồng bộ xong ${syncedCount}/${totalCount} tệp · Lỗi ${failedCount} tệp`
          : `Đã đồng bộ hoàn tất ${syncedCount}/${totalCount} tệp (100%) lên Google Drive`,
      totalFiles: totalCount,
      completedFiles: syncedCount,
      failedFiles: failedCount,
      activeFileIndex: totalCount,
      activeFileName:
        prevSnap.activeFileName ||
        unsyncedAssets[unsyncedAssets.length - 1]?.driveFileName ||
        unsyncedAssets[unsyncedAssets.length - 1]?.fileName ||
        null,
      activeSlotKey:
        prevSnap.activeSlotKey ||
        unsyncedAssets[unsyncedAssets.length - 1]?.slotKey ||
        null,
      activeFolderPath: `${params.channelName} / ${resolvedDate}`,
      totalBytes: totalBatchBytes,
      uploadedBytes: finalUploadedBytes,
      overallPercent:
        failedCount === 0
          ? 100
          : Math.min(99, Math.round((syncedCount / Math.max(1, totalCount)) * 100)),
      speedBytesPerSec: finalMetrics.speedBytesPerSec,
      formattedSpeedVi: finalMetrics.formattedSpeedVi,
      elapsedSeconds: Number((elapsedMs / 1000).toFixed(1)),
      etaSeconds: 0,
      formattedEtaVi:
        failedCount > 0
          ? `Hoàn tất ${syncedCount} tệp · ${failedCount} tệp lỗi`
          : 'Đã hoàn tất 100%',
      statusMessageVi:
        failedCount > 0
          ? lastError || `Có ${failedCount} tệp chưa thể tải lên Google Drive.`
          : `Toàn bộ ${syncedCount} tệp đã được lưu đúng vào thư mục ${resolvedDate} trên Google Drive.`,
      itemsBySlot: prevSnap.itemsBySlot,
      startedAtMs: batchStartedAtMs,
      updatedAtMs: Date.now()
    });
  }

  return {
    syncedCount,
    failedCount,
    alreadySyncedCount,
    channelFolderId,
    dayFolderId,
    lastError
  };
}

export async function flushAllPendingDriveUploads(
  channelIdFilter?: string,
  options?: { skipReconcile?: boolean }
): Promise<{
  syncedCount: number;
  failedCount: number;
  missingBlobCount: number;
  lastError: string | null;
}> {
  if (isProcessingQueue) {
    return { syncedCount: 0, failedCount: 0, missingBlobCount: 0, lastError: null };
  }
  isProcessingQueue = true;
  let syncedCount = 0;
  let failedCount = 0;
  let missingBlobCount = 0;
  let lastError: string | null = null;
  const startedAtMs = Date.now();
  let entries: QueuedDriveUploadItem[] = [];

  try {
    ensureMetaLoadedFromStorage();
    if (hasValidDriveToken() && !options?.skipReconcile) {
      const channelsWithAssets = new Set<string>();
      for (const [key, list] of itemAssetsStore.entries()) {
        if (channelIdFilter && !key.startsWith(`${channelIdFilter}::`)) continue;
        if (list.length > 0) {
          const cid = key.split('::')[0];
          if (cid) channelsWithAssets.add(cid);
        }
      }
      for (const cid of channelsWithAssets) {
        await reconcileChannelDriveAssets({ channelId: cid, force: true }).catch(
          () => undefined
        );
      }
    }

    // Khôi phục toàn bộ tài sản chưa đồng bộ (local_only / queued / failed) vào hàng đợi nếu chưa có trong uploadQueue
    for (const [key, list] of itemAssetsStore.entries()) {
      if (channelIdFilter && !key.startsWith(`${channelIdFilter}::`)) {
        continue;
      }
      for (const asset of list) {
        if (asset.driveSyncStatus !== 'synced' && !uploadQueue.has(asset.id)) {
          const recovered = await resolveOrRecoverQueueEntry(asset.id);
          if (!recovered) {
            missingBlobCount += 1;
            const missingMsg =
              'Không còn dữ liệu tệp cục bộ (IndexedDB) để tải lên. Mở "Chẩn đoán & Đối soát" để đối soát hoặc tạo/tải lại tệp.';
            if (!lastError) {
              lastError = missingMsg;
            }
            upsertItemMediaAsset({
              ...asset,
              driveError: missingMsg,
              updatedAt: new Date().toISOString()
            });
          }
        }
      }
    }

    entries = Array.from(uploadQueue.values()).filter(
      (e) => !channelIdFilter || e.asset.channelId === channelIdFilter
    );

    if (entries.length > 0) {
      const totalBytes = entries.reduce(
        (acc, e) => acc + Math.max(1024, e.blob.size || e.asset.sizeBytes || 1024),
        0
      );
      const startMetrics = computeDriveUploadProgressMetrics({
        totalFiles: entries.length,
        completedFiles: 0,
        totalBytes,
        uploadedBytes: 0,
        elapsedMs: 100,
        currentFileFraction: 0.1,
        phase: 'preparing'
      });
      emitUploadProgressSnapshot({
        phase: 'preparing',
        isActive: true,
        channelId: entries[0]?.asset.channelId || channelIdFilter || null,
        itemId: entries[0]?.asset.itemId || null,
        operationLabelVi: `Đang đồng bộ ${entries.length} tệp chờ lên Google Drive...`,
        totalFiles: entries.length,
        completedFiles: 0,
        failedFiles: 0,
        activeFileIndex: 1,
        activeFileName:
          entries[0]?.asset.driveFileName || entries[0]?.asset.fileName || null,
        activeSlotKey: entries[0]?.asset.slotKey || null,
        activeFolderPath: entries[0]?.channelName || null,
        totalBytes,
        uploadedBytes: 0,
        overallPercent: startMetrics.overallPercent,
        speedBytesPerSec: startMetrics.speedBytesPerSec,
        formattedSpeedVi: startMetrics.formattedSpeedVi,
        elapsedSeconds: 0.1,
        etaSeconds: startMetrics.etaSeconds,
        formattedEtaVi: startMetrics.formattedEtaVi,
        statusMessageVi: `Đang kiểm tra thư mục và tải lần lượt ${entries.length} tệp lên Google Drive...`,
        itemsBySlot: {},
        startedAtMs,
        updatedAtMs: startedAtMs
      });

      // Pre-warm các cặp (channelId, channelName, date, day, topic) để không tạo trùng thư mục
      const uniqueContexts = new Map<
        string,
        {
          channelId: string;
          channelName: string;
          date?: string;
          day: number;
          topic: string;
          contentStatus?: string | null;
          assetDescriptors: Array<{
            kind: DriveMediaAsset['kind'];
            slotKey?: string;
            driveTypeFolderName?: DriveFileTypeFolderKey;
          }>;
        }
      >();
      for (const e of entries) {
        const k = `${e.asset.channelId}::${e.channelName}::${e.date || ''}::${e.day}::${e.topic}`;
        const existingCtx = uniqueContexts.get(k);
        if (!existingCtx) {
          uniqueContexts.set(k, {
            channelId: e.asset.channelId,
            channelName: e.channelName,
            date: e.date,
            day: e.day,
            topic: e.topic,
            contentStatus: e.contentStatus,
            assetDescriptors: [
              {
                kind: e.asset.kind,
                slotKey: e.asset.slotKey,
                driveTypeFolderName: e.asset.driveTypeFolderName
              }
            ]
          });
        } else {
          existingCtx.assetDescriptors.push({
            kind: e.asset.kind,
            slotKey: e.asset.slotKey,
            driveTypeFolderName: e.asset.driveTypeFolderName
          });
        }
      }
      for (const ctx of uniqueContexts.values()) {
        try {
          await prewarmChannelDayDriveFolders(ctx);
        } catch {
          // ignore prewarm error, individual upload will report if needed
        }
      }

      for (const entry of entries) {
        try {
          await flushSingleDriveUpload(entry.asset.id);
          syncedCount += 1;
        } catch (err) {
          failedCount += 1;
          lastError =
            err instanceof Error
              ? err.message
              : 'Tải tệp lên Google Drive gặp lỗi không xác định.';
        }
      }
    }
  } finally {
    isProcessingQueue = false;
    if (entries.length > 0) {
      const totalCount = entries.length;
      const totalBytes = entries.reduce(
        (acc, e) => acc + Math.max(1024, e.blob.size || e.asset.sizeBytes || 1024),
        0
      );
      const elapsedMs = Math.max(150, Date.now() - startedAtMs);
      const prevSnap = currentUploadProgressSnapshot;
      const finalPhase: DriveUploadProgressPhase =
        failedCount > 0 && syncedCount === 0 ? 'failed' : 'completed';
      emitUploadProgressSnapshot({
        ...prevSnap,
        phase: finalPhase,
        isActive: false,
        operationLabelVi:
          failedCount > 0
            ? `Đồng bộ xong ${syncedCount}/${totalCount} tệp · Lỗi ${failedCount} tệp`
            : `Đã đồng bộ hoàn tất ${syncedCount}/${totalCount} tệp (100%) lên Google Drive`,
        completedFiles: syncedCount,
        failedFiles: failedCount,
        overallPercent:
          failedCount === 0
            ? 100
            : Math.min(99, Math.round((syncedCount / Math.max(1, totalCount)) * 100)),
        elapsedSeconds: Number((elapsedMs / 1000).toFixed(1)),
        etaSeconds: 0,
        formattedEtaVi:
          failedCount > 0
            ? `Hoàn tất ${syncedCount} tệp · ${failedCount} tệp lỗi`
            : 'Đã hoàn tất 100%',
        totalBytes,
        uploadedBytes: failedCount === 0 ? totalBytes : prevSnap.uploadedBytes,
        updatedAtMs: Date.now()
      });
    }
  }

  return { syncedCount, failedCount, missingBlobCount, lastError };
}

/**
 * Kiểm toán toàn diện 3 tầng (Google Drive thực tế ↔ Firestore `assets` ↔ IndexedDB/RAM)
 * cho toàn bộ tài sản của một kênh (hoặc 1 mục lịch cụ thể), đồng thời kiểm tra trùng lặp thư mục Ngày & 4 thư mục con.
 */
export async function auditChannelDriveSyncHealth(params: {
  channelId: string;
  channelName: string;
  itemId?: string | null;
  promptConsent?: boolean;
  calendarItems?: Array<{
    id: string;
    day: number;
    topic: string;
    status?: string | null;
    publishedAt?: string | null;
    createdAt?: string | null;
  }>;
}): Promise<ChannelDriveSyncAuditReport> {
  ensureMetaLoadedFromStorage();
  if (params.calendarItems && params.calendarItems.length > 0) {
    registerChannelCalendarItemsContext(
      params.channelId,
      params.channelName,
      params.calendarItems
    );
  }

  let driveTokenValid = hasValidDriveToken();
  if (!driveTokenValid && params.promptConsent) {
    try {
      await requestGoogleDriveAccessToken({ promptConsent: false });
      driveTokenValid = hasValidDriveToken();
    } catch {
      driveTokenValid = false;
    }
  }

  const assets = params.itemId
    ? getItemMediaAssets(params.channelId, params.itemId)
    : getAllChannelMediaAssets(params.channelId);

  // 1. Tải snapshot metadata từ Firestore theo từng outputId (nếu người dùng đã đăng nhập Firebase)
  const firestoreByAssetId = new Map<string, DriveMediaAsset>();
  const firestoreBySlotKey = new Map<string, DriveMediaAsset>();
  let firestoreChecked = false;
  const currentUid = auth.currentUser?.uid;
  if (currentUid && currentUid !== 'local' && assets.length > 0) {
    const uniqueOutputIds = Array.from(
      new Set(assets.map((a) => a.outputId).filter((id) => Boolean(id)))
    );
    const loadedGroups = await Promise.all(
      uniqueOutputIds.map((outputId) =>
        loadOutputDriveMediaAssets({
          uid: currentUid,
          channelId: params.channelId,
          outputId
        }).catch(() => [] as DriveMediaAsset[])
      )
    );
    firestoreChecked = true;
    for (const group of loadedGroups) {
      for (const docAsset of group) {
        firestoreByAssetId.set(docAsset.id, docAsset);
        firestoreBySlotKey.set(
          getSlotPreviewKey(docAsset.channelId, docAsset.itemId, docAsset.slotKey),
          docAsset
        );
      }
    }
  }

  // 2. Kiểm tra trùng lặp thư mục Ngày & 4 thư mục con trên Google Drive
  const dupInspection = driveTokenValid
    ? await inspectChannelDriveDuplicateFolders({
        channelId: params.channelId,
        channelName: params.channelName
      }).catch(() => ({
        checked: false,
        channelFolderId: null,
        duplicateGroups: [] as DriveDuplicateFolderGroup[]
      }))
    : {
        checked: false,
        channelFolderId: null,
        duplicateGroups: [] as DriveDuplicateFolderGroup[]
      };

  const checkedFolderStates = new Map<string, DriveRemoteFolderState>();
  const rows: DriveAssetAuditRow[] = [];
  const BATCH_SIZE = 4;

  for (let i = 0; i < assets.length; i += BATCH_SIZE) {
    const chunk = assets.slice(i, i + BATCH_SIZE);
    const chunkRows = await Promise.all(
      chunk.map(async (asset) => {
        const ctx = resolveAssetCalendarContext(asset, {
          channelName: params.channelName
        });
        const preview = buildDriveAssetHierarchyPreview({
          channelId: asset.channelId,
          channelName: ctx.channelName,
          date: ctx.date,
          day: ctx.day,
          topic: ctx.topic,
          kind: asset.kind,
          slotKey: asset.slotKey,
          originalFileName: asset.fileName,
          contentStatus: ctx.contentStatus
        });

        let hasLocalBlob = localPreviewBlobs.has(asset.id);
        if (!hasLocalBlob) {
          const diskBlob = await loadBlobForAssetFromDisk(asset);
          if (diskBlob) {
            hasLocalBlob = true;
            setLocalPreviewBlobForAsset(asset.id, diskBlob, {
              channelId: asset.channelId,
              itemId: asset.itemId,
              slotKey: asset.slotKey
            });
          }
        }

        let driveState: DriveAssetAuditRow['driveState'] = driveTokenValid
          ? 'not_uploaded'
          : 'unverified';
        let effectiveDriveFileId: string | null = asset.driveFileId || null;
        let effectiveDriveFolderId: string | null = asset.driveFolderId || null;
        let driveRemoteName: string | null = asset.driveFileName || null;
        let driveRemoteSizeBytes: number | undefined = asset.sizeBytes;
        let actualTypeFolderKey: DriveFileTypeFolderKey | null =
          asset.driveTypeFolderName || null;

        if (driveTokenValid) {
          if (asset.driveFileId && !asset.driveFileId.startsWith('sim_drive_')) {
            const ver = await verifyDriveFileExistsOnDrive(asset.driveFileId, {
              folderIdsToVerify: [
                asset.driveFolderId,
                asset.driveDayFolderId,
                asset.driveChannelFolderId
              ],
              retryOn401: Boolean(params.promptConsent),
              promptConsent: Boolean(params.promptConsent),
              checkedFolderStates
            });
            if (ver.exists && !ver.uncertain) {
              driveState =
                asset.driveSyncStatus === 'synced' ? 'alive' : 'discovered_unlinked';
              effectiveDriveFileId = ver.fileMeta?.id || asset.driveFileId;
              effectiveDriveFolderId =
                ver.fileMeta?.parentFolderId || asset.driveFolderId || null;
              driveRemoteName = ver.fileMeta?.name || asset.driveFileName || asset.fileName;
              driveRemoteSizeBytes = ver.fileMeta?.sizeBytes || asset.sizeBytes;
            } else if (!ver.exists) {
              driveState = 'deleted';
              effectiveDriveFileId = null;
              effectiveDriveFolderId = null;
            } else {
              driveState = 'unverified';
            }
          } else {
            const discovered = await discoverExistingRemoteDriveFileForAsset({
              candidateFileNames: [asset.driveFileName, preview.driveFileName, asset.fileName],
              slotKey: asset.slotKey,
              originalFileName: asset.fileName,
              structureHint: preview.structurePath,
              preferredFolderId: asset.driveFolderId || null,
              retryOn401: Boolean(params.promptConsent),
              promptConsent: Boolean(params.promptConsent),
              checkedFolderStates
            });
            if (discovered) {
              driveState = 'discovered_unlinked';
              effectiveDriveFileId = discovered.driveFileId;
              effectiveDriveFolderId = discovered.folderId;
              driveRemoteName = discovered.name;
              driveRemoteSizeBytes = discovered.sizeBytes || asset.sizeBytes;
            } else {
              driveState =
                asset.driveSyncStatus === 'synced' ? 'deleted' : 'not_uploaded';
            }
          }

          // Kiểm tra tên thư mục cha thực tế trên Drive (nếu khác kỳ vọng thì báo `wrong_folder`)
          if (driveState === 'alive' || driveState === 'discovered_unlinked') {
            const remoteFolderTypeKey = effectiveDriveFolderId
              ? await resolveRemoteDriveFolderTypeKey(effectiveDriveFolderId, {
                  retryOn401: Boolean(params.promptConsent),
                  promptConsent: Boolean(params.promptConsent)
                })
              : null;
            if (remoteFolderTypeKey) {
              actualTypeFolderKey = remoteFolderTypeKey;
            } else if (!actualTypeFolderKey) {
              actualTypeFolderKey = preview.typeFolderKey;
            }
          }
        }

        // So sánh với Firestore
        let firestoreState: DriveAssetAuditRow['firestoreState'] = 'not_checked';
        if (firestoreChecked) {
          const fsDoc =
            firestoreByAssetId.get(asset.id) ||
            firestoreBySlotKey.get(
              getSlotPreviewKey(asset.channelId, asset.itemId, asset.slotKey)
            );
          if (!fsDoc) {
            firestoreState = 'missing';
          } else {
            const expectedSynced =
              driveState === 'alive' || driveState === 'discovered_unlinked';
            const sameStatus = expectedSynced
              ? fsDoc.driveSyncStatus === 'synced' &&
                Boolean(fsDoc.driveFileId) &&
                (!effectiveDriveFileId || fsDoc.driveFileId === effectiveDriveFileId)
              : fsDoc.driveSyncStatus === asset.driveSyncStatus;
            const sameTypeFolder =
              !fsDoc.driveTypeFolderName ||
              fsDoc.driveTypeFolderName === preview.typeFolderKey;
            firestoreState = sameStatus && sameTypeFolder ? 'synced_match' : 'drift';
          }
        }

        return classifyDriveAssetAuditRow({
          asset,
          expectedFolderPath: preview.structurePath,
          expectedDriveFileName: preview.driveFileName,
          driveTokenValid,
          driveState,
          driveFileId: effectiveDriveFileId,
          driveFolderId: effectiveDriveFolderId,
          driveRemoteName,
          driveRemoteSizeBytes,
          actualTypeFolderKey,
          firestoreState,
          hasLocalBlob
        });
      })
    );
    rows.push(...chunkRows);
  }

  return {
    channelId: params.channelId,
    channelName: params.channelName,
    auditedAtIso: new Date().toISOString(),
    driveTokenValid,
    firestoreChecked,
    rows,
    duplicateGroups: dupInspection.duplicateGroups,
    summary: summarizeDriveSyncAuditRows(rows, dupInspection.duplicateGroups)
  };
}

export interface DriveHealSingleResult {
  assetId: string;
  healed: boolean;
  actionTaken: DriveAssetAuditRow['recommendedAction'];
  messageVi: string;
}

/**
 * Thực thi sửa lệch đồng bộ 1 chạm cho một dòng trong kết quả kiểm toán Drive.
 */
export async function healSingleDriveAuditRow(
  row: DriveAssetAuditRow,
  channelName: string
): Promise<DriveHealSingleResult> {
  if (row.recommendedAction === 'none') {
    return {
      assetId: row.assetId,
      healed: true,
      actionTaken: 'none',
      messageVi: 'Tệp đã đồng bộ khớp hoàn toàn.'
    };
  }

  if (row.recommendedAction === 'connect_drive' || !hasValidDriveToken()) {
    await requestGoogleDriveAccessToken({ promptConsent: false });
  }

  const ctx = resolveAssetCalendarContext(row.asset, { channelName });

  try {
    switch (row.recommendedAction) {
      case 'link_from_drive': {
        if (!row.driveFileId) {
          throw new Error('Không tìm thấy mã tệp Google Drive để liên kết.');
        }
        await upgradeDiscoveredDriveAssets([
          {
            asset: row.asset,
            driveFileId: row.driveFileId,
            name: row.driveRemoteName || row.driveFileName,
            sizeBytes: row.driveRemoteSizeBytes || row.sizeBytes,
            folderId: row.driveFolderId,
            driveRelativePath: `${ROOT_STUDIO_FOLDER_NAME} / ${row.expectedFolderPath} / ${
              row.driveRemoteName || row.driveFileName
            }`,
            driveTypeFolderName: row.expectedTypeFolderKey
          }
        ]);
        return {
          assetId: row.assetId,
          healed: true,
          actionTaken: 'link_from_drive',
          messageVi: `Đã liên kết lại "${row.driveFileName}" từ Google Drive và cập nhật Firestore.`
        };
      }

      case 'move_to_expected_folder': {
        if (!row.driveFileId) {
          throw new Error('Thiếu mã tệp Google Drive để di chuyển thư mục.');
        }
        const targetHierarchy = await ensureChannelItemDriveFolderHierarchy({
          channelId: row.channelId,
          channelName: ctx.channelName,
          date: ctx.date,
          day: ctx.day,
          topic: ctx.topic,
          kindOrSubfolder: row.expectedTypeFolderKey,
          contentStatus: ctx.contentStatus
        });
        await moveDriveFileToFolder({
          driveFileId: row.driveFileId,
          targetFolderId: targetHierarchy.typeFolderId,
          previousParentFolderId: row.driveFolderId,
          newFileName: row.driveFileName
        });
        const movedAsset: DriveMediaAsset = {
          ...row.asset,
          driveFileId: row.driveFileId,
          driveFolderId: targetHierarchy.typeFolderId,
          driveChannelFolderId: targetHierarchy.channelFolderId,
          driveDayFolderId: targetHierarchy.dayFolderId,
          driveTypeFolderName: row.expectedTypeFolderKey,
          driveRelativePath: `${targetHierarchy.relativeFolderPath} / ${row.driveFileName}`,
          driveFolderWebViewLink: `https://drive.google.com/drive/folders/${targetHierarchy.typeFolderId}`,
          driveWebViewLink: `https://drive.google.com/file/d/${row.driveFileId}/view`,
          driveSyncStatus: 'synced',
          driveError: null,
          updatedAt: new Date().toISOString()
        };
        upsertItemMediaAsset(movedAsset);
        await persistAssetMetaToFirestoreSafe(movedAsset);
        return {
          assetId: row.assetId,
          healed: true,
          actionTaken: 'move_to_expected_folder',
          messageVi: `Đã chuyển "${row.driveFileName}" về đúng thư mục ${row.expectedTypeFolderKey}.`
        };
      }

      case 'sync_firestore_meta': {
        const syncedMeta: DriveMediaAsset = {
          ...row.asset,
          driveFileId: row.driveFileId || row.asset.driveFileId,
          driveFolderId: row.driveFolderId || row.asset.driveFolderId,
          driveTypeFolderName: row.expectedTypeFolderKey,
          driveSyncStatus: 'synced',
          driveError: null,
          updatedAt: new Date().toISOString()
        };
        upsertItemMediaAsset(syncedMeta);
        await persistAssetMetaToFirestoreSafe(syncedMeta);
        return {
          assetId: row.assetId,
          healed: true,
          actionTaken: 'sync_firestore_meta',
          messageVi: `Đã đồng bộ lại metadata Firestore cho "${row.driveFileName}".`
        };
      }

      case 'download_blob_from_drive': {
        if (!row.driveFileId) {
          throw new Error('Không tìm thấy tệp trên Google Drive để tải ngược về trình duyệt.');
        }
        const blob = await downloadDriveFileBlob(row.driveFileId);
        const slotLookup = {
          channelId: row.channelId,
          itemId: row.itemId,
          slotKey: row.slotKey
        };
        setLocalPreviewBlobForAsset(row.assetId, blob, slotLookup);
        await persistBlobForAssetToDisk(row.asset, blob);
        notifyItemSubscribers(row.channelId, row.itemId);
        return {
          assetId: row.assetId,
          healed: true,
          actionTaken: 'download_blob_from_drive',
          messageVi: `Đã khôi phục bản lưu cục bộ (IndexedDB) cho "${row.driveFileName}" từ Google Drive.`
        };
      }

      case 'reupload_to_drive':
      case 'upload_to_drive': {
        if (row.driveState === 'deleted') {
          await downgradeMissingDriveAssets([row.asset]);
        }
        const synced = await flushSingleDriveUpload(row.assetId, {
          channelName: ctx.channelName,
          day: ctx.day,
          topic: ctx.topic,
          date: ctx.date,
          contentStatus: ctx.contentStatus
        });
        return {
          assetId: row.assetId,
          healed: synced.driveSyncStatus === 'synced',
          actionTaken: row.recommendedAction,
          messageVi: `Đã tải "${synced.driveFileName || row.driveFileName}" lên ${row.expectedTypeFolderKey} thành công.`
        };
      }

      default:
        return {
          assetId: row.assetId,
          healed: false,
          actionTaken: row.recommendedAction,
          messageVi: 'Không thể tự động sửa cho trạng thái này.'
        };
    }
  } catch (err) {
    return {
      assetId: row.assetId,
      healed: false,
      actionTaken: row.recommendedAction,
      messageVi:
        err instanceof Error
          ? err.message
          : `Không thể sửa đồng bộ cho "${row.driveFileName}".`
    };
  }
}

/**
 * Sửa tự động toàn bộ các lệch đồng bộ có thể tự khắc phục trong báo cáo kiểm toán Drive (1 chạm).
 * Lưu ý: KHÔNG tự động xóa thư mục trùng lặp trên Drive nếu chưa có xác nhận riêng từ người dùng.
 */
export async function autoHealChannelDriveSync(
  report: ChannelDriveSyncAuditReport
): Promise<{
  healedCount: number;
  failedCount: number;
  results: DriveHealSingleResult[];
}> {
  if (!hasValidDriveToken()) {
    await requestGoogleDriveAccessToken({ promptConsent: false });
  }

  const targetRows = report.rows.filter((r) => r.canAutoHeal);
  const results: DriveHealSingleResult[] = [];
  let healedCount = 0;
  let failedCount = 0;

  for (const row of targetRows) {
    const res = await healSingleDriveAuditRow(row, report.channelName);
    results.push(res);
    if (res.healed) {
      healedCount += 1;
    } else {
      failedCount += 1;
    }
  }

  return { healedCount, failedCount, results };
}

export { mergeAndTrashDuplicateDriveFolderGroup };
export type { ChannelDriveSyncAuditReport, DriveAssetAuditRow, DriveDuplicateFolderGroup };



