/**
 * Kho lưu trữ cục bộ (IndexedDB) + nén ảnh tham chiếu cho Thư viện Nhân vật (Character Bible).
 * - Không bao giờ lưu base64 vào Firestore (giới hạn 1MB/document).
 * - Lưu ảnh gốc chất lượng cao trong IndexedDB (đồng bộ thêm Google Drive nếu đã kết nối).
 * - Trước khi gửi lên `/api/media/image` hoặc `/api/media/video/jobs`, tự động nén xuống cạnh dài <= 1024px (JPEG 0.86)
 *   để payload luôn nhẹ, ổn định và đạt chất lượng nhận diện khuôn mặt tối ưu.
 */

const DB_NAME = 'channel_studio_character_sheets_v1';
const DB_VERSION = 1;
const STORE_NAME = 'character_sheets';
const LOCAL_META_STORAGE_KEY = 'channel_studio_character_bible_v1';
const LOCAL_LOCATIONS_STORAGE_KEY = 'channel_studio_location_bible_v1';
const LOCAL_STYLE_LOCK_STORAGE_KEY = 'channel_studio_style_lock_v1';

const objectUrlCache = new Map<string, string>();

function openCharacterDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB không khả dụng trên môi trường này.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Không mở được IndexedDB nhân vật.'));
  });
}

export function buildCharacterSheetLocalKey(channelId: string, characterId: string): string {
  return `char_sheet::${channelId}::${characterId}`;
}

export function buildCharacterPortraitLocalKey(channelId: string, characterId: string): string {
  return `char_portrait::${channelId}::${characterId}`;
}

export function buildLocationPlateLocalKey(channelId: string, locationId: string): string {
  return `loc_plate::${channelId}::${locationId}`;
}

export function buildStyleAnchorLocalKey(channelId: string): string {
  return `style_anchor::${channelId}`;
}

export async function saveCharacterSheetBlob(localKey: string, blob: Blob): Promise<string> {
  const db = await openCharacterDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(blob, localKey);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Lỗi lưu ảnh nhân vật vào IndexedDB.'));
  });
  const oldUrl = objectUrlCache.get(localKey);
  if (oldUrl) {
    try {
      URL.revokeObjectURL(oldUrl);
    } catch {
      // ignore
    }
  }
  const freshUrl = URL.createObjectURL(blob);
  objectUrlCache.set(localKey, freshUrl);
  return freshUrl;
}

export async function loadCharacterSheetBlob(localKey: string): Promise<Blob | null> {
  try {
    const db = await openCharacterDb();
    return await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(localKey);
      req.onsuccess = () => {
        const val = req.result;
        resolve(val instanceof Blob ? val : null);
      };
      req.onerror = () => reject(req.error || new Error('Lỗi đọc ảnh nhân vật từ IndexedDB.'));
    });
  } catch {
    return null;
  }
}

export async function loadCharacterSheetObjectUrl(localKey: string): Promise<string | null> {
  if (!localKey) return null;
  const cached = objectUrlCache.get(localKey);
  if (cached) return cached;
  const blob = await loadCharacterSheetBlob(localKey);
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  objectUrlCache.set(localKey, url);
  return url;
}

