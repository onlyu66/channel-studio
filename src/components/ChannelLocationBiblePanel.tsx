import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  MapPin,
  Palette,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  X
} from 'lucide-react';
import { ChannelLocation, ChannelStyleLock } from '../types/domain';
import {
  buildLocationPlateLocalKey,
  buildStyleAnchorLocalKey,
  dataUrlToBlob,
  deleteCharacterSheetBlob,
  loadCharacterSheetObjectUrl,
  saveCharacterSheetBlob
} from '../services/characterAssetStore';
import { readResponseJsonSafe } from '../utils/safeHttpJson';
import { SupportedAspectRatio } from '../utils/cleanFrameStoryboard';
import {
  buildEmptyLocationPlatePromptEn,
  buildMasterStyleAnchorPromptEn,
  normalizeLocationCode
} from '../utils/sceneConsistencyEngine';

interface ChannelLocationBiblePanelProps {
  channelId: string;
  ownerId: string;
  locations: ChannelLocation[];
  onSaveLocation: (location: ChannelLocation) => Promise<void>;
  onDeleteLocation: (locationId: string) => Promise<void>;
  styleLock: ChannelStyleLock | null;
  onSaveStyleLock: (styleLock: ChannelStyleLock) => Promise<void>;
  visualStyleGuideFallback?: string;
  aspectRatio?: SupportedAspectRatio;
  allowGeminiImageApi?: boolean;
  getAuthHeaders?: () => Promise<Record<string, string>>;
  initialEditLocationId?: string | null;
  onConsumedInitialEdit?: () => void;
  onToast?: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const DEFAULT_STYLE_LOCK: ChannelStyleLock = {
  enabled: false,
  styleNameVi: 'Điện ảnh tự nhiên chuẩn kênh',
  visualStyleEn:
    'Photorealistic cinematic storytelling, natural skin texture, grounded practical production design',
  cameraLensEn: '35mm prime film lens, shallow depth of field, subtle organic film grain',
  lightingColorGradeEn:
    'Warm golden tungsten key light balanced with soft cool ambient fill, consistent warm-teal cinematic grade',
  negativeStyleEn: 'cartoon, anime, 3D CGI plastic skin, oversaturated neon, HDR halo',
  styleAnchorLocalKey: null,
  styleAnchorDriveFileId: null,
  styleAnchorDriveUrl: null,
  updatedAt: new Date().toISOString()
};

function computeNextMonotonicIso(previousIso?: string | null): string {
  const prevMs = previousIso ? Date.parse(previousIso) : NaN;
  const nowMs = Date.now();
  const nextMs = Number.isFinite(prevMs) ? Math.max(nowMs, prevMs + 1000) : nowMs;
  return new Date(nextMs).toISOString();
}

export const ChannelLocationBiblePanel: React.FC<ChannelLocationBiblePanelProps> = ({
  channelId,
  ownerId,
  locations,
  onSaveLocation,
  onDeleteLocation,
  styleLock,
  onSaveStyleLock,
  visualStyleGuideFallback = '',
  aspectRatio = '16:9',
  allowGeminiImageApi = false,
  getAuthHeaders,
  initialEditLocationId,
  onConsumedInitialEdit,
  onToast
}) => {
  const [plateUrlByLocId, setPlateUrlByLocId] = useState<Record<string, string>>({});
  const [styleAnchorUrl, setStyleAnchorUrl] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [editingLocationId, setEditingLocationId] = useState<string | null>(null);
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [locCode, setLocCode] = useState('');
  const [locNameVi, setLocNameVi] = useState('');
  const [locSettingVi, setLocSettingVi] = useState('');
  const [locSettingEn, setLocSettingEn] = useState('');
  const [locLightingEn, setLocLightingEn] = useState('');
  const [locPropsEn, setLocPropsEn] = useState('');
  const [locPaletteEn, setLocPaletteEn] = useState('');
  const [locNegEn, setLocNegEn] = useState('');
  const [locLocked, setLocLocked] = useState(true);
  const [savingLoc, setSavingLoc] = useState(false);
  const [generatingPlateForId, setGeneratingPlateForId] = useState<string | null>(null);
  const [uploadingPlateForId, setUploadingPlateForId] = useState<string | null>(null);

  const [styleDraft, setStyleDraft] = useState<ChannelStyleLock>(() => ({
    ...DEFAULT_STYLE_LOCK,
    ...(styleLock || {})
  }));
  const [savingStyle, setSavingStyle] = useState(false);
  const [generatingStyleAnchor, setGeneratingStyleAnchor] = useState(false);

  const plateInputRef = useRef<HTMLInputElement | null>(null);
  const styleAnchorInputRef = useRef<HTMLInputElement | null>(null);
  const pendingUploadLocRef = useRef<ChannelLocation | null>(null);

  useEffect(() => {
    setStyleDraft({
      ...DEFAULT_STYLE_LOCK,
      ...(styleLock || {})
    });
  }, [styleLock]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const next: Record<string, string> = {};
      for (const loc of locations) {
        if (!loc.referencePlateLocalKey) continue;
        const url = await loadCharacterSheetObjectUrl(loc.referencePlateLocalKey);
        if (url) next[loc.id] = url;
      }
      if (!cancelled) setPlateUrlByLocId(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [locations]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const key = styleLock?.styleAnchorLocalKey || styleDraft.styleAnchorLocalKey;
      if (!key) {
        setStyleAnchorUrl(null);
        return;
      }
      const url = await loadCharacterSheetObjectUrl(key);
      if (!cancelled) setStyleAnchorUrl(url);
    })();
    return () => {
      cancelled = true;
    };
  }, [styleLock?.styleAnchorLocalKey, styleDraft.styleAnchorLocalKey]);

  const openEditorForLocation = (loc: ChannelLocation) => {
    setIsCreatingNew(false);
    setEditingLocationId(loc.id);
    setLocCode(loc.code);
    setLocNameVi(loc.nameVi);
    setLocSettingVi(loc.settingDnaVi || '');
    setLocSettingEn(loc.settingDnaEn || '');
    setLocLightingEn(loc.lightingTimeEn || '');
    setLocPropsEn(loc.keyPropsEn || '');
    setLocPaletteEn(loc.colorPaletteEn || '');
    setLocNegEn(loc.negativeTraitsEn || '');
    setLocLocked(loc.isLocked);
  };

  useEffect(() => {
    if (!initialEditLocationId) return;
    const found = locations.find(
      (l) =>
        l.id === initialEditLocationId ||
        normalizeLocationCode(l.code) === normalizeLocationCode(initialEditLocationId)
    );
    if (found) {
      openEditorForLocation(found);
      onConsumedInitialEdit?.();
    }
  }, [initialEditLocationId, locations, onConsumedInitialEdit]);

  const openCreateNew = () => {
    const nextIdx = locations.length + 1;
    setIsCreatingNew(true);
    setEditingLocationId(null);
    setLocCode(normalizeLocationCode(`LOC_${String(nextIdx).padStart(2, '0')}`, nextIdx));
    setLocNameVi('');
    setLocSettingVi('');
    setLocSettingEn('');
    setLocLightingEn('Soft natural daylight balanced with warm interior practical lights');
    setLocPropsEn('');
    setLocPaletteEn('');
    setLocNegEn('modern clutter, stray text, inconsistent furniture');
    setLocLocked(true);
  };

  const closeEditor = () => {
    setIsCreatingNew(false);
    setEditingLocationId(null);
  };

  const handleCopyText = async (text: string, key: string, successMsg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 1800);
      onToast?.(successMsg, 'success');
    } catch {
      onToast?.('Không thể sao chép vào khay nhớ tạm.', 'error');
    }
  };

  const handleSaveLocationForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = locNameVi.trim();
    const cleanSettingEn = locSettingEn.trim();
    if (!cleanName) {
      onToast?.('Vui lòng nhập tên bối cảnh (Tiếng Việt).', 'error');
      return;
    }
    setSavingLoc(true);
    try {
      const existing = editingLocationId
        ? locations.find((l) => l.id === editingLocationId) || null
        : null;
      const code = normalizeLocationCode(locCode || `LOC_${locations.length + 1}`, locations.length + 1);
      const id =
        existing?.id ||
        `loc_${channelId}_${code.toLowerCase()}_${Date.now().toString(36)}`.slice(0, 120);
      const nowIso = computeNextMonotonicIso(existing?.updatedAt);

      const saved: ChannelLocation = {
        id,
        ownerId: existing?.ownerId || ownerId || 'local',
        channelId,
        code,
        nameVi: cleanName,
        settingDnaVi: locSettingVi.trim() || cleanName,
        settingDnaEn: cleanSettingEn,
        lightingTimeEn: locLightingEn.trim() || undefined,
        keyPropsEn: locPropsEn.trim() || undefined,
        colorPaletteEn: locPaletteEn.trim() || undefined,
        negativeTraitsEn: locNegEn.trim() || undefined,
        referencePlateLocalKey: existing?.referencePlateLocalKey || null,
        referencePlateDriveFileId: existing?.referencePlateDriveFileId || null,
        referencePlateDriveUrl: existing?.referencePlateDriveUrl || null,
        referencePlateMimeType: existing?.referencePlateMimeType || null,
        referencePlateSource: existing?.referencePlateSource || null,
        isLocked: locLocked,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso
      };

      await onSaveLocation(saved);
      closeEditor();
      onToast?.(`Đã lưu bối cảnh ${saved.code} (${saved.nameVi}) và cập nhật prompt toàn tập.`, 'success');
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Không thể lưu bối cảnh.', 'error');
    } finally {
      setSavingLoc(false);
    }
  };

  const handleToggleLock = async (loc: ChannelLocation) => {
    try {
      await onSaveLocation({
        ...loc,
        isLocked: !loc.isLocked,
        updatedAt: computeNextMonotonicIso(loc.updatedAt)
      });
      onToast?.(
        !loc.isLocked
          ? `Đã khóa bối cảnh ${loc.code} — Agent 6a sẽ không ghi đè.`
          : `Đã mở khóa bối cảnh ${loc.code}.`,
        'info'
      );
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Lỗi cập nhật khóa bối cảnh.', 'error');
    }
  };

  const handleTriggerUploadPlate = (loc: ChannelLocation) => {
    pendingUploadLocRef.current = loc;
    plateInputRef.current?.click();
  };

  const handlePlateFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const loc = pendingUploadLocRef.current;
    pendingUploadLocRef.current = null;
    if (!file || !loc) return;

    setUploadingPlateForId(loc.id);
    try {
      const localKey = buildLocationPlateLocalKey(channelId, loc.id);
      const url = await saveCharacterSheetBlob(localKey, file);
      setPlateUrlByLocId((prev) => ({ ...prev, [loc.id]: url }));
      await onSaveLocation({
        ...loc,
        referencePlateLocalKey: localKey,
        referencePlateMimeType: file.type || 'image/jpeg',
        referencePlateSource: 'uploaded',
        isLocked: true,
        updatedAt: computeNextMonotonicIso(loc.updatedAt)
      });
      onToast?.(`Đã gắn ảnh Bối cảnh Trống chuẩn cho ${loc.code} (${loc.nameVi}).`, 'success');
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Không thể tải ảnh bối cảnh lên.', 'error');
    } finally {
      setUploadingPlateForId(null);
    }
  };

  const handleGenerateEmptyPlateAi = async (loc: ChannelLocation) => {
    if (!allowGeminiImageApi) {
      onToast?.(
        'Chế độ sản xuất hiện tại đang tắt Gemini Image API — hãy sao chép Prompt Bối cảnh Trống để tạo bên ngoài rồi tải lên.',
        'info'
      );
      return;
    }
    setGeneratingPlateForId(loc.id);
    try {
      const headers = getAuthHeaders ? await getAuthHeaders() : {};
      const prompt = buildEmptyLocationPlatePromptEn(loc, {
        styleLock: styleDraft.enabled ? styleDraft : null,
        visualStyleGuide: visualStyleGuideFallback,
        aspectRatio,
        format: 'standard'
      });

      const resp = await fetch('/api/media/image', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers
        },
        body: JSON.stringify({
          channelId,
          itemId: `location_plate_${loc.id}`,
          slotKey: `location_plate_${loc.code.toLowerCase()}`,
          provider: 'gemini',
          promptEn: prompt,
          aspectRatio,
          imageSize: '1K'
        })
      });
      const parsed = await readResponseJsonSafe<{
        dataUrl?: string;
        mimeType?: string;
        error?: string;
      }>(resp);

      if (!parsed.ok || !parsed.data?.dataUrl) {
        throw new Error(
          (!parsed.ok ? parsed.error : parsed.data?.error) ||
            `Không thể tạo ảnh Bối cảnh Trống (HTTP ${resp.status}).`
        );
      }

      const blob = dataUrlToBlob(parsed.data.dataUrl);
      const localKey = buildLocationPlateLocalKey(channelId, loc.id);
      const url = await saveCharacterSheetBlob(localKey, blob);
      setPlateUrlByLocId((prev) => ({ ...prev, [loc.id]: url }));

      await onSaveLocation({
        ...loc,
        referencePlateLocalKey: localKey,
        referencePlateMimeType: parsed.data.mimeType || 'image/png',
        referencePlateSource: 'ai_plate',
        isLocked: true,
        updatedAt: computeNextMonotonicIso(loc.updatedAt)
      });
      onToast?.(`Đã tạo và khóa ảnh Bối cảnh Trống cho ${loc.code}.`, 'success');
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Lỗi tạo ảnh Bối cảnh Trống.', 'error');
    } finally {
      setGeneratingPlateForId(null);
    }
  };

  const handleClearPlate = async (loc: ChannelLocation) => {
    try {
      if (loc.referencePlateLocalKey) {
        await deleteCharacterSheetBlob(loc.referencePlateLocalKey);
      }
      setPlateUrlByLocId((prev) => {
        const next = { ...prev };
        delete next[loc.id];
        return next;
      });
      await onSaveLocation({
        ...loc,
        referencePlateLocalKey: null,
        referencePlateMimeType: null,
        referencePlateSource: null,
        updatedAt: computeNextMonotonicIso(loc.updatedAt)
      });
      onToast?.(`Đã gỡ ảnh Bối cảnh Trống của ${loc.code}.`, 'info');
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Không thể gỡ ảnh bối cảnh.', 'error');
    }
  };

  const handleSaveStyleLockSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSavingStyle(true);
    try {
      const nextLock: ChannelStyleLock = {
        ...styleDraft,
        styleNameVi: (styleDraft.styleNameVi || '').trim() || 'Phong cách chuẩn kênh',
        visualStyleEn: (styleDraft.visualStyleEn || '').trim(),
        cameraLensEn: (styleDraft.cameraLensEn || '').trim(),
        lightingColorGradeEn: (styleDraft.lightingColorGradeEn || '').trim(),
        negativeStyleEn: (styleDraft.negativeStyleEn || '').trim(),
        updatedAt: computeNextMonotonicIso(styleLock?.updatedAt)
      };
      await onSaveStyleLock(nextLock);
      onToast?.(
        nextLock.enabled
          ? 'Đã bật và lưu Khóa Phong cách & Tông màu toàn tập.'
          : 'Đã lưu cấu hình Khóa Phong cách (đang tắt).',
        'success'
      );
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Không thể lưu Khóa Phong cách.', 'error');
    } finally {
      setSavingStyle(false);
    }
  };

  const handleToggleStyleLockQuick = async () => {
    const toggled: ChannelStyleLock = {
      ...styleDraft,
      enabled: !styleDraft.enabled,
      updatedAt: computeNextMonotonicIso(styleLock?.updatedAt)
    };
    setStyleDraft(toggled);
    try {
      await onSaveStyleLock(toggled);
      onToast?.(
        toggled.enabled
          ? 'Đã bật Khóa Phong cách & Tông màu — tự động nhúng vào mọi cảnh & gói xuất Google Flow.'
          : 'Đã tạm tắt Khóa Phong cách toàn tập.',
        'info'
      );
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Không thể đổi trạng thái Khóa Phong cách.', 'error');
    }
  };

  const handleStyleAnchorSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const localKey = buildStyleAnchorLocalKey(channelId);
      const url = await saveCharacterSheetBlob(localKey, file);
      setStyleAnchorUrl(url);
      const updated: ChannelStyleLock = {
        ...styleDraft,
        enabled: true,
        styleAnchorLocalKey: localKey,
        updatedAt: computeNextMonotonicIso(styleLock?.updatedAt)
      };
      setStyleDraft(updated);
      await onSaveStyleLock(updated);
      onToast?.('Đã lưu Ảnh Neo Phong cách & Tông màu cho kênh.', 'success');
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Lỗi tải Ảnh Neo Phong cách.', 'error');
    }
  };

  const handleGenerateStyleAnchorAi = async () => {
    if (!allowGeminiImageApi) {
      onToast?.(
        'Chế độ sản xuất đang tắt Gemini Image API — hãy sao chép Prompt Style Anchor để tạo ngoài rồi tải lên.',
        'info'
      );
      return;
    }
    setGeneratingStyleAnchor(true);
    try {
      const headers = getAuthHeaders ? await getAuthHeaders() : {};
      const prompt = buildMasterStyleAnchorPromptEn(styleDraft, aspectRatio);
      const resp = await fetch('/api/media/image', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers
        },
        body: JSON.stringify({
          channelId,
          itemId: `style_anchor_${channelId}`,
          slotKey: 'channel_style_anchor',
          provider: 'gemini',
          promptEn: prompt,
          aspectRatio,
          imageSize: '1K'
        })
      });
      const parsed = await readResponseJsonSafe<{ dataUrl?: string; error?: string }>(resp);
      if (!parsed.ok || !parsed.data?.dataUrl) {
        throw new Error(
          (!parsed.ok ? parsed.error : parsed.data?.error) ||
            `Không thể tạo Ảnh Neo Phong cách (HTTP ${resp.status}).`
        );
      }
      const blob = dataUrlToBlob(parsed.data.dataUrl);
      const localKey = buildStyleAnchorLocalKey(channelId);
      const url = await saveCharacterSheetBlob(localKey, blob);
      setStyleAnchorUrl(url);
      const updated: ChannelStyleLock = {
        ...styleDraft,
        enabled: true,
        styleAnchorLocalKey: localKey,
        updatedAt: computeNextMonotonicIso(styleLock?.updatedAt)
      };
      setStyleDraft(updated);
      await onSaveStyleLock(updated);
      onToast?.('Đã tạo và bật Ảnh Neo Phong cách toàn tập.', 'success');
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Lỗi tạo Ảnh Neo Phong cách.', 'error');
    } finally {
      setGeneratingStyleAnchor(false);
    }
  };

  const handleClearStyleAnchor = async () => {
    const key = styleDraft.styleAnchorLocalKey;
    if (key) await deleteCharacterSheetBlob(key);
    setStyleAnchorUrl(null);
    const updated: ChannelStyleLock = {
      ...styleDraft,
      styleAnchorLocalKey: null,
      updatedAt: computeNextMonotonicIso(styleLock?.updatedAt)
    };
    setStyleDraft(updated);
    await onSaveStyleLock(updated);
    onToast?.('Đã gỡ Ảnh Neo Phong cách.', 'info');
  };

  return (
    <div
      data-testid="location-bible-panel"
      className="space-y-6 text-slate-900 dark:text-slate-100"
    >
      <input
        ref={plateInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={handlePlateFileSelected}
        className="hidden"
      />
      <input
        ref={styleAnchorInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={handleStyleAnchorSelected}
        className="hidden"
      />

      {/* SECTION A: THƯ VIỆN BỐI CẢNH KHÓA ẢNH (LOCATION BIBLE) */}
      <section className="rounded-xl border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#151921] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-200 dark:border-[#2B3342]">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <h3 className="text-base font-semibold tracking-tight text-slate-900 dark:text-white">
                Thư viện Bối cảnh khóa ảnh (Location Bible)
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              <span className="font-mono tabular-nums font-medium text-slate-700 dark:text-slate-300">
                {locations.length} địa điểm
              </span>
              {' · '}
              <span className="font-mono tabular-nums">
                {locations.filter((l) => Boolean(plateUrlByLocId[l.id] || l.referencePlateLocalKey)).length} đã có Ảnh Bối cảnh Trống
              </span>
              {' · '}
              Lưu theo kênh để tái sử dụng xuyên suốt các tập và xuất thẳng sang Google Flow / Whisk.
            </p>
          </div>
          <button
            type="button"
            data-testid="location-add-btn"
            onClick={openCreateNew}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Thêm bối cảnh mới
          </button>
        </div>

        {(isCreatingNew || editingLocationId) && (
          <form
            data-testid="location-bible-editor-form"
            onSubmit={handleSaveLocationForm}
            className="mt-4 rounded-lg border border-indigo-200 dark:border-indigo-500/30 bg-slate-50 dark:bg-[#0D1017] p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                {isCreatingNew ? 'Tạo bối cảnh khóa mới' : `Chỉnh sửa bối cảnh ${locCode}`}
              </h4>
              <button
                type="button"
                onClick={closeEditor}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded"
                aria-label="Đóng biểu mẫu bối cảnh"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Mã bối cảnh
                </label>
                <input
                  type="text"
                  data-testid="location-code-input"
                  value={locCode}
                  onChange={(e) => setLocCode(e.target.value)}
                  placeholder="LOC_01"
                  className="w-full rounded-lg border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#151921] px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Tên bối cảnh (Tiếng Việt)
                </label>
                <input
                  type="text"
                  data-testid="location-name-input"
                  value={locNameVi}
                  onChange={(e) => setLocNameVi(e.target.value)}
                  placeholder="VD: Phòng ăn nhà ông bà nội, Quán cà phê góc phố..."
                  className="w-full rounded-lg border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#151921] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Mô tả kiến trúc & nội thất khóa cứng (Tiếng Anh — chèn vào mọi Prompt cảnh & Google Flow)
              </label>
              <textarea
                rows={3}
                data-testid="location-setting-en-input"
                value={locSettingEn}
                onChange={(e) => setLocSettingEn(e.target.value)}
                placeholder="VD: Contemporary Vietnamese family dining room with dark teak table, warm cream plaster walls, framed vintage family photos on back wall, patterned ceramic tile floor"
                className="w-full rounded-lg border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#151921] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Ánh sáng & thời điểm (Tiếng Anh)
                </label>
                <input
                  type="text"
                  data-testid="location-lighting-en-input"
                  value={locLightingEn}
                  onChange={(e) => setLocLightingEn(e.target.value)}
                  placeholder="Warm overhead pendant lamp + soft late-afternoon window light"
                  className="w-full rounded-lg border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#151921] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Đạo cụ cố định trong phòng (Tiếng Anh)
                </label>
                <input
                  type="text"
                  data-testid="location-props-en-input"
                  value={locPropsEn}
                  onChange={(e) => setLocPropsEn(e.target.value)}
                  placeholder="Ceramic teapot on left corner, brass wall clock above doorway, wooden cabinet"
                  className="w-full rounded-lg border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#151921] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Bảng màu bối cảnh (Tiếng Anh)
                </label>
                <input
                  type="text"
                  value={locPaletteEn}
                  onChange={(e) => setLocPaletteEn(e.target.value)}
                  placeholder="Warm walnut brown, muted cream, olive green accents"
                  className="w-full rounded-lg border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#151921] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Chi tiết cấm xuất hiện (Negative Traits EN)
                </label>
                <input
                  type="text"
                  value={locNegEn}
                  onChange={(e) => setLocNegEn(e.target.value)}
                  placeholder="neon signs, futuristic glass, messy plastic bottles"
                  className="w-full rounded-lg border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#151921] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={locLocked}
                  onChange={(e) => setLocLocked(e.target.checked)}
                  className="rounded border-slate-300 dark:border-[#2B3342] text-indigo-600 focus:ring-indigo-500"
                />
                Khóa bối cảnh (bảo vệ khỏi ghi đè tự động khi chạy lại Agent 6a)
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={closeEditor}
                  className="rounded-lg border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#151921] hover:bg-slate-50 dark:hover:bg-[#1C2230] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  data-testid="location-save-btn"
                  disabled={savingLoc}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white px-3.5 py-1.5 text-xs font-medium whitespace-nowrap"
                >
                  {savingLoc && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Lưu bối cảnh
                </button>
              </div>
            </div>
          </form>
        )}

        {locations.length === 0 ? (
          <div className="mt-4 rounded-lg border border-dashed border-slate-300 dark:border-[#2B3342] px-4 py-6 text-center">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Chưa có bối cảnh nào trong Thư viện Kênh. Bối cảnh sẽ tự động trích xuất khi bạn duyệt Bước 6a, hoặc bấm{' '}
              <span className="font-medium text-slate-700 dark:text-slate-200">Thêm bối cảnh mới</span> để khóa trước.
            </p>
          </div>
        ) : (
          <div className="mt-4 divide-y divide-slate-200 dark:divide-[#2B3342]">
            {locations.map((loc) => {
              const plateUrl = plateUrlByLocId[loc.id];
              const isGen = generatingPlateForId === loc.id;
              const isUp = uploadingPlateForId === loc.id;
              const emptyPlatePrompt = buildEmptyLocationPlatePromptEn(loc, {
                styleLock: styleDraft.enabled ? styleDraft : null,
                visualStyleGuide: visualStyleGuideFallback,
                aspectRatio,
                format: 'standard'
              });

              return (
                <div
                  key={loc.id}
                  data-testid={`location-row-${loc.code}`}
                  className="py-4 first:pt-2 last:pb-0 flex flex-col md:flex-row gap-4"
                >
                  <div className="w-full md:w-48 shrink-0">
                    <div className="aspect-video w-full rounded-lg border border-slate-200 dark:border-[#2B3342] bg-slate-100 dark:bg-[#0D1017] overflow-hidden relative flex items-center justify-center">
                      {plateUrl ? (
                        <img
                          src={plateUrl}
                          alt={`Ảnh bối cảnh trống ${loc.code}`}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="text-center px-3">
                          <ImageIcon className="w-5 h-5 mx-auto text-slate-400 dark:text-slate-500 mb-1" />
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            Chưa có ảnh trống
                          </span>
                        </div>
                      )}
                    </div>
                    <div className="mt-2 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleTriggerUploadPlate(loc)}
                        disabled={isUp || isGen}
                        className="flex-1 inline-flex items-center justify-center gap-1 rounded-md border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#1C2230] hover:bg-slate-50 dark:hover:bg-[#232A3B] px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap"
                      >
                        {isUp ? <Loader2 className="w-3 h-3 animate-spin" /> : <Upload className="w-3 h-3" />}
                        Tải ảnh lên
                      </button>
                      <button
                        type="button"
                        onClick={() => handleGenerateEmptyPlateAi(loc)}
                        disabled={isGen || isUp}
                        title={
                          allowGeminiImageApi
                            ? 'Tạo Ảnh Bối cảnh Trống (không nhân vật) bằng Gemini Image'
                            : 'Bật chế độ có Gemini Image API hoặc chép Prompt để tạo ngoài'
                        }
                        className="flex-1 inline-flex items-center justify-center gap-1 rounded-md border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/10 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 px-2 py-1 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 whitespace-nowrap disabled:opacity-60"
                      >
                        {isGen ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                        Tạo ảnh AI
                      </button>
                    </div>
                  </div>

                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="font-mono tabular-nums text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                          {loc.code}
                        </span>
                        <span className="text-slate-300 dark:text-slate-600">·</span>
                        <h4 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {loc.nameVi}
                        </h4>
                        <span className="text-slate-300 dark:text-slate-600">·</span>
                        <span
                          className={`text-[11px] font-medium ${
                            loc.isLocked
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {loc.isLocked ? 'Đã khóa chuẩn' : 'Tự động theo 6a'}
                        </span>
                        {plateUrl && (
                          <>
                            <span className="text-slate-300 dark:text-slate-600">·</span>
                            <span className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
                              Đính kèm Scene Plate tự động
                            </span>
                          </>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            handleCopyText(
                              emptyPlatePrompt,
                              `loc-prompt-${loc.id}`,
                              `Đã sao chép Prompt Bối cảnh Trống (${loc.code}) cho Google Flow / Whisk.`
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#1C2230] hover:bg-slate-50 dark:hover:bg-[#232A3B] px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap"
                        >
                          {copiedId === `loc-prompt-${loc.id}` ? (
                            <Check className="w-3 h-3 text-emerald-500" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          Chép Prompt Trống
                        </button>
                        <button
                          type="button"
                          data-testid={`location-edit-btn-${loc.code}`}
                          onClick={() => openEditorForLocation(loc)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#1C2230] hover:bg-slate-50 dark:hover:bg-[#232A3B] px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap"
                        >
                          <Pencil className="w-3 h-3" />
                          Sửa
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleLock(loc)}
                          title={loc.isLocked ? 'Mở khóa bối cảnh' : 'Khóa bối cảnh'}
                          className="p-1.5 rounded-md border border-slate-200 dark:border-[#2B3342] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1C2230]"
                        >
                          {loc.isLocked ? <Lock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> : <Unlock className="w-3.5 h-3.5" />}
                        </button>
                        {plateUrl && (
                          <button
                            type="button"
                            onClick={() => handleClearPlate(loc)}
                            title="Gỡ ảnh Bối cảnh Trống"
                            className="p-1.5 rounded-md border border-slate-200 dark:border-[#2B3342] text-slate-500 hover:text-amber-600 dark:hover:text-amber-400"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteLocation(loc.id)}
                          title="Xóa bối cảnh khỏi thư viện"
                          className="p-1.5 rounded-md border border-slate-200 dark:border-[#2B3342] text-slate-500 hover:text-rose-600 dark:hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                      {loc.settingDnaEn || (
                        <span className="italic text-slate-400">
                          Chưa có mô tả tiếng Anh — bấm Sửa để nhập kiến trúc & nội thất khóa cứng.
                        </span>
                      )}
                    </p>

                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                      {loc.lightingTimeEn && (
                        <span>
                          <strong className="font-medium text-slate-700 dark:text-slate-300">Ánh sáng:</strong>{' '}
                          {loc.lightingTimeEn}
                        </span>
                      )}
                      {loc.keyPropsEn && (
                        <span>
                          <strong className="font-medium text-slate-700 dark:text-slate-300">Đạo cụ cố định:</strong>{' '}
                          {loc.keyPropsEn}
                        </span>
                      )}
                      {loc.colorPaletteEn && (
                        <span>
                          <strong className="font-medium text-slate-700 dark:text-slate-300">Bảng màu:</strong>{' '}
                          {loc.colorPaletteEn}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* SECTION B: KHÓA PHONG CÁCH & TÔNG MÀU TOÀN TẬP */}
      <section className="rounded-xl border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#151921] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-200 dark:border-[#2B3342]">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Palette className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <h3 className="text-base font-semibold tracking-tight text-slate-900 dark:text-white">
                Khóa Phong cách & Tông màu toàn tập (Master Style & Color Lock)
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Cố định ống kính, hạt phim, nhiệt độ màu và Ảnh Neo Phong cách (Style Anchor / --sref) để mọi cảnh dù đổi địa điểm vẫn cùng một bộ phim.
            </p>
          </div>

          <button
            type="button"
            data-testid="style-lock-toggle"
            onClick={handleToggleStyleLockQuick}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium border transition-colors whitespace-nowrap ${
              styleDraft.enabled
                ? 'border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                : 'border-slate-200 dark:border-[#2B3342] bg-slate-50 dark:bg-[#0D1017] text-slate-600 dark:text-slate-300'
            }`}
          >
            {styleDraft.enabled ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
            {styleDraft.enabled ? 'Đang khóa toàn tập' : 'Đang tắt — Bấm để bật'}
          </button>
        </div>

        <form onSubmit={handleSaveStyleLockSubmit} className="mt-4 grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Ảnh Neo Phong cách (Style Anchor)
              </span>
              {styleAnchorUrl && (
                <button
                  type="button"
                  onClick={handleClearStyleAnchor}
                  className="text-[11px] text-slate-500 hover:text-rose-600 dark:hover:text-rose-400"
                >
                  Gỡ ảnh
                </button>
              )}
            </div>
            <div className="aspect-video w-full rounded-lg border border-slate-200 dark:border-[#2B3342] bg-slate-100 dark:bg-[#0D1017] overflow-hidden flex items-center justify-center">
              {styleAnchorUrl ? (
                <img
                  src={styleAnchorUrl}
                  alt="Ảnh Neo Phong cách kênh"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="text-center px-3">
                  <Layers className="w-5 h-5 mx-auto text-slate-400 dark:text-slate-500 mb-1" />
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Dùng làm ảnh tham chiếu màu sắc (Gemini Image / Whisk Style / Midjourney --sref)
                  </p>
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => styleAnchorInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#1C2230] hover:bg-slate-50 dark:hover:bg-[#232A3B] px-2 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap"
              >
                <Upload className="w-3 h-3" />
                Tải ảnh Neo
              </button>
              <button
                type="button"
                onClick={handleGenerateStyleAnchorAi}
                disabled={generatingStyleAnchor}
                className="inline-flex items-center justify-center gap-1 rounded-md border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/10 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 px-2 py-1.5 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 whitespace-nowrap disabled:opacity-60"
              >
                {generatingStyleAnchor ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Sparkles className="w-3 h-3" />
                )}
                Tạo ảnh AI
              </button>
            </div>
            <button
              type="button"
              onClick={() =>
                handleCopyText(
                  buildMasterStyleAnchorPromptEn(styleDraft, aspectRatio),
                  'style-anchor-prompt',
                  'Đã sao chép Prompt tạo Ảnh Neo Phong cách.'
                )
              }
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-200 dark:border-[#2B3342] bg-slate-50 dark:bg-[#0D1017] hover:bg-slate-100 dark:hover:bg-[#1C2230] px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap"
            >
              {copiedId === 'style-anchor-prompt' ? (
                <Check className="w-3 h-3 text-emerald-500" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
              Chép Prompt tạo Style Anchor
            </button>
          </div>

          <div className="lg:col-span-2 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Tên gói phong cách kênh
                </label>
                <input
                  type="text"
                  data-testid="style-lock-name-input"
                  value={styleDraft.styleNameVi}
                  onChange={(e) => setStyleDraft((prev) => ({ ...prev, styleNameVi: e.target.value }))}
                  placeholder="VD: Điện ảnh gia đình ấm 35mm"
                  className="w-full rounded-lg border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#0D1017] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                />
              </div>
              <div className="flex items-end justify-end">
                {visualStyleGuideFallback.trim() && (
                  <button
                    type="button"
                    onClick={() =>
                      setStyleDraft((prev) => ({
                        ...prev,
                        enabled: true,
                        visualStyleEn: visualStyleGuideFallback.trim()
                      }))
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#2B3342] bg-slate-50 dark:bg-[#0D1017] hover:bg-slate-100 dark:hover:bg-[#1C2230] px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap"
                  >
                    <Sparkles className="w-3 h-3 text-indigo-500" />
                    Lấy từ Visual Style bản 6a
                  </button>
                )}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Phong cách hình ảnh cốt lõi (Visual Style EN)
              </label>
              <input
                type="text"
                data-testid="style-lock-visual-en-input"
                value={styleDraft.visualStyleEn}
                onChange={(e) => setStyleDraft((prev) => ({ ...prev, visualStyleEn: e.target.value }))}
                placeholder="Photorealistic cinematic drama, natural skin texture, grounded Vietnamese setting"
                className="w-full rounded-lg border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#0D1017] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Ống kính & chất máy quay (Camera & Lens EN)
                </label>
                <input
                  type="text"
                  data-testid="style-lock-camera-en-input"
                  value={styleDraft.cameraLensEn}
                  onChange={(e) => setStyleDraft((prev) => ({ ...prev, cameraLensEn: e.target.value }))}
                  placeholder="35mm prime cinema lens, shallow DOF, subtle Kodak 2383 grain"
                  className="w-full rounded-lg border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#0D1017] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Ánh sáng & chỉnh màu (Lighting & Color Grade EN)
                </label>
                <input
                  type="text"
                  data-testid="style-lock-lighting-en-input"
                  value={styleDraft.lightingColorGradeEn}
                  onChange={(e) =>
                    setStyleDraft((prev) => ({ ...prev, lightingColorGradeEn: e.target.value }))
                  }
                  placeholder="Warm 3200K tungsten key light, soft cool shadow fill, muted filmic highlights"
                  className="w-full rounded-lg border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#0D1017] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Phong cách cấm xuất hiện (Negative Style EN)
              </label>
              <input
                type="text"
                value={styleDraft.negativeStyleEn}
                onChange={(e) => setStyleDraft((prev) => ({ ...prev, negativeStyleEn: e.target.value }))}
                placeholder="anime, cartoon, 3D CGI plastic skin, oversaturated neon"
                className="w-full rounded-lg border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#0D1017] px-2.5 py-1.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
              />
            </div>

            <div className="flex items-center justify-end pt-1">
              <button
                type="submit"
                data-testid="style-lock-save-btn"
                disabled={savingStyle}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white px-4 py-1.5 text-xs font-medium whitespace-nowrap"
              >
                {savingStyle && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Lưu Khóa Phong cách & Tông màu
              </button>
            </div>
          </div>
        </form>
      </section>
    </div>
  );
};
