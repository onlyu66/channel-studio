import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CopyPlus,
  ExternalLink,
  FolderOpen,
  Plus,
  RefreshCw,
  Save,
  Tag,
  Trash2
} from 'lucide-react';
import {
  getDriveFolderStructure,
  isDriveMetadataPrefixEnabled,
  setDriveMetadataPrefixEnabled,
  subscribeDriveMetadataPrefixPreference
} from '../services/googleDriveService';
import {
  AgentResultPayload,
  GroundingSource,
  PlatformFormat,
  PlatformMetric,
  PlatformProfile
} from '../types/domain';
import { formatDateVN, isPlatformProfileStale } from '../utils/contextBuilder';
import { classifySourcesForDisplay } from '../utils/groundingSources';

interface PlatformProfilesViewProps {
  platformProfiles: PlatformProfile[];
  onSavePlatform: (profile: PlatformProfile) => Promise<void>;
  onDeletePlatform: (platformId: string) => Promise<void>;
  onRunPlatformDraftResearch: (
    profile: PlatformProfile,
    notes: string
  ) => Promise<AgentResultPayload>;
}

export function PlatformProfilesView({
  platformProfiles,
  onSavePlatform,
  onDeletePlatform,
  onRunPlatformDraftResearch
}: PlatformProfilesViewProps) {
  const [selectedId, setSelectedId] = useState<string>(platformProfiles[0]?.id || '');
  const selectedProfile =
    platformProfiles.find((p) => p.id === selectedId) || platformProfiles[0];

  const [isCreating, setIsCreating] = useState(false);
  const [customId, setCustomId] = useState('');
  const [customName, setCustomName] = useState('');
  const [customChannelTypes, setCustomChannelTypes] = useState('Kênh chuyên gia\nKênh cộng đồng');
  const [customFormatName, setCustomFormatName] = useState('Bài viết chuyên sâu');
  const [customFormatSpec, setCustomFormatSpec] = useState('Văn bản 800-1500 từ kèm biểu đồ');

  const [editForm, setEditForm] = useState<PlatformProfile | null>(null);
  const [channelTypesText, setChannelTypesText] = useState('');
  const [formatsList, setFormatsList] = useState<PlatformFormat[]>([]);
  const [metricsList, setMetricsList] = useState<PlatformMetric[]>([]);
  const [saveMessage, setSaveMessage] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [drivePrefixEnabled, setDrivePrefixEnabledState] = useState<boolean>(() =>
    isDriveMetadataPrefixEnabled()
  );

  useEffect(() => {
    setDrivePrefixEnabledState(isDriveMetadataPrefixEnabled());
    return subscribeDriveMetadataPrefixPreference(() => {
      setDrivePrefixEnabledState(isDriveMetadataPrefixEnabled());
    });
  }, []);

  const handleToggleDriveMetadataPrefix = (nextEnabled: boolean) => {
    setDriveMetadataPrefixEnabled(nextEnabled);
    setDrivePrefixEnabledState(nextEnabled);
    setEditForm((prev) =>
      prev ? { ...prev, enableDriveMetadataPrefix: nextEnabled } : prev
    );
  };

  // Chế độ Cập nhật bằng Research Agent (platform_profile_draft)
  const [isDrafting, setIsDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [draftNotes, setDraftNotes] = useState('');
  const [draftResult, setDraftResult] = useState<{
    channelTypes: string[];
    formats: PlatformFormat[];
    distribution: string;
    hookGuidelines: string;
    keyMetrics: PlatformMetric[];
    restrictions: string;
    ctaMechanisms: string;
    monetization: string;
    sources: GroundingSource[];
  } | null>(null);

  const startEditing = (profile: PlatformProfile) => {
    setSelectedId(profile.id);
    setEditForm({ ...profile });
    setChannelTypesText(profile.channelTypes.join('\n'));
    setFormatsList([...profile.formats]);
    setMetricsList([...profile.keyMetrics]);
    setDraftResult(null);
    setDraftError(null);
  };

  React.useEffect(() => {
    if (selectedProfile && (!editForm || editForm.id !== selectedProfile.id)) {
      startEditing(selectedProfile);
    }
  }, [selectedProfile?.id]);

  const handleCreateCustomPlatform = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customName.trim()) return;
    const cleanId =
      (customId.trim() || customName.trim())
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') || `custom_${Date.now()}`;

    const newProfile: PlatformProfile = {
      id: cleanId,
      ownerId: selectedProfile?.ownerId || 'local',
      name: customName.trim(),
      icon: 'Globe',
      isDefault: false,
      channelTypes: customChannelTypes
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      formats: [
        {
          id: 'default_format',
          name: customFormatName.trim() || 'Định dạng tiêu chuẩn',
          spec: customFormatSpec.trim() || 'Tỷ lệ tiêu chuẩn của nền tảng'
        }
      ],
      distribution: 'Phân phối dựa trên mức độ quan tâm và tương tác thực chất của độc giả.',
      hookGuidelines: 'Mở đầu trực diện vào vấn đề cốt lõi ngay câu đầu tiên.',
      keyMetrics: [
        { id: 'views', label: 'Lượt xem', hint: 'Tổng số lượt xem nội dung' },
        { id: 'engagement', label: 'Lượt tương tác', hint: 'Tổng số phản hồi và chia sẻ' }
      ],
      restrictions: '',
      ctaMechanisms: 'Bình luận trao đổi hoặc đăng ký theo dõi kênh.',
      monetization: '',
      lastCheckedAt: null,
      sources: [],
      needsVerification: true,
      updatedAt: new Date().toISOString()
    };

    await onSavePlatform(newProfile);
    setIsCreating(false);
    setCustomId('');
    setCustomName('');
    startEditing(newProfile);
  };

  const handleDuplicatePlatform = async (profile: PlatformProfile) => {
    const dupId = `${profile.id}_copy_${Date.now().toString(36).slice(-4)}`;
    const duplicated: PlatformProfile = {
      ...profile,
      id: dupId,
      name: `${profile.name} (Bản sao)`,
      isDefault: false,
      updatedAt: new Date().toISOString()
    };
    await onSavePlatform(duplicated);
    startEditing(duplicated);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editForm) return;
    const updated: PlatformProfile = {
      ...editForm,
      channelTypes: channelTypesText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      formats: formatsList.filter((f) => f.id.trim() && f.name.trim()),
      keyMetrics: metricsList.filter((m) => m.id.trim() && m.label.trim()),
      updatedAt: new Date().toISOString()
    };
    await onSavePlatform(updated);
    setEditForm(updated);
    setSaveMessage('Đã lưu thay đổi Hồ sơ nền tảng');
    setTimeout(() => setSaveMessage(''), 2500);
  };

  const handleRunDraftAgent = async () => {
    if (!editForm) return;
    setIsDrafting(true);
    setDraftError(null);
    try {
      const payload = await onRunPlatformDraftResearch(editForm, draftNotes);
      const p = payload.platform as Record<string, unknown>;
      setDraftResult({
        channelTypes: Array.isArray(p.channelTypes)
          ? p.channelTypes.map(String)
          : editForm.channelTypes,
        formats: Array.isArray(p.formats)
          ? (p.formats as PlatformFormat[])
          : editForm.formats,
        distribution: String(p.distribution || editForm.distribution),
        hookGuidelines: String(p.hookGuidelines || editForm.hookGuidelines),
        keyMetrics: Array.isArray(p.keyMetrics)
          ? (p.keyMetrics as PlatformMetric[])
          : editForm.keyMetrics,
        restrictions: String(p.restrictions || editForm.restrictions),
        ctaMechanisms: String(p.ctaMechanisms || editForm.ctaMechanisms),
        monetization: String(p.monetization || editForm.monetization),
        sources: payload.sources || []
      });
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsDrafting(false);
    }
  };

  const handleConfirmDraft = async () => {
    if (!editForm || !draftResult) return;
    const nowIso = new Date().toISOString();
    const confirmedProfile: PlatformProfile = {
      ...editForm,
      channelTypes: draftResult.channelTypes,
      formats: draftResult.formats,
      distribution: draftResult.distribution,
      hookGuidelines: draftResult.hookGuidelines,
      keyMetrics: draftResult.keyMetrics,
      restrictions: draftResult.restrictions,
      ctaMechanisms: draftResult.ctaMechanisms,
      monetization: draftResult.monetization,
      lastCheckedAt: nowIso,
      sources: draftResult.sources,
      needsVerification: false,
      updatedAt: nowIso
    };
    await onSavePlatform(confirmedProfile);
    startEditing(confirmedProfile);
    setDraftResult(null);
    setSaveMessage('Đã xác nhận và cập nhật Hồ sơ nền tảng kèm nguồn tham khảo');
    setTimeout(() => setSaveMessage(''), 3000);
  };

  return (
    <div className="space-y-6">
      {/* Đầu trang & Nút Tạo nền tảng tùy chỉnh */}
      <div className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Hồ sơ Nền tảng ({platformProfiles.length} nền tảng)
          </h2>
          <p className="text-xs text-slate-500 dark:text-[#8B98AB] mt-0.5">
            Mọi đặc trưng của nền tảng nằm hoàn toàn trong dữ liệu hồ sơ này. Thêm nền tảng mới hoặc chỉnh sửa mà không cần sửa code.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setIsCreating((v) => !v)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-2xs transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35"
        >
          <Plus className="w-4 h-4" />
          <span>Tạo nền tảng tùy chỉnh</span>
        </button>
      </div>

      {/* Cài đặt Quy ước Đặt tên & Tiền tố Metadata Thư mục Google Drive ('01_', '02_', '03_') */}
      {(() => {
        const previewStructure = getDriveFolderStructure('ch_initial_1', new Date(), {
          contentStatus: '01_Idea',
          enableMetadataPrefix: drivePrefixEnabled
        });
        const sampleSubfolders = Object.values(previewStructure.byFileType).map(
          (entry) => entry.prefixedTypeFolderName
        );
        return (
          <div
            data-testid="platform-drive-prefix-setting-card"
            className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <FolderOpen className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100">
                    Quy ước Tiền tố Metadata Thư mục Google Drive (&apos;01_&apos;, &apos;02_&apos;, &apos;03_&apos;)
                  </h3>
                  <span
                    data-testid="platform-drive-prefix-status-badge"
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
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Chọn phong cách quản lý thư mục Google Drive cho các nền tảng và dự án kênh: gắn tiền tố thứ tự &amp; trạng thái (
                  <code className="font-mono text-indigo-900 dark:text-indigo-200">01_Idea</code>,{' '}
                  <code className="font-mono text-indigo-900 dark:text-indigo-200">02_Draft</code>,{' '}
                  <code className="font-mono text-indigo-900 dark:text-indigo-200">03_Final</code>) hoặc dùng tên thư mục tối giản không tiền tố.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-[#1F2631] border border-slate-200 dark:border-[#2A3240]">
                  <button
                    type="button"
                    data-testid="select-drive-prefix-enabled-platform"
                    onClick={() => handleToggleDriveMetadataPrefix(true)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                      drivePrefixEnabled
                        ? 'bg-white dark:bg-[#262F3F] text-blue-700 dark:text-blue-300 shadow-2xs ring-1 ring-slate-200/90 dark:ring-[#394457]'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    Bật 01_, 02_, 03_
                  </button>
                  <button
                    type="button"
                    data-testid="select-drive-prefix-disabled-platform"
                    onClick={() => handleToggleDriveMetadataPrefix(false)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                      !drivePrefixEnabled
                        ? 'bg-white dark:bg-[#262F3F] text-blue-700 dark:text-blue-300 shadow-2xs ring-1 ring-slate-200/90 dark:ring-[#394457]'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    Tắt tiền tố
                  </button>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={drivePrefixEnabled}
                  aria-label="Bật hoặc tắt tiền tố metadata thư mục Google Drive (01_, 02_, 03_)"
                  data-testid="toggle-drive-metadata-prefix-platform"
                  onClick={() => handleToggleDriveMetadataPrefix(!drivePrefixEnabled)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    drivePrefixEnabled
                      ? 'bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700'
                      : 'bg-slate-100 dark:bg-[#1F2631] text-slate-800 dark:text-slate-200 border-slate-300 dark:border-[#394457] hover:bg-slate-200 dark:hover:bg-[#2E384A]'
                  }`}
                >
                  <Tag className="w-3.5 h-3.5" />
                  <span>{drivePrefixEnabled ? 'Tiền tố: BẬT' : 'Tiền tố: TẮT'}</span>
                </button>
              </div>
            </div>

            <div
              data-testid="platform-drive-prefix-preview"
              className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-slate-800 dark:text-slate-200">
                <span className="text-slate-500 dark:text-[#8B98AB] font-sans font-semibold">
                  Cấu trúc thư mục áp dụng:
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

      {/* Form tạo nền tảng tùy chỉnh */}
      {isCreating && (
        <form
          onSubmit={handleCreateCustomPlatform}
          className="bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-xl p-5 space-y-4"
        >
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Tạo Hồ sơ Nền tảng Tùy chỉnh mới
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="custom-plat-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Tên nền tảng *
              </label>
              <input
                id="custom-plat-name"
                type="text"
                required
                placeholder="Ví dụ: Substack, LinkedIn, Podcast..."
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="custom-plat-id" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Mã định danh (tự tạo nếu để trống)
              </label>
              <input
                id="custom-plat-id"
                type="text"
                placeholder="substack_vn"
                value={customId}
                onChange={(e) => setCustomId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg font-mono"
              />
            </div>
            <div>
              <label htmlFor="custom-plat-format" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Định dạng chính ban đầu
              </label>
              <input
                id="custom-plat-format"
                type="text"
                value={customFormatName}
                onChange={(e) => setCustomFormatName(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="custom-plat-types" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Các loại kênh (mỗi dòng 1 loại)
              </label>
              <textarea
                id="custom-plat-types"
                rows={2}
                value={customChannelTypes}
                onChange={(e) => setCustomChannelTypes(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="custom-plat-spec" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Thông số định dạng chính
              </label>
              <textarea
                id="custom-plat-spec"
                rows={2}
                value={customFormatSpec}
                onChange={(e) => setCustomFormatSpec(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
            >
              Lưu nền tảng mới
            </button>
            <button
              type="button"
              onClick={() => setIsCreating(false)}
              className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-[#1F2631] rounded-lg"
            >
              Hủy
            </button>
          </div>
        </form>
      )}

      {/* Bố cục 2 cột: Danh sách nền tảng bên trái, Chi tiết & Chỉnh sửa bên phải */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-4 bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl divide-y divide-slate-100 dark:divide-[#212836]">
          {platformProfiles.map((p) => {
            const stale = isPlatformProfileStale(p);
            const isSelected = editForm?.id === p.id;
            return (
              <div
                key={p.id}
                className={`p-3.5 flex items-center justify-between gap-2 transition-colors ${
                  isSelected ? 'bg-blue-50/70 dark:bg-blue-500/15' : 'hover:bg-slate-50 dark:hover:bg-[#1F2631]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => startEditing(p)}
                  className="text-left flex-1 min-w-0"
                >
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {p.name}
                    {p.isDefault && (
                      <span className="ml-1.5 text-xs font-normal text-slate-500 dark:text-[#8B98AB]">· Mặc định</span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-[#8B98AB] mt-0.5 truncate">
                    {p.formats.length} định dạng · {p.keyMetrics.length} chỉ số
                  </div>
                  <div className="mt-1 flex items-center gap-1 text-xs">
                    {stale.needsWarning ? (
                      <span className="text-amber-700 dark:text-amber-300 flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span className="truncate">{stale.reason}</span>
                      </span>
                    ) : (
                      <span className="text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                        <span>{stale.reason}</span>
                      </span>
                    )}
                  </div>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleDuplicatePlatform(p)}
                    aria-label={`Nhân bản nền tảng ${p.name}`}
                    title="Nhân bản hồ sơ nền tảng"
                    className="p-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] rounded"
                  >
                    <CopyPlus className="w-3.5 h-3.5" />
                  </button>
                  {platformProfiles.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(p.id)}
                      aria-label={`Xóa nền tảng ${p.name}`}
                      title="Xóa hồ sơ nền tảng"
                      className="p-1.5 text-red-600 dark:text-red-400 hover:text-red-800 dark:hover:text-red-200 bg-red-50 dark:bg-red-500/15 hover:bg-red-100 dark:hover:bg-red-500/25 rounded"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Chi tiết Hồ sơ nền tảng */}
        {editForm && (
          <div className="lg:col-span-8 space-y-5">
            {confirmDeleteId && (
              <div className="p-4 bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/35 rounded-xl flex items-center justify-between gap-3">
                <span className="text-xs text-red-900 dark:text-red-200">
                  Xác nhận xóa hồ sơ nền tảng{' '}
                  <strong>{platformProfiles.find((p) => p.id === confirmDeleteId)?.name}</strong>?
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      const id = confirmDeleteId;
                      setConfirmDeleteId(null);
                      await onDeletePlatform(id);
                      const remaining = platformProfiles.filter((p) => p.id !== id);
                      if (remaining[0]) startEditing(remaining[0]);
                    }}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-red-600 rounded-lg"
                  >
                    Xác nhận xóa
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(null)}
                    className="px-3 py-1.5 text-xs text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
                  >
                    Hủy
                  </button>
                </div>
              </div>
            )}

            {/* Khối Cập nhật bằng Research Agent (platform_profile_draft) */}
            <div className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Cập nhật Hồ sơ bằng Research Agent (Có Google Search)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-[#8B98AB] mt-0.5">
                    Chạy Research Agent ở chế độ <code>platform_profile_draft</code> để tra cứu thông số & chính sách mới nhất, trả về bản nháp để bạn duyệt trước khi lưu.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isDrafting}
                  onClick={handleRunDraftAgent}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isDrafting ? 'animate-spin' : ''}`} />
                  <span>{isDrafting ? 'Đang tra cứu bản nháp...' : 'Cập nhật bằng Research Agent'}</span>
                </button>
              </div>

              <div>
                <input
                  type="text"
                  placeholder="Ghi chú thêm cho Research Agent (tùy chọn, ví dụ: Tập trung vào định dạng video ngắn)..."
                  value={draftNotes}
                  onChange={(e) => setDraftNotes(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-lg"
                />
              </div>

              {draftError && (
                <div className="p-3 bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/35 rounded-lg text-xs text-red-800 dark:text-red-300">
                  {draftError}
                </div>
              )}

              {draftResult && (
                <div className="p-4 bg-blue-50/60 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/35 rounded-lg space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold text-blue-950 dark:text-blue-200">
                      Bản nháp từ Research Agent — Vui lòng kiểm tra và chỉnh sửa trước khi bấm Xác nhận
                    </h4>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleConfirmDraft}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                      >
                        Xác nhận & Ghi nhận nguồn
                      </button>
                      <button
                        type="button"
                        onClick={() => setDraftResult(null)}
                        className="px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-400 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
                      >
                        Đóng bản nháp
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Cơ chế phân phối (Nháp)</label>
                      <textarea
                        rows={2}
                        value={draftResult.distribution}
                        onChange={(e) =>
                          setDraftResult({ ...draftResult, distribution: e.target.value })
                        }
                        className="w-full p-2 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Hạn chế & Chính sách (Nháp)</label>
                      <textarea
                        rows={2}
                        value={draftResult.restrictions}
                        onChange={(e) =>
                          setDraftResult({ ...draftResult, restrictions: e.target.value })
                        }
                        className="w-full p-2 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Kiếm tiền (Nháp)</label>
                      <textarea
                        rows={2}
                        value={draftResult.monetization}
                        onChange={(e) =>
                          setDraftResult({ ...draftResult, monetization: e.target.value })
                        }
                        className="w-full p-2 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded"
                      />
                    </div>
                    <div>
                      {(() => {
                        const classifiedDraft = classifySourcesForDisplay(draftResult.sources);
                        const validDraftSources = [
                          ...classifiedDraft.verifiedSources,
                          ...classifiedDraft.unverifiedCitedSources
                        ];
                        return (
                          <>
                            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                              Nguồn tra cứu thực tế ({validDraftSources.length})
                            </label>
                            <ul className="space-y-1 max-h-28 overflow-y-auto bg-white dark:bg-[#161B22] p-2 border border-slate-200 dark:border-[#2A3240] rounded">
                              {validDraftSources.length === 0 ? (
                                <li className="text-slate-400 dark:text-slate-500">
                                  Chưa có liên kết nguồn web hợp lệ đính kèm
                                </li>
                              ) : (
                                validDraftSources.map((s, i) => (
                                  <li
                                    key={`${s.url}-${i}`}
                                    className="flex items-center justify-between gap-2 text-blue-700 dark:text-blue-300 min-w-0"
                                  >
                                    <a
                                      href={s.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 truncate hover:underline min-w-0"
                                      title={s.url}
                                    >
                                      <ExternalLink className="w-3 h-3 shrink-0" />
                                      <span className="truncate">{s.title || s.domain}</span>
                                    </a>
                                    <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 shrink-0">
                                      {s.domain}
                                    </span>
                                  </li>
                                ))
                              )}
                            </ul>
                          </>
                        );
                      })()}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Form chỉnh sửa chi tiết Hồ sơ nền tảng */}
            <form
              onSubmit={handleSaveEdit}
              className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-[#2A3240] pb-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Chi tiết Hồ sơ: {editForm.name} (ID: <code className="text-xs">{editForm.id}</code>)
                  </h3>
                  <div className="text-xs text-slate-500 dark:text-[#8B98AB] mt-0.5">
                    Lần xác nhận cuối: {editForm.lastCheckedAt ? formatDateVN(editForm.lastCheckedAt) : 'Chưa xác nhận trên nguồn chính thức'}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {saveMessage && (
                    <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300">{saveMessage}</span>
                  )}
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-2xs transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35"
                  >
                    <Save className="w-4 h-4" />
                    <span>Lưu Hồ sơ Nền tảng</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="plat-name-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Tên nền tảng
                  </label>
                  <input
                    id="plat-name-input"
                    type="text"
                    required
                    value={editForm.name}
                    onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="plat-types-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Các loại kênh (mỗi dòng 1 loại)
                  </label>
                  <textarea
                    id="plat-types-input"
                    rows={2}
                    value={channelTypesText}
                    onChange={(e) => setChannelTypesText(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="plat-dist-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Cơ chế phân phối (Distribution)
                  </label>
                  <textarea
                    id="plat-dist-input"
                    rows={3}
                    value={editForm.distribution}
                    onChange={(e) => setEditForm({ ...editForm, distribution: e.target.value })}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="plat-hook-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Nguyên tắc mở đầu (Hook Guidelines)
                  </label>
                  <textarea
                    id="plat-hook-input"
                    rows={3}
                    value={editForm.hookGuidelines}
                    onChange={(e) => setEditForm({ ...editForm, hookGuidelines: e.target.value })}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
                  />
                </div>
              </div>

              {/* Danh sách Định dạng (Formats) */}
              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-[#212836]">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Danh sách Định dạng nội dung ({formatsList.length})
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setFormatsList([
                        ...formatsList,
                        { id: `fmt_${formatsList.length + 1}`, name: 'Định dạng mới', spec: 'Tỷ lệ / thời lượng' }
                      ])
                    }
                    className="text-xs font-medium text-blue-700 dark:text-blue-300 hover:underline"
                  >
                    + Thêm định dạng
                  </button>
                </div>
                <div className="space-y-2">
                  {formatsList.map((fmt, idx) => (
                    <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center p-2 sm:p-0 bg-slate-50/60 dark:bg-[#1C222D]/60 sm:bg-transparent border sm:border-0 border-slate-200 dark:border-[#2A3240] rounded-lg">
                      <input
                        type="text"
                        aria-label={`Mã định dạng ${idx + 1}`}
                        placeholder="Mã ID"
                        value={fmt.id}
                        onChange={(e) => {
                          const next = [...formatsList];
                          next[idx] = { ...fmt, id: e.target.value };
                          setFormatsList(next);
                        }}
                        className="sm:col-span-3 px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-[#1C222D] border border-slate-300 dark:border-[#394457] rounded font-mono min-w-0"
                      />
                      <input
                        type="text"
                        aria-label={`Tên định dạng ${idx + 1}`}
                        placeholder="Tên định dạng"
                        value={fmt.name}
                        onChange={(e) => {
                          const next = [...formatsList];
                          next[idx] = { ...fmt, name: e.target.value };
                          setFormatsList(next);
                        }}
                        className="sm:col-span-4 px-2.5 py-1.5 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded min-w-0"
                      />
                      <input
                        type="text"
                        aria-label={`Thông số định dạng ${idx + 1}`}
                        placeholder="Thông số kỹ thuật"
                        value={fmt.spec}
                        onChange={(e) => {
                          const next = [...formatsList];
                          next[idx] = { ...fmt, spec: e.target.value };
                          setFormatsList(next);
                        }}
                        className="sm:col-span-4 px-2.5 py-1.5 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded min-w-0"
                      />
                      <button
                        type="button"
                        onClick={() => setFormatsList(formatsList.filter((_, i) => i !== idx))}
                        aria-label={`Xóa định dạng ${fmt.name}`}
                        className="sm:col-span-1 py-1 text-xs text-red-600 dark:text-red-400 hover:underline text-right sm:text-center"
                      >
                        Xóa
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Danh sách Chỉ số đo lường (Key Metrics) */}
              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-[#212836]">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Các chỉ số đo lường cốt lõi ({metricsList.length})
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setMetricsList([
                        ...metricsList,
                        { id: `metric_${metricsList.length + 1}`, label: 'Chỉ số mới', hint: 'Mô tả' }
                      ])
                    }
                    className="text-xs font-medium text-blue-700 dark:text-blue-300 hover:underline"
                  >
                    + Thêm chỉ số
                  </button>
                </div>
                <div className="space-y-2">
                  {metricsList.map((m, idx) => (
                    <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center p-2 sm:p-0 bg-slate-50/60 dark:bg-[#1C222D]/60 sm:bg-transparent border sm:border-0 border-slate-200 dark:border-[#2A3240] rounded-lg">
                      <input
                        type="text"
                        aria-label={`Mã chỉ số ${idx + 1}`}
                        value={m.id}
                        onChange={(e) => {
                          const next = [...metricsList];
                          next[idx] = { ...m, id: e.target.value };
                          setMetricsList(next);
                        }}
                        className="sm:col-span-3 px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-[#1C222D] border border-slate-300 dark:border-[#394457] rounded font-mono min-w-0"
                      />
                      <input
                        type="text"
                        aria-label={`Tên chỉ số ${idx + 1}`}
                        value={m.label}
                        onChange={(e) => {
                          const next = [...metricsList];
                          next[idx] = { ...m, label: e.target.value };
                          setMetricsList(next);
                        }}
                        className="sm:col-span-4 px-2.5 py-1.5 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded min-w-0"
                      />
                      <input
                        type="text"
                        aria-label={`Gợi ý chỉ số ${idx + 1}`}
                        value={m.hint}
                        onChange={(e) => {
                          const next = [...metricsList];
                          next[idx] = { ...m, hint: e.target.value };
                          setMetricsList(next);
                        }}
                        className="sm:col-span-4 px-2.5 py-1.5 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded min-w-0"
                      />
                      <button
                        type="button"
                        onClick={() => setMetricsList(metricsList.filter((_, i) => i !== idx))}
                        aria-label={`Xóa chỉ số ${m.label}`}
                        className="sm:col-span-1 py-1 text-xs text-red-600 dark:text-red-400 hover:underline text-right sm:text-center"
                      >
                        Xóa
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Hạn chế, CTA, Kiếm tiền */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-slate-100 dark:border-[#212836]">
                <div>
                  <label htmlFor="plat-cta-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Cơ chế CTA (ctaMechanisms)
                  </label>
                  <textarea
                    id="plat-cta-input"
                    rows={3}
                    value={editForm.ctaMechanisms}
                    onChange={(e) => setEditForm({ ...editForm, ctaMechanisms: e.target.value })}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="plat-rest-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Hạn chế & Chính sách (restrictions)
                  </label>
                  <textarea
                    id="plat-rest-input"
                    rows={3}
                    placeholder="Chưa xác nhận trên nguồn chính thức (bấm Cập nhật bằng Research Agent hoặc tự điền)"
                    value={editForm.restrictions}
                    onChange={(e) => setEditForm({ ...editForm, restrictions: e.target.value })}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="plat-mon-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Điều kiện kiếm tiền (monetization)
                  </label>
                  <textarea
                    id="plat-mon-input"
                    rows={3}
                    placeholder="Chưa xác nhận trên nguồn chính thức"
                    value={editForm.monetization}
                    onChange={(e) => setEditForm({ ...editForm, monetization: e.target.value })}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg"
                  />
                </div>
              </div>

              {(() => {
                const classifiedSaved = classifySourcesForDisplay(editForm.sources);
                const validSavedSources = [
                  ...classifiedSaved.verifiedSources,
                  ...classifiedSaved.unverifiedCitedSources
                ];
                if (validSavedSources.length === 0) return null;
                return (
                  <div className="pt-2 border-t border-slate-100 dark:border-[#212836]">
                    <h5 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Nguồn đã xác nhận ({validSavedSources.length}):
                    </h5>
                    <ul className="space-y-1 text-xs">
                      {validSavedSources.map((s, idx) => (
                        <li
                          key={`${s.url}-${idx}`}
                          className="flex items-center justify-between gap-2 text-blue-700 dark:text-blue-300 min-w-0"
                        >
                          <a
                            href={s.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 hover:underline min-w-0 [overflow-wrap:anywhere]"
                            title={s.url}
                          >
                            <ExternalLink className="w-3 h-3 shrink-0" />
                            <span>{s.title || s.domain}</span>
                          </a>
                          <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 shrink-0">
                            {s.domain}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })()}
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
