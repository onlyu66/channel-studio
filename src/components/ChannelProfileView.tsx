import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  Copy,
  CopyPlus,
  Download,
  Edit3,
  FileJson,
  FolderOpen,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import {
  ALL_CONTENT_GENRE_IDS,
  CONTENT_GENRE_PRESETS,
  inferContentGenreFromProfile,
  normalizeContentGenreId
} from '../config/contentGenres.config';
import {
  DEFAULT_CUSTOM_DURATION_SEC,
  VIDEO_DURATION_PRESET_LIST,
  VideoDurationPreset,
  clampCustomDurationSec,
  resolveEffectiveVideoDurationPolicy
} from '../config/durationPresets';
import {
  FIREBASE_OPTIMIZATION_CONSTANTS,
  getFirebaseOptimizationFlags
} from '../config/firebase.config';
import { computeChangedChannelFields } from '../lib/data/schemas';
import {
  getDriveFolderStructure,
  isDriveMetadataPrefixEnabled,
  setDriveMetadataPrefixEnabled,
  subscribeDriveMetadataPrefixPreference
} from '../services/googleDriveService';
import {
  Channel,
  ChannelCharacter,
  ChannelLocation,
  ChannelProfile,
  ChannelStyleLock,
  ContentGenreId,
  PlatformProfile
} from '../types/domain';
import { createDefaultChannelProfile, formatDateVN } from '../utils/contextBuilder';
import { getFirestoreMetricsSnapshot } from '../utils/firestoreMetrics';
import {
  buildChannelProfileAiEditPrompt,
  diffChannelProfileImport,
  exportChannelProfileToJson,
  mergeChannelProfileImport,
  parseChannelProfileImportJson
} from '../utils/channelProfileJsonHelper';
import { ChannelCharacterBiblePanel } from './ChannelCharacterBiblePanel';
import { ChannelLocationBiblePanel } from './ChannelLocationBiblePanel';

interface ChannelProfileViewProps {
  channels: Channel[];
  activeChannel?: Channel;
  platformProfiles: PlatformProfile[];
  ownerId?: string;
  channelCharacters?: ChannelCharacter[];
  onSaveCharacter?: (character: ChannelCharacter) => Promise<void>;
  onDeleteCharacter?: (characterId: string) => Promise<void>;
  channelLocations?: ChannelLocation[];
  onSaveLocation?: (location: ChannelLocation) => Promise<void>;
  onDeleteLocation?: (locationId: string) => Promise<void>;
  styleLock?: ChannelStyleLock | null;
  onSaveStyleLock?: (styleLock: ChannelStyleLock) => Promise<void>;
  getAuthHeaders?: () => Promise<Record<string, string>>;
  onSelectChannel: (channelId: string) => void;
  onCreateChannel: (params: {
    name: string;
    platformId: string;
    channelType: string;
    targetDurationPreset?: VideoDurationPreset;
    targetDurationCustomSec?: number;
  }) => Promise<void>;
  onUpdateChannel: (channel: Channel) => Promise<void>;
  onDuplicateChannel: (channel: Channel) => Promise<void>;
  onToggleArchiveChannel: (channel: Channel) => Promise<void>;
  onDeleteChannel: (channelId: string) => Promise<void>;
}

