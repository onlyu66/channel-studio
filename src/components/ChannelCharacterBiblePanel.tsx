import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Edit3,
  Loader2,
  Lock,
  Maximize2,
  Plus,
  Trash2,
  Unlock,
  Upload,
  UserCheck,
  Users,
  Wand2,
  X
} from 'lucide-react';
import { fetchWithFirebaseAuth } from '../firebase';
import {
  buildCharacterSheetLocalKey,
  dataUrlToBlob,
  deleteCharacterSheetBlob,
  loadCharacterSheetObjectUrl,
  saveCharacterSheetBlob
} from '../services/characterAssetStore';
import { Channel, ChannelCharacter, SCHEMA_VERSION } from '../types/domain';
import {
  buildCharacterTurnaroundPromptEn,
  generateNextCharacterCode,
  normalizeCharacterCode,
  validateChannelCharacterInput
} from '../utils/characterContinuity';
import { readResponseJsonSafe } from '../utils/safeHttpJson';

export interface ChannelCharacterBiblePanelProps {
  channel: Channel;
  ownerId: string;
  characters: ChannelCharacter[];
  onSaveCharacter: (character: ChannelCharacter) => Promise<void>;
  onDeleteCharacter: (characterId: string) => Promise<void>;
  compact?: boolean;
}

interface CharacterFormState {
  id: string | null;
  code: string;
  name: string;
  roleVi: string;
  visualDnaVi: string;
  visualDnaEn: string;
  defaultOutfitEn: string;
  signaturePropsEn: string;
  negativeTraitsEn: string;
  isLocked: boolean;
  referenceSheetLocalKey: string | null;
  referenceSheetMimeType: string | null;
  referenceSheetSource: 'ai_turnaround' | 'uploaded' | null;
  pendingFileBlob: Blob | null;
  pendingPreviewUrl: string | null;
}

function createEmptyForm(existing: ChannelCharacter[]): CharacterFormState {
  return {
    id: null,
    code: generateNextCharacterCode(existing),
    name: '',
    roleVi: 'Nhân vật chính (Host)',
    visualDnaVi: '',
    visualDnaEn: '',
    defaultOutfitEn: '',
    signaturePropsEn: '',
    negativeTraitsEn: '',
    isLocked: true,
    referenceSheetLocalKey: null,
    referenceSheetMimeType: null,
    referenceSheetSource: null,
    pendingFileBlob: null,
    pendingPreviewUrl: null
  };
}

