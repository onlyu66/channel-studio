import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileJson,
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
import {
  StyleLockAiContext,
  buildStyleLockAiEditPrompt,
  diffStyleLockImport,
  exportStyleLockToJson,
  mergeStyleLockImport,
  parseStyleLockImportJson
} from '../utils/styleLockJsonHelper';

interface ChannelLocationBiblePanelProps {
  channelId: string;
  ownerId: string;
  locations: ChannelLocation[];
  onSaveLocation: (location: ChannelLocation) => Promise<void>;
  onDeleteLocation: (locationId: string) => Promise<void>;
  styleLock: ChannelStyleLock | null;
  onSaveStyleLock: (styleLock: ChannelStyleLock) => Promise<void>;
  channelContext?: StyleLockAiContext;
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
  channelContext,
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

  // Round-Trip JSON state cho Khóa Phong cách & Tông màu toàn tập
  const [styleCopyFeedback, setStyleCopyFeedback] = useState<'json' | 'prompt' | null>(null);
  const [showStyleImportModal, setShowStyleImportModal] = useState(false);
  const [styleImportRawText, setStyleImportRawText] = useState('');
  const [styleImportAppliedNotice, setStyleImportAppliedNotice] = useState<string | null>(null);

  const plateInputRef = useRef<HTMLInputElement | null>(null);
  const styleAnchorInputRef = useRef<HTMLInputElement | null>(null);
  const styleImportFileInputRef = useRef<HTMLInputElement | null>(null);
  const styleCopyTimerRef = useRef<number | null>(null);
  const styleNoticeTimerRef = useRef<number | null>(null);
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

