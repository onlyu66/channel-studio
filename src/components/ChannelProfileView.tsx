import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  Check,
  CopyPlus,
  Edit3,
  FolderOpen,
  Plus,
  RotateCcw,
  Save,
  Tag,
  Trash2
} from 'lucide-react';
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
import { Channel, ChannelProfile, PlatformProfile } from '../types/domain';
import { createDefaultChannelProfile, formatDateVN } from '../utils/contextBuilder';
import { getFirestoreMetricsSnapshot } from '../utils/firestoreMetrics';

interface ChannelProfileViewProps {
  channels: Channel[];
  activeChannel?: Channel;
  platformProfiles: PlatformProfile[];
  onSelectChannel: (channelId: string) => void;
  onCreateChannel: (params: { name: string; platformId: string; channelType: string }) => Promise<void>;
  onUpdateChannel: (channel: Channel) => Promise<void>;
  onDuplicateChannel: (channel: Channel) => Promise<void>;
  onToggleArchiveChannel: (channel: Channel) => Promise<void>;
  onDeleteChannel: (channelId: string) => Promise<void>;
}

export function ChannelProfileView({
  channels,
  activeChannel,
  platformProfiles,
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
  const [showCreateForm, setShowCreateForm] = useState(false);

  const [editingName, setEditingName] = useState('');
  const [editingPlatformId, setEditingPlatformId] = useState('');
  const [editingChannelType, setEditingChannelType] = useState('');
  const [profileForm, setProfileForm] = useState<ChannelProfile>(createDefaultChannelProfile());
  const [competitorText, setCompetitorText] = useState('');
  const [signalsText, setSignalsText] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [drivePrefixEnabled, setDrivePrefixEnabledState] = useState<boolean>(() =>
    isDriveMetadataPrefixEnabled(activeChannel?.id)
  );
  const autoSaveTimerRef = useRef<number | null>(null);

  const clearPendingAutoSave = useCallback(() => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearPendingAutoSave();
  }, [clearPendingAutoSave]);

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

  const buildCandidateChannel = useCallback((): Channel | null => {
    if (!activeChannel || !editingName.trim()) return null;
    return {
      ...activeChannel,
      name: editingName.trim(),
      platformId: editingPlatformId,
      channelType: editingChannelType,
      profile: {
        ...profileForm,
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
      },
      updatedAt: new Date().toISOString()
    };
  }, [
    activeChannel,
    editingName,
    editingPlatformId,
    editingChannelType,
    profileForm,
    competitorText,
    signalsText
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
    await onCreateChannel({
      name: newName.trim(),
      platformId: plat.id,
      channelType: newChannelType || plat.channelTypes[0] || 'Kênh tiêu chuẩn'
    });
    setNewName('');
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

  const visibleChannels = channels.filter((c) =>
    showArchived ? true : c.status === 'active'
  );

  return (
    <div className="space-y-6">
      {/* Quản lý danh sách kênh */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Quản lý Danh sách Kênh ({channels.filter((c) => c.status === 'active').length} hoạt động)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Tạo mới, đổi tên, nhân bản, lưu trữ hoặc xóa kênh. Mỗi kênh có hồ sơ và dữ liệu pipeline độc lập.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowArchived((v) => !v)}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {showArchived ? 'Ẩn kênh đã lưu trữ' : `Hiện kênh lưu trữ (${channels.filter((c) => c.status === 'archived').length})`}
            </button>
            <button
              type="button"
              onClick={() => setShowCreateForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Tạo kênh mới</span>
            </button>
          </div>
        </div>

        {showCreateForm && (
          <form
            onSubmit={handleCreateSubmit}
            className="p-4 bg-slate-50 border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end"
          >
            <div className="min-w-0">
              <label htmlFor="new-channel-name" className="block text-xs font-medium text-slate-700 mb-1">
                Tên kênh mới *
              </label>
              <input
                id="new-channel-name"
                type="text"
                required
                placeholder="Ví dụ: Kênh Chia sẻ Kỹ năng"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="w-full min-h-[42px] sm:min-h-[38px] min-w-0 max-w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="new-channel-platform" className="block text-xs font-medium text-slate-700 mb-1">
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
                className="w-full min-h-[42px] sm:min-h-[38px] min-w-0 max-w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 truncate"
              >
                {platformProfiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-0">
              <label htmlFor="new-channel-type" className="block text-xs font-medium text-slate-700 mb-1">
                Loại kênh
              </label>
              <select
                id="new-channel-type"
                value={newChannelType}
                onChange={(e) => setNewChannelType(e.target.value)}
                className="w-full min-h-[42px] sm:min-h-[38px] min-w-0 max-w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 truncate"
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
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <button
                type="submit"
                className="flex-1 sm:flex-initial min-h-[42px] sm:min-h-[38px] px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Xác nhận tạo kênh
              </button>
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="min-h-[42px] sm:min-h-[38px] px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 bg-white border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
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
                    ? 'bg-blue-50/40 border-blue-200'
                    : 'bg-white border-slate-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectChannel(ch.id)}
                    className="text-left hover:text-blue-700 focus:outline-none flex flex-wrap items-center gap-1.5 min-w-0"
                  >
                    <span className="font-semibold text-sm text-slate-900 [overflow-wrap:anywhere]">
                      {ch.name}
                    </span>
                    {isSelected && (
                      <span className="px-1.5 py-0.5 text-[11px] font-medium text-blue-700 bg-blue-100/80 rounded whitespace-nowrap">
                        Đang chọn
                      </span>
                    )}
                    {ch.status === 'archived' && (
                      <span className="px-1.5 py-0.5 text-[11px] font-medium text-amber-800 bg-amber-100/80 rounded whitespace-nowrap">
                        Đã lưu trữ
                      </span>
                    )}
                  </button>
                  <span className="text-[11px] text-slate-500 tabular-nums whitespace-nowrap shrink-0">
                    {formatDateVN(ch.updatedAt)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                  <span className="font-medium text-slate-800">{plat?.name || ch.platformId}</span>
                  <span aria-hidden="true">·</span>
                  <span>{ch.channelType}</span>
                </div>

                <p className="text-xs text-slate-600 line-clamp-2 [overflow-wrap:anywhere]">
                  <span className="text-slate-500">Ngách: </span>
                  {ch.profile.niche || 'Chưa điền ngách'}
                </p>

                <div className="pt-1 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectChannel(ch.id)}
                    aria-label={`Chọn kênh ${ch.name}`}
                    className={`flex-1 min-h-[44px] px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      isSelected
                        ? 'bg-blue-600 text-white hover:bg-blue-700'
                        : 'bg-slate-900 text-white hover:bg-slate-800'
                    }`}
                  >
                    {isSelected ? 'Đang chọn' : 'Chọn kênh'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDuplicateChannel(ch)}
                    aria-label={`Nhân bản kênh ${ch.name}`}
                    title="Nhân bản kênh"
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors shrink-0"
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
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors shrink-0"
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
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-red-600 hover:text-red-800 bg-red-50 hover:bg-red-100 rounded-lg transition-colors shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Bảng danh sách kênh — Tablet & Desktop (>= 768px) */}
        <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full min-w-[680px] text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50/80 border-b border-slate-200 text-xs text-slate-600">
                <th className="py-2.5 px-3.5 font-semibold min-w-[200px]">Tên kênh</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Nền tảng · Loại kênh</th>
                <th className="py-2.5 px-3 font-semibold min-w-[200px]">Ngách nội dung</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Cập nhật</th>
                <th className="py-2.5 px-3.5 font-semibold text-right whitespace-nowrap">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleChannels.map((ch) => {
                const plat = platformProfiles.find((p) => p.id === ch.platformId);
                const isSelected = activeChannel?.id === ch.id;
                return (
                  <tr
                    key={ch.id}
                    className={`${isSelected ? 'bg-blue-50/50' : 'hover:bg-slate-50'} transition-colors`}
                  >
                    <td className="py-3 px-3.5 font-medium text-slate-900 min-w-[200px]">
                      <button
                        type="button"
                        onClick={() => onSelectChannel(ch.id)}
                        className="text-left hover:text-blue-700 focus:outline-none inline-flex flex-wrap items-center gap-1.5"
                      >
                        <span className="font-semibold">{ch.name}</span>
                        {isSelected && (
                          <span className="px-1.5 py-0.5 text-[11px] font-medium text-blue-700 bg-blue-100/80 rounded whitespace-nowrap">
                            Đang chọn
                          </span>
                        )}
                        {ch.status === 'archived' && (
                          <span className="px-1.5 py-0.5 text-[11px] font-medium text-amber-800 bg-amber-100/80 rounded whitespace-nowrap">
                            Đã lưu trữ
                          </span>
                        )}
                      </button>
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-600 whitespace-nowrap">
                      <span className="font-medium text-slate-800">{plat?.name || ch.platformId}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{ch.channelType}</span>
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-600 min-w-[200px] max-w-xs truncate">
                      {ch.profile.niche || 'Chưa điền ngách'}
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {formatDateVN(ch.updatedAt)}
                    </td>
                    <td className="py-3 px-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onSelectChannel(ch.id)}
                          aria-label={`Chọn kênh ${ch.name}`}
                          className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors"
                        >
                          Chọn
                        </button>
                        <button
                          type="button"
                          onClick={() => onDuplicateChannel(ch)}
                          aria-label={`Nhân bản kênh ${ch.name}`}
                          title="Nhân bản kênh"
                          className="p-1.5 text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded transition-colors"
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
                          className="p-1.5 text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded transition-colors"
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
                          className="p-1.5 text-red-600 hover:text-red-800 bg-red-50 hover:bg-red-100 rounded transition-colors"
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
          <div className="p-4 bg-red-50 border border-red-200 rounded-lg flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-red-900">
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
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
              >
                Hủy
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Biểu mẫu Hồ sơ Kênh đang chọn */}
      {activeChannel ? (
        <form onSubmit={handleSaveProfile} className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-slate-500" />
                <span>Hồ sơ Kênh: {activeChannel.name}</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Thông tin này được đóng gói vào thẻ &lt;channel_profile&gt; khi gửi cho các Agent.
              </p>
            </div>
            <div className="flex items-center gap-3">
              {savedNotice && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                  <Check className="w-4 h-4" />
                  <span>Đã lưu hồ sơ kênh</span>
                </span>
              )}
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Save className="w-4 h-4" />
                <span>Lưu Hồ sơ Kênh</span>
              </button>
            </div>
          </div>

          {/* Hàng 1: Tên kênh, Nền tảng, Loại kênh, Ngôn ngữ nội dung */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
            <div className="min-w-0">
              <label htmlFor="edit-channel-name" className="block text-xs font-medium text-slate-700 mb-1">
                Tên kênh *
              </label>
              <input
                id="edit-channel-name"
                type="text"
                required
                value={editingName}
                onChange={(e) => setEditingName(e.target.value)}
                className="w-full min-h-[42px] sm:min-h-[38px] min-w-0 max-w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div className="min-w-0">
              <label htmlFor="edit-channel-platform" className="block text-xs font-medium text-slate-700 mb-1">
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
                className="w-full min-h-[42px] sm:min-h-[38px] min-w-0 max-w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 truncate"
              >
                {platformProfiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-0">
              <label htmlFor="edit-channel-type" className="block text-xs font-medium text-slate-700 mb-1">
                Loại kênh (từ Hồ sơ nền tảng)
              </label>
              <select
                id="edit-channel-type"
                value={editingChannelType}
                onChange={(e) => setEditingChannelType(e.target.value)}
                className="w-full min-h-[42px] sm:min-h-[38px] min-w-0 max-w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 truncate"
              >
                {(activePlatformObj?.channelTypes || ['Kênh tiêu chuẩn']).map((ct) => (
                  <option key={ct} value={ct}>
                    {ct}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-0">
              <label htmlFor="edit-content-lang" className="block text-xs font-medium text-slate-700 mb-1">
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
                className="w-full min-h-[42px] sm:min-h-[38px] min-w-0 max-w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>

          {/* Hàng 2: Ngách & Khán giả */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="edit-niche" className="block text-xs font-medium text-slate-700 mb-1">
                Ngách nội dung (Niche) *
              </label>
              <textarea
                id="edit-niche"
                rows={3}
                placeholder="Ví dụ: Quản lý tài chính cá nhân và tối ưu chi tiêu cho người mới đi làm..."
                value={profileForm.niche}
                onChange={(e) => setProfileForm({ ...profileForm, niche: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label htmlFor="edit-audience" className="block text-xs font-medium text-slate-700 mb-1">
                Đối tượng khán giả mục tiêu (Audience) *
              </label>
              <textarea
                id="edit-audience"
                rows={3}
                placeholder="Ví dụ: Nhân viên văn phòng 22-30 tuổi tại đô thị, thu nhập 10-20 triệu, hay hụt tiền cuối tháng..."
                value={profileForm.audience}
                onChange={(e) => setProfileForm({ ...profileForm, audience: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>

          {/* Hàng 3: Giọng văn, Mục tiêu 90 ngày, Hướng kiếm tiền */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="edit-tone" className="block text-xs font-medium text-slate-700 mb-1">
                Giọng văn & Phong cách (Tone)
              </label>
              <input
                id="edit-tone"
                type="text"
                value={profileForm.tone}
                onChange={(e) => setProfileForm({ ...profileForm, tone: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label htmlFor="edit-goals90d" className="block text-xs font-medium text-slate-700 mb-1">
                Mục tiêu 90 ngày (Goals 90d)
              </label>
              <input
                id="edit-goals90d"
                type="text"
                placeholder="Ví dụ: Đăng đều 3 bài/tuần, xây dựng cộng đồng 5.000 thành viên..."
                value={profileForm.goals90d}
                onChange={(e) => setProfileForm({ ...profileForm, goals90d: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label htmlFor="edit-monetization" className="block text-xs font-medium text-slate-700 mb-1">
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
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>

          {/* Hàng 4: Nguồn lực (Resources) */}
          <div className="pt-2 border-t border-slate-100">
            <h4 className="text-xs font-semibold text-slate-800 mb-3">
              Nguồn lực sản xuất thực tế (Resources)
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div>
                <label htmlFor="res-hours" className="block text-xs font-medium text-slate-700 mb-1">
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
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg tabular-nums"
                />
              </div>

              <div>
                <label htmlFor="res-budget" className="block text-xs font-medium text-slate-700 mb-1">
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
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label htmlFor="res-tools" className="block text-xs font-medium text-slate-700 mb-1">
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
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex items-center pt-5">
                <label className="inline-flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={profileForm.resources.showFace}
                    onChange={(e) =>
                      setProfileForm({
                        ...profileForm,
                        resources: { ...profileForm.resources, showFace: e.target.checked }
                      })
                    }
                    className="w-4 h-4 rounded border-slate-300 text-slate-900"
                  />
                  <span>Có xuất hiện mặt (Show Face)</span>
                </label>
              </div>
            </div>
          </div>

          {/* Hàng 5: Đối thủ & Điều kiện mở rộng (Scale Conditions) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
            <div>
              <label htmlFor="edit-competitors" className="block text-xs font-medium text-slate-700 mb-1">
                Danh sách kênh đối thủ / tham chiếu (mỗi dòng 1 kênh hoặc URL)
              </label>
              <textarea
                id="edit-competitors"
                rows={3}
                placeholder="Nhập tên hoặc liên kết kênh đối thủ (mỗi dòng 1 mục)..."
                value={competitorText}
                onChange={(e) => setCompetitorText(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              />
            </div>

            <div className="space-y-3">
              <h4 className="text-xs font-semibold text-slate-800">
                Điều kiện sẵn sàng mở rộng sang nền tảng mới (Scale Conditions)
              </h4>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label htmlFor="scale-weeks" className="block text-xs text-slate-600 mb-1">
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
                    className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="scale-formats" className="block text-xs text-slate-600 mb-1">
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
                    className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="scale-hours" className="block text-xs text-slate-600 mb-1">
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
                    className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-lg tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="scale-signals" className="block text-xs text-slate-600 mb-1">
                  Tín hiệu sẵn sàng (mỗi dòng 1 tín hiệu)
                </label>
                <textarea
                  id="scale-signals"
                  rows={2}
                  value={signalsText}
                  onChange={(e) => setSignalsText(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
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
                className="pt-4 border-t border-slate-200 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900 flex items-center gap-1.5">
                      <FolderOpen className="w-4 h-4 text-indigo-600 shrink-0" />
                      <span>
                        Quy ước Đặt tên & Tiền tố Metadata Thư mục Google Drive (&apos;01_&apos;, &apos;02_&apos;, &apos;03_&apos;)
                      </span>
                      <span
                        data-testid="channel-profile-drive-prefix-status-badge"
                        className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold border ${
                          drivePrefixEnabled
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-slate-100 text-slate-700 border-slate-300'
                        }`}
                      >
                        {drivePrefixEnabled
                          ? 'Đang BẬT tiền tố (01_, 02_, 03_)'
                          : 'Đang TẮT tiền tố (Tên thuần)'}
                      </span>
                    </h4>
                    <p className="text-xs text-slate-600">
                      Tùy chọn bật/tắt việc tự động thêm tiền tố số thứ tự và trạng thái nội dung (
                      <code className="font-mono text-indigo-900">01_Idea</code>,{' '}
                      <code className="font-mono text-indigo-900">02_Draft</code>,{' '}
                      <code className="font-mono text-indigo-900">03_Final</code> &amp;{' '}
                      <code className="font-mono text-indigo-900">01_Hinh_Anh</code>,{' '}
                      <code className="font-mono text-indigo-900">02_Video_Canh_Quay</code>) vào tên các thư mục con trên Google Drive.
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
                        : 'bg-slate-100 text-slate-800 border-slate-300 hover:bg-slate-200'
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
                        ? 'border-indigo-500 bg-indigo-50/50 ring-1 ring-indigo-500'
                        : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">
                        1. Bật tiền tố chuẩn (&apos;01_&apos;, &apos;02_&apos;, &apos;03_&apos;) — Chuyên nghiệp
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                          drivePrefixEnabled
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        01_Idea · 02_Draft · 03_Final
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      Tự động đánh số thứ tự và trạng thái cho thư mục con giúp sắp xếp khoa học trên Google Drive.
                    </p>
                    <div className="px-2 py-1 rounded bg-white border border-slate-200 font-mono text-[10px] text-indigo-950 min-w-0 max-w-full [overflow-wrap:anywhere]">
                      📁 01_Idea_01_Hinh_Anh · 02_Draft_02_Video_Canh_Quay · 03_Final_03_Am_Thanh
                    </div>
                  </button>

                  <button
                    type="button"
                    data-testid="select-drive-prefix-disabled-channel-profile"
                    onClick={() => handleToggleDriveMetadataPrefix(false)}
                    className={`p-3 rounded-xl border text-left transition-all space-y-1.5 ${
                      !drivePrefixEnabled
                        ? 'border-indigo-500 bg-indigo-50/50 ring-1 ring-indigo-500'
                        : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">
                        2. Tắt tiền tố số (&apos;01_&apos;, &apos;02_&apos;, &apos;03_&apos;) — Tên thư mục tối giản
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                          !drivePrefixEnabled
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        Không tiền tố
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      Giữ tên thư mục con ngắn gọn, không gắn tiền tố <code className="font-mono">01_</code>,{' '}
                      <code className="font-mono">02_</code>, <code className="font-mono">03_</code> vào đầu tên thư mục.
                    </p>
                    <div className="px-2 py-1 rounded bg-white border border-slate-200 font-mono text-[10px] text-slate-800 truncate">
                      📁 Hinh_Anh · Video_Canh_Quay · Am_Thanh · Phu_De_Va_Ban_Dung
                    </div>
                  </button>
                </div>

                <div
                  data-testid="channel-profile-drive-prefix-preview"
                  className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-slate-800">
                    <span className="text-slate-500 font-sans font-semibold">
                      Xem trước đường dẫn kênh hiện tại:
                    </span>
                    <span className="px-2 py-0.5 rounded bg-white border border-slate-200 font-bold text-indigo-900">
                      📁 {previewStructure.channelFolderName} / {previewStructure.dateFolderName} /{' '}
                      {previewStructure.prefixedTypeFolderName}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1 font-mono text-[10px] text-slate-600">
                    {sampleSubfolders.map((sub) => (
                      <span
                        key={sub}
                        className="px-1.5 py-0.5 rounded bg-white border border-slate-200"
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
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-3">
          <p className="text-sm text-slate-600">Chưa có kênh nào được chọn.</p>
          <button
            type="button"
            onClick={() => setShowCreateForm(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg"
          >
            <Plus className="w-4 h-4" />
            <span>Tạo kênh đầu tiên</span>
          </button>
        </div>
      )}
    </div>
  );
}