export const ChannelCharacterBiblePanel: React.FC<ChannelCharacterBiblePanelProps> = ({
  channel,
  ownerId,
  characters,
  onSaveCharacter,
  onDeleteCharacter,
  compact = false
}) => {
  const [sheetUrls, setSheetUrls] = useState<Record<string, string>>({});
  const [editorOpen, setEditorOpen] = useState(false);
  const [form, setForm] = useState<CharacterFormState>(() => createEmptyForm(characters));
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [generatingCharId, setGeneratingCharId] = useState<string | null>(null);
  const [isGeneratingInForm, setIsGeneratingInForm] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [lightboxChar, setLightboxChar] = useState<ChannelCharacter | null>(null);

  // Load IndexedDB preview object URLs for all characters in this channel
  const refreshPreviewUrls = useCallback(async () => {
    const entries: Record<string, string> = {};
    for (const ch of characters) {
      if (ch.referenceSheetLocalKey) {
        const url = await loadCharacterSheetObjectUrl(ch.referenceSheetLocalKey);
        if (url) {
          entries[ch.id] = url;
        }
      }
    }
    setSheetUrls(entries);
  }, [characters]);

  useEffect(() => {
    void refreshPreviewUrls();
  }, [refreshPreviewUrls]);

  const openCreateForm = () => {
    setForm(createEmptyForm(characters));
    setFormErrors([]);
    setNotice(null);
    setEditorOpen(true);
  };

  const openEditForm = (ch: ChannelCharacter) => {
    setForm({
      id: ch.id,
      code: ch.code,
      name: ch.name,
      roleVi: ch.roleVi || '',
      visualDnaVi: ch.visualDnaVi || '',
      visualDnaEn: ch.visualDnaEn || '',
      defaultOutfitEn: ch.defaultOutfitEn || '',
      signaturePropsEn: ch.signaturePropsEn || '',
      negativeTraitsEn: ch.negativeTraitsEn || '',
      isLocked: ch.isLocked,
      referenceSheetLocalKey: ch.referenceSheetLocalKey || null,
      referenceSheetMimeType: ch.referenceSheetMimeType || null,
      referenceSheetSource: ch.referenceSheetSource || null,
      pendingFileBlob: null,
      pendingPreviewUrl: sheetUrls[ch.id] || null
    });
    setFormErrors([]);
    setNotice(null);
    setEditorOpen(true);
  };

  const handleUploadInForm = (file: File | null) => {
    if (!file) return;
    const previewUrl = URL.createObjectURL(file);
    setForm((prev) => ({
      ...prev,
      pendingFileBlob: file,
      pendingPreviewUrl: previewUrl,
      referenceSheetMimeType: file.type || 'image/png',
      referenceSheetSource: 'uploaded'
    }));
  };

  const handleGenerateTurnaroundInForm = async () => {
    const check = validateChannelCharacterInput({
      name: form.name,
      code: form.code,
      visualDnaEn: form.visualDnaEn,
      visualDnaVi: form.visualDnaVi
    });
    if (!check.valid) {
      setFormErrors(check.errors);
      return;
    }
    setFormErrors([]);
    setNotice(null);
    setIsGeneratingInForm(true);
    try {
      const normalizedCode = normalizeCharacterCode(form.code, characters.length + 1);
      const promptEn = buildCharacterTurnaroundPromptEn({
        code: normalizedCode,
        name: form.name.trim(),
        visualDnaVi: form.visualDnaVi.trim(),
        visualDnaEn: form.visualDnaEn.trim() || form.visualDnaVi.trim(),
        defaultOutfitEn: form.defaultOutfitEn.trim(),
        signaturePropsEn: form.signaturePropsEn.trim() || undefined,
        negativeTraitsEn: form.negativeTraitsEn.trim() || undefined
      });

      const res = await fetchWithFirebaseAuth('/api/media/image', {
        method: 'POST',
        body: JSON.stringify({
          channelId: channel.id,
          itemId: 'character_bible',
          slotKey: `char_${normalizedCode.toLowerCase()}_turnaround`,
          sceneNumber: 0,
          aspectRatio: '16:9',
          imageSize: '1K',
          provider: 'gemini',
          promptEn
        })
      });
      const parsed = await readResponseJsonSafe<{
        dataUrl?: string;
        mimeType?: string;
        error?: string;
      }>(res, 'Gemini Image API');

      if (!parsed.ok || !res.ok || !parsed.data.dataUrl) {
        throw new Error(
          (!parsed.ok ? parsed.error : parsed.data.error) ||
            'Không thể tạo ảnh 3 góc nhân vật lúc này.'
        );
      }

      const blob = dataUrlToBlob(parsed.data.dataUrl);
      const previewUrl = URL.createObjectURL(blob);
      setForm((prev) => ({
        ...prev,
        code: normalizedCode,
        pendingFileBlob: blob,
        pendingPreviewUrl: previewUrl,
        referenceSheetMimeType: parsed.data.mimeType || blob.type || 'image/png',
        referenceSheetSource: 'ai_turnaround',
        isLocked: true
      }));
      setNotice({
        type: 'success',
        text: `Đã tạo Ảnh chuẩn 3 góc (Turnaround Sheet) cho ${form.name.trim()}. Bấm "Lưu nhân vật" để khóa vào Thư viện Kênh.`
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Lỗi khi tạo ảnh chuẩn nhân vật.'
      });
    } finally {
      setIsGeneratingInForm(false);
    }
  };

  const handleSaveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateChannelCharacterInput({
      name: form.name,
      code: form.code,
      visualDnaEn: form.visualDnaEn,
      visualDnaVi: form.visualDnaVi
    });
    if (!check.valid) {
      setFormErrors(check.errors);
      return;
    }

    setFormErrors([]);
    setIsSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const charId =
        form.id ||
        `char_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const existing = characters.find((c) => c.id === charId);
      const normalizedCode = normalizeCharacterCode(form.code, characters.length + 1);

      let localKey = form.referenceSheetLocalKey;
      let mimeType = form.referenceSheetMimeType;
      let sheetSource = form.referenceSheetSource;

      if (form.pendingFileBlob) {
        localKey = buildCharacterSheetLocalKey(channel.id, charId);
        const freshUrl = await saveCharacterSheetBlob(localKey, form.pendingFileBlob);
        setSheetUrls((prev) => ({ ...prev, [charId]: freshUrl }));
        mimeType = form.pendingFileBlob.type || mimeType || 'image/png';
        sheetSource = sheetSource || 'uploaded';
      }

      const payload: ChannelCharacter = {
        id: charId,
        ownerId,
        channelId: channel.id,
        code: normalizedCode,
        name: form.name.trim(),
        roleVi: form.roleVi.trim() || 'Nhân vật chính',
        visualDnaVi: form.visualDnaVi.trim(),
        visualDnaEn: (form.visualDnaEn.trim() || form.visualDnaVi.trim()),
        defaultOutfitEn: form.defaultOutfitEn.trim(),
        ...(form.signaturePropsEn.trim() ? { signaturePropsEn: form.signaturePropsEn.trim() } : {}),
        ...(form.negativeTraitsEn.trim() ? { negativeTraitsEn: form.negativeTraitsEn.trim() } : {}),
        referenceSheetLocalKey: localKey || null,
        referenceSheetDriveFileId: existing?.referenceSheetDriveFileId || null,
        referenceSheetDriveUrl: existing?.referenceSheetDriveUrl || null,
        referenceSheetMimeType: mimeType || null,
        referenceSheetSource: sheetSource || null,
        isLocked: form.isLocked,
        schemaVersion: SCHEMA_VERSION,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso
      };

      await onSaveCharacter(payload);
      setEditorOpen(false);
      setNotice({
        type: 'success',
        text: `Đã lưu nhân vật ${payload.code} (${payload.name}) vào Thư viện Kênh.`
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không thể lưu hồ sơ nhân vật.'
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleQuickUploadForCharacter = async (ch: ChannelCharacter, file: File) => {
    try {
      const localKey = buildCharacterSheetLocalKey(channel.id, ch.id);
      const url = await saveCharacterSheetBlob(localKey, file);
      setSheetUrls((prev) => ({ ...prev, [ch.id]: url }));
      await onSaveCharacter({
        ...ch,
        referenceSheetLocalKey: localKey,
        referenceSheetMimeType: file.type || 'image/png',
        referenceSheetSource: 'uploaded',
        isLocked: true,
        updatedAt: new Date().toISOString()
      });
      setNotice({
        type: 'success',
        text: `Đã tải và khóa ảnh chuẩn cho ${ch.code} (${ch.name}).`
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không thể tải ảnh nhân vật.'
      });
    }
  };

  const handleQuickGenerateTurnaroundForCharacter = async (ch: ChannelCharacter) => {
    setGeneratingCharId(ch.id);
    setNotice(null);
    try {
      const promptEn = buildCharacterTurnaroundPromptEn(ch);
      const res = await fetchWithFirebaseAuth('/api/media/image', {
        method: 'POST',
        body: JSON.stringify({
          channelId: channel.id,
          itemId: 'character_bible',
          slotKey: `char_${ch.code.toLowerCase()}_turnaround`,
          sceneNumber: 0,
          aspectRatio: '16:9',
          imageSize: '1K',
          provider: 'gemini',
          promptEn
        })
      });
      const parsed = await readResponseJsonSafe<{
        dataUrl?: string;
        mimeType?: string;
        error?: string;
      }>(res, 'Gemini Image API');
      if (!parsed.ok || !res.ok || !parsed.data.dataUrl) {
        throw new Error(
          (!parsed.ok ? parsed.error : parsed.data.error) ||
            'Không thể tạo ảnh chuẩn 3 góc cho nhân vật này.'
        );
      }
      const blob = dataUrlToBlob(parsed.data.dataUrl);
      const localKey = buildCharacterSheetLocalKey(channel.id, ch.id);
      const url = await saveCharacterSheetBlob(localKey, blob);
      setSheetUrls((prev) => ({ ...prev, [ch.id]: url }));
      await onSaveCharacter({
        ...ch,
        referenceSheetLocalKey: localKey,
        referenceSheetMimeType: parsed.data.mimeType || blob.type || 'image/png',
        referenceSheetSource: 'ai_turnaround',
        isLocked: true,
        updatedAt: new Date().toISOString()
      });
      setNotice({
        type: 'success',
        text: `Đã tạo và khóa Ảnh chuẩn 3 góc cho ${ch.code} (${ch.name}).`
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Lỗi tạo ảnh chuẩn 3 góc.'
      });
    } finally {
      setGeneratingCharId(null);
    }
  };

  const handleToggleLock = async (ch: ChannelCharacter) => {
    await onSaveCharacter({
      ...ch,
      isLocked: !ch.isLocked,
      updatedAt: new Date().toISOString()
    });
  };

  const handleConfirmDelete = async (ch: ChannelCharacter) => {
    setConfirmDeleteId(null);
    if (ch.referenceSheetLocalKey) {
      await deleteCharacterSheetBlob(ch.referenceSheetLocalKey);
    }
    await onDeleteCharacter(ch.id);
    setNotice({
      type: 'success',
      text: `Đã xóa nhân vật ${ch.code} (${ch.name}) khỏi Thư viện Kênh.`
    });
  };

  const lockedReadyCount = characters.filter(
    (c) => c.isLocked && Boolean(sheetUrls[c.id] || c.referenceSheetLocalKey)
  ).length;

  return (
    <section
      data-testid="channel-character-bible-panel"
      aria-label="Thư viện Nhân vật của Kênh (Character Bible)"
      className={`bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl ${
        compact ? 'p-4 space-y-3' : 'p-5 space-y-4'
      }`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-[#2A3240] pb-3.5">
        <div className="space-y-1 min-w-0">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Users className="w-4 h-4 text-slate-500 dark:text-[#8B98AB]" />
            <span>Thư viện Nhân vật Kênh (Character Bible)</span>
          </h3>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-[#8B98AB] tabular-nums">
            <span>{characters.length} nhân vật</span>
            <span aria-hidden="true">·</span>
            <span className="text-emerald-700 dark:text-emerald-300 font-medium">
              {lockedReadyCount} đã khóa Ảnh chuẩn
            </span>
            <span aria-hidden="true">·</span>
            <span>Tự động truyền sang Agent 6a, CleanFrame đa góc quay &amp; Video 6b</span>
          </div>
        </div>
        <button
          type="button"
          data-testid="character-bible-add-btn"
          onClick={openCreateForm}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-2xs transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Thêm nhân vật</span>
        </button>
      </div>

      {/* Status Notice */}
      {notice && (
        <div
          role="status"
          className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
            notice.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/35 text-emerald-900 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-500/15 border-rose-200 dark:border-rose-500/35 text-rose-900 dark:text-rose-200'
          }`}
        >
          <span className="flex items-center gap-1.5">
            {notice.type === 'success' ? (
              <Check className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{notice.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Đóng thông báo"
            className="p-0.5 opacity-70 hover:opacity-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Add / Edit Character Form */}
      {editorOpen && (
        <form
          data-testid="character-bible-editor-form"
          onSubmit={handleSaveSubmit}
          className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#1C222D]/70 p-4 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {form.id ? `Chỉnh sửa nhân vật ${form.code}` : 'Thêm nhân vật mới vào Thư viện Kênh'}
            </h4>
            <button
              type="button"
              onClick={() => setEditorOpen(false)}
              aria-label="Đóng biểu mẫu nhân vật"
              className="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 rounded"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {formErrors.length > 0 && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-500/35 bg-rose-50 dark:bg-rose-500/15 p-2.5 text-xs text-rose-800 dark:text-rose-200 space-y-1">
              {formErrors.map((err) => (
                <p key={err} className="flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{err}</span>
                </p>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label
                htmlFor="char-code-input"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Mã nhân vật (dùng trong kịch bản)
              </label>
              <input
                id="char-code-input"
                type="text"
                value={form.code}
                onChange={(e) => setForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                placeholder="CHAR_01"
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>
            <div>
              <label
                htmlFor="char-name-input"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Tên nhân vật *
              </label>
              <input
                id="char-name-input"
                type="text"
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="Ví dụ: Minh Anh"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>
            <div>
              <label
                htmlFor="char-role-input"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Vai trò trong kênh
              </label>
              <input
                id="char-role-input"
                type="text"
                value={form.roleVi}
                onChange={(e) => setForm((p) => ({ ...p, roleVi: e.target.value }))}
                placeholder="Host / Chuyên gia / Khách mời"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="char-dna-vi"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Mô tả ngoại hình cố định (Tiếng Việt)
              </label>
              <textarea
                id="char-dna-vi"
                rows={3}
                value={form.visualDnaVi}
                onChange={(e) => setForm((p) => ({ ...p, visualDnaVi: e.target.value }))}
                placeholder="Ví dụ: Nữ Việt Nam 26 tuổi, tóc bob đen ngang vai, mắt nâu ấm, nụ cười thân thiện, vóc dáng thon gọn..."
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>
            <div>
              <label
                htmlFor="char-dna-en"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Visual DNA khóa cứng (Tiếng Anh cho AI ảnh &amp; video) *
              </label>
              <textarea
                id="char-dna-en"
                rows={3}
                value={form.visualDnaEn}
                onChange={(e) => setForm((p) => ({ ...p, visualDnaEn: e.target.value }))}
                placeholder="26yo Vietnamese woman, sleek black chin-length bob hair, warm brown eyes, natural light skin, slim build..."
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label
                htmlFor="char-outfit-en"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Trang phục mặc định (English)
              </label>
              <input
                id="char-outfit-en"
                type="text"
                value={form.defaultOutfitEn}
                onChange={(e) => setForm((p) => ({ ...p, defaultOutfitEn: e.target.value }))}
                placeholder="cream linen blazer over white tee, gold earrings"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>
            <div>
              <label
                htmlFor="char-props-en"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Phụ kiện / Đạo cụ nhận diện
              </label>
              <input
                id="char-props-en"
                type="text"
                value={form.signaturePropsEn}
                onChange={(e) => setForm((p) => ({ ...p, signaturePropsEn: e.target.value }))}
                placeholder="silver wristwatch, round tortoise glasses"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>
            <div>
              <label
                htmlFor="char-neg-en"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Tránh biến đổi (Negative traits)
              </label>
              <input
                id="char-neg-en"
                type="text"
                value={form.negativeTraitsEn}
                onChange={(e) => setForm((p) => ({ ...p, negativeTraitsEn: e.target.value }))}
                placeholder="no beard, no dyed hair, no heavy makeup"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>
          </div>

          {/* Reference Sheet Upload / AI Generate */}
          <div className="pt-2 border-t border-slate-200 dark:border-[#2A3240] grid grid-cols-1 md:grid-cols-[220px_1fr] gap-4 items-center">
            <div className="h-[132px] rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-900/95 flex items-center justify-center overflow-hidden">
              {form.pendingPreviewUrl ? (
                <img
                  src={form.pendingPreviewUrl}
                  alt={`Ảnh chuẩn ${form.name || form.code}`}
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <div className="text-center px-3 text-[11px] text-slate-400">
                  Chưa có Ảnh chuẩn 3 góc (Turnaround Sheet)
                </div>
              )}
            </div>

            <div className="space-y-2.5">
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Khởi tạo ảnh mẫu chuẩn (3 góc: chính diện · góc 3/4 · góc nghiêng) bằng Gemini Image hoặc tải ảnh chân dung sẵn có từ máy để khóa khuôn mặt xuyên suốt các góc quay.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isGeneratingInForm}
                  data-testid="char-form-ai-generate-btn"
                  onClick={() => void handleGenerateTurnaroundInForm()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg transition-colors"
                >
                  {isGeneratingInForm ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="w-3.5 h-3.5" />
                  )}
                  <span>{isGeneratingInForm ? 'Đang tạo 3 góc...' : 'AI tạo ảnh chuẩn 3 góc'}</span>
                </button>

                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] hover:bg-slate-50 dark:hover:bg-[#1F2631] rounded-lg cursor-pointer transition-colors">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Tải ảnh lên từ máy</span>
                  <input
                    type="file"
                    data-testid="char-form-upload-input"
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0] || null;
                      handleUploadInForm(file);
                      e.target.value = '';
                    }}
                  />
                </label>

                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer ml-1">
                  <input
                    type="checkbox"
                    data-testid="char-form-lock-checkbox"
                    checked={form.isLocked}
                    onChange={(e) => setForm((p) => ({ ...p, isLocked: e.target.checked }))}
                    className="w-3.5 h-3.5 rounded border-slate-300"
                  />
                  <span>Khóa làm Ảnh Chuẩn cho kênh</span>
                </label>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-[#2A3240]">
            <button
              type="button"
              onClick={() => setEditorOpen(false)}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSaving}
              data-testid="char-form-save-btn"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg"
            >
              {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              <span>{form.id ? 'Cập nhật nhân vật' : 'Lưu vào Thư viện Kênh'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Character Grid / Empty State */}
      {characters.length === 0 && !editorOpen ? (
        <div
          data-testid="character-bible-empty"
          className="rounded-lg border border-dashed border-slate-300 dark:border-[#394457] bg-slate-50/60 dark:bg-[#1C222D]/60 p-6 text-center space-y-2.5"
        >
          <UserCheck className="w-6 h-6 text-slate-400 mx-auto" />
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            Kênh này chưa có nhân vật cố định nào
          </p>
          <p className="text-xs text-slate-500 dark:text-[#8B98AB] max-w-lg mx-auto">
            Tạo hồ sơ nhân vật (CHAR_01, CHAR_02...) kèm ảnh chuẩn 3 góc để đồng nhất khuôn mặt, kiểu tóc và trang phục khi quay nhiều góc máy (1A, 1B, 1C) xuyên suốt các bài đăng.
          </p>
          <button
            type="button"
            onClick={openCreateForm}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Tạo nhân vật đầu tiên</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {characters.map((ch) => {
            const previewUrl = sheetUrls[ch.id] || null;
            const isGen = generatingCharId === ch.id;
            const hasSheet = Boolean(previewUrl || ch.referenceSheetLocalKey);

            return (
              <article
                key={ch.id}
                data-testid={`character-card-${ch.code}`}
                className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] overflow-hidden flex flex-col justify-between"
              >
                <div className="p-3 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs">
                        <span className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                          {ch.code}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                          ·
                        </span>
                        <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {ch.name}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-[#8B98AB] truncate mt-0.5">
                        {ch.roleVi || 'Nhân vật kênh'}
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-medium whitespace-nowrap shrink-0 ${
                        ch.isLocked && hasSheet
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          ch.isLocked && hasSheet ? 'bg-emerald-500' : 'bg-amber-500'
                        }`}
                      />
                      <span>
                        {ch.isLocked && hasSheet
                          ? 'Đã khóa chuẩn'
                          : hasSheet
                            ? 'Chưa khóa'
                            : 'Thiếu ảnh chuẩn'}
                      </span>
                    </span>
                  </div>

                  {/* Reference Sheet Preview */}
                  <div className="relative h-[132px] rounded-md bg-slate-900/95 border border-slate-200 dark:border-[#2A3240] flex items-center justify-center overflow-hidden">
                    {isGen ? (
                      <div className="flex flex-col items-center gap-1.5 text-slate-200 text-xs">
                        <Loader2 className="w-5 h-5 animate-spin text-indigo-400" />
                        <span>Đang vẽ 3 góc chuẩn...</span>
                      </div>
                    ) : previewUrl ? (
                      <>
                        <img
                          src={previewUrl}
                          alt={`Ảnh chuẩn ${ch.code} - ${ch.name}`}
                          className="max-h-full max-w-full object-contain"
                        />
                        <button
                          type="button"
                          onClick={() => setLightboxChar(ch)}
                          aria-label={`Phóng to ảnh chuẩn ${ch.name}`}
                          className="absolute bottom-1.5 right-1.5 p-1 rounded bg-slate-950/80 hover:bg-indigo-600 text-white"
                        >
                          <Maximize2 className="w-3 h-3" />
                        </button>
                      </>
                    ) : (
                      <div className="text-center px-3 text-[11px] text-slate-400">
                        Chưa có Ảnh chuẩn 3 góc
                      </div>
                    )}
                  </div>

                  {/* Visual DNA Summary */}
                  <div className="space-y-1 text-[11px]">
                    <p
                      className="text-slate-700 dark:text-slate-300 line-clamp-2"
                      title={ch.visualDnaEn || ch.visualDnaVi}
                    >
                      {ch.visualDnaVi || ch.visualDnaEn}
                    </p>
                    {ch.defaultOutfitEn && (
                      <p className="font-mono text-[10px] text-slate-500 dark:text-[#8B98AB] truncate">
                        Outfit: {ch.defaultOutfitEn}
                      </p>
                    )}
                  </div>
                </div>

                {/* Card Actions */}
                <div className="px-3 py-2 bg-slate-50 dark:bg-[#1C222D] border-t border-slate-100 dark:border-[#212836] flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={isGen}
                      onClick={() => void handleQuickGenerateTurnaroundForCharacter(ch)}
                      aria-label={`AI tạo ảnh 3 góc cho ${ch.name}`}
                      title="AI tạo ảnh chuẩn 3 góc (Gemini Image)"
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] hover:bg-indigo-50 dark:hover:bg-indigo-500/15 rounded"
                    >
                      <Wand2 className="w-3 h-3" />
                      <span>Tạo 3 góc</span>
                    </button>

                    <label
                      aria-label={`Tải ảnh chuẩn lên cho ${ch.name}`}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] hover:bg-slate-100 dark:hover:bg-[#252E3D] rounded cursor-pointer"
                    >
                      <Upload className="w-3 h-3" />
                      <span>Tải ảnh</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="sr-only"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handleQuickUploadForCharacter(ch, file);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleToggleLock(ch)}
                      aria-label={ch.isLocked ? `Mở khóa ${ch.name}` : `Khóa ảnh chuẩn ${ch.name}`}
                      title={ch.isLocked ? 'Đang khóa làm Ảnh Chuẩn' : 'Bấm để khóa làm Ảnh Chuẩn'}
                      className={`p-1.5 rounded border transition-colors ${
                        ch.isLocked
                          ? 'text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/35 bg-emerald-50/70 dark:bg-emerald-500/15'
                          : 'text-slate-500 border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22]'
                      }`}
                    >
                      {ch.isLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditForm(ch)}
                      aria-label={`Sửa nhân vật ${ch.name}`}
                      className="p-1.5 rounded border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] text-slate-600 dark:text-slate-300 hover:text-slate-900"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(ch.id)}
                      aria-label={`Xóa nhân vật ${ch.name}`}
                      className="p-1.5 rounded border border-rose-200 dark:border-rose-500/35 bg-rose-50/60 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400 hover:bg-rose-100"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {confirmDeleteId === ch.id && (
                  <div className="px-3 py-2 bg-rose-50 dark:bg-rose-500/15 border-t border-rose-200 dark:border-rose-500/35 flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-rose-800 dark:text-rose-200 font-medium">
                      Xóa {ch.code}?
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleConfirmDelete(ch)}
                        className="px-2 py-0.5 rounded bg-rose-600 text-white font-semibold"
                      >
                        Xóa
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2 py-0.5 rounded bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] text-slate-700 dark:text-slate-300"
                      >
                        Hủy
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Lightbox Modal */}
      {lightboxChar && sheetUrls[lightboxChar.id] && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Xem lớn ảnh chuẩn ${lightboxChar.name}`}
          className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4"
          onClick={() => setLightboxChar(null)}
        >
          <div
            className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl max-w-3xl w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-[#2A3240] flex items-center justify-between">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                <span className="font-mono">{lightboxChar.code}</span> · {lightboxChar.name}
              </div>
              <button
                type="button"
                onClick={() => setLightboxChar(null)}
                aria-label="Đóng cửa sổ xem lớn"
                className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 bg-slate-950 flex items-center justify-center max-h-[70vh]">
              <img
                src={sheetUrls[lightboxChar.id]}
                alt={lightboxChar.name}
                className="max-h-[65vh] max-w-full object-contain"
              />
            </div>
            <div className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400 font-mono border-t border-slate-200 dark:border-[#2A3240]">
              {lightboxChar.visualDnaEn}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
