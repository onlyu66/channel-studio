import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudUpload,
  Copy,
  ExternalLink,
  FileCode2,
  Film,
  FolderGit2,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Music,
  RefreshCw,
  Tag
} from 'lucide-react';
import { CalendarItem, Channel, DriveFileTypeFolderKey, DriveMediaAsset } from '../types/domain';
import {
  DRIVE_CONTENT_STATUS_PREFIXES,
  DriveContentStatusPrefix,
  getGoogleSessionStatus,
  hasValidDriveToken,
  isDriveMetadataPrefixEnabled,
  registerChannelDriveName,
  requestGoogleDriveAccessToken,
  subscribeDriveMetadataPrefixPreference,
  subscribeGoogleSessionStatus
} from '../services/googleDriveService';
import {
  buildChannelDriveStructureOverview,
  buildSimulatedPreviewAssetsFromProgressSnapshot,
  DriveStorageQuotaHealth,
  DriveUploadProgressSnapshot,
  flushAllPendingDriveUploads,
  getDriveUploadProgressSnapshot,
  reconcileChannelDriveAssets,
  subscribeChannelMediaAssets,
  subscribeDriveUploadProgress
} from '../services/driveUploadQueue';
import { DriveUploadProgressBar } from './DriveUploadProgressBar';
import {
  formatCompactDriveBannerSummaryVi,
  shouldShowCompactDriveProgress
} from '../utils/contextBuilder';

export interface ChannelDriveStructureBannerProps {
  channel: Channel;
  viewContext: 'pipeline' | 'calendar';
  calendarItems?: CalendarItem[];
  selectedDate?: Date | string | number | null;
  selectedStatus?: string | null;
  defaultExpanded?: boolean;
}

function renderFolderTypeIcon(key: DriveFileTypeFolderKey) {
  switch (key) {
    case '01_Hinh_Anh':
      return <ImageIcon className="w-3.5 h-3.5 text-indigo-600 shrink-0" />;
    case '02_Video_Canh_Quay':
      return <Film className="w-3.5 h-3.5 text-violet-600 shrink-0" />;
    case '03_Am_Thanh':
      return <Music className="w-3.5 h-3.5 text-emerald-600 shrink-0" />;
    case '04_Phu_De_Va_Ban_Dung':
      return <FileCode2 className="w-3.5 h-3.5 text-amber-600 shrink-0" />;
  }
}

function getStatusBadgeStyle(prefix: DriveContentStatusPrefix) {
  switch (prefix) {
    case '03_Final':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case '02_Draft':
      return 'bg-amber-50 text-amber-900 border-amber-200';
    case '01_Idea':
    default:
      return 'bg-sky-50 text-sky-900 border-sky-200';
  }
}

function getQuotaHealthColors(health: DriveStorageQuotaHealth, hasData: boolean) {
  if (!hasData) {
    return {
      pill: 'bg-slate-50 text-slate-700 border-slate-200',
      bar: 'bg-slate-300',
      text: 'text-slate-600'
    };
  }
  switch (health) {
    case 'critical':
      return {
        pill: 'bg-rose-50 text-rose-900 border-rose-200',
        bar: 'bg-rose-600',
        text: 'text-rose-800'
      };
    case 'warning':
      return {
        pill: 'bg-amber-50 text-amber-900 border-amber-200',
        bar: 'bg-amber-500',
        text: 'text-amber-800'
      };
    case 'normal':
    default:
      return {
        pill: 'bg-indigo-50/90 text-indigo-950 border-indigo-200',
        bar: 'bg-indigo-600',
        text: 'text-indigo-900'
      };
  }
}

