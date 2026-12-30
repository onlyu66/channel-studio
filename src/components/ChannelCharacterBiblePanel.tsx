import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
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
  buildCharacterPortraitLocalKey,
  buildCharacterSheetLocalKey,
  dataUrlToBlob,
  deleteCharacterSheetBlob,
  loadCharacterSheetObjectUrl,
  saveCharacterSheetBlob
} from '../services/characterAssetStore';
import { Channel, ChannelCharacter, SCHEMA_VERSION } from '../types/domain';
import {
  buildCharacterBodyTurnaroundPromptEn,
  buildCharacterPortraitPromptEn,
  buildExternalCharacterPromptEn,
  generateNextCharacterCode,
  normalizeCharacterCode,
  resolveConcreteCharacterVisualSpec,
  synthesizeDefaultVisualProfile,
  validateChannelCharacterInput
} from '../utils/characterContinuity';
import { readResponseJsonSafe } from '../utils/safeHttpJson';
import { auditImagePrompt, autoFixImagePrompt } from '../utils/imagePromptQuality';
import { CompactCharacterPromptAuditRow } from './PromptQualityInspector';

export interface ChannelCharacterBiblePanelProps {
  channel: Channel;
  ownerId: string;
  characters: ChannelCharacter[];
  onSaveCharacter: (character: ChannelCharacter) => Promise<void>;
  onDeleteCharacter: (characterId: string) => Promise<void>;
  compact?: boolean;
  initialEditCharacterId?: string | null;
  onConsumedInitialEdit?: () => void;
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
  voiceStyleVi: string;
  voiceAccentVi: string;
  voiceAccentEn: string;
  isLocked: boolean;
  // Phần 1: Ảnh Chân dung (3 góc cận mặt)
  portraitSheetLocalKey: string | null;
  portraitSheetMimeType: string | null;
  portraitSheetSource: 'ai_portrait' | 'uploaded' | null;
  pendingPortraitBlob: Blob | null;
  pendingPortraitPreviewUrl: string | null;
  // Phần 2: Ảnh Cơ thể / Toàn thân (3 góc toàn thân)
  referenceSheetLocalKey: string | null;
  referenceSheetMimeType: string | null;
  referenceSheetSource: 'ai_turnaround' | 'uploaded' | null;
  pendingFileBlob: Blob | null;
  pendingPreviewUrl: string | null;
}

const VOICE_ACCENT_PRESETS: Array<{ labelVi: string; vi: string; en: string }> = [
  { labelVi: 'Chưa khóa vùng miền (Mặc định)', vi: '', en: '' },
  { labelVi: 'Giọng miền Bắc (Northern Vietnamese accent)', vi: 'Giọng miền Bắc', en: 'Northern Vietnamese accent' },
  { labelVi: 'Giọng miền Nam (Southern Vietnamese accent)', vi: 'Giọng miền Nam', en: 'Southern Vietnamese accent' },
  { labelVi: 'Giọng miền Trung (Central Vietnamese accent)', vi: 'Giọng miền Trung', en: 'Central Vietnamese accent' },
  { labelVi: 'Giọng Hà Nội chuẩn (Hanoi Northern Vietnamese accent)', vi: 'Giọng Hà Nội chuẩn', en: 'Hanoi Northern Vietnamese accent' },
  { labelVi: 'Giọng Sài Gòn tự nhiên (Saigon Southern Vietnamese accent)', vi: 'Giọng Sài Gòn tự nhiên', en: 'Saigon Southern Vietnamese accent' }
];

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
    voiceStyleVi: '',
    voiceAccentVi: '',
    voiceAccentEn: '',
    isLocked: true,
    portraitSheetLocalKey: null,
    portraitSheetMimeType: null,
    portraitSheetSource: null,
    pendingPortraitBlob: null,
    pendingPortraitPreviewUrl: null,
    referenceSheetLocalKey: null,
    referenceSheetMimeType: null,
    referenceSheetSource: null,
    pendingFileBlob: null,
    pendingPreviewUrl: null
  };
}

async function copyTextSafe(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
  }
}

