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
  ShieldCheck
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
  ChannelDriveSyncAuditReport,
  DriveAssetAuditRow,
  DriveDuplicateFolderGroup,
  DriveStorageQuotaHealth,
  DriveUploadProgressSnapshot,
  auditChannelDriveSyncHealth,
  autoHealChannelDriveSync,
  buildChannelDriveStructureOverview,
  buildSimulatedPreviewAssetsFromProgressSnapshot,
  flushAllPendingDriveUploads,
  getAllChannelMediaAssets,
  getDriveUploadProgressSnapshot,
  healSingleDriveAuditRow,
  mergeAndTrashDuplicateDriveFolderGroup,
  reconcileChannelDriveAssets,
  registerChannelCalendarItemsContext,
  subscribeChannelMediaAssets,
  subscribeDriveUploadProgress
} from '../services/driveUploadQueue';
import { DriveUploadProgressBar } from './DriveUploadProgressBar';
import { DriveSyncAuditPanel } from './DriveSyncAuditPanel';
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

function getStatusTextStyle(prefix: DriveContentStatusPrefix) {
  switch (prefix) {
    case '03_Final':
      return 'text-emerald-700';
    case '02_Draft':
      return 'text-amber-700';
    case '01_Idea':
    default:
      return 'text-indigo-700';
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
  const [showAuditPanel, setShowAuditPanel] = useState(false);
  const [auditReport, setAuditReport] = useState<ChannelDriveSyncAuditReport | null>(null);
  const [isAuditing, setIsAuditing] = useState(false);
  const [isAutoHealing, setIsAutoHealing] = useState(false);
  const [healingAssetId, setHealingAssetId] = useState<string | null>(null);
  const [mergingFolderKey, setMergingFolderKey] = useState<string | null>(null);
  const [auditFeedback, setAuditFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);
  const [syncNotice, setSyncNotice] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  useEffect(() => {
    setActiveDateOverride(null);
    setStatusOverride(null);
    setAuditReport(null);
    setAuditFeedback(null);
    setPrefixEnabled(isDriveMetadataPrefixEnabled(channel.id));
    registerChannelDriveName(channel.id, channel.name);
  }, [channel.id, channel.name]);

  useEffect(() => {
    if (calendarItems && calendarItems.length > 0) {
      registerChannelCalendarItemsContext(channel.id, channel.name, calendarItems);
    }
  }, [channel.id, channel.name, calendarItems]);

  useEffect(() => {
    const runSilentReconcile = () => {
      if (!hasValidDriveToken()) return;
      void reconcileChannelDriveAssets({
        channelId: channel.id,
        contextHint: { channelName: channel.name }
      }).then((res) => {
        if (res.deletedCount > 0) {
          setSyncNotice({
            type: 'info',
            text: `Phát hiện ${res.deletedCount} tệp/thư mục đã bị xóa trên Google Drive. Trạng thái trong app đã cập nhật về Chờ đồng bộ để bạn tải lại.`
          });
        } else if (res.restoredCount && res.restoredCount > 0) {
          setSyncNotice({
            type: 'success',
            text: `Đã nhận diện ${res.restoredCount} tệp đã có sẵn trên Google Drive và tự động cập nhật sang Đã đồng bộ.`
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
        promptConsent: true,
        contextHint: {
          channelName: channel.name
        }
      });
      setDriveStatus(getGoogleSessionStatus());
      if (res.deletedCount > 0) {
        setSyncNotice({
          type: 'info',
          text: `Phát hiện ${res.deletedCount} tệp đã bị xóa trên Google Drive (hoặc thư mục chứa đã bị xóa). Trạng thái trong app đã chuyển về Chờ đồng bộ — bấm "Đồng bộ ngay" để tạo lại thư mục và tải lên lại.`
        });
      } else if (res.restoredCount && res.restoredCount > 0) {
        setSyncNotice({
          type: 'success',
          text: `Đã nhận diện ${res.restoredCount} tệp đã có sẵn trên Google Drive và tự động cập nhật trạng thái thành Đã đồng bộ (${res.stillSyncedCount}/${res.checkedCount} tệp).`
        });
      } else if (res.invalidatedFoldersCount > 0) {
        setSyncNotice({
          type: 'info',
          text: `Phát hiện thư mục cache cũ đã bị xóa trên Google Drive. Cache đường dẫn đã được làm mới tự động.`
        });
      } else if (res.checkedCount === 0) {
        setSyncNotice({
          type: 'info',
          text: 'Hiện chưa có tệp nào để đối soát với Google Drive.'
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

  const handleRunDriveAudit = async (promptConsent = false) => {
    setShowAuditPanel(true);
    setIsAuditing(true);
    setAuditFeedback(null);
    try {
      const result = await auditChannelDriveSyncHealth({
        channelId: channel.id,
        channelName: channel.name,
        promptConsent,
        calendarItems
      });
      setAuditReport(result);
      setDriveStatus(getGoogleSessionStatus());
    } catch (err) {
      setAuditFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Không thể chạy kiểm toán đối soát Google Drive.'
      });
    } finally {
      setIsAuditing(false);
    }
  };

  const handleAutoHealAllAudit = async () => {
    if (!auditReport) return;
    setIsAutoHealing(true);
    setAuditFeedback(null);
    try {
      const healRes = await autoHealChannelDriveSync(auditReport);
      const refreshed = await auditChannelDriveSyncHealth({
        channelId: channel.id,
        channelName: channel.name,
        promptConsent: false,
        calendarItems
      });
      setAuditReport(refreshed);
      setDriveStatus(getGoogleSessionStatus());
      setAuditFeedback({
        type: healRes.failedCount > 0 ? 'error' : 'success',
        text:
          healRes.failedCount > 0
            ? `Đã sửa tự động ${healRes.healedCount} tệp · Còn ${healRes.failedCount} tệp cần kiểm tra lại.`
            : `Đã sửa tự động thành công ${healRes.healedCount} tệp và đối soát lại 3 tầng hoàn tất!`
      });
    } catch (err) {
      setAuditFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Không thể thực thi sửa tự động lệch đồng bộ Google Drive.'
      });
    } finally {
      setIsAutoHealing(false);
    }
  };

  const handleHealSingleRow = async (row: DriveAssetAuditRow) => {
    setHealingAssetId(row.assetId);
    setAuditFeedback(null);
    try {
      const res = await healSingleDriveAuditRow(row, channel.name);
      const refreshed = await auditChannelDriveSyncHealth({
        channelId: channel.id,
        channelName: channel.name,
        promptConsent: false,
        calendarItems
      });
      setAuditReport(refreshed);
      setDriveStatus(getGoogleSessionStatus());
      setAuditFeedback({
        type: res.healed ? 'success' : 'error',
        text: res.messageVi
      });
    } catch (err) {
      setAuditFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : `Không thể sửa đồng bộ cho "${row.driveFileName}".`
      });
    } finally {
      setHealingAssetId(null);
    }
  };

  const handleConfirmMergeDuplicateGroup = async (group: DriveDuplicateFolderGroup) => {
    const gKey = `${group.parentFolderId}::${group.normalizedKey}`;
    setMergingFolderKey(gKey);
    setAuditFeedback(null);
    try {
      const mergeRes = await mergeAndTrashDuplicateDriveFolderGroup(group);
      const refreshed = await auditChannelDriveSyncHealth({
        channelId: channel.id,
        channelName: channel.name,
        promptConsent: false,
        calendarItems
      });
      setAuditReport(refreshed);
      setAuditFeedback({
        type: 'success',
        text: `Đã gộp ${mergeRes.movedFilesCount} tệp vào "${group.canonicalFolderName}" và chuyển ${mergeRes.trashedFoldersCount} thư mục trùng vào Thùng rác Google Drive.`
      });
    } catch (err) {
      setAuditFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Không thể gộp thư mục trùng trên Google Drive.'
      });
    } finally {
      setMergingFolderKey(null);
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
        force: true,
        contextHint: { channelName: channel.name }
      });
      const restoredCount = recon.restoredCount || 0;
      const liveUnsyncedAssets = getAllChannelMediaAssets(channel.id).filter(
        (asset) => asset.driveSyncStatus !== 'synced'
      );
      if (liveUnsyncedAssets.length > 0) {
        const res = await flushAllPendingDriveUploads(channel.id, {
          skipReconcile: true
        });
        const totalSyncedNow = res.syncedCount + restoredCount;
        if (res.failedCount > 0 || res.missingBlobCount > 0) {
          const detailParts: string[] = [];
          if (totalSyncedNow > 0) detailParts.push(`${totalSyncedNow} tệp đã đồng bộ`);
          if (res.failedCount > 0) detailParts.push(`${res.failedCount} tệp tải lên lỗi`);
          if (res.missingBlobCount > 0) {
            detailParts.push(
              `${res.missingBlobCount} tệp không còn dữ liệu cục bộ (IndexedDB)`
            );
          }
          setSyncNotice({
            type: 'error',
            text: `Đồng bộ kênh "${channel.name}" chưa hoàn tất (${detailParts.join(' · ')}). ${
              res.missingBlobCount > 0
                ? 'Vui lòng bấm "Chẩn đoán & Đối soát" để xem danh sách tệp cần tạo lại hoặc tải lại.'
                : res.lastError || 'Vui lòng bấm "Đồng bộ ngay" để thử lại.'
            }`
          });
        } else if (totalSyncedNow > 0) {
          setSyncNotice({
            type: 'success',
            text: `Đã đồng bộ ${totalSyncedNow} tệp của kênh "${channel.name}" kèm nhãn metadata [${overview.statusPrefix}] lên thư mục ${overview.channelFolderName} / ${overview.activeDateFolderName}!`
          });
        } else {
          setSyncNotice({
            type: 'info',
            text: `Đã kết nối & đối soát Google Drive cho kênh "${channel.name}". Hiện không còn tệp nào cần tải lên.`
          });
        }
      } else if (restoredCount > 0) {
        setSyncNotice({
          type: 'success',
          text: `Đã nhận diện toàn bộ ${restoredCount} tệp của kênh "${channel.name}" đã có sẵn trên Google Drive và cập nhật trạng thái thành Đã đồng bộ!`
        });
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

  const showPrimarySyncCta =
    !driveStatus.connected || overview.pendingCount > 0 || overview.failedCount > 0;

  return (
    <section
      data-testid={`channel-drive-structure-banner-${viewContext}`}
      aria-label={`Cấu trúc thư mục Google Drive của kênh ${channel.name}`}
      className="bg-white border border-slate-200 rounded-xl px-4 py-3 space-y-3"
    >
      {/* Dòng trạng thái gọn 1 dòng trên Desktop, 2 hàng cân đối trên Mobile */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex flex-wrap lg:flex-nowrap items-center gap-x-2 gap-y-1 min-w-0 flex-1">
          <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-slate-100 text-indigo-700 shrink-0">
            <FolderGit2 className="w-4 h-4" />
          </span>

          <span className="text-xs font-semibold text-slate-900 shrink-0 whitespace-nowrap">
            Google Drive
          </span>

          <span aria-hidden="true" className="text-slate-300 shrink-0">
            ·
          </span>

          <span
            data-testid={`channel-drive-connection-pill-${viewContext}`}
            className={`text-xs font-semibold shrink-0 whitespace-nowrap ${
              driveStatus.connected ? 'text-emerald-700' : 'text-slate-500'
            }`}
          >
            {driveStatus.connected ? 'Đã kết nối' : 'Chưa kết nối'}
          </span>

          <span aria-hidden="true" className="hidden sm:inline text-slate-300 shrink-0">
            ·
          </span>

          <span
            data-testid={`channel-drive-compact-summary-${viewContext}`}
            title={`Thư mục kênh: ${overview.rootFolderName} / ${overview.channelFolderName} / ${overview.activeDateFolderName} · Hạn mức Drive ${overview.cloudDriveProQuotaVi}`}
            className="text-xs font-mono text-slate-600 tabular-nums min-w-0 w-full sm:w-auto lg:flex-1 [overflow-wrap:anywhere] lg:truncate"
          >
            {compactSummaryText}
          </span>
        </div>

        {/* Cụm nút hành động chính: Mobile 2 cột cân đối (CTA chính trải full dòng 1), Desktop 1 hàng gọn */}
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2 w-full lg:w-auto shrink-0">
          {showPrimarySyncCta && (
            <button
              type="button"
              disabled={isSyncing}
              data-testid={`sync-channel-drive-btn-${viewContext}`}
              onClick={() => void handleConnectOrSyncDrive()}
              className="col-span-2 sm:col-span-1 justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[42px] sm:min-h-[34px] text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              {isSyncing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>Đang đồng bộ...</span>
                </>
              ) : overview.pendingCount + overview.failedCount > 0 ? (
                <>
                  <CloudUpload className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Đồng bộ ({overview.pendingCount + overview.failedCount})
                  </span>
                </>
              ) : (
                <>
                  <CloudUpload className="w-3.5 h-3.5 shrink-0" />
                  <span>Kết nối Drive</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            disabled={isAuditing}
            data-testid={`open-channel-drive-audit-btn-${viewContext}`}
            aria-expanded={showAuditPanel}
            title="Chẩn đoán & Đối soát 3 tầng (Google Drive, Firestore, IndexedDB)"
            onClick={() => {
              if (showAuditPanel) {
                setShowAuditPanel(false);
              } else {
                void handleRunDriveAudit(false);
              }
            }}
            className={`justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[42px] sm:min-h-[34px] text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
              showAuditPanel
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-800 hover:bg-slate-50 border-slate-200'
            }`}
          >
            {isAuditing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <ShieldCheck
                className={`w-3.5 h-3.5 shrink-0 ${
                  showAuditPanel ? 'text-white' : 'text-indigo-600'
                }`}
              />
            )}
            <span>{showAuditPanel ? 'Ẩn đối soát' : 'Đối soát'}</span>
          </button>

          <button
            type="button"
            data-testid={`toggle-channel-drive-details-${viewContext}`}
            aria-expanded={isExpanded}
            title={
              isExpanded
                ? 'Thu gọn cấu trúc 4 thư mục Google Drive'
                : 'Mở rộng xem cấu trúc 4 thư mục Google Drive'
            }
            onClick={() => setIsExpanded((prev) => !prev)}
            className={`justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[42px] sm:min-h-[34px] text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
              isExpanded
                ? 'bg-slate-100 text-slate-900 border-slate-300'
                : 'bg-white text-slate-700 hover:bg-slate-50 border-slate-200'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
            <span>{isExpanded ? 'Thu gọn' : '4 thư mục'}</span>
            {isExpanded ? (
              <ChevronUp className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            )}
          </button>
        </div>
      </div>

      {syncNotice && (
        <div
          data-testid={`channel-drive-sync-notice-${viewContext}`}
          className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 min-w-0 ${
            syncNotice.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : syncNotice.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-sky-50 border-sky-200 text-sky-900'
          }`}
        >
          <span className="min-w-0 [overflow-wrap:anywhere]">{syncNotice.text}</span>
          <button
            type="button"
            onClick={() => setSyncNotice(null)}
            className="text-[11px] font-semibold underline shrink-0"
          >
            Đóng
          </button>
        </div>
      )}

      {/* Khung mở rộng: Đường dẫn phẳng không lồng pill + Bộ điều khiển trạng thái + 4 Thư mục Loại_Tệp */}
      {isExpanded && (
        <div
          data-testid={`channel-drive-details-panel-${viewContext}`}
          className="pt-3 border-t border-slate-200 space-y-3.5 min-w-0"
        >
          {/* Hàng 1: Đường dẫn thư mục & thông số dung lượng luôn trọn chiều ngang, không bao giờ bị ép cột */}
          <div className="space-y-2.5 min-w-0">
            <div className="space-y-1 min-w-0">
              <div
                data-testid={`channel-drive-breadcrumb-${viewContext}`}
                className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-mono text-slate-600 min-w-0"
              >
                <FolderOpen className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="text-slate-500 whitespace-nowrap">
                  {overview.rootFolderName}
                </span>
                <span aria-hidden="true" className="text-slate-300">
                  /
                </span>
                <span
                  data-testid={`channel-drive-project-folder-${viewContext}`}
                  className="font-semibold text-slate-900 min-w-0 [overflow-wrap:anywhere]"
                  title={`Thư mục Dự án Kênh chuẩn hóa của "${channel.name}" · Đã dùng ${overview.formattedTotalSizeVi} / ${overview.formattedStorageQuotaVi}`}
                >
                  {overview.channelFolderName}
                </span>
                <span aria-hidden="true" className="text-slate-300">
                  /
                </span>
                <span
                  data-testid={`channel-drive-date-folder-${viewContext}`}
                  className="font-semibold text-indigo-700 whitespace-nowrap"
                  title={`Thư mục Ngày chuẩn hóa (${overview.prefixedActiveDateFolderName}) · Dung lượng: ${overview.formattedActiveDateTotalSizeVi}`}
                >
                  {overview.activeDateFolderName}
                </span>
                <span
                  data-testid={`channel-drive-project-folder-size-${viewContext}`}
                  className="sr-only"
                >
                  {overview.formattedTotalSizeVi} / {overview.formattedStorageQuotaVi}
                </span>
                <span
                  data-testid={`channel-drive-date-folder-size-${viewContext}`}
                  className="sr-only"
                >
                  {overview.formattedActiveDateTotalSizeVi}
                </span>
                <span
                  data-testid={`channel-drive-type-folder-badge-${viewContext}`}
                  className="sr-only"
                >
                  {overview.enableMetadataPrefix
                    ? overview.statusPrefix
                    : overview.statusPrefix.replace(/^0[1-3]_/, '')}
                </span>
              </div>

              {/* Dòng metadata phẳng (không đóng hộp pill, tabular-nums) */}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 tabular-nums min-w-0">
                <span
                  data-testid={`channel-drive-status-prefix-pill-${viewContext}`}
                  title={`Nhãn metadata trạng thái nội dung tự động gán cho thư mục con: ${overview.statusLabelVi}`}
                  className={`font-mono font-semibold whitespace-nowrap ${getStatusTextStyle(
                    overview.statusPrefix
                  )}`}
                >
                  {overview.enableMetadataPrefix
                    ? overview.statusShortLabelVi
                    : overview.statusShortLabelVi.replace(/^0[1-3]_/, '')}
                </span>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span
                  data-testid={`channel-drive-storage-quota-pill-${viewContext}`}
                  title={`Tổng dung lượng thư mục kênh "${overview.channelFolderName}": ${overview.formattedTotalSizeVi} / Hạn mức dự án ${overview.formattedStorageQuotaVi} (Còn trống ${overview.formattedRemainingStorageQuotaVi} · Gói Google Drive ${overview.cloudDriveProQuotaVi})`}
                  className={`inline-flex items-center gap-1 font-mono sm:whitespace-nowrap ${channelQuotaStyles.text}`}
                >
                  <HardDrive className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>
                    {overview.formattedTotalSizeVi} / {overview.formattedStorageQuotaVi} (
                    {overview.formattedQuotaUsagePercentVi}) · Còn trống{' '}
                    {overview.formattedRemainingStorageQuotaVi}
                  </span>
                </span>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span
                  data-testid={`channel-drive-assets-pill-${viewContext}`}
                  className={`inline-flex items-center gap-1 font-medium whitespace-nowrap ${
                    overview.totalAssetsCount === 0
                      ? 'text-slate-500'
                      : overview.allSynced
                        ? 'text-emerald-700'
                        : 'text-amber-700'
                  }`}
                >
                  {overview.totalAssetsCount === 0 ? (
                    <span>Chưa có tệp tải lên</span>
                  ) : overview.allSynced ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>
                        Đã đồng bộ {overview.syncedCount}/{overview.totalAssetsCount} tệp (
                        {overview.formattedSyncedSizeVi})
                      </span>
                    </>
                  ) : (
                    <span>
                      Đã lưu {overview.syncedCount}/{overview.totalAssetsCount} · Chờ tải{' '}
                      {overview.pendingCount + overview.failedCount} (
                      {overview.formattedPendingSizeVi})
                    </span>
                  )}
                </span>
              </div>
            </div>

            {/* Thanh công cụ riêng biệt: Trái (Trạng thái + Chọn ngày) | Phải (Sao chép, Mở Drive, Kiểm tra Drive) */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100 min-w-0">
              <div className="flex flex-wrap items-center gap-2 min-w-0 w-full sm:w-auto">
                <div
                  data-testid={`channel-drive-status-selector-${viewContext}`}
                  className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 border border-slate-200 shrink-0"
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
                        className={`px-2.5 py-1 min-h-[34px] sm:min-h-[28px] rounded-md text-xs font-mono font-semibold transition-colors whitespace-nowrap ${
                          isSelected
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:text-slate-900 hover:bg-white/80'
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
                    className="w-full sm:w-auto sm:max-w-[340px] min-h-[38px] sm:min-h-[32px] min-w-0 max-w-full px-2.5 py-1 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 truncate"
                  >
                    {overview.dateFolders.map((d) => (
                      <option key={d.dateFolderName} value={d.dateFolderName}>
                        {d.dateFolderName} [{d.statusPrefix}] · {d.dayLabelVi} ({d.totalCount}{' '}
                        tệp · {d.formattedTotalSizeVi})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full w-full sm:w-auto">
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
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 min-h-[36px] sm:min-h-[32px] text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-lg transition-colors whitespace-nowrap"
                >
                  {copiedKey === 'main_formula' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span className="text-emerald-700 font-semibold">Đã chép</span>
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
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 min-h-[36px] sm:min-h-[32px] text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors whitespace-nowrap"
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
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 min-h-[36px] sm:min-h-[32px] text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-60 border border-slate-200 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 text-indigo-600 ${
                        isVerifyingRemote ? 'animate-spin' : ''
                      }`}
                    />
                    <span>{isVerifyingRemote ? 'Đang kiểm tra...' : 'Kiểm tra Drive'}</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Hàng 2: Lưới 4 Thư mục Loại_Tệp phẳng (single-elevation, phân tách bằng hairline divider, không lồng thẻ trong thẻ) */}
          <div
            data-testid={`channel-drive-folders-storage-strip-${viewContext}`}
            aria-label="Danh sách 4 thư mục con Google Drive và hạn mức lưu trữ"
            className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-4 gap-3 min-w-0"
          >
            {overview.typeFolders.map((tf) => {
              const copyId = `folder_${tf.meta.key}`;
              const hasData = tf.totalSizeBytes > 0;
              const colors = getQuotaHealthColors(tf.quotaHealth, hasData);
              const barWidthPercent = hasData
                ? Math.max(6, Math.min(100, tf.quotaUsagePercent || 6))
                : 0;
              const cleanTypeLabel = tf.meta.labelVi
                .replace(`${tf.meta.key} `, '')
                .replace(/^\(|\)$/g, '');
              return (
                <div
                  key={tf.meta.key}
                  data-testid={`channel-drive-type-card-${viewContext}-${tf.meta.key}`}
                  className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/40 flex flex-col justify-between gap-3 min-w-0"
                >
                  <div
                    data-testid={`channel-drive-folder-storage-chip-${viewContext}-${tf.meta.key}`}
                    className="space-y-3 min-w-0"
                  >
                    {/* Đầu thẻ: Icon loại tệp + Tên thư mục đầy đủ + Đếm số tệp phẳng */}
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-start justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          {renderFolderTypeIcon(tf.meta.key)}
                          <span
                            className="text-xs font-semibold font-mono text-slate-900 min-w-0 [overflow-wrap:anywhere] leading-snug"
                            title={`Tên thư mục trên Google Drive: ${tf.prefixedTypeFolderName}`}
                          >
                            {tf.prefixedTypeFolderName}
                          </span>
                        </div>
                        <span
                          className={`text-[11px] font-mono font-semibold tabular-nums shrink-0 whitespace-nowrap ${
                            tf.totalCount === 0
                              ? 'text-slate-500'
                              : tf.syncedCount === tf.totalCount
                                ? 'text-emerald-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {tf.syncedCount}/{tf.totalCount} tệp
                        </span>
                      </div>

                      <div className="pl-5.5 space-y-0.5">
                        <div className="text-xs font-medium text-slate-800">
                          {cleanTypeLabel}
                        </div>
                        <p className="text-[11px] text-slate-500 leading-relaxed">
                          {tf.meta.descriptionVi}
                        </p>
                      </div>
                    </div>

                    {/* Thanh dung lượng phẳng (không lồng khung trắng bên trong) */}
                    <div
                      data-testid={`channel-drive-type-storage-${viewContext}-${tf.meta.key}`}
                      className="pt-2.5 border-t border-slate-200/80 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                        <span className="text-slate-500 font-medium">Dung lượng</span>
                        <span
                          data-testid={`channel-drive-folder-size-label-${viewContext}-${tf.meta.key}`}
                          className={`font-mono font-semibold ${colors.text}`}
                        >
                          {tf.formattedTotalSizeVi} / {tf.formattedFolderQuotaVi} (
                          {tf.formattedQuotaUsagePercentVi})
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

                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] font-mono text-slate-500 tabular-nums">
                        <span>Drive: {tf.formattedSyncedSizeVi}</span>
                        <span>Chờ tải: {tf.formattedPendingSizeVi}</span>
                        <span>Trống: {tf.formattedRemainingQuotaVi}</span>
                      </div>
                    </div>
                  </div>

                  {/* Chân thẻ: Đường dẫn chuẩn hóa + Tác vụ Chép/Mở + Tên tệp mẫu */}
                  <div className="pt-2.5 border-t border-slate-200/80 space-y-1.5 min-w-0">
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <span
                        className="text-[11px] font-mono text-slate-600 min-w-0 flex-1 truncate"
                        title={tf.statusPrefixedStructurePath}
                      >
                        {tf.statusPrefixedStructurePath}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyPath(
                              copyId,
                              `${overview.rootFolderName} / ${tf.statusPrefixedStructurePath}`
                            )
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 min-h-[28px] rounded-md bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-medium transition-colors whitespace-nowrap"
                          title={`Sao chép: ${overview.rootFolderName} / ${tf.statusPrefixedStructurePath}`}
                        >
                          {copiedKey === copyId ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-600" />
                              <span className="text-emerald-700">Đã chép</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3 text-slate-400" />
                              <span>Chép</span>
                            </>
                          )}
                        </button>
                        {tf.folderWebViewLink && (
                          <a
                            href={tf.folderWebViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-1 min-h-[28px] rounded-md bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-[11px] font-semibold whitespace-nowrap"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>Mở</span>
                          </a>
                        )}
                      </div>
                    </div>

                    <div
                      className="text-[11px] text-slate-400 font-mono truncate"
                      title={`Tên tệp chuẩn hóa mẫu: ${tf.sampleFileName}`}
                    >
                      Mẫu: {tf.sampleFileName}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Bảng Chẩn đoán Đối soát Từng Tệp & Sửa tự động 1 chạm */}
      {showAuditPanel && (
        <DriveSyncAuditPanel
          viewContext={viewContext}
          channelName={channel.name}
          report={auditReport}
          isAuditing={isAuditing}
          isAutoHealing={isAutoHealing}
          healingAssetId={healingAssetId}
          mergingFolderKey={mergingFolderKey}
          feedbackMessage={auditFeedback}
          onRunAudit={(promptConsent) => void handleRunDriveAudit(Boolean(promptConsent))}
          onAutoHealAll={() => void handleAutoHealAllAudit()}
          onHealRow={(row) => void handleHealSingleRow(row)}
          onConfirmMergeDuplicateGroup={handleConfirmMergeDuplicateGroup}
          onClose={() => setShowAuditPanel(false)}
        />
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
    </section>
  );
}