export function ChannelDriveStructureBanner({
  channel,
  viewContext,
  calendarItems,
  selectedDate,
  selectedStatus,
  defaultExpanded = false
}: ChannelDriveStructureBannerProps) {
  const [channelAssets, setChannelAssets] = useState<DriveMediaAsset[]>([]);
  const [uploadSnapshot, setUploadSnapshot] = useState<DriveUploadProgressSnapshot>(() =>
    getDriveUploadProgressSnapshot()
  );
  const [driveStatus, setDriveStatus] = useState(() => getGoogleSessionStatus());
  const [isExpanded, setIsExpanded] = useState<boolean>(defaultExpanded);
  const [activeDateOverride, setActiveDateOverride] = useState<string | null>(null);
  const [statusOverride, setStatusOverride] = useState<DriveContentStatusPrefix | null>(null);
  const [prefixEnabled, setPrefixEnabled] = useState<boolean>(() =>
    isDriveMetadataPrefixEnabled(channel.id)
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isVerifyingRemote, setIsVerifyingRemote] = useState(false);
  const [syncNotice, setSyncNotice] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  useEffect(() => {
    setActiveDateOverride(null);
    setStatusOverride(null);
    setPrefixEnabled(isDriveMetadataPrefixEnabled(channel.id));
    registerChannelDriveName(channel.id, channel.name);
  }, [channel.id, channel.name]);

  useEffect(() => {
    const runSilentReconcile = () => {
      if (!hasValidDriveToken()) return;
      void reconcileChannelDriveAssets({ channelId: channel.id }).then((res) => {
        if (res.deletedCount > 0) {
          setSyncNotice({
            type: 'info',
            text: `Phát hiện ${res.deletedCount} tệp/thư mục đã bị xóa trên Google Drive. Trạng thái trong app đã cập nhật về Chờ đồng bộ để bạn tải lại.`
          });
        }
      });
    };

    const unsubAssets = subscribeChannelMediaAssets(channel.id, (assets) => {
      setChannelAssets(assets);
    });
    const unsubDrive = subscribeGoogleSessionStatus((status) => {
      setDriveStatus(status);
      if (status.connected) {
        runSilentReconcile();
      }
    });
    const unsubPrefix = subscribeDriveMetadataPrefixPreference(() => {
      setPrefixEnabled(isDriveMetadataPrefixEnabled(channel.id));
    });
    const unsubProgress = subscribeDriveUploadProgress((snap) => {
      setUploadSnapshot(snap);
    });

    runSilentReconcile();

    const handleFocusOrVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      runSilentReconcile();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleFocusOrVisible);
      document.addEventListener('visibilitychange', handleFocusOrVisible);
    }

    return () => {
      unsubAssets();
      unsubDrive();
      unsubPrefix();
      unsubProgress();
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleFocusOrVisible);
        document.removeEventListener('visibilitychange', handleFocusOrVisible);
      }
    };
  }, [channel.id]);

  const effectiveAssets = useMemo(() => {
    if (channelAssets.length > 0) return channelAssets;
    return buildSimulatedPreviewAssetsFromProgressSnapshot(channel.id, uploadSnapshot);
  }, [channelAssets, channel.id, uploadSnapshot]);

  const effectiveReferenceDate =
    activeDateOverride ||
    selectedDate ||
    calendarItems?.[0]?.publishedAt ||
    calendarItems?.[0]?.createdAt ||
    undefined;

  const overview = useMemo(
    () =>
      buildChannelDriveStructureOverview({
        channelId: channel.id,
        channelName: channel.name,
        referenceDate: effectiveReferenceDate,
        contentStatus: statusOverride || selectedStatus,
        enableMetadataPrefix: prefixEnabled,
        assets: effectiveAssets,
        calendarItems
      }),
    [
      channel.id,
      channel.name,
      effectiveReferenceDate,
      statusOverride,
      selectedStatus,
      prefixEnabled,
      effectiveAssets,
      calendarItems
    ]
  );

  const channelQuotaStyles = getQuotaHealthColors(
    overview.quotaHealth,
    overview.totalSizeBytes > 0
  );

  const handleCopyPath = async (key: string, pathText: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(pathText);
      }
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleVerifyRemoteDrive = async () => {
    setIsVerifyingRemote(true);
    setSyncNotice(null);
    try {
      const res = await reconcileChannelDriveAssets({
        channelId: channel.id,
        force: true,
        promptConsent: true
      });
      setDriveStatus(getGoogleSessionStatus());
      if (res.deletedCount > 0 || res.invalidatedFoldersCount > 0) {
        setSyncNotice({
          type: 'info',
          text:
            res.deletedCount > 0
              ? `Phát hiện ${res.deletedCount} tệp đã bị xóa trên Google Drive (hoặc thư mục chứa đã bị xóa). Trạng thái trong app đã chuyển về Chờ đồng bộ — bấm "Đồng bộ ngay" để tạo lại thư mục và tải lên lại.`
              : `Phát hiện thư mục cache cũ đã bị xóa trên Google Drive. Cache đường dẫn đã được làm mới tự động.`
        });
      } else if (res.checkedCount === 0) {
        setSyncNotice({
          type: 'info',
          text: 'Hiện chưa có tệp nào ở trạng thái đã đồng bộ để đối soát với Google Drive.'
        });
      } else {
        setSyncNotice({
          type: 'success',
          text: `Đã đối soát Google Drive: toàn bộ ${res.stillSyncedCount}/${res.checkedCount} tệp & thư mục vẫn tồn tại bình thường.`
        });
      }
    } catch (err) {
      setSyncNotice({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Không thể kiểm tra trạng thái tệp trên Google Drive.'
      });
    } finally {
      setIsVerifyingRemote(false);
    }
  };

  const handleConnectOrSyncDrive = async () => {
    setIsSyncing(true);
    setSyncNotice(null);
    try {
      await requestGoogleDriveAccessToken({ promptConsent: false });
      setDriveStatus(getGoogleSessionStatus());
      const recon = await reconcileChannelDriveAssets({
        channelId: channel.id,
        force: true
      });
      const totalNeedsUpload = overview.pendingCount + overview.failedCount + recon.deletedCount;
      if (totalNeedsUpload > 0) {
        const res = await flushAllPendingDriveUploads(channel.id);
        if (res.failedCount > 0) {
          setSyncNotice({
            type: 'error',
            text: `Đồng bộ kênh "${channel.name}" hoàn tất một phần: ${res.syncedCount} tệp thành công, ${res.failedCount} tệp gặp lỗi. Các thư mục đã được kiểm tra và tạo lại tự động — vui lòng bấm "Đồng bộ ngay" để thử lại.`
          });
        } else {
          setSyncNotice({
            type: 'success',
            text: `Đã đồng bộ ${res.syncedCount} tệp của kênh "${channel.name}" kèm nhãn metadata [${overview.statusPrefix}] lên thư mục ${overview.channelFolderName} / ${overview.activeDateFolderName}!`
          });
        }
      } else {
        setSyncNotice({
          type: 'info',
          text: `Đã kết nối & đối soát Google Drive. Mọi tệp mới của kênh "${channel.name}" sẽ tự động lưu vào ${overview.structureFormula} kèm nhãn metadata [${overview.statusPrefix}].`
        });
      }
    } catch (err) {
      setSyncNotice({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Không thể kết nối hoặc đồng bộ lên Google Drive.'
      });
    } finally {
      setIsSyncing(false);
    }
  };

  const compactSummaryText = formatCompactDriveBannerSummaryVi({
    channelFolderName: overview.channelFolderName,
    activeDateFolderName: overview.activeDateFolderName,
    statusPrefix: overview.enableMetadataPrefix
      ? overview.statusPrefix
      : overview.statusPrefix.replace(/^0[1-3]_/, ''),
    syncedCount: overview.syncedCount,
    totalAssetsCount: overview.totalAssetsCount,
    formattedTotalSizeVi: overview.formattedTotalSizeVi,
    formattedStorageQuotaVi: overview.formattedStorageQuotaVi
  });

  const showProgressBar = shouldShowCompactDriveProgress({
    isExpanded,
    isUploading: Boolean(uploadSnapshot && uploadSnapshot.phase === 'uploading'),
    pendingCount: overview.pendingCount,
    isSyncing
  });

  return (
    <section
      data-testid={`channel-drive-structure-banner-${viewContext}`}
      aria-label={`Cấu trúc thư mục Google Drive của kênh ${channel.name}`}
      className="bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 space-y-2.5 shadow-2xs"
    >
      {/* Dòng trạng thái gọn 1 dòng mặc định (Progressive Disclosure) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
          <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-700 shrink-0">
            <FolderGit2 className="w-4 h-4" />
          </span>

          <span className="text-xs font-semibold text-slate-900 shrink-0">
            Google Drive:
          </span>

          <span
            data-testid={`channel-drive-connection-pill-${viewContext}`}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold border shrink-0 ${
              driveStatus.connected
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-slate-100 text-slate-600 border-slate-200'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                driveStatus.connected ? 'bg-emerald-600' : 'bg-slate-400'
              }`}
            />
            <span>{driveStatus.connected ? 'Đã kết nối Drive' : 'Chưa kết nối Drive'}</span>
          </span>

          <span
            data-testid={`channel-drive-compact-summary-${viewContext}`}
            title={`Thư mục kênh: ${overview.rootFolderName} / ${overview.channelFolderName} / ${overview.activeDateFolderName} · Hạn mức Drive ${overview.cloudDriveProQuotaVi}`}
            className="text-xs font-mono text-slate-700 tabular-nums truncate max-w-full sm:max-w-[540px] lg:max-w-[760px]"
          >
            📁 {compactSummaryText}
          </span>
        </div>

        {/* Cụm nút hành động chính (1 CTA chính + nút Mở rộng chi tiết) */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {(!driveStatus.connected || overview.pendingCount > 0 || overview.failedCount > 0) && (
            <button
              type="button"
              disabled={isSyncing}
              data-testid={`sync-channel-drive-btn-${viewContext}`}
              onClick={() => void handleConnectOrSyncDrive()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] sm:min-h-[32px] text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              {isSyncing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Đang đồng bộ...</span>
                </>
              ) : overview.pendingCount + overview.failedCount > 0 ? (
                <>
                  <CloudUpload className="w-3.5 h-3.5" />
                  <span>
                    Đồng bộ ngay ({overview.pendingCount + overview.failedCount} tệp)
                  </span>
                </>
              ) : (
                <>
                  <CloudUpload className="w-3.5 h-3.5" />
                  <span>Kết nối Drive</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            data-testid={`toggle-channel-drive-details-${viewContext}`}
            aria-expanded={isExpanded}
            onClick={() => setIsExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[38px] sm:min-h-[32px] text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <FolderOpen className="w-3.5 h-3.5 text-indigo-600" />
            <span>{isExpanded ? 'Thu gọn cây thư mục' : 'Chi tiết Drive (4 thư mục)'}</span>
            {isExpanded ? (
              <ChevronUp className="w-3.5 h-3.5 text-slate-600" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-slate-600" />
            )}
          </button>
        </div>
      </div>

      {/* Chỉ hiển thị Breadcrumb đầy đủ, bộ chọn trạng thái và 4 thẻ dung lượng thư mục khi người dùng bấm mở rộng */}
      {isExpanded && (
        <div className="pt-2 border-t border-slate-100 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  data-testid={`channel-drive-status-prefix-pill-${viewContext}`}
                  title={`Nhãn metadata trạng thái nội dung tự động gán cho thư mục con: ${overview.statusLabelVi}`}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono font-bold border ${getStatusBadgeStyle(
                    overview.statusPrefix
                  )}`}
                >
                  <Tag className="w-3 h-3 shrink-0" />
                  <span>
                    Metadata:{' '}
                    {overview.enableMetadataPrefix
                      ? overview.statusShortLabelVi
                      : overview.statusShortLabelVi.replace(/^0[1-3]_/, '')}
                  </span>
                </span>

                <span
                  data-testid={`channel-drive-storage-quota-pill-${viewContext}`}
                  title={`Tổng dung lượng thư mục kênh "${overview.channelFolderName}": ${overview.formattedTotalSizeVi} / Hạn mức dự án ${overview.formattedStorageQuotaVi} (Còn trống ${overview.formattedRemainingStorageQuotaVi} · Gói Google Drive ${overview.cloudDriveProQuotaVi})`}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono font-bold border ${channelQuotaStyles.pill}`}
                >
                  <HardDrive className="w-3 h-3 shrink-0 text-indigo-600" />
                  <span>
                    Dung lượng: {overview.formattedTotalSizeVi} / {overview.formattedStorageQuotaVi} (
                    {overview.formattedQuotaUsagePercentVi}) · Drive {overview.cloudDriveProQuotaVi}
                  </span>
                </span>

                <span
                  data-testid={`channel-drive-assets-pill-${viewContext}`}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                    overview.totalAssetsCount === 0
                      ? 'bg-slate-50 text-slate-600 border-slate-200'
                      : overview.allSynced
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-amber-50 text-amber-900 border-amber-200'
                  }`}
                >
                  {overview.totalAssetsCount === 0 ? (
                    <span>Chưa có tệp tải lên</span>
                  ) : overview.allSynced ? (
                    <>
                      <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                      <span>
                        Đã lưu Drive {overview.syncedCount}/{overview.totalAssetsCount} tệp (
                        {overview.formattedSyncedSizeVi})
                      </span>
                    </>
                  ) : (
                    <span>
                      Đã lưu Drive {overview.syncedCount}/{overview.totalAssetsCount} (
                      {overview.formattedSyncedSizeVi}) · Chờ tải lên{' '}
                      {overview.pendingCount + overview.failedCount} ({overview.formattedPendingSizeVi})
                    </span>
                  )}
                </span>
              </div>

              {/* Thanh Breadcrumb cấu trúc kèm dung lượng từng tầng thư mục */}
              <div
                data-testid={`channel-drive-breadcrumb-${viewContext}`}
                className="flex flex-wrap items-center gap-1 text-[11px] font-mono text-slate-700"
              >
                <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 font-semibold">
                  📁 {overview.rootFolderName}{' '}
                  <span className="text-[10px] text-slate-500 font-normal">
                    ({overview.cloudDriveProQuotaVi})
                  </span>
                </span>
                <span className="text-slate-400 font-bold">/</span>
                <span
                  data-testid={`channel-drive-project-folder-${viewContext}`}
                  className="px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-900 font-bold inline-flex items-center gap-1"
                  title={`Thư mục Dự án Kênh chuẩn hóa của "${channel.name}" · Đã dùng ${overview.formattedTotalSizeVi} / ${overview.formattedStorageQuotaVi}`}
                >
                  <span>📁 {overview.channelFolderName}</span>
                  <span
                    data-testid={`channel-drive-project-folder-size-${viewContext}`}
                    className="px-1 py-0.2 rounded bg-white/90 border border-indigo-200 text-[10px] font-semibold text-indigo-700"
                  >
                    {overview.formattedTotalSizeVi} / {overview.formattedStorageQuotaVi}
                  </span>
                </span>
                <span className="text-slate-400 font-bold">/</span>
                <span
                  data-testid={`channel-drive-date-folder-${viewContext}`}
                  className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold inline-flex items-center gap-1"
                  title={`Thư mục Ngày chuẩn hóa (${overview.prefixedActiveDateFolderName}) · Dung lượng: ${overview.formattedActiveDateTotalSizeVi}`}
                >
                  <span>📁 {overview.activeDateFolderName}</span>
                  <span
                    data-testid={`channel-drive-date-folder-size-${viewContext}`}
                    className="px-1 py-0.2 rounded bg-white/90 border border-emerald-200 text-[10px] font-semibold text-emerald-800"
                  >
                    {overview.formattedActiveDateTotalSizeVi}
                  </span>
                </span>
                <span className="text-slate-400 font-bold">/</span>
                <span
                  data-testid={`channel-drive-type-folder-badge-${viewContext}`}
                  className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 font-semibold"
                  title="Thư mục con được tự động gán nhãn tiền tố trạng thái (01_Idea / 02_Draft / 03_Final) kèm loại tệp và hạn mức dung lượng riêng"
                >
                  {overview.enableMetadataPrefix ? (
                    <>
                      📁 [{overview.statusPrefix}] · Loại_Tệp (01_Hinh_Anh · 02_Video · 03_Am_Thanh · 04_Phu_De)
                    </>
                  ) : (
                    <>
                      📁 [{overview.statusPrefix.replace(/^0[1-3]_/, '')}] · Loại_Tệp (Hinh_Anh · Video · Am_Thanh · Phu_De)
                    </>
                  )}
                </span>
              </div>
            </div>

            {/* Bộ điều khiển phụ khi mở rộng */}
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <div
                data-testid={`channel-drive-status-selector-${viewContext}`}
                className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 border border-slate-200"
                title="Chuyển tiền tố trạng thái nội dung (metadata) gán cho thư mục con Google Drive"
              >
                {DRIVE_CONTENT_STATUS_PREFIXES.map((st) => {
                  const isSelected = overview.statusPrefix === st.prefix;
                  const buttonLabel = overview.enableMetadataPrefix
                    ? st.prefix
                    : st.baseFolderName;
                  return (
                    <button
                      key={st.prefix}
                      type="button"
                      data-testid={`channel-drive-status-btn-${viewContext}-${st.prefix}`}
                      onClick={() => setStatusOverride(st.prefix)}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold transition-colors ${
                        isSelected
                          ? 'bg-slate-900 text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
                      }`}
                      title={st.descriptionVi}
                    >
                      {buttonLabel}
                    </button>
                  );
                })}
              </div>

              {overview.dateFolders.length > 1 && (
                <select
                  aria-label="Chọn ngày xem đường dẫn Google Drive"
                  data-testid={`channel-drive-date-select-${viewContext}`}
                  value={overview.activeDateFolderName}
                  onChange={(e) => setActiveDateOverride(e.target.value)}
                  className="px-2 py-1 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg text-slate-800"
                >
                  {overview.dateFolders.map((d) => (
                    <option key={d.dateFolderName} value={d.dateFolderName}>
                      {d.dateFolderName} [{d.statusPrefix}] ({d.dayLabelVi} · {d.totalCount} tệp ·{' '}
                      {d.formattedTotalSizeVi})
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                data-testid={`copy-channel-drive-path-btn-${viewContext}`}
                onClick={() =>
                  void handleCopyPath(
                    'main_formula',
                    `${overview.rootFolderName} / ${overview.statusPrefixedFormula}`
                  )
                }
                title="Sao chép đường dẫn cấu trúc thư mục kèm tiền tố trạng thái"
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors"
              >
                {copiedKey === 'main_formula' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span className="text-emerald-700 font-semibold">Đã chép đường dẫn</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-slate-500" />
                    <span>Chép đường dẫn</span>
                  </>
                )}
              </button>

              {overview.channelFolderWebViewLink && (
                <a
                  href={overview.channelFolderWebViewLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid={`open-channel-drive-folder-link-${viewContext}`}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Mở thư mục Kênh</span>
                </a>
              )}

              {overview.syncedCount > 0 && (
                <button
                  type="button"
                  disabled={isVerifyingRemote || isSyncing}
                  data-testid={`verify-channel-drive-btn-${viewContext}`}
                  onClick={() => void handleVerifyRemoteDrive()}
                  title="Kiểm tra xem các tệp & thư mục đã lưu còn tồn tại trên Google Drive hay đã bị xóa"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 border border-slate-200 rounded-lg transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-indigo-600 ${isVerifyingRemote ? 'animate-spin' : ''}`} />
                  <span>{isVerifyingRemote ? 'Đang kiểm tra...' : 'Kiểm tra Drive'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Dải theo dõi nhanh Dung lượng sử dụng & Hạn mức lưu trữ của từng thư mục con */}
          <div
            data-testid={`channel-drive-folders-storage-strip-${viewContext}`}
            aria-label="Dung lượng sử dụng và hạn mức lưu trữ của từng thư mục con Google Drive"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-0.5"
          >
            {overview.typeFolders.map((tf) => {
              const hasData = tf.totalSizeBytes > 0;
              const colors = getQuotaHealthColors(tf.quotaHealth, hasData);
              const barWidthPercent = hasData
                ? Math.max(6, Math.min(100, tf.quotaUsagePercent || 6))
                : 0;
              return (
                <div
                  key={tf.meta.key}
                  data-testid={`channel-drive-folder-storage-chip-${viewContext}-${tf.meta.key}`}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200/90 bg-slate-50/70 flex flex-col justify-between gap-1"
                >
                  <div className="flex items-center justify-between gap-1.5 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {renderFolderTypeIcon(tf.meta.key)}
                      <span
                        className="text-[11px] font-mono font-bold text-slate-900 truncate"
                        title={`Thư mục: ${tf.prefixedTypeFolderName}`}
                      >
                        {tf.prefixedTypeFolderName}
                      </span>
                    </div>
                    <span
                      data-testid={`channel-drive-folder-size-label-${viewContext}-${tf.meta.key}`}
                      className={`px-1.5 py-0.2 rounded text-[10px] font-mono font-bold border shrink-0 ${colors.pill}`}
                      title={`Đã dùng ${tf.formattedTotalSizeVi} trên hạn mức thư mục ${tf.formattedFolderQuotaVi} (${tf.formattedQuotaUsagePercentVi})`}
                    >
                      {tf.formattedTotalSizeVi} / {tf.formattedFolderQuotaVi}
                    </span>
                  </div>

                  <div
                    role="progressbar"
                    aria-label={`Hạn mức dung lượng thư mục ${tf.prefixedTypeFolderName}`}
                    aria-valuenow={Math.round(tf.quotaUsagePercent)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="w-full h-1.5 rounded-full bg-slate-200/80 overflow-hidden"
                  >
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${colors.bar}`}
                      style={{ width: `${barWidthPercent}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-1 text-[10px] text-slate-500">
                    <span>
                      {tf.totalCount} tệp · Đã dùng{' '}
                      <strong className="font-mono text-slate-700">
                        {tf.formattedQuotaUsagePercentVi}
                      </strong>{' '}
                      hạn mức
                    </span>
                    <span className="font-mono text-slate-600">
                      {hasData ? `${tf.shareOfChannelPercent}% kênh` : `Còn ${tf.formattedRemainingQuotaVi}`}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Thanh tiến trình tải tệp (chỉ hiện khi đang tải thực tế hoặc khi người dùng mở rộng chi tiết) */}
      {showProgressBar && (
        <DriveUploadProgressBar
          channelId={channel.id}
          channelName={channel.name}
          context={viewContext}
          assets={channelAssets}
          onTriggerRealSync={() => void handleConnectOrSyncDrive()}
          isExternalSyncing={isSyncing}
          compact
        />
      )}

      {syncNotice && (
        <div
          data-testid={`channel-drive-sync-notice-${viewContext}`}
          className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
            syncNotice.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : syncNotice.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-sky-50 border-sky-200 text-sky-900'
          }`}
        >
          <span>{syncNotice.text}</span>
          <button
            type="button"
            onClick={() => setSyncNotice(null)}
            className="text-[11px] font-semibold underline shrink-0"
          >
            Đóng
          </button>
        </div>
      )}

      {/* Khung chi tiết 4 thư mục Loại_Tệp kèm nhãn Metadata & Hạn mức Dung lượng khi mở rộng */}
      {isExpanded && (
        <div
          data-testid={`channel-drive-details-panel-${viewContext}`}
          className="pt-2.5 border-t border-slate-100 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
            <span>
              Tự động gán nhãn Metadata Google Drive (<code>appProperties</code> & tiền tố trạng thái{' '}
              <strong className="font-mono text-indigo-900">
                {overview.enableMetadataPrefix
                  ? '01_Idea · 02_Draft · 03_Final'
                  : 'Idea · Draft · Final (Đã tắt tiền tố 01_, 02_, 03_)'}
              </strong>
              ): đang áp dụng{' '}
              <code className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-indigo-900 font-semibold">
                {overview.statusPrefixedFormula}
              </code>{' '}
              · Tổng dung lượng kênh:{' '}
              <strong className="font-mono text-indigo-950">
                {overview.formattedTotalSizeVi} / {overview.formattedStorageQuotaVi}
              </strong>{' '}
              (Còn trống {overview.formattedRemainingStorageQuotaVi}).
            </span>
            {overview.activeDateFolderWebViewLink && (
              <a
                href={overview.activeDateFolderWebViewLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-indigo-700 font-semibold hover:underline"
              >
                <span>Mở thư mục ngày {overview.activeDateFolderName} trên Drive</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {overview.typeFolders.map((tf) => {
              const copyId = `folder_${tf.meta.key}`;
              const hasData = tf.totalSizeBytes > 0;
              const colors = getQuotaHealthColors(tf.quotaHealth, hasData);
              const barWidthPercent = hasData
                ? Math.max(6, Math.min(100, tf.quotaUsagePercent || 6))
                : 0;
              return (
                <div
                  key={tf.meta.key}
                  data-testid={`channel-drive-type-card-${viewContext}-${tf.meta.key}`}
                  className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 flex flex-col justify-between gap-2"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {renderFolderTypeIcon(tf.meta.key)}
                        <span
                          className="text-xs font-bold font-mono text-slate-900 truncate"
                          title={`Tên thư mục gắn tiền tố trạng thái: ${tf.prefixedTypeFolderName}`}
                        >
                          {tf.prefixedTypeFolderName}
                        </span>
                      </div>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                          tf.totalCount === 0
                            ? 'bg-slate-200/70 text-slate-600'
                            : tf.syncedCount === tf.totalCount
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {tf.syncedCount}/{tf.totalCount} trên Drive
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-semibold text-indigo-900 truncate">
                        {tf.meta.labelVi.replace(`${tf.meta.key} `, '').replace(/^\(|\)$/g, '')}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border shrink-0 ${getStatusBadgeStyle(
                          tf.statusPrefix
                        )}`}
                      >
                        {overview.enableMetadataPrefix
                          ? tf.statusPrefix
                          : tf.statusPrefix.replace(/^0[1-3]_/, '')}
                      </span>
                    </div>

                    {/* Khung chi tiết Dung lượng sử dụng & Hạn mức lưu trữ của từng thư mục */}
                    <div
                      data-testid={`channel-drive-type-storage-${viewContext}-${tf.meta.key}`}
                      className="p-2 rounded-md bg-white border border-slate-200/90 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-1 text-[10px]">
                        <span className="font-semibold text-slate-700 inline-flex items-center gap-1">
                          <HardDrive className="w-3 h-3 text-indigo-600 shrink-0" />
                          <span>Dung lượng:</span>
                        </span>
                        <span className={`font-mono font-bold ${colors.text}`}>
                          {tf.formattedTotalSizeVi} / {tf.formattedFolderQuotaVi} (
                          {tf.formattedQuotaUsagePercentVi})
                        </span>
                      </div>

                      <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${colors.bar}`}
                          style={{ width: `${barWidthPercent}%` }}
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-1 text-[9px] font-mono text-slate-500">
                        <span>Drive: {tf.formattedSyncedSizeVi}</span>
                        <span>Chờ: {tf.formattedPendingSizeVi}</span>
                        <span>Còn: {tf.formattedRemainingQuotaVi}</span>
                      </div>
                    </div>

                    <p className="text-[10px] text-slate-500 leading-snug">
                      {tf.meta.descriptionVi}
                    </p>
                  </div>

                  <div className="space-y-1.5 pt-1 border-t border-slate-200/70">
                    <div
                      className="px-2 py-1 rounded bg-white border border-slate-200 text-[10px] font-mono text-slate-700 truncate"
                      title={tf.statusPrefixedStructurePath}
                    >
                      📂 {tf.statusPrefixedStructurePath}
                    </div>
                    <div
                      className="px-2 py-0.5 rounded bg-indigo-50/60 border border-indigo-100 text-[9px] font-mono text-indigo-900 truncate"
                      title={tf.folderMetadata.description}
                    >
                      🏷️ appProperties: statusPrefix={tf.folderMetadata.appProperties.statusPrefix} · role={tf.folderMetadata.appProperties.folderRole}
                    </div>
                    <div className="flex items-center justify-between gap-1 text-[10px] text-slate-500">
                      <span className="font-mono truncate" title={tf.sampleFileName}>
                        📄 {tf.sampleFileName}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyPath(
                              copyId,
                              `${overview.rootFolderName} / ${tf.statusPrefixedStructurePath}`
                            )
                          }
                          className="px-1.5 py-0.5 rounded bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 font-medium"
                          title={`Sao chép: ${overview.rootFolderName} / ${tf.statusPrefixedStructurePath}`}
                        >
                          {copiedKey === copyId ? 'Đã chép' : 'Chép'}
                        </button>
                        {tf.folderWebViewLink && (
                          <a
                            href={tf.folderWebViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-1.5 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 font-semibold"
                          >
                            Mở
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