export const ChannelCharacterBiblePanel: React.FC<ChannelCharacterBiblePanelProps> = ({
  channel,
  ownerId,
  characters,
  onSaveCharacter,
  onDeleteCharacter,
  compact = false,
  initialEditCharacterId = null,
  onConsumedInitialEdit
}) => {
  const [portraitUrls, setPortraitUrls] = useState<Record<string, string>>({});
  const [sheetUrls, setSheetUrls] = useState<Record<string, string>>({});
  const [editorOpen, setEditorOpen] = useState(false);
  const [form, setForm] = useState<CharacterFormState>(() => createEmptyForm(characters));
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [isBatchUpdatingAccent, setIsBatchUpdatingAccent] = useState(false);
  const [generatingPartKey, setGeneratingPartKey] = useState<string | null>(null);
  const [isGeneratingPortraitInForm, setIsGeneratingPortraitInForm] = useState(false);
  const [isGeneratingBodyInForm, setIsGeneratingBodyInForm] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [lightboxState, setLightboxState] = useState<{
    char: ChannelCharacter;
    kind: 'portrait' | 'body';
    url: string;
  } | null>(null);
  const [copiedPromptKey, setCopiedPromptKey] = useState<string | null>(null);
  const [charPromptOverrides, setCharPromptOverrides] = useState<Record<string, string>>({});

  const triggerCopiedState = (key: string) => {
    setCopiedPromptKey(key);
    setTimeout(() => {
      setCopiedPromptKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const getEffectiveCharacterPrompt = (
    ch: ChannelCharacter,
    part: 'portrait' | 'body'
  ): { promptText: string; overrideKey: string; hasFix: boolean } => {
    const overrideKey = `${ch.id}:${part}`;
    const baseText = buildExternalCharacterPromptEn(ch, { format: 'standard', part });
    const overridden = charPromptOverrides[overrideKey];
    return {
      promptText: overridden || baseText,
      overrideKey,
      hasFix: Boolean(overridden && overridden !== baseText)
    };
  };

  const handleAutoFixCharacterPrompt = (ch: ChannelCharacter, part: 'portrait' | 'body') => {
    const { promptText, overrideKey } = getEffectiveCharacterPrompt(ch, part);
    const fixed = autoFixImagePrompt(promptText, {
      target: 'external_standard',
      kind: part,
      characters: [ch]
    });
    setCharPromptOverrides((prev) => ({ ...prev, [overrideKey]: fixed.fixedPrompt }));
    setNotice({
      type: 'success',
      text: `Đã tối ưu Prompt ${part === 'portrait' ? 'Chân dung' : 'Cơ thể'} cho ${ch.code} (${fixed.reportBefore.totalScore} → ${fixed.reportAfter.totalScore}/100).`
    });
  };

  const handleUndoCharacterPrompt = (overrideKey: string) => {
    setCharPromptOverrides((prev) => {
      const next = { ...prev };
      delete next[overrideKey];
      return next;
    });
  };

  const handleCopyCharacterPrompt = async (
    ch: ChannelCharacter,
    part: 'portrait' | 'body',
    keyPrefix = 'card'
  ) => {
    const { promptText } = getEffectiveCharacterPrompt(ch, part);
    await copyTextSafe(promptText);
    triggerCopiedState(`${keyPrefix}:${ch.code}:${part}`);
  };

  const buildFormCharStub = () => {
    const normalizedCode = normalizeCharacterCode(form.code, characters.length + 1);
    return {
      code: normalizedCode,
      name: form.name.trim() || 'Nhân vật',
      roleVi: form.roleVi.trim() || undefined,
      visualDnaVi: form.visualDnaVi.trim(),
      visualDnaEn: form.visualDnaEn.trim(),
      defaultOutfitEn: form.defaultOutfitEn.trim(),
      signaturePropsEn: form.signaturePropsEn.trim() || undefined,
      negativeTraitsEn: form.negativeTraitsEn.trim() || undefined
    };
  };

  const buildFormPromptPreview = (part: 'portrait' | 'body'): string => {
    const overrideKey = `form:${part}`;
    const stub = buildFormCharStub();
    const baseText = buildExternalCharacterPromptEn(stub, { format: 'standard', part });
    return charPromptOverrides[overrideKey] || baseText;
  };

  const clearFormPromptOverrides = useCallback(() => {
    setCharPromptOverrides((prev) => {
      if (!prev['form:portrait'] && !prev['form:body']) return prev;
      const next = { ...prev };
      delete next['form:portrait'];
      delete next['form:body'];
      return next;
    });
  }, []);

  const updateFormFields = (patch: Partial<CharacterFormState>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    clearFormPromptOverrides();
  };

  const handleAutoFillSuggestedDna = () => {
    const normalizedCode = normalizeCharacterCode(form.code, characters.length + 1);
    const synth = synthesizeDefaultVisualProfile({
      name: form.name.trim() || 'Nhân vật chính',
      roleVi: form.roleVi.trim(),
      code: normalizedCode
    });
    setForm((prev) => ({
      ...prev,
      visualDnaVi: synth.visualDnaVi,
      visualDnaEn: synth.visualDnaEn,
      defaultOutfitEn: prev.defaultOutfitEn.trim() || synth.defaultOutfitEn,
      signaturePropsEn: prev.signaturePropsEn.trim() || synth.signaturePropsEn || ''
    }));
    clearFormPromptOverrides();
  };

  const handleCopyFormPrompt = async (part: 'portrait' | 'body') => {
    const promptText = buildFormPromptPreview(part);
    await copyTextSafe(promptText);
    triggerCopiedState(`form:${part}`);
  };

  // Load IndexedDB preview object URLs for both Portrait & Full-Body sheets
  const refreshPreviewUrls = useCallback(async () => {
    const nextPortraits: Record<string, string> = {};
    const nextBodies: Record<string, string> = {};
    for (const ch of characters) {
      if (ch.portraitSheetLocalKey) {
        const pUrl = await loadCharacterSheetObjectUrl(ch.portraitSheetLocalKey);
        if (pUrl) nextPortraits[ch.id] = pUrl;
      }
      if (ch.referenceSheetLocalKey) {
        const bUrl = await loadCharacterSheetObjectUrl(ch.referenceSheetLocalKey);
        if (bUrl) nextBodies[ch.id] = bUrl;
      }
    }
    setPortraitUrls(nextPortraits);
    setSheetUrls(nextBodies);
  }, [characters]);

  useEffect(() => {
    void refreshPreviewUrls();
  }, [refreshPreviewUrls]);

  const openCreateForm = () => {
    setForm(createEmptyForm(characters));
    setFormErrors([]);
    setNotice(null);
    clearFormPromptOverrides();
    setEditorOpen(true);
  };

  const openEditForm = useCallback(
    (ch: ChannelCharacter) => {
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
        voiceStyleVi: ch.voiceStyleVi || '',
        voiceAccentVi: ch.voiceAccentVi || '',
        voiceAccentEn: ch.voiceAccentEn || '',
        isLocked: ch.isLocked,
        portraitSheetLocalKey: ch.portraitSheetLocalKey || null,
        portraitSheetMimeType: ch.portraitSheetMimeType || null,
        portraitSheetSource: ch.portraitSheetSource || null,
        pendingPortraitBlob: null,
        pendingPortraitPreviewUrl: portraitUrls[ch.id] || null,
        referenceSheetLocalKey: ch.referenceSheetLocalKey || null,
        referenceSheetMimeType: ch.referenceSheetMimeType || null,
        referenceSheetSource: ch.referenceSheetSource || null,
        pendingFileBlob: null,
        pendingPreviewUrl: sheetUrls[ch.id] || null
      });
      setFormErrors([]);
      setNotice(null);
      clearFormPromptOverrides();
      setEditorOpen(true);
    },
    [clearFormPromptOverrides, portraitUrls, sheetUrls]
  );

  useEffect(() => {
    if (!initialEditCharacterId) return;
    const target = characters.find((c) => c.id === initialEditCharacterId);
    if (target) {
      openEditForm(target);
      onConsumedInitialEdit?.();
    }
  }, [characters, initialEditCharacterId, onConsumedInitialEdit, openEditForm]);

  const handleUploadPortraitInForm = (file: File | null) => {
    if (!file) return;
    const previewUrl = URL.createObjectURL(file);
    setForm((prev) => ({
      ...prev,
      pendingPortraitBlob: file,
      pendingPortraitPreviewUrl: previewUrl,
      portraitSheetMimeType: file.type || 'image/png',
      portraitSheetSource: 'uploaded'
    }));
  };

  const handleUploadBodyInForm = (file: File | null) => {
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

  const handleGenerateInForm = async (part: 'portrait' | 'body') => {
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
    if (part === 'portrait') {
      setIsGeneratingPortraitInForm(true);
    } else {
      setIsGeneratingBodyInForm(true);
    }

    try {
      const normalizedCode = normalizeCharacterCode(form.code, characters.length + 1);
      const charStub = {
        code: normalizedCode,
        name: form.name.trim(),
        visualDnaVi: form.visualDnaVi.trim(),
        visualDnaEn: form.visualDnaEn.trim() || form.visualDnaVi.trim(),
        defaultOutfitEn: form.defaultOutfitEn.trim(),
        signaturePropsEn: form.signaturePropsEn.trim() || undefined,
        negativeTraitsEn: form.negativeTraitsEn.trim() || undefined
      };
      const rawPromptEn =
        charPromptOverrides[`form:${part}`] ||
        (part === 'portrait'
          ? buildCharacterPortraitPromptEn(charStub, { format: 'standard' })
          : buildCharacterBodyTurnaroundPromptEn(charStub));
      const promptEn = autoFixImagePrompt(rawPromptEn, {
        target: 'in_app_gemini',
        kind: part,
        characters: [charStub]
      }).fixedPrompt;

      const res = await fetchWithFirebaseAuth('/api/media/image', {
        method: 'POST',
        body: JSON.stringify({
          channelId: channel.id,
          itemId: 'character_bible',
          slotKey: `char_${normalizedCode.toLowerCase()}_${part === 'portrait' ? 'portrait' : 'body'}`,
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
            (part === 'portrait'
              ? 'Không thể tạo Ảnh Chân dung 3 góc lúc này.'
              : 'Không thể tạo Ảnh Cơ thể 3 góc lúc này.')
        );
      }

      const blob = dataUrlToBlob(parsed.data.dataUrl);
      const previewUrl = URL.createObjectURL(blob);
      if (part === 'portrait') {
        setForm((prev) => ({
          ...prev,
          code: normalizedCode,
          pendingPortraitBlob: blob,
          pendingPortraitPreviewUrl: previewUrl,
          portraitSheetMimeType: parsed.data.mimeType || blob.type || 'image/png',
          portraitSheetSource: 'ai_portrait',
          isLocked: true
        }));
        setNotice({
          type: 'success',
          text: `Đã tạo Ảnh Chân dung (3 góc cận mặt) cho ${form.name.trim()}. Bấm "Lưu" để khóa vào Thư viện Kênh.`
        });
      } else {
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
          text: `Đã tạo Ảnh Cơ thể (3 góc toàn thân) cho ${form.name.trim()}. Bấm "Lưu" để khóa vào Thư viện Kênh.`
        });
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Lỗi khi tạo ảnh chuẩn nhân vật.'
      });
    } finally {
      if (part === 'portrait') {
        setIsGeneratingPortraitInForm(false);
      } else {
        setIsGeneratingBodyInForm(false);
      }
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
      const charId =
        form.id ||
        `char_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const existing = characters.find((c) => c.id === charId);
      const prevUpdatedMs = existing?.updatedAt ? Date.parse(existing.updatedAt) || 0 : 0;
      const nowIso = new Date(Math.max(Date.now(), prevUpdatedMs + 1000)).toISOString();
      const normalizedCode = normalizeCharacterCode(form.code, characters.length + 1);

      let portraitLocalKey = form.portraitSheetLocalKey;
      let portraitMimeType = form.portraitSheetMimeType;
      let portraitSource = form.portraitSheetSource;

      if (form.pendingPortraitBlob) {
        portraitLocalKey = buildCharacterPortraitLocalKey(channel.id, charId);
        const freshPortraitUrl = await saveCharacterSheetBlob(
          portraitLocalKey,
          form.pendingPortraitBlob
        );
        setPortraitUrls((prev) => ({ ...prev, [charId]: freshPortraitUrl }));
        portraitMimeType = form.pendingPortraitBlob.type || portraitMimeType || 'image/png';
        portraitSource = portraitSource || 'uploaded';
      }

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
        visualDnaEn: form.visualDnaEn.trim() || form.visualDnaVi.trim(),
        defaultOutfitEn: form.defaultOutfitEn.trim(),
        ...(form.signaturePropsEn.trim() ? { signaturePropsEn: form.signaturePropsEn.trim() } : {}),
        ...(form.negativeTraitsEn.trim() ? { negativeTraitsEn: form.negativeTraitsEn.trim() } : {}),
        portraitSheetLocalKey: portraitLocalKey || null,
        portraitSheetDriveFileId: existing?.portraitSheetDriveFileId || null,
        portraitSheetDriveUrl: existing?.portraitSheetDriveUrl || null,
        portraitSheetMimeType: portraitMimeType || null,
        portraitSheetSource: portraitSource || null,
        referenceSheetLocalKey: localKey || null,
        referenceSheetDriveFileId: existing?.referenceSheetDriveFileId || null,
        referenceSheetDriveUrl: existing?.referenceSheetDriveUrl || null,
        referenceSheetMimeType: mimeType || null,
        referenceSheetSource: sheetSource || null,
        ...(existing?.voicePreset ? { voicePreset: existing.voicePreset } : {}),
        ...(form.voiceStyleVi.trim() ? { voiceStyleVi: form.voiceStyleVi.trim() } : {}),
        ...(form.voiceAccentVi.trim()
          ? { voiceAccentVi: form.voiceAccentVi.trim().slice(0, 200) }
          : {}),
        ...(form.voiceAccentEn.trim()
          ? { voiceAccentEn: form.voiceAccentEn.trim().slice(0, 300) }
          : {}),
        ...(typeof existing?.voiceRateDelta === 'number'
          ? { voiceRateDelta: existing.voiceRateDelta }
          : {}),
        ...(typeof existing?.voicePitchHz === 'number'
          ? { voicePitchHz: existing.voicePitchHz }
          : {}),
        ...(typeof existing?.voiceSeed === 'number'
          ? { voiceSeed: existing.voiceSeed }
          : {}),
        isLocked: form.isLocked,
        schemaVersion: SCHEMA_VERSION,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso
      };

      await onSaveCharacter(payload);
      // Xóa mọi bản prompt auto-fix cũ của nhân vật vừa sửa để Prompt Chân dung & Cơ thể cập nhật ngay lập tức
      setCharPromptOverrides((prev) => {
        const next = { ...prev };
        delete next[`${charId}:portrait`];
        delete next[`${charId}:body`];
        delete next['form:portrait'];
        delete next['form:body'];
        return next;
      });
      setEditorOpen(false);
      setNotice({
        type: 'success',
        text: `Đã lưu nhân vật ${payload.code} (${payload.name}) vào Thư viện Kênh và đồng bộ sang các Prompt liên quan.`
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

  const handleQuickUploadForCharacter = async (
    ch: ChannelCharacter,
    file: File,
    part: 'portrait' | 'body'
  ) => {
    try {
      if (part === 'portrait') {
        const localKey = buildCharacterPortraitLocalKey(channel.id, ch.id);
        const url = await saveCharacterSheetBlob(localKey, file);
        setPortraitUrls((prev) => ({ ...prev, [ch.id]: url }));
        await onSaveCharacter({
          ...ch,
          portraitSheetLocalKey: localKey,
          portraitSheetMimeType: file.type || 'image/png',
          portraitSheetSource: 'uploaded',
          isLocked: true,
          updatedAt: new Date().toISOString()
        });
        setNotice({
          type: 'success',
          text: `Đã tải và khóa Ảnh Chân dung cho ${ch.code} (${ch.name}).`
        });
      } else {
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
          text: `Đã tải và khóa Ảnh Cơ thể cho ${ch.code} (${ch.name}).`
        });
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không thể tải ảnh nhân vật.'
      });
    }
  };

  const handleQuickGenerateForCharacter = async (
    ch: ChannelCharacter,
    part: 'portrait' | 'body'
  ) => {
    const busyKey = `${ch.id}:${part}`;
    setGeneratingPartKey(busyKey);
    setNotice(null);
    try {
      const { promptText: rawPromptEn } = getEffectiveCharacterPrompt(ch, part);
      const promptEn = autoFixImagePrompt(rawPromptEn, {
        target: 'in_app_gemini',
        kind: part,
        characters: [ch]
      }).fixedPrompt;
      const res = await fetchWithFirebaseAuth('/api/media/image', {
        method: 'POST',
        body: JSON.stringify({
          channelId: channel.id,
          itemId: 'character_bible',
          slotKey: `char_${ch.code.toLowerCase()}_${part}`,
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
            (part === 'portrait'
              ? 'Không thể tạo Ảnh Chân dung 3 góc cho nhân vật này.'
              : 'Không thể tạo Ảnh Cơ thể 3 góc cho nhân vật này.')
        );
      }
      const blob = dataUrlToBlob(parsed.data.dataUrl);
      if (part === 'portrait') {
        const localKey = buildCharacterPortraitLocalKey(channel.id, ch.id);
        const url = await saveCharacterSheetBlob(localKey, blob);
        setPortraitUrls((prev) => ({ ...prev, [ch.id]: url }));
        await onSaveCharacter({
          ...ch,
          portraitSheetLocalKey: localKey,
          portraitSheetMimeType: parsed.data.mimeType || blob.type || 'image/png',
          portraitSheetSource: 'ai_portrait',
          isLocked: true,
          updatedAt: new Date().toISOString()
        });
        setNotice({
          type: 'success',
          text: `Đã tạo và khóa Ảnh Chân dung (3 góc cận mặt) cho ${ch.code} (${ch.name}).`
        });
      } else {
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
          text: `Đã tạo và khóa Ảnh Cơ thể (3 góc toàn thân) cho ${ch.code} (${ch.name}).`
        });
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Lỗi tạo ảnh chuẩn nhân vật.'
      });
    } finally {
      setGeneratingPartKey((prev) => (prev === busyKey ? null : prev));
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
    if (ch.portraitSheetLocalKey) {
      await deleteCharacterSheetBlob(ch.portraitSheetLocalKey);
    }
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
    (c) =>
      c.isLocked &&
      Boolean(
        portraitUrls[c.id] ||
          c.portraitSheetLocalKey ||
          sheetUrls[c.id] ||
          c.referenceSheetLocalKey
      )
  ).length;
  const bothReadyCount = characters.filter(
    (c) =>
      c.isLocked &&
      Boolean(portraitUrls[c.id] || c.portraitSheetLocalKey) &&
      Boolean(sheetUrls[c.id] || c.referenceSheetLocalKey)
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
              {lockedReadyCount} đã có ảnh ({bothReadyCount} đủ 2 ảnh Chân dung + Cơ thể)
            </span>
            <span aria-hidden="true">·</span>
            <span>Tự động truyền sang Agent 6a, CleanFrame đa góc quay &amp; Video 6b</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {characters.length > 0 && (
            <select
              aria-label="Khóa nhanh vùng miền cho toàn bộ nhân vật"
              data-testid="character-bible-batch-accent-select"
              defaultValue=""
              disabled={isBatchUpdatingAccent}
              onChange={(e) => {
                const selectedValue = e.target.value;
                e.target.value = '';
                const chosen = VOICE_ACCENT_PRESETS.find((p) => p.en === selectedValue);
                if (!chosen || isBatchUpdatingAccent) return;
                void (async () => {
                  setIsBatchUpdatingAccent(true);
                  setNotice(null);
                  let updatedCount = 0;
                  try {
                    const nowIso = new Date().toISOString();
                    for (const ch of characters) {
                      await onSaveCharacter({
                        ...ch,
                        voiceAccentVi: chosen.vi.slice(0, 200),
                        voiceAccentEn: chosen.en.slice(0, 300),
                        updatedAt: nowIso
                      });
                      updatedCount += 1;
                    }
                    setNotice({
                      type: 'success',
                      text: chosen.en
                        ? `Đã khóa ${chosen.vi} cho toàn bộ ${characters.length} nhân vật.`
                        : `Đã đặt lại vùng miền mặc định cho ${characters.length} nhân vật.`
                    });
                  } catch (err) {
                    const reason =
                      err instanceof Error ? err.message : 'Không thể lưu thay đổi lên Firestore.';
                    setNotice({
                      type: 'error',
                      text: `Lỗi khi khóa vùng miền (đã lưu ${updatedCount}/${characters.length} NV): ${reason}`
                    });
                  } finally {
                    setIsBatchUpdatingAccent(false);
                  }
                })();
              }}
              className="px-2.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <option value="" disabled>
                {isBatchUpdatingAccent
                  ? 'Đang lưu vùng miền...'
                  : 'Khóa 1 vùng miền cho cả dàn NV...'}
              </option>
              {VOICE_ACCENT_PRESETS.map((preset) => (
                <option key={`batch-${preset.en || 'reset'}`} value={preset.en}>
                  {preset.en
                    ? `Áp dụng tất cả: ${preset.vi}`
                    : 'Đặt lại tất cả: Chưa khóa vùng miền'}
                </option>
              ))}
            </select>
          )}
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
                onChange={(e) => updateFormFields({ code: e.target.value.toUpperCase() })}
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
                onChange={(e) => updateFormFields({ name: e.target.value })}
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
                onChange={(e) => updateFormFields({ roleVi: e.target.value })}
                placeholder="Host / Chuyên gia / Khách mời"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Ngoại hình &amp; Đặc điểm nhận diện (tự động đưa vào Prompt Chân dung, Cơ thể &amp; Cảnh)
              </span>
              <button
                type="button"
                data-testid="char-form-autofill-dna-btn"
                onClick={handleAutoFillSuggestedDna}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-indigo-300 dark:border-indigo-500/45 bg-indigo-50/70 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 text-[11px] font-semibold text-indigo-800 dark:text-indigo-200 transition-colors"
              >
                <Wand2 className="w-3 h-3" />
                <span>Tự điền gợi ý ngoại hình theo vai</span>
              </button>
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
                  onChange={(e) => updateFormFields({ visualDnaVi: e.target.value })}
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
                  onChange={(e) => updateFormFields({ visualDnaEn: e.target.value })}
                  placeholder="26yo Vietnamese woman, sleek black chin-length bob hair, warm brown eyes, natural light skin, slim build..."
                  className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
                />
              </div>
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
                onChange={(e) => updateFormFields({ defaultOutfitEn: e.target.value })}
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
                onChange={(e) => updateFormFields({ signaturePropsEn: e.target.value })}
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
                onChange={(e) => updateFormFields({ negativeTraitsEn: e.target.value })}
                placeholder="no beard, no dyed hair, no heavy makeup"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>
          </div>

          {/* Regional Voice Accent Lock + Voice Style / Cadence */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
            <div>
              <label
                htmlFor="char-voice-accent-preset"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Khóa giọng vùng miền (Chống trôi giọng Bắc ↔ Nam)
              </label>
              <select
                id="char-voice-accent-preset"
                data-testid="char-form-voice-accent-select"
                value={
                  VOICE_ACCENT_PRESETS.find((p) => p.en === form.voiceAccentEn)?.en ?? '__custom__'
                }
                onChange={(e) => {
                  const chosen = VOICE_ACCENT_PRESETS.find((p) => p.en === e.target.value);
                  if (chosen) {
                    updateFormFields({
                      voiceAccentVi: chosen.vi,
                      voiceAccentEn: chosen.en
                    });
                  }
                }}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              >
                {VOICE_ACCENT_PRESETS.map((preset) => (
                  <option key={preset.en || 'default'} value={preset.en}>
                    {preset.labelVi}
                  </option>
                ))}
                {form.voiceAccentEn &&
                  !VOICE_ACCENT_PRESETS.some((p) => p.en === form.voiceAccentEn) && (
                    <option value="__custom__">Tùy chỉnh ({form.voiceAccentEn})</option>
                  )}
              </select>
            </div>
            <div>
              <label
                htmlFor="char-voice-accent-en"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Mô tả giọng vùng miền (English · Native Audio)
              </label>
              <input
                id="char-voice-accent-en"
                data-testid="char-form-voice-accent-en-input"
                type="text"
                value={form.voiceAccentEn}
                maxLength={300}
                onChange={(e) =>
                  updateFormFields({
                    voiceAccentEn: e.target.value,
                    voiceAccentVi: form.voiceAccentVi || e.target.value
                  })
                }
                placeholder="Northern Vietnamese accent"
                className="w-full px-3 py-2 text-sm font-mono bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>
            <div>
              <label
                htmlFor="char-voice-style-vi"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Chất giọng &amp; Nhịp khẩu ngữ (Voice DNA)
              </label>
              <input
                id="char-voice-style-vi"
                data-testid="char-form-voice-style-vi-input"
                type="text"
                value={form.voiceStyleVi}
                onChange={(e) => updateFormFields({ voiceStyleVi: e.target.value })}
                placeholder="Giọng trầm đanh, ngắt nhịp rõ chữ..."
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>
          </div>

          {/* 2-Part Reference Sheets: Portrait + Full-Body */}
          <div className="pt-3 border-t border-slate-200 dark:border-[#2A3240] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h5 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                  2 Bộ Ảnh Chuẩn Khóa Đồng Nhất (Chân dung &amp; Cơ thể)
                </h5>
                <p className="text-[11px] text-slate-500 dark:text-[#8B98AB]">
                  Tách riêng ảnh Chân dung để khóa nét mặt 100% và ảnh Cơ thể để khóa vóc dáng + trang phục đầu-đến-chân.
                </p>
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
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

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {/* Part 1: Portrait Sheet */}
              <div
                data-testid="char-form-portrait-section"
                className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      1. Ảnh Chân dung (3 góc cận mặt · 16:9)
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-[#8B98AB]">
                      Chính diện · Góc 3/4 · Góc nghiêng (khóa khuôn mặt &amp; tóc)
                    </div>
                  </div>
                  {form.pendingPortraitPreviewUrl && (
                    <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                      Đã có ảnh
                    </span>
                  )}
                </div>

                <div className="h-[132px] rounded-md border border-slate-200 dark:border-[#2A3240] bg-slate-900/95 flex items-center justify-center overflow-hidden">
                  {isGeneratingPortraitInForm ? (
                    <div className="flex flex-col items-center gap-1.5 text-slate-200 text-xs">
                      <Loader2 className="w-5 h-5 animate-spin text-indigo-400" />
                      <span>Đang tạo Ảnh Chân dung 3 góc...</span>
                    </div>
                  ) : form.pendingPortraitPreviewUrl ? (
                    <img
                      src={form.pendingPortraitPreviewUrl}
                      alt={`Ảnh chân dung ${form.name || form.code}`}
                      className="max-h-full max-w-full object-contain"
                    />
                  ) : (
                    <div className="text-center px-3 text-[11px] text-slate-400">
                      Chưa có Ảnh Chân dung (3 góc cận mặt)
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isGeneratingPortraitInForm}
                    data-testid="char-form-ai-portrait-btn"
                    onClick={() => void handleGenerateInForm('portrait')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-md transition-colors"
                  >
                    {isGeneratingPortraitInForm ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Wand2 className="w-3 h-3" />
                    )}
                    <span>{isGeneratingPortraitInForm ? 'Đang tạo...' : 'AI tạo Chân dung'}</span>
                  </button>

                  <label className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 dark:text-slate-200 bg-white dark:bg-[#1C222D] border border-slate-300 dark:border-[#394457] hover:bg-slate-50 dark:hover:bg-[#252E3D] rounded-md cursor-pointer transition-colors">
                    <Upload className="w-3 h-3" />
                    <span>Tải lên</span>
                    <input
                      type="file"
                      data-testid="char-form-upload-portrait-input"
                      accept="image/*"
                      className="sr-only"
                      onChange={(e) => {
                        const file = e.target.files?.[0] || null;
                        handleUploadPortraitInForm(file);
                        e.target.value = '';
                      }}
                    />
                  </label>

                  <button
                    type="button"
                    data-testid="char-form-copy-portrait-prompt-btn"
                    onClick={() => void handleCopyFormPrompt('portrait')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-[#1C222D] hover:bg-slate-200 dark:hover:bg-[#2A3240] rounded-md transition-colors"
                  >
                    {copiedPromptKey === 'form:portrait' ? (
                      <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>{copiedPromptKey === 'form:portrait' ? 'Đã chép' : 'Chép Prompt'}</span>
                  </button>
                </div>

                {(() => {
                  const stub = buildFormCharStub();
                  const preview = buildFormPromptPreview('portrait');
                  const report = auditImagePrompt(preview, {
                    target: 'external_standard',
                    kind: 'portrait',
                    characters: [stub]
                  });
                  return (
                    <CompactCharacterPromptAuditRow
                      testIdPrefix="char-form-portrait-prompt"
                      labelVi="Điểm Prompt Chân dung"
                      report={report}
                      hasFix={Boolean(charPromptOverrides['form:portrait'])}
                      onAutoFix={() => {
                        const fixed = autoFixImagePrompt(preview, {
                          target: 'external_standard',
                          kind: 'portrait',
                          characters: [stub]
                        });
                        setCharPromptOverrides((prev) => ({
                          ...prev,
                          'form:portrait': fixed.fixedPrompt
                        }));
                      }}
                      onUndoFix={() => handleUndoCharacterPrompt('form:portrait')}
                    />
                  );
                })()}

                <details className="rounded-md border border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#1C222D]/60">
                  <summary className="px-2.5 py-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                    Xem Prompt chuẩn Ảnh Chân dung (16:9)
                  </summary>
                  <pre className="px-2.5 pb-2.5 pt-1 whitespace-pre-wrap font-mono text-[10px] leading-relaxed text-slate-700 dark:text-slate-300 select-all max-h-[140px] overflow-y-auto">
                    {buildFormPromptPreview('portrait')}
                  </pre>
                </details>
              </div>

              {/* Part 2: Full-Body Sheet */}
              <div
                data-testid="char-form-body-section"
                className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      2. Ảnh Cơ thể / Toàn thân (3 góc · 16:9)
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-[#8B98AB]">
                      Đứng thẳng · Góc 3/4 · Nghiêng (khóa vóc dáng &amp; trang phục)
                    </div>
                  </div>
                  {form.pendingPreviewUrl && (
                    <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                      Đã có ảnh
                    </span>
                  )}
                </div>

                <div className="h-[132px] rounded-md border border-slate-200 dark:border-[#2A3240] bg-slate-900/95 flex items-center justify-center overflow-hidden">
                  {isGeneratingBodyInForm ? (
                    <div className="flex flex-col items-center gap-1.5 text-slate-200 text-xs">
                      <Loader2 className="w-5 h-5 animate-spin text-indigo-400" />
                      <span>Đang tạo Ảnh Cơ thể 3 góc...</span>
                    </div>
                  ) : form.pendingPreviewUrl ? (
                    <img
                      src={form.pendingPreviewUrl}
                      alt={`Ảnh cơ thể ${form.name || form.code}`}
                      className="max-h-full max-w-full object-contain"
                    />
                  ) : (
                    <div className="text-center px-3 text-[11px] text-slate-400">
                      Chưa có Ảnh Cơ thể (3 góc toàn thân)
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isGeneratingBodyInForm}
                    data-testid="char-form-ai-generate-btn"
                    onClick={() => void handleGenerateInForm('body')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-md transition-colors"
                  >
                    {isGeneratingBodyInForm ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Wand2 className="w-3 h-3" />
                    )}
                    <span>{isGeneratingBodyInForm ? 'Đang tạo...' : 'AI tạo Cơ thể'}</span>
                  </button>

                  <label className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 dark:text-slate-200 bg-white dark:bg-[#1C222D] border border-slate-300 dark:border-[#394457] hover:bg-slate-50 dark:hover:bg-[#252E3D] rounded-md cursor-pointer transition-colors">
                    <Upload className="w-3 h-3" />
                    <span>Tải lên</span>
                    <input
                      type="file"
                      data-testid="char-form-upload-input"
                      accept="image/*"
                      className="sr-only"
                      onChange={(e) => {
                        const file = e.target.files?.[0] || null;
                        handleUploadBodyInForm(file);
                        e.target.value = '';
                      }}
                    />
                  </label>

                  <button
                    type="button"
                    data-testid="char-form-copy-body-prompt-btn"
                    onClick={() => void handleCopyFormPrompt('body')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-[#1C222D] hover:bg-slate-200 dark:hover:bg-[#2A3240] rounded-md transition-colors"
                  >
                    {copiedPromptKey === 'form:body' ? (
                      <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>{copiedPromptKey === 'form:body' ? 'Đã chép' : 'Chép Prompt'}</span>
                  </button>
                </div>

                {(() => {
                  const stub = buildFormCharStub();
                  const preview = buildFormPromptPreview('body');
                  const report = auditImagePrompt(preview, {
                    target: 'external_standard',
                    kind: 'body',
                    characters: [stub]
                  });
                  return (
                    <CompactCharacterPromptAuditRow
                      testIdPrefix="char-form-body-prompt"
                      labelVi="Điểm Prompt Cơ thể"
                      report={report}
                      hasFix={Boolean(charPromptOverrides['form:body'])}
                      onAutoFix={() => {
                        const fixed = autoFixImagePrompt(preview, {
                          target: 'external_standard',
                          kind: 'body',
                          characters: [stub]
                        });
                        setCharPromptOverrides((prev) => ({
                          ...prev,
                          'form:body': fixed.fixedPrompt
                        }));
                      }}
                      onUndoFix={() => handleUndoCharacterPrompt('form:body')}
                    />
                  );
                })()}

                <details className="rounded-md border border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#1C222D]/60">
                  <summary className="px-2.5 py-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                    Xem Prompt chuẩn Ảnh Cơ thể (16:9)
                  </summary>
                  <pre className="px-2.5 pb-2.5 pt-1 whitespace-pre-wrap font-mono text-[10px] leading-relaxed text-slate-700 dark:text-slate-300 select-all max-h-[140px] overflow-y-auto">
                    {buildFormPromptPreview('body')}
                  </pre>
                </details>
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
            Tạo hồ sơ nhân vật (CHAR_01, CHAR_02...) gồm 2 bộ ảnh tách biệt — <strong>Ảnh Chân dung</strong> (3 góc cận mặt) và <strong>Ảnh Cơ thể</strong> (3 góc toàn thân) — để khóa đồng nhất khuôn mặt, vóc dáng và trang phục xuyên suốt mọi góc máy &amp; video.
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
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {characters.map((ch) => {
            const portraitUrl = portraitUrls[ch.id] || null;
            const bodyUrl = sheetUrls[ch.id] || null;
            const hasPortrait = Boolean(portraitUrl || ch.portraitSheetLocalKey);
            const hasBody = Boolean(bodyUrl || ch.referenceSheetLocalKey);
            const hasAny = hasPortrait || hasBody;
            const isGenPortrait = generatingPartKey === `${ch.id}:portrait`;
            const isGenBody = generatingPartKey === `${ch.id}:body`;

            const statusLabel =
              ch.isLocked && hasPortrait && hasBody
                ? 'Đủ 2 ảnh chuẩn'
                : ch.isLocked && hasPortrait
                  ? 'Có Chân dung (1/2)'
                  : ch.isLocked && hasBody
                    ? 'Có Cơ thể (1/2)'
                    : hasAny
                      ? 'Chưa khóa'
                      : 'Thiếu ảnh chuẩn';

            const statusColorClass =
              ch.isLocked && hasPortrait && hasBody
                ? 'text-emerald-700 dark:text-emerald-300'
                : ch.isLocked && hasAny
                  ? 'text-sky-700 dark:text-sky-300'
                  : 'text-amber-700 dark:text-amber-300';

            const dotColorClass =
              ch.isLocked && hasPortrait && hasBody
                ? 'bg-emerald-500'
                : ch.isLocked && hasAny
                  ? 'bg-sky-500'
                  : 'bg-amber-500';

            return (
              <article
                key={ch.id}
                data-testid={`character-card-${ch.code}`}
                className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] overflow-hidden flex flex-col justify-between"
              >
                <div className="p-3.5 space-y-3">
                  {/* Card Top Header */}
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
                      {(ch.voiceAccentVi || ch.voiceAccentEn || ch.voiceStyleVi) && (
                        <div className="flex flex-wrap items-center gap-1 mt-1">
                          {(ch.voiceAccentVi || ch.voiceAccentEn) && (
                            <span
                              data-testid={`char-card-accent-badge-${ch.code}`}
                              className="inline-flex items-center px-1.5 py-0.5 rounded bg-violet-50 dark:bg-violet-500/15 border border-violet-200/80 dark:border-violet-500/35 text-[10px] font-semibold text-violet-800 dark:text-violet-200"
                            >
                              {ch.voiceAccentVi || ch.voiceAccentEn}
                            </span>
                          )}
                          {ch.voiceStyleVi && (
                            <span className="text-[10px] text-slate-500 dark:text-[#8B98AB] truncate max-w-[180px]">
                              {ch.voiceStyleVi}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 text-[11px] font-medium whitespace-nowrap shrink-0 ${statusColorClass}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${dotColorClass}`} />
                      <span>{statusLabel}</span>
                    </span>
                  </div>

                  {/* 2-Part Split Visual Preview: Portrait + Full-Body */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {/* Sub-slot 1: Portrait */}
                    <div
                      data-testid={`char-card-portrait-${ch.code}`}
                      className="rounded-md border border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#1C222D]/60 p-2 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-1 text-[11px]">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          1. Ảnh Chân dung
                        </span>
                        <span
                          className={
                            hasPortrait
                              ? 'text-[10px] font-medium text-emerald-700 dark:text-emerald-300'
                              : 'text-[10px] text-slate-400'
                          }
                        >
                          {hasPortrait ? 'Đã có' : 'Trống'}
                        </span>
                      </div>
                      <div className="relative h-[108px] rounded bg-slate-900/95 border border-slate-200 dark:border-[#2A3240] flex items-center justify-center overflow-hidden">
                        {isGenPortrait ? (
                          <div className="flex flex-col items-center gap-1 text-slate-200 text-[11px]">
                            <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
                            <span>Đang tạo Chân dung...</span>
                          </div>
                        ) : portraitUrl ? (
                          <>
                            <img
                              src={portraitUrl}
                              alt={`Ảnh chân dung ${ch.code} - ${ch.name}`}
                              className="max-h-full max-w-full object-contain"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setLightboxState({ char: ch, kind: 'portrait', url: portraitUrl })
                              }
                              aria-label={`Phóng to ảnh chân dung ${ch.name}`}
                              className="absolute bottom-1 right-1 p-1 rounded bg-slate-950/80 hover:bg-indigo-600 text-white"
                            >
                              <Maximize2 className="w-3 h-3" />
                            </button>
                          </>
                        ) : (
                          <div className="text-center px-2 text-[10px] text-slate-400">
                            3 góc cận mặt (16:9)
                          </div>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          disabled={isGenPortrait}
                          onClick={() => void handleQuickGenerateForCharacter(ch, 'portrait')}
                          aria-label={`AI tạo ảnh chân dung cho ${ch.name}`}
                          className="inline-flex items-center gap-1 px-1.5 py-1 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300 bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] hover:bg-indigo-50 dark:hover:bg-indigo-500/15 rounded"
                        >
                          <Wand2 className="w-2.5 h-2.5" />
                          <span>AI tạo</span>
                        </button>
                        <label
                          aria-label={`Tải ảnh chân dung lên cho ${ch.name}`}
                          className="inline-flex items-center gap-1 px-1.5 py-1 text-[10px] font-semibold text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] hover:bg-slate-100 dark:hover:bg-[#252E3D] rounded cursor-pointer"
                        >
                          <Upload className="w-2.5 h-2.5" />
                          <span>Tải</span>
                          <input
                            type="file"
                            accept="image/*"
                            className="sr-only"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) void handleQuickUploadForCharacter(ch, file, 'portrait');
                              e.target.value = '';
                            }}
                          />
                        </label>
                        <button
                          type="button"
                          data-testid={`copy-bible-char-portrait-prompt-${ch.code}`}
                          onClick={() => void handleCopyCharacterPrompt(ch, 'portrait', 'card')}
                          aria-label={`Chép prompt ảnh chân dung cho ${ch.name}`}
                          title="Chép Prompt chuẩn Ảnh Chân dung (3 góc cận mặt)"
                          className="inline-flex items-center gap-1 px-1.5 py-1 text-[10px] font-semibold text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] hover:bg-slate-100 dark:hover:bg-[#252E3D] rounded"
                        >
                          {copiedPromptKey === `card:${ch.code}:portrait` ? (
                            <Check className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Copy className="w-2.5 h-2.5" />
                          )}
                          <span>
                            {copiedPromptKey === `card:${ch.code}:portrait` ? 'Đã chép' : 'Prompt'}
                          </span>
                        </button>
                      </div>
                      {(() => {
                        const eff = getEffectiveCharacterPrompt(ch, 'portrait');
                        const report = auditImagePrompt(eff.promptText, {
                          target: 'external_standard',
                          kind: 'portrait',
                          characters: [ch]
                        });
                        return (
                          <CompactCharacterPromptAuditRow
                            testIdPrefix={`char-card-portrait-audit-${ch.code}`}
                            labelVi="Điểm"
                            report={report}
                            hasFix={eff.hasFix}
                            onAutoFix={() => handleAutoFixCharacterPrompt(ch, 'portrait')}
                            onUndoFix={() => handleUndoCharacterPrompt(eff.overrideKey)}
                          />
                        );
                      })()}
                    </div>

                    {/* Sub-slot 2: Full-Body */}
                    <div
                      data-testid={`char-card-body-${ch.code}`}
                      className="rounded-md border border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#1C222D]/60 p-2 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-1 text-[11px]">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          2. Ảnh Cơ thể
                        </span>
                        <span
                          className={
                            hasBody
                              ? 'text-[10px] font-medium text-emerald-700 dark:text-emerald-300'
                              : 'text-[10px] text-slate-400'
                          }
                        >
                          {hasBody ? 'Đã có' : 'Trống'}
                        </span>
                      </div>
                      <div className="relative h-[108px] rounded bg-slate-900/95 border border-slate-200 dark:border-[#2A3240] flex items-center justify-center overflow-hidden">
                        {isGenBody ? (
                          <div className="flex flex-col items-center gap-1 text-slate-200 text-[11px]">
                            <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
                            <span>Đang tạo Cơ thể...</span>
                          </div>
                        ) : bodyUrl ? (
                          <>
                            <img
                              src={bodyUrl}
                              alt={`Ảnh cơ thể ${ch.code} - ${ch.name}`}
                              className="max-h-full max-w-full object-contain"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setLightboxState({ char: ch, kind: 'body', url: bodyUrl })
                              }
                              aria-label={`Phóng to ảnh cơ thể ${ch.name}`}
                              className="absolute bottom-1 right-1 p-1 rounded bg-slate-950/80 hover:bg-indigo-600 text-white"
                            >
                              <Maximize2 className="w-3 h-3" />
                            </button>
                          </>
                        ) : (
                          <div className="text-center px-2 text-[10px] text-slate-400">
                            3 góc toàn thân (16:9)
                          </div>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          disabled={isGenBody}
                          onClick={() => void handleQuickGenerateForCharacter(ch, 'body')}
                          aria-label={`AI tạo ảnh cơ thể cho ${ch.name}`}
                          className="inline-flex items-center gap-1 px-1.5 py-1 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300 bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] hover:bg-indigo-50 dark:hover:bg-indigo-500/15 rounded"
                        >
                          <Wand2 className="w-2.5 h-2.5" />
                          <span>AI tạo</span>
                        </button>
                        <label
                          aria-label={`Tải ảnh cơ thể lên cho ${ch.name}`}
                          className="inline-flex items-center gap-1 px-1.5 py-1 text-[10px] font-semibold text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] hover:bg-slate-100 dark:hover:bg-[#252E3D] rounded cursor-pointer"
                        >
                          <Upload className="w-2.5 h-2.5" />
                          <span>Tải</span>
                          <input
                            type="file"
                            accept="image/*"
                            className="sr-only"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) void handleQuickUploadForCharacter(ch, file, 'body');
                              e.target.value = '';
                            }}
                          />
                        </label>
                        <button
                          type="button"
                          data-testid={`copy-bible-char-body-prompt-${ch.code}`}
                          onClick={() => void handleCopyCharacterPrompt(ch, 'body', 'card')}
                          aria-label={`Chép prompt ảnh cơ thể cho ${ch.name}`}
                          title="Chép Prompt chuẩn Ảnh Cơ thể / Toàn thân (3 góc)"
                          className="inline-flex items-center gap-1 px-1.5 py-1 text-[10px] font-semibold text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] hover:bg-slate-100 dark:hover:bg-[#252E3D] rounded"
                        >
                          {copiedPromptKey === `card:${ch.code}:body` ? (
                            <Check className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Copy className="w-2.5 h-2.5" />
                          )}
                          <span>
                            {copiedPromptKey === `card:${ch.code}:body` ? 'Đã chép' : 'Prompt'}
                          </span>
                        </button>
                      </div>
                      {(() => {
                        const eff = getEffectiveCharacterPrompt(ch, 'body');
                        const report = auditImagePrompt(eff.promptText, {
                          target: 'external_standard',
                          kind: 'body',
                          characters: [ch]
                        });
                        return (
                          <CompactCharacterPromptAuditRow
                            testIdPrefix={`char-card-body-audit-${ch.code}`}
                            labelVi="Điểm"
                            report={report}
                            hasFix={eff.hasFix}
                            onAutoFix={() => handleAutoFixCharacterPrompt(ch, 'body')}
                            onUndoFix={() => handleUndoCharacterPrompt(eff.overrideKey)}
                          />
                        );
                      })()}
                    </div>
                  </div>

                  {/* Visual DNA Summary */}
                  {(() => {
                    const resolvedSpec = resolveConcreteCharacterVisualSpec(ch);
                    return (
                      <div className="space-y-1 text-[11px]">
                        <p
                          className="text-slate-700 dark:text-slate-300 line-clamp-2"
                          title={resolvedSpec.visualDnaEn || resolvedSpec.visualDnaVi}
                        >
                          {resolvedSpec.visualDnaVi || resolvedSpec.visualDnaEn}
                        </p>
                        {resolvedSpec.defaultOutfitEn && (
                          <p
                            className="font-mono text-[10px] text-slate-500 dark:text-[#8B98AB] truncate"
                            title={resolvedSpec.defaultOutfitEn}
                          >
                            Trang phục: {resolvedSpec.defaultOutfitEn}
                          </p>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {/* Card Footer Actions */}
                <div className="px-3.5 py-2 bg-slate-50 dark:bg-[#1C222D] border-t border-slate-100 dark:border-[#212836] flex items-center justify-between gap-2">
                  <span className="text-[10px] text-slate-500 dark:text-[#8B98AB]">
                    Tự động gắn vào CleanFrame &amp; Video 6b
                  </span>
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
                  <div className="px-3.5 py-2 bg-rose-50 dark:bg-rose-500/15 border-t border-rose-200 dark:border-rose-500/35 flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-rose-800 dark:text-rose-200 font-medium">
                      Xóa {ch.code} cùng cả 2 ảnh chuẩn?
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
      {lightboxState && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Xem lớn ${lightboxState.kind === 'portrait' ? 'ảnh chân dung' : 'ảnh cơ thể'} ${lightboxState.char.name}`}
          className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4"
          onClick={() => setLightboxState(null)}
        >
          <div
            className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl max-w-3xl w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-[#2A3240] flex items-center justify-between gap-2">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                <span className="font-mono">{lightboxState.char.code}</span> ·{' '}
                {lightboxState.char.name} ·{' '}
                <span className="text-indigo-700 dark:text-indigo-300">
                  {lightboxState.kind === 'portrait'
                    ? 'Ảnh Chân dung (3 góc cận mặt)'
                    : 'Ảnh Cơ thể / Toàn thân (3 góc)'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyCharacterPrompt(
                      lightboxState.char,
                      lightboxState.kind,
                      'lightbox'
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-slate-300 dark:border-[#394457] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#252E3D]"
                >
                  {copiedPromptKey === `lightbox:${lightboxState.char.code}:${lightboxState.kind}` ? (
                    <Check className="w-3 h-3 text-emerald-600" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>Chép Prompt</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxState(null)}
                  aria-label="Đóng cửa sổ xem lớn"
                  className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 bg-slate-950 flex items-center justify-center max-h-[70vh]">
              <img
                src={lightboxState.url}
                alt={`${lightboxState.char.name} - ${lightboxState.kind}`}
                className="max-h-[65vh] max-w-full object-contain"
              />
            </div>
            <div className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400 font-mono border-t border-slate-200 dark:border-[#2A3240]">
              {lightboxState.char.visualDnaEn}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