export async function deleteCharacterSheetBlob(localKey: string): Promise<void> {
  const cached = objectUrlCache.get(localKey);
  if (cached) {
    try {
      URL.revokeObjectURL(cached);
    } catch {
      // ignore
    }
    objectUrlCache.delete(localKey);
  }
  try {
    const db = await openCharacterDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(localKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  const header = commaIdx >= 0 ? dataUrl.slice(0, commaIdx) : '';
  const body = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const mimeMatch = header.match(/data:([^;]+);/i);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/png';
  const binary = atob(body);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export async function blobToRawBase64(blob: Blob): Promise<{ base64Data: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      const base64Data = commaIdx >= 0 ? result.slice(commaIdx + 1) : result;
      resolve({
        base64Data,
        mimeType: blob.type || 'image/jpeg'
      });
    };
    reader.onerror = () => reject(new Error('Không thể đọc dữ liệu ảnh tham chiếu.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Nén và thu gọn cạnh dài tối đa 1024px (JPEG 0.86) trước khi truyền ảnh tham chiếu
 * lên Gemini Image hoặc Omni Flash Video để đảm bảo tải nhanh và dưới ngưỡng payload.
 */
export async function compressBlobToReferenceBase64(
  blob: Blob,
  maxLongEdge = 1024,
  quality = 0.86
): Promise<{ base64Data: string; mimeType: string }> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return blobToRawBase64(blob);
  }
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không thể giải mã ảnh tham chiếu.'));
      el.src = objectUrl;
    });

    const naturalW = img.naturalWidth || img.width || 512;
    const naturalH = img.naturalHeight || img.height || 512;
    const scale = Math.min(1, maxLongEdge / Math.max(naturalW, naturalH));
    const targetW = Math.max(64, Math.round(naturalW * scale));
    const targetH = Math.max(64, Math.round(naturalH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return blobToRawBase64(blob);
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const outMime = 'image/jpeg';
    const dataUrl = canvas.toDataURL(outMime, quality);
    const commaIdx = dataUrl.indexOf(',');
    return {
      base64Data: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl,
      mimeType: outMime
    };
  } catch {
    return blobToRawBase64(blob);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function imageUrlOrDataUrlToCompressedBase64(
  urlOrDataUrl: string,
  maxLongEdge = 1024
): Promise<{ base64Data: string; mimeType: string } | null> {
  if (!urlOrDataUrl) return null;
  try {
    if (urlOrDataUrl.startsWith('data:')) {
      const blob = dataUrlToBlob(urlOrDataUrl);
      return await compressBlobToReferenceBase64(blob, maxLongEdge);
    }
    const resp = await fetch(urlOrDataUrl);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    return await compressBlobToReferenceBase64(blob, maxLongEdge);
  } catch {
    return null;
  }
}

/**
 * Lưu / đọc dự phòng danh sách metadata nhân vật theo kênh trong localStorage
 * (phục vụ chế độ dùng thử không đăng nhập hoặc bộ đệm tức thì khi tải lại trang).
 */
export function loadLocalChannelCharactersCache<T>(channelId: string): T[] {
  if (typeof window === 'undefined' || !channelId) return [];
  try {
    const raw = localStorage.getItem(LOCAL_META_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Record<string, T[]>;
    const list = parsed[channelId];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveLocalChannelCharactersCache<T>(channelId: string, list: T[]): void {
  if (typeof window === 'undefined' || !channelId) return;
  try {
    const raw = localStorage.getItem(LOCAL_META_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, T[]>) : {};
    parsed[channelId] = list;
    localStorage.setItem(LOCAL_META_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // ignore storage quota errors
  }
}

export function loadLocalChannelLocationsCache<T>(channelId: string): T[] {
  if (typeof window === 'undefined' || !channelId) return [];
  try {
    const raw = localStorage.getItem(LOCAL_LOCATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Record<string, T[]>;
    const list = parsed[channelId];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveLocalChannelLocationsCache<T>(channelId: string, list: T[]): void {
  if (typeof window === 'undefined' || !channelId) return;
  try {
    const raw = localStorage.getItem(LOCAL_LOCATIONS_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, T[]>) : {};
    parsed[channelId] = list;
    localStorage.setItem(LOCAL_LOCATIONS_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // ignore storage quota errors
  }
}

export function loadLocalChannelStyleLockCache<T>(channelId: string): T | null {
  if (typeof window === 'undefined' || !channelId) return null;
  try {
    const raw = localStorage.getItem(LOCAL_STYLE_LOCK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, T | null>;
    return parsed[channelId] ?? null;
  } catch {
    return null;
  }
}

export function saveLocalChannelStyleLockCache<T>(channelId: string, styleLock: T | null): void {
  if (typeof window === 'undefined' || !channelId) return;
  try {
    const raw = localStorage.getItem(LOCAL_STYLE_LOCK_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, T | null>) : {};
    if (styleLock) {
      parsed[channelId] = styleLock;
    } else {
      delete parsed[channelId];
    }
    localStorage.setItem(LOCAL_STYLE_LOCK_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // ignore storage quota errors
  }
}