export function ChannelProfileView({
  channels,
  activeChannel,
  platformProfiles,
  ownerId = 'local',
  channelCharacters = [],
  onSaveCharacter,
  onDeleteCharacter,
  channelLocations = [],
  onSaveLocation,
  onDeleteLocation,
  styleLock = null,
  onSaveStyleLock,
  getAuthHeaders,
  onSelectChannel,
  onCreateChannel,
  onUpdateChannel,
  onDuplicateChannel,
  onToggleArchiveChannel,
  onDeleteChannel
}: ChannelProfileViewProps) {
  const defaultPlatform =
    platformProfiles.find((p) => p.isDefault) || platformProfiles[0];

  const [newName, setNewName] = useState('');
  const [newPlatformId, setNewPlatformId] = useState(defaultPlatform?.id || '');
  const [newChannelType, setNewChannelType] = useState(
    defaultPlatform?.channelTypes[0] || ''
  );
  const [newDurationPreset, setNewDurationPreset] = useState<VideoDurationPreset>('auto');
  const [newDurationCustomDraft, setNewDurationCustomDraft] = useState<string>(
    String(DEFAULT_CUSTOM_DURATION_SEC)
  );
  const [showCreateForm, setShowCreateForm] = useState(false);

  const [editingName, setEditingName] = useState('');
  const [editingPlatformId, setEditingPlatformId] = useState('');
  const [editingChannelType, setEditingChannelType] = useState('');
  const [profileForm, setProfileForm] = useState<ChannelProfile>(createDefaultChannelProfile());
  const [customDurationDraft, setCustomDurationDraft] = useState<string>(
    String(DEFAULT_CUSTOM_DURATION_SEC)
  );
  const [competitorText, setCompetitorText] = useState('');
  const [signalsText, setSignalsText] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<'json' | 'prompt' | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importRawText, setImportRawText] = useState('');
  const [importAppliedNotice, setImportAppliedNotice] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [drivePrefixEnabled, setDrivePrefixEnabledState] = useState<boolean>(() =>
    isDriveMetadataPrefixEnabled(activeChannel?.id)
  );
  const autoSaveTimerRef = useRef<number | null>(null);
  const copyFeedbackTimerRef = useRef<number | null>(null);
  const importNoticeTimerRef = useRef<number | null>(null);
  const importFileInputRef = useRef<HTMLInputElement | null>(null);

  const clearPendingAutoSave = useCallback(() => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearPendingAutoSave();
      if (copyFeedbackTimerRef.current !== null) {
        window.clearTimeout(copyFeedbackTimerRef.current);
      }
      if (importNoticeTimerRef.current !== null) {
        window.clearTimeout(importNoticeTimerRef.current);
      }
    };
  }, [clearPendingAutoSave]);

  useEffect(() => {
    if (!showImportModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowImportModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showImportModal]);

  useEffect(() => {
    setDrivePrefixEnabledState(isDriveMetadataPrefixEnabled(activeChannel?.id));
    return subscribeDriveMetadataPrefixPreference(() => {
      setDrivePrefixEnabledState(isDriveMetadataPrefixEnabled(activeChannel?.id));
    });
  }, [activeChannel?.id]);

  const handleToggleDriveMetadataPrefix = useCallback(
    (nextEnabled: boolean) => {
      setDriveMetadataPrefixEnabled(nextEnabled, activeChannel?.id || null);
      setDrivePrefixEnabledState(nextEnabled);
      setProfileForm((prev) => ({
        ...prev,
        enableDriveMetadataPrefix: nextEnabled
      }));
    },
    [activeChannel?.id]
  );

  useEffect(() => {
    const plat = platformProfiles.find((p) => p.id === newPlatformId) || defaultPlatform;
    if (plat && !plat.channelTypes.includes(newChannelType)) {
      setNewChannelType(plat.channelTypes[0] || 'Kênh tiêu chuẩn');
    }
  }, [newPlatformId, platformProfiles, defaultPlatform, newChannelType]);

  useEffect(() => {
    clearPendingAutoSave();
    if (activeChannel) {
      setEditingName(activeChannel.name);
      setEditingPlatformId(activeChannel.platformId);
      setEditingChannelType(activeChannel.channelType);
      setProfileForm(activeChannel.profile);
      setCustomDurationDraft(
        String(
          clampCustomDurationSec(
            activeChannel.profile.targetDurationCustomSec,
            DEFAULT_CUSTOM_DURATION_SEC
          )
        )
      );
      setCompetitorText((activeChannel.profile.competitors || []).join('\n'));
      setSignalsText((activeChannel.profile.scaleConditions?.signals || []).join('\n'));
      if (typeof activeChannel.profile.enableDriveMetadataPrefix === 'boolean') {
        setDriveMetadataPrefixEnabled(
          activeChannel.profile.enableDriveMetadataPrefix,
          activeChannel.id
        );
      }
    }
  }, [activeChannel?.id, activeChannel?.updatedAt, clearPendingAutoSave]);

  const liveFormProfile = useMemo<ChannelProfile>(() => {
    const isCustomDuration = profileForm.targetDurationPreset === 'custom';
    return {
      ...profileForm,
      ...(isCustomDuration
        ? {
            targetDurationCustomSec: clampCustomDurationSec(
              customDurationDraft,
              profileForm.targetDurationCustomSec ?? DEFAULT_CUSTOM_DURATION_SEC
            )
          }
        : {}),
      competitors: competitorText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      scaleConditions: {
        ...profileForm.scaleConditions,
        signals: signalsText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean)
      }
    };
  }, [profileForm, customDurationDraft, competitorText, signalsText]);

  const buildCandidateChannel = useCallback((): Channel | null => {
    if (!activeChannel || !editingName.trim()) return null;
    return {
      ...activeChannel,
      name: editingName.trim(),
      platformId: editingPlatformId,
      channelType: editingChannelType,
      profile: liveFormProfile,
      updatedAt: new Date().toISOString()
    };
  }, [
    activeChannel,
    editingName,
    editingPlatformId,
    editingChannelType,
    liveFormProfile
  ]);

  // Mục 3.4: Debounce 1.5s khi người dùng gõ sửa form Hồ sơ kênh (nếu bật enableFormSaveDebounce và chưa vượt ngưỡng 90% ngân sách)
  useEffect(() => {
    clearPendingAutoSave();
    const fbFlags = getFirebaseOptimizationFlags();
    if (!fbFlags.enableFormSaveDebounce || !activeChannel) return;
    if (getFirestoreMetricsSnapshot().isAutoSavePaused) return;

    const candidate = buildCandidateChannel();
    if (!candidate) return;
    const diff = computeChangedChannelFields(activeChannel, candidate);
    if (!diff) return; // Không có trường nào thay đổi -> không đặt timer ghi

    autoSaveTimerRef.current = window.setTimeout(async () => {
      autoSaveTimerRef.current = null;
      if (getFirestoreMetricsSnapshot().isAutoSavePaused) return;
      const latestCandidate = buildCandidateChannel();
      if (!latestCandidate) return;
      const latestDiff = computeChangedChannelFields(activeChannel, latestCandidate);
      if (!latestDiff) return;
      await onUpdateChannel(latestCandidate);
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2000);
    }, FIREBASE_OPTIMIZATION_CONSTANTS.FORM_SAVE_DEBOUNCE_MS);

    return () => clearPendingAutoSave();
  }, [
    activeChannel,
    buildCandidateChannel,
    clearPendingAutoSave,
    onUpdateChannel
  ]);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const plat = platformProfiles.find((p) => p.id === newPlatformId) || defaultPlatform;
    if (!plat) return;
    const clampedCustom =
      newDurationPreset === 'custom'
        ? clampCustomDurationSec(newDurationCustomDraft, DEFAULT_CUSTOM_DURATION_SEC)
        : undefined;
    await onCreateChannel({
      name: newName.trim(),
      platformId: plat.id,
      channelType: newChannelType || plat.channelTypes[0] || 'Kênh tiêu chuẩn',
      ...(newDurationPreset !== 'auto'
        ? {
            targetDurationPreset: newDurationPreset,
            ...(clampedCustom !== undefined ? { targetDurationCustomSec: clampedCustom } : {})
          }
        : {})
    });
    setNewName('');
    setNewDurationPreset('auto');
    setNewDurationCustomDraft(String(DEFAULT_CUSTOM_DURATION_SEC));
    setShowCreateForm(false);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    // Khi bấm nút "Lưu", hủy timer debounce đang chờ và lưu ngay lập tức (Mục 3.4)
    clearPendingAutoSave();
    const updatedChannel = buildCandidateChannel();
    if (!updatedChannel || !activeChannel) return;
    const diff = computeChangedChannelFields(activeChannel, updatedChannel);
    if (diff) {
      await onUpdateChannel(updatedChannel);
    }
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  const activePlatformObj =
    platformProfiles.find((p) => p.id === editingPlatformId) || defaultPlatform;

  const copyToClipboardSafe = useCallback(async (text: string): Promise<boolean> => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fallback sang execCommand nếu môi trường iframe chặn Clipboard API
    }
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }, []);

  const flashCopyFeedback = useCallback((kind: 'json' | 'prompt') => {
    setCopyFeedback(kind);
    if (copyFeedbackTimerRef.current !== null) {
      window.clearTimeout(copyFeedbackTimerRef.current);
    }
    copyFeedbackTimerRef.current = window.setTimeout(() => {
      copyFeedbackTimerRef.current = null;
      setCopyFeedback(null);
    }, 2000);
  }, []);

  const handleCopyProfileJson = useCallback(async () => {
    const json = exportChannelProfileToJson(liveFormProfile);
    await copyToClipboardSafe(json);
    flashCopyFeedback('json');
  }, [liveFormProfile, copyToClipboardSafe, flashCopyFeedback]);

  const handleCopyAiEditPrompt = useCallback(async () => {
    const promptText = buildChannelProfileAiEditPrompt(liveFormProfile, {
      name: editingName.trim() || activeChannel?.name || '',
      platform: activePlatformObj?.name || editingPlatformId || ''
    });
    await copyToClipboardSafe(promptText);
    flashCopyFeedback('prompt');
  }, [
    liveFormProfile,
    editingName,
    activeChannel?.name,
    activePlatformObj?.name,
    editingPlatformId,
    copyToClipboardSafe,
    flashCopyFeedback
  ]);

  const handleDownloadCurrentProfileJson = useCallback(() => {
    const json = exportChannelProfileToJson(liveFormProfile);
    const slug = (editingName || activeChannel?.name || 'kenh')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'kenh';
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ho-so-kenh-${slug}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [liveFormProfile, editingName, activeChannel?.name]);

  const importPreview = useMemo(() => {
    if (!showImportModal || !importRawText.trim()) return null;
    const parsed = parseChannelProfileImportJson(importRawText, {
      currentPreset: liveFormProfile.targetDurationPreset
    });
    const diffs = parsed.ok ? diffChannelProfileImport(liveFormProfile, parsed.patch) : [];
    return { parsed, diffs };
  }, [showImportModal, importRawText, liveFormProfile]);

  const handleImportFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImportRawText(reader.result);
      }
    };
    reader.readAsText(file, 'utf-8');
  }, []);

  const handleApplyImportedProfile = useCallback(() => {
    if (!importPreview || !importPreview.parsed.ok || importPreview.diffs.length === 0) return;
    const merged = mergeChannelProfileImport(liveFormProfile, importPreview.parsed.patch);
    setProfileForm(merged);
    setCompetitorText((merged.competitors || []).join('\n'));
    setSignalsText((merged.scaleConditions?.signals || []).join('\n'));
    setCustomDurationDraft(
      String(
        clampCustomDurationSec(
          merged.targetDurationCustomSec,
          DEFAULT_CUSTOM_DURATION_SEC
        )
      )
    );
    const changeCount = importPreview.diffs.length;
    setShowImportModal(false);
    setImportRawText('');

    const autoSaveActive =
      getFirebaseOptimizationFlags().enableFormSaveDebounce &&
      !getFirestoreMetricsSnapshot().isAutoSavePaused;
    setImportAppliedNotice(
      autoSaveActive
        ? `Đã áp dụng ${changeCount} thay đổi vào biểu mẫu — hệ thống sẽ tự động lưu sau giây lát (hoặc bấm "Lưu Hồ sơ Kênh" ngay).`
        : `Đã áp dụng ${changeCount} thay đổi vào biểu mẫu — hãy rà soát và bấm "Lưu Hồ sơ Kênh" để lưu.`
    );
    if (importNoticeTimerRef.current !== null) {
      window.clearTimeout(importNoticeTimerRef.current);
    }
    importNoticeTimerRef.current = window.setTimeout(() => {
      importNoticeTimerRef.current = null;
      setImportAppliedNotice(null);
    }, 7000);
  }, [importPreview, liveFormProfile]);

  const visibleChannels = channels.filter((c) =>
    showArchived ? true : c.status === 'active'
  );

  return (
    <div className="space-y-6">
      {/* Quản lý danh sách kênh */}
      <section className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Quản lý Danh sách Kênh ({channels.filter((c) => c.status === 'active').length} hoạt động)
            </h2>
            <p className="text-xs text-slate-500 dark:text-[#8B98AB] mt-0.5">
              Tạo mới, đổi tên, nhân bản, lưu trữ hoặc xóa kênh. Mỗi kênh có hồ sơ và dữ liệu pipeline độc lập.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowArchived((v) => !v)}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {showArchived ? 'Ẩn kênh đã lưu trữ' : `Hiện kênh lưu trữ (${channels.filter((c) => c.status === 'archived').length})`}
            </button>
            <button
              type="button"
              onClick={() => setShowCreateForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-2xs transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35"
            >
              <Plus className="w-4 h-4" />
              <span>Tạo kênh mới</span>
            </button>
          </div>
        </div>

        {showCreateForm && (
          <form
            onSubmit={handleCreateSubmit}
            className="p-4 bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-lg grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end"
          >
            <div className="min-w-0">
              <label htmlFor="new-channel-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Tên kênh mới *
              </label>
              <input
                id="new-channel-name"
                type="text"
                required
                placeholder="Ví dụ: Kênh Chia sẻ Kỹ năng"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="w-full min-h-[42px] sm:min-h-[38px] min-w-0 max-w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="new-channel-platform" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Nền tảng (mặc định {defaultPlatform?.name})
              </label>
              <select
                id="new-channel-platform"
                value={newPlatformId}
                onChange={(e) => {
                  const pid = e.target.value;
                  setNewPlatformId(pid);
                  const found = platformProfiles.find((p) => p.id === pid);
                  if (found) setNewChannelType(found.channelTypes[0] || '');
                }}
                className="w-full min-h-[42px] sm:min-h-[38px] min-w-0 max-w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 truncate"
              >
                {platformProfiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-0">
              <label htmlFor="new-channel-type" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Loại kênh
              </label>
              <select
                id="new-channel-type"
                value={newChannelType}
                onChange={(e) => setNewChannelType(e.target.value)}
                className="w-full min-h-[42px] sm:min-h-[38px] min-w-0 max-w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 truncate"
              >
                {(platformProfiles.find((p) => p.id === newPlatformId)?.channelTypes || ['Kênh tiêu chuẩn']).map(
                  (ct) => (
                    <option key={ct} value={ct}>
                      {ct}
                    </option>
                  )
                )}
              </select>
            </div>
            <div className="min-w-0">
              <label htmlFor="new-channel-duration" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Thời lượng video mặc định
              </label>
              <div className="flex items-center gap-1.5 min-w-0">
                <select
                  id="new-channel-duration"
                  data-testid="new-channel-duration-select"
                  value={newDurationPreset}
                  onChange={(e) => {
                    const next = e.target.value as VideoDurationPreset;
                    setNewDurationPreset(next);
                    if (next === 'custom') {
                      const prevPolicy = resolveEffectiveVideoDurationPolicy({
                        channelPreset: newDurationPreset,
                        channelCustomSec: newDurationCustomDraft
                      });
                      setNewDurationCustomDraft(
                        String(prevPolicy.targetSec ?? DEFAULT_CUSTOM_DURATION_SEC)
                      );
                    }
                  }}
                  className="flex-1 min-h-[42px] sm:min-h-[38px] min-w-0 max-w-full px-2.5 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 truncate"
                >
                  {VIDEO_DURATION_PRESET_LIST.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.labelVi}
                    </option>
                  ))}
                </select>
                {newDurationPreset === 'custom' && (
                  <div className="inline-flex items-center gap-1 shrink-0">
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label="Số giây tùy chỉnh cho kênh mới"
                      value={newDurationCustomDraft}
                      onChange={(e) => setNewDurationCustomDraft(e.target.value)}
                      onBlur={() =>
                        setNewDurationCustomDraft(
                          String(
                            clampCustomDurationSec(
                              newDurationCustomDraft,
                              DEFAULT_CUSTOM_DURATION_SEC
                            )
                          )
                        )
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          setNewDurationCustomDraft(
                            String(
                              clampCustomDurationSec(
                                newDurationCustomDraft,
                                DEFAULT_CUSTOM_DURATION_SEC
                              )
                            )
                          );
                          e.currentTarget.blur();
                        }
                      }}
                      className="w-16 min-h-[42px] sm:min-h-[38px] px-2 py-2 text-sm tabular-nums bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg text-center"
                    />
                    <span className="text-xs text-slate-500 dark:text-[#8B98AB]">s</span>
                  </div>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 min-w-0 sm:col-span-2 lg:col-span-4 justify-end">
              <button
                type="submit"
                className="flex-1 sm:flex-initial min-h-[42px] sm:min-h-[38px] px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Xác nhận tạo kênh
              </button>
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="min-h-[42px] sm:min-h-[38px] px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Hủy
              </button>
            </div>
          </form>
        )}

        {/* Danh sách kênh — Thẻ dọc trên Mobile (< 768px) */}
        <div data-testid="channel-profile-mobile-cards" className="md:hidden space-y-3">
          {visibleChannels.map((ch) => {
            const plat = platformProfiles.find((p) => p.id === ch.platformId);
            const isSelected = activeChannel?.id === ch.id;
            return (
              <div
                key={`card_${ch.id}`}
                className={`border rounded-xl p-3.5 space-y-2.5 transition-colors ${
                  isSelected
                    ? 'bg-blue-50/40 dark:bg-blue-500/15 border-blue-200 dark:border-blue-500/35'
                    : 'bg-white dark:bg-[#161B22] border-slate-200 dark:border-[#2A3240]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectChannel(ch.id)}
                    className="text-left hover:text-blue-700 dark:hover:text-blue-200 focus:outline-none flex flex-wrap items-center gap-1.5 min-w-0"
                  >
                    <span className="font-semibold text-sm text-slate-900 dark:text-slate-100 [overflow-wrap:anywhere]">
                      {ch.name}
                    </span>
                    {isSelected && (
                      <span className="px-1.5 py-0.5 text-[11px] font-medium text-blue-700 dark:text-blue-300 bg-blue-100/80 dark:bg-blue-500/20 rounded whitespace-nowrap">
                        Đang chọn
                      </span>
                    )}
                    {ch.status === 'archived' && (
                      <span className="px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300 bg-amber-100/80 dark:bg-amber-500/20 rounded whitespace-nowrap">
                        Đã lưu trữ
                      </span>
                    )}
                  </button>
                  <span className="text-[11px] text-slate-500 dark:text-[#8B98AB] tabular-nums whitespace-nowrap shrink-0">
                    {formatDateVN(ch.updatedAt)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                  <span className="font-medium text-slate-800 dark:text-slate-200">{plat?.name || ch.platformId}</span>
                  <span aria-hidden="true">·</span>
                  <span>{ch.channelType}</span>
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 [overflow-wrap:anywhere]">
                  <span className="text-slate-500 dark:text-[#8B98AB]">Ngách: </span>
                  {ch.profile.niche || 'Chưa điền ngách'}
                </p>

                <div className="pt-1 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectChannel(ch.id)}
                    aria-label={`Chọn kênh ${ch.name}`}
                    className={`flex-1 min-h-[44px] px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      isSelected
                        ? 'bg-blue-600 text-white hover:bg-blue-700 shadow-2xs'
                        : 'bg-white dark:bg-[#161B22] text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-[#394457] hover:bg-slate-50 dark:hover:bg-[#1F2631] hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {isSelected ? 'Đang chọn' : 'Chọn kênh'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDuplicateChannel(ch)}
                    aria-label={`Nhân bản kênh ${ch.name}`}
                    title="Nhân bản kênh"
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] rounded-lg transition-colors shrink-0"
                  >
                    <CopyPlus className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleArchiveChannel(ch)}
                    aria-label={
                      ch.status === 'active'
                        ? `Lưu trữ kênh ${ch.name}`
                        : `Khôi phục kênh ${ch.name}`
                    }
                    title={ch.status === 'active' ? 'Lưu trữ kênh' : 'Khôi phục kênh'}
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] rounded-lg transition-colors shrink-0"
                  >
                    {ch.status === 'active' ? (
                      <Archive className="w-4 h-4" />
                    ) : (
                      <RotateCcw className="w-4 h-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(ch.id)}
                    aria-label={`Xóa kênh ${ch.name}`}
                    title="Xóa kênh"
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-red-600 dark:text-red-400 hover:text-red-800 dark:hover:text-red-200 bg-red-50 dark:bg-red-500/15 hover:bg-red-100 dark:hover:bg-red-500/25 rounded-lg transition-colors shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Bảng danh sách kênh — Tablet & Desktop (>= 768px) */}
        <div className="hidden md:block overflow-x-auto border border-slate-200 dark:border-[#2A3240] rounded-xl">
          <table className="w-full min-w-[680px] text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50/80 dark:bg-[#1C222D]/80 border-b border-slate-200 dark:border-[#2A3240] text-xs text-slate-600 dark:text-slate-400">
                <th className="py-2.5 px-3.5 font-semibold min-w-[200px]">Tên kênh</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Nền tảng · Loại kênh</th>
                <th className="py-2.5 px-3 font-semibold min-w-[200px]">Ngách nội dung</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Cập nhật</th>
                <th className="py-2.5 px-3.5 font-semibold text-right whitespace-nowrap">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[#212836]">
              {visibleChannels.map((ch) => {
                const plat = platformProfiles.find((p) => p.id === ch.platformId);
                const isSelected = activeChannel?.id === ch.id;
                return (
                  <tr
                    key={ch.id}
                    className={`${isSelected ? 'bg-blue-50/50 dark:bg-blue-500/15' : 'hover:bg-slate-50 dark:hover:bg-[#1F2631]'} transition-colors`}
                  >
                    <td className="py-3 px-3.5 font-medium text-slate-900 dark:text-slate-100 min-w-[200px]">
                      <button
                        type="button"
                        onClick={() => onSelectChannel(ch.id)}
                        className="text-left hover:text-blue-700 dark:hover:text-blue-200 focus:outline-none inline-flex flex-wrap items-center gap-1.5"
                      >
                        <span className="font-semibold">{ch.name}</span>
                        {isSelected && (
                          <span className="px-1.5 py-0.5 text-[11px] font-medium text-blue-700 dark:text-blue-300 bg-blue-100/80 dark:bg-blue-500/20 rounded whitespace-nowrap">
                            Đang chọn
                          </span>
                        )}
                        {ch.status === 'archived' && (
                          <span className="px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300 bg-amber-100/80 dark:bg-amber-500/20 rounded whitespace-nowrap">
                            Đã lưu trữ
                          </span>
                        )}
                      </button>
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      <span className="font-medium text-slate-800 dark:text-slate-200">{plat?.name || ch.platformId}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{ch.channelType}</span>
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-600 dark:text-slate-400 min-w-[200px] max-w-xs truncate">
                      {ch.profile.niche || 'Chưa điền ngách'}
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-500 dark:text-[#8B98AB] tabular-nums whitespace-nowrap">
                      {formatDateVN(ch.updatedAt)}
                    </td>
                    <td className="py-3 px-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onSelectChannel(ch.id)}
                          aria-label={`Chọn kênh ${ch.name}`}
                          className="px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] rounded transition-colors"
                        >
                          Chọn
                        </button>
                        <button
                          type="button"
                          onClick={() => onDuplicateChannel(ch)}
                          aria-label={`Nhân bản kênh ${ch.name}`}
                          title="Nhân bản kênh"
                          className="p-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] rounded transition-colors"
                        >
                          <CopyPlus className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleArchiveChannel(ch)}
                          aria-label={
                            ch.status === 'active'
                              ? `Lưu trữ kênh ${ch.name}`
                              : `Khôi phục kênh ${ch.name}`
                          }
                          title={ch.status === 'active' ? 'Lưu trữ kênh' : 'Khôi phục kênh'}
                          className="p-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] rounded transition-colors"
                        >
                          {ch.status === 'active' ? (
                            <Archive className="w-3.5 h-3.5" />
                          ) : (
                            <RotateCcw className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(ch.id)}
                          aria-label={`Xóa kênh ${ch.name}`}
                          title="Xóa kênh"
                          className="p-1.5 text-red-600 dark:text-red-400 hover:text-red-800 dark:hover:text-red-200 bg-red-50 dark:bg-red-500/15 hover:bg-red-100 dark:hover:bg-red-500/25 rounded transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Hộp thoại xác nhận xóa kênh */}
        {confirmDeleteId && (
          <div className="p-4 bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/35 rounded-lg flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-red-900 dark:text-red-200">
              <strong>Xác nhận xóa vĩnh viễn:</strong> Bạn có chắc chắn muốn xóa kênh{' '}
              <span className="font-semibold">
                {channels.find((c) => c.id === confirmDeleteId)?.name}
              </span>{' '}
              cùng toàn bộ kết quả Agent của kênh này không?
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  const id = confirmDeleteId;
                  setConfirmDeleteId(null);
                  await onDeleteChannel(id);
                }}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors"
              >
                Xác nhận xóa kênh
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              >
                Hủy
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Biểu mẫu Hồ sơ Kênh đang chọn */}
      {activeChannel ? (
        <form onSubmit={handleSaveProfile} className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-[#2A3240] pb-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-slate-500 dark:text-[#8B98AB]" />
                <span>Hồ sơ Kênh: {activeChannel.name}</span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-[#8B98AB] mt-0.5">
                Thông tin này được đóng gói vào thẻ &lt;channel_profile&gt; khi gửi cho các Agent.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {savedNotice && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                  <Check className="w-4 h-4" />
                  <span>Đã lưu hồ sơ kênh</span>
                </span>
              )}
              <button
                type="button"
                data-testid="channel-profile-copy-json-btn"
                onClick={handleCopyProfileJson}
                title="Copy JSON hồ sơ kênh hiện tại (bao gồm các thay đổi đang nhập)"
                className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] border border-slate-200 dark:border-[#30394A] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {copyFeedback === 'json' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span className="text-emerald-700 dark:text-emerald-300">Đã copy</span>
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
                data-testid="channel-profile-copy-ai-prompt-btn"
                onClick={handleCopyAiEditPrompt}
                title="Copy gói Prompt hướng dẫn + JSON hiện tại để dán sang ChatGPT / Claude / Gemini chỉnh sửa"
                className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-indigo-700 dark:text-indigo-200 bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 border border-indigo-200 dark:border-indigo-500/35 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {copyFeedback === 'prompt' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span className="text-emerald-700 dark:text-emerald-300">Đã copy prompt</span>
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
                data-testid="channel-profile-import-json-btn"
                onClick={() => setShowImportModal(true)}
                title="Nhập JSON phản hồi từ AI hoặc tệp .json kèm xem trước thay đổi Cũ → Mới"
                className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#161B22] hover:bg-slate-50 dark:hover:bg-[#1F2631] border border-slate-300 dark:border-[#394457] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Import JSON</span>
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-2xs transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35"
              >
                <Save className="w-4 h-4" />
                <span>Lưu Hồ sơ Kênh</span>
              </button>
            </div>
          </div>

          {importAppliedNotice && (
            <div
              data-testid="channel-profile-import-applied-notice"
              className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-emerald-200 dark:border-emerald-500/35 bg-emerald-50/80 dark:bg-emerald-500/10 text-xs text-emerald-900 dark:text-emerald-200"
            >
              <span className="inline-flex items-center gap-1.5">
                <Check className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>{importAppliedNotice}</span>
              </span>
              <button
                type="button"
                onClick={() => setImportAppliedNotice(null)}
                aria-label="Đóng thông báo"
                className="p-0.5 text-emerald-700 dark:text-emerald-300 hover:opacity-80"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Hàng 1: Tên kênh, Nền tảng, Loại kênh, Ngôn ngữ nội dung */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
            <div className="min-w-0">
              <label htmlFor="edit-channel-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Tên kênh *
              </label>
              <input
                id="edit-channel-name"
                type="text"
                required
                value={editingName}
                onChange={(e) => setEditingName(e.target.value)}
                className="w-full min-h-[42px] sm:min-h-[38px] min-w-0 max-w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div className="min-w-0">
              <label htmlFor="edit-channel-platform" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Nền tảng của kênh
              </label>
              <select
                id="edit-channel-platform"
                value={editingPlatformId}
                onChange={(e) => {
                  const pid = e.target.value;
                  setEditingPlatformId(pid);
                  const found = platformProfiles.find((p) => p.id === pid);
                  if (found) setEditingChannelType(found.channelTypes[0] || '');
                }}
                className="w-full min-h-[42px] sm:min-h-[38px] min-w-0 max-w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 truncate"
              >
                {platformProfiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-0">
              <label htmlFor="edit-channel-type" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Loại kênh (từ Hồ sơ nền tảng)
              </label>
              <select
                id="edit-channel-type"
                value={editingChannelType}
                onChange={(e) => setEditingChannelType(e.target.value)}
                className="w-full min-h-[42px] sm:min-h-[38px] min-w-0 max-w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 truncate"
              >
                {(activePlatformObj?.channelTypes || ['Kênh tiêu chuẩn']).map((ct) => (
                  <option key={ct} value={ct}>
                    {ct}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-0">
              <label htmlFor="edit-content-lang" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Ngôn ngữ nội dung
              </label>
              <input
                id="edit-content-lang"
                type="text"
                value={profileForm.contentLanguage}
                onChange={(e) =>
                  setProfileForm({ ...profileForm, contentLanguage: e.target.value })
                }
                placeholder="Tiếng Việt"
                className="w-full min-h-[42px] sm:min-h-[38px] min-w-0 max-w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>

          {/* Hàng 2: Ngách & Khán giả */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="edit-niche" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Ngách nội dung (Niche) *
              </label>
              <textarea
                id="edit-niche"
                rows={3}
                placeholder="Ví dụ: Quản lý tài chính cá nhân và tối ưu chi tiêu cho người mới đi làm..."
                value={profileForm.niche}
                onChange={(e) => setProfileForm({ ...profileForm, niche: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label htmlFor="edit-audience" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Đối tượng khán giả mục tiêu (Audience) *
              </label>
              <textarea
                id="edit-audience"
                rows={3}
                placeholder="Ví dụ: Nhân viên văn phòng 22-30 tuổi tại đô thị, thu nhập 10-20 triệu, hay hụt tiền cuối tháng..."
                value={profileForm.audience}
                onChange={(e) => setProfileForm({ ...profileForm, audience: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>

          {/* Hàng 3: Giọng văn, Mục tiêu 90 ngày, Hướng kiếm tiền */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="edit-tone" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Giọng văn & Phong cách (Tone)
              </label>
              <input
                id="edit-tone"
                type="text"
                value={profileForm.tone}
                onChange={(e) => setProfileForm({ ...profileForm, tone: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label htmlFor="edit-goals90d" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Mục tiêu 90 ngày (Goals 90d)
              </label>
              <input
                id="edit-goals90d"
                type="text"
                placeholder="Ví dụ: Đăng đều 3 bài/tuần, xây dựng cộng đồng 5.000 thành viên..."
                value={profileForm.goals90d}
                onChange={(e) => setProfileForm({ ...profileForm, goals90d: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label htmlFor="edit-monetization" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Mô hình kiếm tiền kỳ vọng
              </label>
              <input
                id="edit-monetization"
                type="text"
                placeholder="Ví dụ: Dịch vụ tư vấn, sản phẩm số, tiếp thị liên kết..."
                value={profileForm.monetization}
                onChange={(e) =>
                  setProfileForm({ ...profileForm, monetization: e.target.value })
                }
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>

          {/* Hàng 3b: Định hướng Thể loại Video mặc định của kênh (Genre-Aware Engine) */}
          {(() => {
            const selectedGenreId: ContentGenreId =
              normalizeContentGenreId(profileForm.contentGenre) || 'auto_from_profile';
            const inferredForLegacy =
              selectedGenreId === 'auto_from_profile'
                ? inferContentGenreFromProfile(profileForm)
                : null;
            const selectedPreset = CONTENT_GENRE_PRESETS[selectedGenreId];

            return (
              <div
                data-testid="channel-content-genre-section"
                className="pt-4 border-t border-slate-100 dark:border-[#212836] space-y-3"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Định hướng Thể loại Video mặc định (Áp dụng cho toàn bộ 12 Agent)
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-[#8B98AB] mt-0.5">
                      Khóa đúng khuôn mẫu kịch bản, thoại nhân vật, nhịp dựng và tiêu chí QA cho kênh; vẫn có thể đổi riêng từng bài trong Lịch nội dung.
                    </p>
                  </div>
                  <span className="text-[11px] font-medium text-slate-600 dark:text-[#8B98AB]">
                    Chế độ mặc định: <span className="text-slate-800 dark:text-slate-200">{selectedPreset.defaultScriptModeLabelVi}</span>
                  </span>
                </div>

                {inferredForLegacy &&
                  inferredForLegacy.inferred &&
                  inferredForLegacy.genreId !== 'auto_from_profile' && (
                    <div
                      data-testid="channel-genre-auto-hint"
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-amber-200 dark:border-amber-500/35 bg-amber-50/70 dark:bg-amber-500/10 text-xs text-amber-900 dark:text-amber-200"
                    >
                      <span>
                        Hệ thống đang tự suy luận theo hồ sơ:{' '}
                        <strong>{CONTENT_GENRE_PRESETS[inferredForLegacy.genreId].shortLabelVi}</strong>.{' '}
                        {inferredForLegacy.reasonVi}
                      </span>
                      <button
                        type="button"
                        data-testid="apply-inferred-genre-btn"
                        onClick={() =>
                          setProfileForm({
                            ...profileForm,
                            contentGenre: inferredForLegacy.genreId
                          })
                        }
                        className="px-2.5 py-1 text-[11px] font-semibold text-amber-950 dark:text-amber-100 bg-white dark:bg-[#161B22] border border-amber-300 dark:border-amber-500/45 hover:bg-amber-100/70 dark:hover:bg-amber-500/20 rounded-md whitespace-nowrap shrink-0 transition-colors"
                      >
                        Khóa thể loại này
                      </button>
                    </div>
                  )}

                <div
                  role="radiogroup"
                  aria-label="Chọn thể loại video mặc định của kênh"
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5"
                >
                  {ALL_CONTENT_GENRE_IDS.map((gid) => {
                    const preset = CONTENT_GENRE_PRESETS[gid];
                    const isSelected = selectedGenreId === gid;
                    return (
                      <button
                        key={gid}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        data-testid={`channel-genre-option-${gid}`}
                        onClick={() =>
                          setProfileForm({
                            ...profileForm,
                            contentGenre: gid
                          })
                        }
                        className={`text-left p-3 rounded-lg border transition-colors flex flex-col justify-between gap-1.5 ${
                          isSelected
                            ? 'border-blue-600 dark:border-blue-400 bg-blue-50/60 dark:bg-blue-500/12'
                            : 'border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] hover:border-slate-300 dark:hover:border-[#394457] hover:bg-slate-50/70 dark:hover:bg-[#1C222D]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span
                            className={`text-xs font-semibold leading-snug ${
                              isSelected
                                ? 'text-blue-800 dark:text-blue-200'
                                : 'text-slate-800 dark:text-slate-100'
                            }`}
                          >
                            {preset.shortLabelVi}
                          </span>
                          <span
                            className={`text-[11px] font-medium shrink-0 ${
                              isSelected
                                ? 'text-blue-700 dark:text-blue-300'
                                : 'text-slate-500 dark:text-[#8B98AB]'
                            }`}
                          >
                            {preset.defaultScriptModeLabelVi}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-[#8B98AB] leading-relaxed">
                          {preset.taglineVi}
                        </p>
                      </button>
                    );
                  })}
                </div>

                <div>
                  <label
                    htmlFor="edit-content-genre-notes"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Quy tắc riêng bổ sung cho thể loại này (Tùy chọn)
                  </label>
                  <input
                    id="edit-content-genre-notes"
                    type="text"
                    maxLength={600}
                    placeholder="Ví dụ: Mỗi tập kết bằng cú lật hài nhẹ, tối đa 2 nhân vật, tuyệt đối không chèn CTA bán hàng..."
                    value={profileForm.contentGenreNotes || ''}
                    onChange={(e) =>
                      setProfileForm({
                        ...profileForm,
                        contentGenreNotes: e.target.value
                      })
                    }
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>
              </div>
            );
          })()}

          {/* Hàng 3b: Thời lượng video mặc định của kênh (Tầng 1 — đồng bộ xuyên suốt 12 Agent & Muse AI) */}
          {(() => {
            const selectedDurationPreset: VideoDurationPreset =
              profileForm.targetDurationPreset || 'auto';
            const channelDurationPolicy = resolveEffectiveVideoDurationPolicy({
              channelPreset: selectedDurationPreset,
              channelCustomSec: profileForm.targetDurationCustomSec
            });

            const handleChannelDurationPresetChange = (nextPreset: VideoDurationPreset) => {
              if (nextPreset === 'custom') {
                const initialSec = clampCustomDurationSec(
                  profileForm.targetDurationCustomSec ??
                    channelDurationPolicy.targetSec ??
                    DEFAULT_CUSTOM_DURATION_SEC
                );
                setCustomDurationDraft(String(initialSec));
                setProfileForm((prev) => ({
                  ...prev,
                  targetDurationPreset: 'custom',
                  targetDurationCustomSec: initialSec
                }));
                return;
              }
              setProfileForm((prev) => {
                const { targetDurationCustomSec: _dropSec, ...rest } = prev;
                if (nextPreset === 'auto') {
                  const { targetDurationPreset: _dropPreset, ...cleanRest } = rest;
                  return cleanRest;
                }
                return {
                  ...rest,
                  targetDurationPreset: nextPreset
                };
              });
            };

            const commitChannelCustomDuration = () => {
              const clamped = clampCustomDurationSec(
                customDurationDraft,
                profileForm.targetDurationCustomSec ?? DEFAULT_CUSTOM_DURATION_SEC
              );
              setCustomDurationDraft(String(clamped));
              setProfileForm((prev) =>
                prev.targetDurationPreset === 'custom' && prev.targetDurationCustomSec === clamped
                  ? prev
                  : {
                      ...prev,
                      targetDurationPreset: 'custom',
                      targetDurationCustomSec: clamped
                    }
              );
            };

            return (
              <div
                data-testid="channel-target-duration-section"
                className="pt-2 border-t border-slate-100 dark:border-[#212836] space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <label
                      htmlFor="edit-channel-duration-preset"
                      className="block text-xs font-semibold text-slate-800 dark:text-slate-200"
                    >
                      Thời lượng video mặc định
                    </label>
                    <p className="text-[11px] text-slate-500 dark:text-[#8B98AB] mt-0.5">
                      Áp dụng mặc định cho mọi bài video của kênh (có thể ghi đè riêng trên từng tập trong Lịch nội dung).
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      id="edit-channel-duration-preset"
                      data-testid="channel-duration-preset-select"
                      value={selectedDurationPreset}
                      onChange={(e) =>
                        handleChannelDurationPresetChange(e.target.value as VideoDurationPreset)
                      }
                      className="min-h-[38px] px-3 py-1.5 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/35 text-slate-800 dark:text-slate-100"
                    >
                      {VIDEO_DURATION_PRESET_LIST.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.labelVi}
                        </option>
                      ))}
                    </select>
                    {selectedDurationPreset === 'custom' && (
                      <div className="inline-flex items-center gap-1.5">
                        <input
                          id="edit-channel-duration-custom"
                          data-testid="channel-duration-custom-input"
                          type="text"
                          inputMode="numeric"
                          aria-label="Thời lượng tùy chỉnh tính bằng giây (15 đến 300)"
                          placeholder="60"
                          value={customDurationDraft}
                          onChange={(e) => setCustomDurationDraft(e.target.value)}
                          onBlur={commitChannelCustomDuration}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitChannelCustomDuration();
                              e.currentTarget.blur();
                            }
                          }}
                          className="w-20 min-h-[38px] px-2.5 py-1.5 text-sm tabular-nums text-center bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/35"
                        />
                        <span className="text-xs text-slate-500 dark:text-[#8B98AB]">giây (15–300)</span>
                      </div>
                    )}
                  </div>
                </div>
                <p
                  data-testid="channel-duration-hint"
                  className="text-[11px] text-slate-600 dark:text-[#8B98AB] leading-relaxed"
                >
                  {channelDurationPolicy.isExplicit ? (
                    <>
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        Mục tiêu {channelDurationPolicy.minSec}–{channelDurationPolicy.maxSec}s
                      </span>
                      {' · '}
                      Gợi ý {channelDurationPolicy.recommendedShotsMin}–{channelDurationPolicy.recommendedShotsMax} cảnh
                      {' · '}
                      Thoại VI {channelDurationPolicy.dialogueWordsMin}–{channelDurationPolicy.dialogueWordsMax} từ
                      {channelDurationPolicy.shouldRecommendMultiPart
                        ? ' · Khuyến nghị tách 2–3 phần ngắn dùng chung CHAR_xx/LOC_xx.'
                        : '.'}
                    </>
                  ) : (
                    channelDurationPolicy.pacingGuidanceVi
                  )}
                </p>
              </div>
            );
          })()}

          {/* Hàng 4: Nguồn lực (Resources) */}
          <div className="pt-2 border-t border-slate-100 dark:border-[#212836]">
            <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200 mb-3">
              Nguồn lực sản xuất thực tế (Resources)
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div>
                <label htmlFor="res-hours" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Số giờ mỗi tuần
                </label>
                <input
                  id="res-hours"
                  type="number"
                  min={1}
                  max={168}
                  value={profileForm.resources.hoursPerWeek}
                  onChange={(e) =>
                    setProfileForm({
                      ...profileForm,
                      resources: {
                        ...profileForm.resources,
                        hoursPerWeek: Number(e.target.value) || 1
                      }
                    })
                  }
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg tabular-nums"
                />
              </div>

              <div>
                <label htmlFor="res-budget" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Ngân sách quảng cáo / sản xuất
                </label>
                <input
                  id="res-budget"
                  type="text"
                  value={profileForm.resources.adBudget}
                  onChange={(e) =>
                    setProfileForm({
                      ...profileForm,
                      resources: { ...profileForm.resources, adBudget: e.target.value }
                    })
                  }
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
                />
              </div>

              <div>
                <label htmlFor="res-tools" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Thiết bị & Công cụ hiện có
                </label>
                <input
                  id="res-tools"
                  type="text"
                  value={profileForm.resources.tools}
                  onChange={(e) =>
                    setProfileForm({
                      ...profileForm,
                      resources: { ...profileForm.resources, tools: e.target.value }
                    })
                  }
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
                />
              </div>

              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-slate-800 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={profileForm.resources.showFace}
                    onChange={(e) =>
                      setProfileForm({
                        ...profileForm,
                        resources: { ...profileForm.resources, showFace: e.target.checked }
                      })
                    }
                    className="w-4 h-4 rounded border-slate-300 dark:border-[#394457] text-slate-900 dark:text-slate-100"
                  />
                  <span>Có xuất hiện mặt (Show Face)</span>
                </label>
              </div>
            </div>
          </div>

          {/* Hàng 5: Đối thủ & Điều kiện mở rộng (Scale Conditions) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-[#212836]">
            <div>
              <label htmlFor="edit-competitors" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Danh sách kênh đối thủ / tham chiếu (mỗi dòng 1 kênh hoặc URL)
              </label>
              <textarea
                id="edit-competitors"
                rows={3}
                placeholder="Nhập tên hoặc liên kết kênh đối thủ (mỗi dòng 1 mục)..."
                value={competitorText}
                onChange={(e) => setCompetitorText(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>

            <div className="space-y-3">
              <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Điều kiện sẵn sàng mở rộng sang nền tảng mới (Scale Conditions)
              </h4>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label htmlFor="scale-weeks" className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                    Số tuần tối thiểu
                  </label>
                  <input
                    id="scale-weeks"
                    type="number"
                    min={1}
                    value={profileForm.scaleConditions.minWeeks}
                    onChange={(e) =>
                      setProfileForm({
                        ...profileForm,
                        scaleConditions: {
                          ...profileForm.scaleConditions,
                          minWeeks: Number(e.target.value) || 8
                        }
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="scale-formats" className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                    Định dạng thắng tối thiểu
                  </label>
                  <input
                    id="scale-formats"
                    type="number"
                    min={1}
                    value={profileForm.scaleConditions.minWinningFormats}
                    onChange={(e) =>
                      setProfileForm({
                        ...profileForm,
                        scaleConditions: {
                          ...profileForm.scaleConditions,
                          minWinningFormats: Number(e.target.value) || 2
                        }
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="scale-hours" className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                    Giờ tối đa / bài
                  </label>
                  <input
                    id="scale-hours"
                    type="number"
                    min={0.5}
                    step={0.5}
                    value={profileForm.scaleConditions.maxHoursPerContent}
                    onChange={(e) =>
                      setProfileForm({
                        ...profileForm,
                        scaleConditions: {
                          ...profileForm.scaleConditions,
                          maxHoursPerContent: Number(e.target.value) || 3
                        }
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="scale-signals" className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                  Tín hiệu sẵn sàng (mỗi dòng 1 tín hiệu)
                </label>
                <textarea
                  id="scale-signals"
                  rows={2}
                  value={signalsText}
                  onChange={(e) => setSignalsText(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
                />
              </div>
            </div>
          </div>

          {/* Hàng 6: Cài đặt Quy ước Đặt tên & Tiền tố Metadata Thư mục Google Drive ('01_', '02_', '03_') */}
          {(() => {
            const previewStructure = getDriveFolderStructure(
              activeChannel.id,
              new Date(),
              {
                channelName: editingName || activeChannel.name,
                contentStatus: '01_Idea',
                enableMetadataPrefix: drivePrefixEnabled
              }
            );
            const sampleSubfolders = Object.values(previewStructure.byFileType).map(
              (entry) => entry.prefixedTypeFolderName
            );
            return (
              <div
                data-testid="channel-profile-drive-prefix-setting-card"
                className="pt-4 border-t border-slate-200 dark:border-[#2A3240] space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                      <FolderOpen className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                      <span>
                        Quy ước Đặt tên & Tiền tố Metadata Thư mục Google Drive (&apos;01_&apos;, &apos;02_&apos;, &apos;03_&apos;)
                      </span>
                      <span
                        data-testid="channel-profile-drive-prefix-status-badge"
                        className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold border ${
                          drivePrefixEnabled
                            ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/35'
                            : 'bg-slate-100 dark:bg-[#1F2631] text-slate-700 dark:text-slate-300 border-slate-300 dark:border-[#394457]'
                        }`}
                      >
                        {drivePrefixEnabled
                          ? 'Đang BẬT tiền tố (01_, 02_, 03_)'
                          : 'Đang TẮT tiền tố (Tên thuần)'}
                      </span>
                    </h4>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      Tùy chọn bật/tắt việc tự động thêm tiền tố số thứ tự và trạng thái nội dung (
                      <code className="font-mono text-indigo-900 dark:text-indigo-200">01_Idea</code>,{' '}
                      <code className="font-mono text-indigo-900 dark:text-indigo-200">02_Draft</code>,{' '}
                      <code className="font-mono text-indigo-900 dark:text-indigo-200">03_Final</code> &amp;{' '}
                      <code className="font-mono text-indigo-900 dark:text-indigo-200">01_Hinh_Anh</code>,{' '}
                      <code className="font-mono text-indigo-900 dark:text-indigo-200">02_Video_Canh_Quay</code>) vào tên các thư mục con trên Google Drive.
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={drivePrefixEnabled}
                    aria-label="Bật hoặc tắt tiền tố metadata thư mục Google Drive (01_, 02_, 03_)"
                    data-testid="toggle-drive-metadata-prefix-channel-profile"
                    onClick={() => handleToggleDriveMetadataPrefix(!drivePrefixEnabled)}
                    className={`w-full sm:w-auto justify-center inline-flex items-center gap-2 px-3 py-1.5 min-h-[44px] sm:min-h-[36px] rounded-lg text-xs font-semibold border transition-colors whitespace-normal sm:whitespace-nowrap leading-snug shrink-0 ${
                      drivePrefixEnabled
                        ? 'bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700'
                        : 'bg-slate-100 dark:bg-[#1F2631] text-slate-800 dark:text-slate-200 border-slate-300 dark:border-[#394457] hover:bg-slate-200 dark:hover:bg-[#2E384A]'
                    }`}
                  >
                    <Tag className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {drivePrefixEnabled
                        ? 'Đang bật tiền tố 01_, 02_, 03_'
                        : 'Đang tắt tiền tố 01_, 02_, 03_'}
                    </span>
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <button
                    type="button"
                    data-testid="select-drive-prefix-enabled-channel-profile"
                    onClick={() => handleToggleDriveMetadataPrefix(true)}
                    className={`p-3 rounded-xl border text-left transition-all space-y-1.5 ${
                      drivePrefixEnabled
                        ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-500/15 ring-1 ring-indigo-500'
                        : 'border-slate-200 dark:border-[#2A3240] bg-slate-50/60 dark:bg-[#1C222D]/60 hover:border-slate-300 dark:hover:border-[#475569]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                        1. Bật tiền tố chuẩn (&apos;01_&apos;, &apos;02_&apos;, &apos;03_&apos;) — Chuyên nghiệp
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                          drivePrefixEnabled
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-200 dark:bg-[#2A3240] text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        01_Idea · 02_Draft · 03_Final
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                      Tự động đánh số thứ tự và trạng thái cho thư mục con giúp sắp xếp khoa học trên Google Drive.
                    </p>
                    <div className="px-2 py-1 rounded bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] font-mono text-[10px] text-indigo-950 dark:text-indigo-200 min-w-0 max-w-full [overflow-wrap:anywhere]">
                      📁 01_Idea_01_Hinh_Anh · 02_Draft_02_Video_Canh_Quay · 03_Final_03_Am_Thanh
                    </div>
                  </button>

                  <button
                    type="button"
                    data-testid="select-drive-prefix-disabled-channel-profile"
                    onClick={() => handleToggleDriveMetadataPrefix(false)}
                    className={`p-3 rounded-xl border text-left transition-all space-y-1.5 ${
                      !drivePrefixEnabled
                        ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-500/15 ring-1 ring-indigo-500'
                        : 'border-slate-200 dark:border-[#2A3240] bg-slate-50/60 dark:bg-[#1C222D]/60 hover:border-slate-300 dark:hover:border-[#475569]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                        2. Tắt tiền tố số (&apos;01_&apos;, &apos;02_&apos;, &apos;03_&apos;) — Tên thư mục tối giản
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                          !drivePrefixEnabled
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-200 dark:bg-[#2A3240] text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        Không tiền tố
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                      Giữ tên thư mục con ngắn gọn, không gắn tiền tố <code className="font-mono">01_</code>,{' '}
                      <code className="font-mono">02_</code>, <code className="font-mono">03_</code> vào đầu tên thư mục.
                    </p>
                    <div className="px-2 py-1 rounded bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] font-mono text-[10px] text-slate-800 dark:text-slate-200 truncate">
                      📁 Hinh_Anh · Video_Canh_Quay · Am_Thanh · Phu_De_Va_Ban_Dung
                    </div>
                  </button>
                </div>

                <div
                  data-testid="channel-profile-drive-prefix-preview"
                  className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-slate-800 dark:text-slate-200">
                    <span className="text-slate-500 dark:text-[#8B98AB] font-sans font-semibold">
                      Xem trước đường dẫn kênh hiện tại:
                    </span>
                    <span className="px-2 py-0.5 rounded bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] font-bold text-indigo-900 dark:text-indigo-200">
                      📁 {previewStructure.channelFolderName} / {previewStructure.dateFolderName} /{' '}
                      {previewStructure.prefixedTypeFolderName}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1 font-mono text-[10px] text-slate-600 dark:text-slate-400">
                    {sampleSubfolders.map((sub) => (
                      <span
                        key={sub}
                        className="px-1.5 py-0.5 rounded bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240]"
                      >
                        {sub}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            );
          })()}
        </form>
      ) : (
        <div className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-8 text-center space-y-3">
          <p className="text-sm text-slate-600 dark:text-slate-400">Chưa có kênh nào được chọn.</p>
          <button
            type="button"
            onClick={() => setShowCreateForm(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35"
          >
            <Plus className="w-4 h-4" />
            <span>Tạo kênh đầu tiên</span>
          </button>
        </div>
      )}

      {/* Thư viện Nhân vật của Kênh (Character Bible) */}
      {activeChannel && onSaveCharacter && onDeleteCharacter && (
        <ChannelCharacterBiblePanel
          channel={activeChannel}
          ownerId={ownerId}
          characters={channelCharacters}
          onSaveCharacter={onSaveCharacter}
          onDeleteCharacter={onDeleteCharacter}
        />
      )}

      {/* Thư viện Bối cảnh khóa ảnh (Location Bible) & Khóa Phong cách toàn tập */}
      {activeChannel && onSaveLocation && onDeleteLocation && onSaveStyleLock && (
        <div className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-5">
          <ChannelLocationBiblePanel
            channelId={activeChannel.id}
            ownerId={ownerId}
            locations={channelLocations}
            onSaveLocation={onSaveLocation}
            onDeleteLocation={onDeleteLocation}
            styleLock={styleLock}
            onSaveStyleLock={onSaveStyleLock}
            channelContext={{
              name: editingName.trim() || activeChannel.name,
              platform: activePlatformObj?.name || editingPlatformId || activeChannel.platformId,
              niche: liveFormProfile.niche,
              contentGenre: liveFormProfile.contentGenre,
              contentGenreNotes: liveFormProfile.contentGenreNotes,
              tone: liveFormProfile.tone
            }}
            getAuthHeaders={getAuthHeaders}
          />
        </div>
      )}
      {/* Modal Import JSON Hồ sơ kênh (Round-Trip) */}
      {showImportModal && activeChannel && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Import JSON Hồ sơ kênh"
          data-testid="channel-profile-import-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowImportModal(false);
            }
          }}
        >
          <div className="w-full max-w-3xl max-h-[88vh] bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-[#2A3240]">
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <FileJson className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span>Import JSON Hồ sơ kênh · {editingName || activeChannel.name}</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-[#8B98AB] mt-0.5">
                  Dán nguyên phản hồi từ AI ngoài (tự bóc khối JSON) hoặc tải tệp .json. Chỉ gộp các trường hợp lệ, giữ nguyên trường cũ &amp; trường hệ thống.
                </p>
              </div>
              <button
                type="button"
                aria-label="Đóng cửa sổ Import JSON"
                onClick={() => setShowImportModal(false)}
                className="p-1.5 text-slate-500 dark:text-[#8B98AB] hover:text-slate-900 dark:hover:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-[#1F2631] transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={importFileInputRef}
                    type="file"
                    accept=".json,application/json,text/plain"
                    onChange={handleImportFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    data-testid="channel-profile-import-file-btn"
                    onClick={() => importFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] rounded-lg transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Tải tệp .json</span>
                  </button>
                  <button
                    type="button"
                    data-testid="channel-profile-download-json-btn"
                    onClick={handleDownloadCurrentProfileJson}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#161B22] hover:bg-slate-50 dark:hover:bg-[#1F2631] border border-slate-300 dark:border-[#394457] rounded-lg transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Tải .json hiện tại</span>
                  </button>
                </div>
                {importRawText.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={() => setImportRawText('')}
                    className="text-xs font-medium text-slate-500 dark:text-[#8B98AB] hover:text-slate-800 dark:hover:text-slate-200"
                  >
                    Xóa nội dung
                  </button>
                )}
              </div>

              <div>
                <textarea
                  data-testid="channel-profile-import-textarea"
                  rows={7}
                  value={importRawText}
                  onChange={(e) => setImportRawText(e.target.value)}
                  placeholder='Dán JSON hoặc nguyên câu trả lời có ```json { ... } ``` từ ChatGPT / Claude / Gemini vào đây...'
                  className="w-full px-3 py-2.5 text-xs font-mono leading-relaxed bg-slate-50 dark:bg-[#0D1117] text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-[#394457] rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600/35"
                />
              </div>

              {importPreview && !importPreview.parsed.ok && (
                <div
                  data-testid="channel-profile-import-error"
                  className="p-3 rounded-xl border border-red-200 dark:border-red-500/35 bg-red-50 dark:bg-red-500/10 text-xs text-red-800 dark:text-red-200 flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                  <span>{importPreview.parsed.errorVi}</span>
                </div>
              )}

              {importPreview && importPreview.parsed.ok && (
                <div className="space-y-3">
                  {(importPreview.parsed.ignoredUnknownKeys.length > 0 ||
                    importPreview.parsed.normalizedNotes.length > 0) && (
                    <div
                      data-testid="channel-profile-import-warnings"
                      className="p-3 rounded-xl border border-amber-200 dark:border-amber-500/35 bg-amber-50/75 dark:bg-amber-500/10 text-xs text-amber-900 dark:text-amber-200 space-y-1.5"
                    >
                      {importPreview.parsed.ignoredUnknownKeys.length > 0 && (
                        <div className="flex flex-wrap items-baseline gap-1">
                          <span className="font-semibold">Đã bảo vệ &amp; bỏ qua key ngoài whitelist:</span>
                          <span className="font-mono text-[11px]">
                            {importPreview.parsed.ignoredUnknownKeys.join(', ')}
                          </span>
                        </div>
                      )}
                      {importPreview.parsed.normalizedNotes.length > 0 && (
                        <div>
                          <span className="font-semibold">Tự động chuẩn hóa:</span>
                          <ul className="list-disc list-inside mt-0.5 space-y-0.5 text-[11px]">
                            {importPreview.parsed.normalizedNotes.map((note, idx) => (
                              <li key={idx}>{note}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}

                  {importPreview.diffs.length === 0 ? (
                    <div
                      data-testid="channel-profile-import-no-diff"
                      className="p-4 rounded-xl border border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] text-xs text-slate-600 dark:text-[#8B98AB] text-center"
                    >
                      Không có thay đổi nào so với hồ sơ hiện tại.
                    </div>
                  ) : (
                    <div className="border border-slate-200 dark:border-[#2A3240] rounded-xl overflow-hidden">
                      <div className="px-3.5 py-2 bg-slate-50 dark:bg-[#1C222D] border-b border-slate-200 dark:border-[#2A3240] flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                          Xem trước thay đổi (Cũ → Mới)
                        </span>
                        <span className="text-[11px] font-medium text-blue-700 dark:text-blue-300">
                          {importPreview.diffs.length} trường sẽ cập nhật
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        <table
                          data-testid="channel-profile-import-diff-table"
                          className="w-full text-left border-collapse text-xs"
                        >
                          <thead>
                            <tr className="border-b border-slate-200 dark:border-[#2A3240] text-[11px] text-slate-500 dark:text-[#8B98AB] bg-slate-50/50 dark:bg-[#161B22]">
                              <th className="py-2 px-3 font-semibold w-1/4">Trường</th>
                              <th className="py-2 px-3 font-semibold w-[37.5%]">Hiện tại (Cũ)</th>
                              <th className="py-2 px-3 font-semibold w-[37.5%]">Sau khi áp dụng (Mới)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-[#212836]">
                            {importPreview.diffs.map((row) => (
                              <tr key={row.field} className="align-top">
                                <td className="py-2 px-3 font-medium text-slate-800 dark:text-slate-200">
                                  <div>{row.labelVi}</div>
                                  <div className="font-mono text-[10px] text-slate-400 dark:text-[#6E7C91]">
                                    {row.field}
                                  </div>
                                </td>
                                <td className="py-2 px-3 text-slate-500 dark:text-[#8B98AB] line-through decoration-slate-300 dark:decoration-slate-600 [overflow-wrap:anywhere]">
                                  {row.before}
                                </td>
                                <td className="py-2 px-3 text-emerald-800 dark:text-emerald-300 bg-emerald-50/40 dark:bg-emerald-500/8 font-medium [overflow-wrap:anywhere]">
                                  {row.after}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#1C222D]/60">
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] hover:bg-slate-50 dark:hover:bg-[#1F2631] rounded-lg transition-colors"
              >
                Hủy
              </button>
              <button
                type="button"
                data-testid="channel-profile-import-apply-btn"
                disabled={!importPreview || !importPreview.parsed.ok || importPreview.diffs.length === 0}
                onClick={handleApplyImportedProfile}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-45 disabled:cursor-not-allowed rounded-lg shadow-2xs transition-colors"
              >
                <Check className="w-3.5 h-3.5" />
                <span>
                  {importPreview && importPreview.parsed.ok && importPreview.diffs.length > 0
                    ? `Áp dụng vào hồ sơ (${importPreview.diffs.length} thay đổi)`
                    : 'Áp dụng vào hồ sơ'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