  const copyToClipboardSafe = useCallback(async (text: string): Promise<boolean> => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fallback bên dưới cho môi trường iframe
    }
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', 'true');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      textarea.style.pointerEvents = 'none';
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand('copy');
      document.body.removeChild(textarea);
      return copied;
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    if (!showStyleImportModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setShowStyleImportModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showStyleImportModal]);

  useEffect(() => {
    return () => {
      if (styleCopyTimerRef.current !== null) {
        window.clearTimeout(styleCopyTimerRef.current);
      }
      if (styleNoticeTimerRef.current !== null) {
        window.clearTimeout(styleNoticeTimerRef.current);
      }
    };
  }, []);

  const flashStyleCopyFeedback = useCallback((kind: 'json' | 'prompt') => {
    setStyleCopyFeedback(kind);
    if (styleCopyTimerRef.current !== null) {
      window.clearTimeout(styleCopyTimerRef.current);
    }
    styleCopyTimerRef.current = window.setTimeout(() => {
      styleCopyTimerRef.current = null;
      setStyleCopyFeedback(null);
    }, 2000);
  }, []);

  const handleCopyStyleLockJson = useCallback(async () => {
    const json = exportStyleLockToJson(styleDraft);
    const ok = await copyToClipboardSafe(json);
    if (ok) {
      flashStyleCopyFeedback('json');
      onToast?.('Đã sao chép JSON Khóa Phong cách & Tông màu (đã lọc bỏ ảnh/Drive).', 'success');
    } else {
      onToast?.('Không thể sao chép vào khay nhớ tạm.', 'error');
    }
  }, [styleDraft, copyToClipboardSafe, flashStyleCopyFeedback, onToast]);

  const handleCopyStyleLockAiPrompt = useCallback(async () => {
    const promptText = buildStyleLockAiEditPrompt(styleDraft, channelContext);
    const ok = await copyToClipboardSafe(promptText);
    if (ok) {
      flashStyleCopyFeedback('prompt');
      onToast?.('Đã sao chép Prompt + JSON Khóa Phong cách để dán sang AI ngoài.', 'success');
    } else {
      onToast?.('Không thể sao chép vào khay nhớ tạm.', 'error');
    }
  }, [styleDraft, channelContext, copyToClipboardSafe, flashStyleCopyFeedback, onToast]);

  const handleDownloadCurrentStyleLockJson = useCallback(() => {
    const json = exportStyleLockToJson(styleDraft);
    const rawSlugSource = channelContext?.name || styleDraft.styleNameVi || 'style-lock';
    const slug =
      rawSlugSource
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'style-lock';
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `style-lock-${slug}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [styleDraft, channelContext?.name]);

  const styleImportPreview = useMemo(() => {
    if (!showStyleImportModal || !styleImportRawText.trim()) return null;
    const parsed = parseStyleLockImportJson(styleImportRawText);
    const diffs = parsed.ok ? diffStyleLockImport(styleDraft, parsed.patch) : [];
    return { parsed, diffs };
  }, [showStyleImportModal, styleImportRawText, styleDraft]);

  const handleStyleImportFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setStyleImportRawText(reader.result);
      }
    };
    reader.readAsText(file, 'utf-8');
  }, []);

  const handleApplyImportedStyleLock = useCallback(() => {
    if (!styleImportPreview || !styleImportPreview.parsed.ok || styleImportPreview.diffs.length === 0) {
      return;
    }
    const merged = mergeStyleLockImport(styleDraft, styleImportPreview.parsed.patch);
    const changeCount = styleImportPreview.diffs.length;
    setStyleDraft(merged);
    setShowStyleImportModal(false);
    setStyleImportRawText('');

    setStyleImportAppliedNotice(
      `Đã áp dụng ${changeCount} thay đổi vào biểu mẫu Khóa Phong cách (đã bảo toàn Ảnh Neo & trường cũ) — hãy kiểm tra lại và bấm "Lưu Khóa Phong cách & Tông màu".`
    );
    if (styleNoticeTimerRef.current !== null) {
      window.clearTimeout(styleNoticeTimerRef.current);
    }
    styleNoticeTimerRef.current = window.setTimeout(() => {
      styleNoticeTimerRef.current = null;
      setStyleImportAppliedNotice(null);
    }, 8000);
    onToast?.(
      `Đã điền ${changeCount} thay đổi vào biểu mẫu Khóa Phong cách — bấm "Lưu Khóa Phong cách & Tông màu" để lưu.`,
      'info'
    );
  }, [styleImportPreview, styleDraft, onToast]);

  const handleCopyText = async (text: string, key: string, successMsg: string) => {
    const ok = await copyToClipboardSafe(text);
    if (ok) {
      setCopiedId(key);
      setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 1800);
      onToast?.(successMsg, 'success');
    } else {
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

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="style-lock-copy-json-btn"
              onClick={handleCopyStyleLockJson}
              title="Sao chép JSON Khóa Phong cách hiện tại (chỉ gồm 6 trường phong cách, không gồm Ảnh Neo/Drive)"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#1C2230] hover:bg-slate-50 dark:hover:bg-[#232A3B] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
            >
              {styleCopyFeedback === 'json' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span className="text-emerald-700 dark:text-emerald-400">Đã copy</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy JSON</span>
                </>
              )}
            </button>

            <button
              type="button"
              data-testid="style-lock-copy-ai-prompt-btn"
              onClick={handleCopyStyleLockAiPrompt}
              title="Sao chép Prompt hướng dẫn + ngữ cảnh kênh + JSON hiện tại để dán sang AI ngoài tinh chỉnh"
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 dark:border-indigo-500/35 bg-indigo-50/70 dark:bg-indigo-500/10 hover:bg-indigo-100/80 dark:hover:bg-indigo-500/20 px-2.5 py-1.5 text-xs font-medium text-indigo-700 dark:text-indigo-300 transition-colors whitespace-nowrap"
            >
              {styleCopyFeedback === 'prompt' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span className="text-emerald-700 dark:text-emerald-400">Đã copy prompt</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Copy cho AI sửa</span>
                </>
              )}
            </button>

            <button
              type="button"
              data-testid="style-lock-import-json-btn"
              onClick={() => {
                setStyleImportRawText('');
                setShowStyleImportModal(true);
              }}
              title="Dán phản hồi JSON từ AI ngoài hoặc tải tệp .json kèm bảng xem trước thay đổi"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#1C2230] hover:bg-slate-50 dark:hover:bg-[#232A3B] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import JSON</span>
            </button>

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
        </div>

        {styleImportAppliedNotice && (
          <div
            data-testid="style-lock-import-applied-notice"
            className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-emerald-200 dark:border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span>{styleImportAppliedNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setStyleImportAppliedNotice(null)}
              aria-label="Đóng thông báo áp dụng JSON Khóa Phong cách"
              className="p-0.5 text-emerald-700/70 hover:text-emerald-900 dark:text-emerald-300/70 dark:hover:text-emerald-100 rounded"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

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
                data-testid="style-lock-negative-en-input"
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

      {/* Modal Import JSON cho Khóa Phong cách & Tông màu toàn tập */}
      {showStyleImportModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Import JSON Khóa Phong cách & Tông màu"
          data-testid="style-lock-import-modal"
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/55 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowStyleImportModal(false);
            }
          }}
        >
          <div
            className="w-full max-w-3xl max-h-[88vh] bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-2xl shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-[#2A3240]">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <FileJson className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span>
                    Import JSON Khóa Phong cách
                    {channelContext?.name ? ` · ${channelContext.name}` : ''}
                  </span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-[#8B98AB] mt-0.5">
                  Dán nguyên phản hồi từ AI ngoài (tự bóc khối JSON) hoặc tải tệp .json. Chỉ gộp 6 trường phong cách hợp lệ, bảo toàn 100% Ảnh Neo, Google Drive &amp; trường cũ.
                </p>
              </div>
              <button
                type="button"
                aria-label="Đóng cửa sổ Import JSON Khóa Phong cách"
                onClick={() => setShowStyleImportModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#252E3D]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={styleImportFileInputRef}
                    type="file"
                    accept=".json,application/json,text/plain"
                    onChange={handleStyleImportFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    data-testid="style-lock-import-file-btn"
                    onClick={() => styleImportFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#1C2230] hover:bg-slate-50 dark:hover:bg-[#232A3B] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Tải tệp .json
                  </button>
                  <button
                    type="button"
                    data-testid="style-lock-download-json-btn"
                    onClick={handleDownloadCurrentStyleLockJson}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#1C2230] hover:bg-slate-50 dark:hover:bg-[#232A3B] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Tải .json hiện tại
                  </button>
                </div>

                {styleImportRawText.trim() && (
                  <button
                    type="button"
                    onClick={() => setStyleImportRawText('')}
                    className="text-xs text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                  >
                    Xóa nội dung
                  </button>
                )}
              </div>

              <div>
                <textarea
                  rows={6}
                  data-testid="style-lock-import-textarea"
                  value={styleImportRawText}
                  onChange={(e) => setStyleImportRawText(e.target.value)}
                  placeholder={'Dán JSON hoặc nguyên đoạn trả lời từ ChatGPT / Claude / Gemini (có thể bọc ```json ... ``` hoặc { "styleLock": { ... } })...'}
                  className="w-full rounded-xl border border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#0D1017] px-3 py-2.5 font-mono text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                />
              </div>

              {styleImportPreview && !styleImportPreview.parsed.ok && (
                <div
                  data-testid="style-lock-import-error"
                  className="flex items-start gap-2 rounded-xl border border-rose-200 dark:border-rose-500/35 bg-rose-50 dark:bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{styleImportPreview.parsed.errorVi}</span>
                </div>
              )}

              {styleImportPreview &&
                styleImportPreview.parsed.ok &&
                (styleImportPreview.parsed.ignoredUnknownKeys.length > 0 ||
                  styleImportPreview.parsed.normalizedNotes.length > 0) && (
                  <div
                    data-testid="style-lock-import-warnings"
                    className="rounded-xl border border-amber-200 dark:border-amber-500/35 bg-amber-50/80 dark:bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200 space-y-1.5"
                  >
                    {styleImportPreview.parsed.ignoredUnknownKeys.length > 0 && (
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                        <span>
                          <strong className="font-semibold">
                            Đã bảo vệ &amp; bỏ qua key Ảnh/Drive/ngoài whitelist:
                          </strong>{' '}
                          <span className="font-mono text-[11px]">
                            {styleImportPreview.parsed.ignoredUnknownKeys.join(', ')}
                          </span>
                        </span>
                      </div>
                    )}
                    {styleImportPreview.parsed.normalizedNotes.length > 0 && (
                      <div>
                        <p className="font-semibold">Tự động chuẩn hóa:</p>
                        <ul className="list-disc pl-5 mt-0.5 space-y-0.5 text-[11px]">
                          {styleImportPreview.parsed.normalizedNotes.map((note, idx) => (
                            <li key={idx}>{note}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}

              {styleImportPreview && styleImportPreview.parsed.ok && (
                <div>
                  {styleImportPreview.diffs.length > 0 ? (
                    <div className="rounded-xl border border-slate-200 dark:border-[#2A3240] overflow-hidden">
                      <div className="flex items-center justify-between px-3.5 py-2 bg-slate-50 dark:bg-[#0D1017] border-b border-slate-200 dark:border-[#2A3240]">
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                          Xem trước thay đổi (Cũ → Mới)
                        </span>
                        <span className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                          {styleImportPreview.diffs.length} trường sẽ cập nhật
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        <table
                          data-testid="style-lock-import-diff-table"
                          className="w-full text-left text-xs border-collapse"
                        >
                          <thead>
                            <tr className="border-b border-slate-200 dark:border-[#2A3240] text-[11px] text-slate-500 dark:text-slate-400">
                              <th className="py-2 px-3 font-medium w-[26%]">Trường</th>
                              <th className="py-2 px-3 font-medium w-[37%]">Hiện tại (Cũ)</th>
                              <th className="py-2 px-3 font-medium w-[37%]">Sau khi áp dụng (Mới)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-[#222938]">
                            {styleImportPreview.diffs.map((row) => (
                              <tr key={row.field} className="align-top">
                                <td className="py-2 px-3">
                                  <div className="font-medium text-slate-800 dark:text-slate-200">
                                    {row.labelVi}
                                  </div>
                                  <div className="font-mono text-[10px] text-slate-400 dark:text-slate-500">
                                    {row.field}
                                  </div>
                                </td>
                                <td className="py-2 px-3 text-slate-500 dark:text-slate-400 break-words">
                                  {row.before}
                                </td>
                                <td className="py-2 px-3 text-emerald-700 dark:text-emerald-400 font-medium break-words">
                                  {row.after}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : (
                    <div
                      data-testid="style-lock-import-no-diff"
                      className="rounded-xl border border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#0D1017] px-3.5 py-3 text-xs text-slate-600 dark:text-slate-400"
                    >
                      JSON hợp lệ nhưng không có trường phong cách nào thay đổi so với biểu mẫu hiện tại.
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-[#2A3240] bg-slate-50/60 dark:bg-[#11151C]">
              <button
                type="button"
                onClick={() => setShowStyleImportModal(false)}
                className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#1C2230] hover:bg-slate-50 dark:hover:bg-[#232A3B] px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                Hủy
              </button>
              <button
                type="button"
                data-testid="style-lock-import-apply-btn"
                disabled={
                  !styleImportPreview ||
                  !styleImportPreview.parsed.ok ||
                  styleImportPreview.diffs.length === 0
                }
                onClick={handleApplyImportedStyleLock}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-45 disabled:cursor-not-allowed text-white px-4 py-1.5 text-xs font-medium transition-colors"
              >
                <Check className="w-3.5 h-3.5" />
                <span>
                  {styleImportPreview?.parsed.ok && styleImportPreview.diffs.length > 0
                    ? `Áp dụng vào Khóa Phong cách (${styleImportPreview.diffs.length} thay đổi)`
                    : 'Áp dụng vào Khóa Phong cách'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
