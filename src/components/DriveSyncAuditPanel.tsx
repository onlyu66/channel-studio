import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudUpload,
  ExternalLink,
  FolderSync,
  HardDriveDownload,
  Link2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Wrench,
  X
} from 'lucide-react';
import {
  ChannelDriveSyncAuditReport,
  DriveAssetAuditRow,
  DriveDuplicateFolderGroup,
  formatUploadBytesVi
} from '../services/driveUploadQueue';

export interface DriveSyncAuditPanelProps {
  viewContext: 'pipeline' | 'calendar' | 'media_studio';
  channelName: string;
  report: ChannelDriveSyncAuditReport | null;
  isAuditing: boolean;
  isAutoHealing: boolean;
  healingAssetId: string | null;
  mergingFolderKey: string | null;
  feedbackMessage: { type: 'success' | 'error' | 'info'; text: string } | null;
  onRunAudit: (promptConsent?: boolean) => void;
  onAutoHealAll: () => void;
  onHealRow: (row: DriveAssetAuditRow) => void;
  onConfirmMergeDuplicateGroup: (group: DriveDuplicateFolderGroup) => Promise<void>;
  onClose: () => void;
}

type AuditFilterTab = 'all' | 'issues' | 'step_6c' | 'healthy';

function formatAuditTimeVi(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

function renderDriveStateLabel(row: DriveAssetAuditRow) {
  switch (row.driveState) {
    case 'alive':
      return (
        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-medium">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>Còn sống trên Drive</span>
        </span>
      );
    case 'discovered_unlinked':
      return (
        <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300 font-medium">
          <Link2 className="w-3.5 h-3.5 shrink-0" />
          <span>Đã có trên Drive (chưa nối)</span>
        </span>
      );
    case 'deleted':
      return (
        <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300 font-medium">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>Đã xóa trên Drive</span>
        </span>
      );
    case 'not_uploaded':
      return (
        <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400 font-medium">
          <CloudUpload className="w-3.5 h-3.5 shrink-0" />
          <span>Chưa tải lên Drive</span>
        </span>
      );
    case 'unverified':
    default:
      return (
        <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-300 font-medium">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>Chưa xác minh (chưa kết nối)</span>
        </span>
      );
  }
}

function renderFirestoreStateText(state: DriveAssetAuditRow['firestoreState']): {
  text: string;
  className: string;
} {
  switch (state) {
    case 'synced_match':
      return { text: 'Firestore: Khớp', className: 'text-emerald-700 dark:text-emerald-300' };
    case 'drift':
      return { text: 'Firestore: Lệch trạng thái', className: 'text-amber-700 dark:text-amber-300 font-semibold' };
    case 'missing':
      return { text: 'Firestore: Thiếu bản ghi', className: 'text-rose-700 dark:text-rose-300 font-semibold' };
    case 'not_checked':
    default:
      return { text: 'Firestore: Chế độ cục bộ', className: 'text-slate-500 dark:text-[#8B98AB]' };
  }
}

function renderLocalBlobStateText(state: DriveAssetAuditRow['localBlobState']): {
  text: string;
  className: string;
} {
  switch (state) {
    case 'available':
      return { text: 'Local: Có Blob', className: 'text-slate-700 dark:text-slate-300' };
    case 'can_regenerate':
      return { text: 'Local: Tự tái tạo được', className: 'text-indigo-700 dark:text-indigo-300' };
    case 'missing':
    default:
      return { text: 'Local: Thiếu Blob', className: 'text-amber-700 dark:text-amber-300 font-medium' };
  }
}

export function DriveSyncAuditPanel({
  viewContext,
  channelName,
  report,
  isAuditing,
  isAutoHealing,
  healingAssetId,
  mergingFolderKey,
  feedbackMessage,
  onRunAudit,
  onAutoHealAll,
  onHealRow,
  onConfirmMergeDuplicateGroup,
  onClose
}: DriveSyncAuditPanelProps) {
  const [activeFilter, setActiveFilter] = useState<AuditFilterTab>('all');
  const [pendingConfirmGroup, setPendingConfirmGroup] =
    useState<DriveDuplicateFolderGroup | null>(null);

  const filteredRows = useMemo(() => {
    const rows = report?.rows || [];
    switch (activeFilter) {
      case 'issues':
        return rows.filter((r) => r.status !== 'healthy');
      case 'step_6c':
        return rows.filter((r) => r.isStep6cAsset);
      case 'healthy':
        return rows.filter((r) => r.status === 'healthy');
      case 'all':
      default:
        return rows;
    }
  }, [report, activeFilter]);

  const summary = report?.summary;
  const issueCount = summary ? summary.totalAssets - summary.healthyCount : 0;

  return (
    <div
      data-testid={`drive-sync-audit-panel-${viewContext}`}
      aria-label={`Bảng chẩn đoán đối soát Google Drive của kênh ${channelName}`}
      className="pt-3 border-t border-slate-200 dark:border-[#2A3240] space-y-3 min-w-0"
    >
      {/* Thanh tiêu đề & hành động chính */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 min-w-0">
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="w-4 h-4 text-indigo-700 dark:text-indigo-300 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              Chẩn đoán &amp; Đối soát 3 Tầng Google Drive
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-[#8B98AB] font-mono tabular-nums">
            <span>Kênh: {channelName}</span>
            <span aria-hidden="true">·</span>
            <span>Quét lúc: {formatAuditTimeVi(report?.auditedAtIso)}</span>
            <span aria-hidden="true">·</span>
            <span>
              Token Drive: {report?.driveTokenValid ? 'Hợp lệ' : 'Cần kết nối lại'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {summary && summary.autoHealableCount > 0 && (
            <button
              type="button"
              disabled={isAutoHealing || isAuditing}
              data-testid={`drive-audit-autoheal-all-btn-${viewContext}`}
              onClick={onAutoHealAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              {isAutoHealing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>Đang sửa tự động...</span>
                </>
              ) : (
                <>
                  <Wrench className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Sửa tự động tất cả ({summary.autoHealableCount} tệp)
                  </span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            disabled={isAuditing || isAutoHealing}
            data-testid={`drive-audit-rescan-btn-${viewContext}`}
            onClick={() => onRunAudit(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] disabled:opacity-60 border border-slate-200 dark:border-[#2A3240] rounded-lg transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0 ${
                isAuditing ? 'animate-spin' : ''
              }`}
            />
            <span>{isAuditing ? 'Đang đối soát...' : 'Quét lại Drive thực tế'}</span>
          </button>

          <button
            type="button"
            aria-label="Đóng bảng chẩn đoán Google Drive"
            onClick={onClose}
            className="inline-flex items-center justify-center w-9 h-9 text-slate-500 dark:text-[#8B98AB] hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#252E3D] rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Thông báo kết quả sửa tự động */}
      {feedbackMessage && (
        <div
          data-testid={`drive-audit-feedback-${viewContext}`}
          className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
            feedbackMessage.type === 'error'
              ? 'bg-rose-50 dark:bg-rose-500/15 border-rose-200 dark:border-rose-500/35 text-rose-900 dark:text-rose-200'
              : feedbackMessage.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/35 text-emerald-900 dark:text-emerald-200'
                : 'bg-slate-50 dark:bg-[#1C222D] border-slate-200 dark:border-[#2A3240] text-slate-800 dark:text-slate-200'
          }`}
        >
          <span className="min-w-0 [overflow-wrap:anywhere]">{feedbackMessage.text}</span>
        </div>
      )}

      {/* Tóm tắt số liệu 3 tầng (tabular-nums, phẳng, không lồng thẻ) */}
      {summary && (
        <div
          data-testid={`drive-audit-summary-strip-${viewContext}`}
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-4 gap-y-2 py-2.5 px-3 rounded-lg bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] text-xs"
        >
          <div>
            <div className="text-slate-500 dark:text-[#8B98AB]">Tổng tệp</div>
            <div className="text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {summary.totalAssets}
            </div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-[#8B98AB]">Khớp 3 tầng</div>
            <div className="text-sm font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
              {summary.healthyCount}
            </div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-[#8B98AB]">Đã có trên Drive</div>
            <div className="text-sm font-semibold font-mono tabular-nums text-amber-700 dark:text-amber-300">
              {summary.existsOnDriveUnlinkedCount}
            </div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-[#8B98AB]">Đã xóa trên Drive</div>
            <div className="text-sm font-semibold font-mono tabular-nums text-rose-700 dark:text-rose-300">
              {summary.deletedOnDriveCount}
            </div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-[#8B98AB]">Sai thư mục / Lệch</div>
            <div className="text-sm font-semibold font-mono tabular-nums text-amber-700 dark:text-amber-300">
              {summary.wrongFolderCount +
                summary.firestoreDriftCount +
                summary.missingLocalBlobCount}
            </div>
          </div>
          <div>
            <div className="text-slate-500 dark:text-[#8B98AB]">Tệp bước 6c</div>
            <div className="text-sm font-semibold font-mono tabular-nums text-indigo-700 dark:text-indigo-300">
              {summary.step6cAssetsCount}
            </div>
          </div>
        </div>
      )}

      {/* Cảnh báo & xử lý trùng lặp thư mục Ngày / 4 thư mục con (yêu cầu xác nhận tường minh) */}
      {report && report.duplicateGroups.length > 0 && (
        <div
          data-testid={`drive-audit-duplicates-${viewContext}`}
          className="p-3 rounded-lg border border-amber-200 dark:border-amber-500/35 bg-amber-50/70 dark:bg-amber-500/15 space-y-2"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-950 dark:text-amber-200">
            <FolderSync className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0" />
            <span>
              Phát hiện {report.duplicateGroups.length} nhóm thư mục trùng lặp trên Google Drive
            </span>
          </div>
          <div className="divide-y divide-amber-200/70">
            {report.duplicateGroups.map((group) => {
              const gKey = `${group.parentFolderId}::${group.normalizedKey}`;
              const isMerging = mergingFolderKey === gKey;
              return (
                <div
                  key={gKey}
                  className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 [overflow-wrap:anywhere]">
                      {group.parentFolderLabel} / {group.canonicalFolderName}
                    </div>
                    <div className="text-slate-600 dark:text-slate-400">
                      Bản trùng:{' '}
                      {group.duplicateFolders
                        .map((d) => `${d.name} (${d.fileCount} mục)`)
                        .join(', ')}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(mergingFolderKey)}
                    onClick={() => setPendingConfirmGroup(group)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold text-amber-950 dark:text-amber-200 bg-white dark:bg-[#161B22] hover:bg-amber-100 dark:hover:bg-amber-500/25 border border-amber-300 dark:border-amber-500/45 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    {isMerging ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5 text-amber-700 dark:text-amber-300" />
                    )}
                    <span>Gộp &amp; dọn thư mục trùng</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Hộp thoại xác nhận tường minh trước khi di chuyển tệp & đưa thư mục trùng vào thùng rác */}
      {pendingConfirmGroup && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Xác nhận gộp và xóa thư mục trùng lặp trên Google Drive"
          data-testid={`drive-audit-confirm-merge-dialog-${viewContext}`}
          className="p-3.5 rounded-xl border border-rose-300 dark:border-rose-500/45 bg-rose-50 dark:bg-rose-500/15 space-y-2.5"
        >
          <div className="text-xs font-semibold text-rose-950 dark:text-rose-200">
            Xác nhận gộp {pendingConfirmGroup.duplicateFolders.length} thư mục trùng vào &ldquo;
            {pendingConfirmGroup.canonicalFolderName}&rdquo; trên Google Drive?
          </div>
          <p className="text-xs text-rose-900 dark:text-rose-200 leading-relaxed">
            Hệ thống sẽ di chuyển toàn bộ tệp bên trong các thư mục trùng (
            {pendingConfirmGroup.duplicateFolders.map((d) => d.name).join(', ')}) về thư mục chuẩn{' '}
            <span className="font-mono font-semibold">
              {pendingConfirmGroup.parentFolderLabel} / {pendingConfirmGroup.canonicalFolderName}
            </span>{' '}
            và chuyển thư mục rỗng dư thừa vào Thùng rác Google Drive.
          </p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setPendingConfirmGroup(null)}
              className="px-3 py-1.5 min-h-[34px] text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] border border-slate-300 dark:border-[#394457] rounded-lg transition-colors"
            >
              Hủy bỏ
            </button>
            <button
              type="button"
              onClick={() => {
                const target = pendingConfirmGroup;
                setPendingConfirmGroup(null);
                void onConfirmMergeDuplicateGroup(target);
              }}
              className="px-3 py-1.5 min-h-[34px] text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg transition-colors"
            >
              Xác nhận gộp &amp; chuyển thùng rác
            </button>
          </div>
        </div>
      )}

      {/* Thanh bộ lọc phân đoạn */}
      {report && report.rows.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Lọc danh sách tệp đối soát"
            className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#1F2631] border border-slate-200 dark:border-[#2A3240]"
          >
            {(
              [
                { key: 'all', label: `Tất cả (${report.rows.length})` },
                { key: 'issues', label: `Cần sửa (${issueCount})` },
                { key: 'step_6c', label: `Bước 6c (${summary?.step6cAssetsCount || 0})` },
                { key: 'healthy', label: `Đã khớp (${summary?.healthyCount || 0})` }
              ] as Array<{ key: AuditFilterTab; label: string }>
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={activeFilter === tab.key}
                data-testid={`drive-audit-filter-${tab.key}-${viewContext}`}
                onClick={() => setActiveFilter(tab.key)}
                className={`px-2.5 py-1 min-h-[30px] rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  activeFilter === tab.key
                    ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Nội dung bảng kiểm toán */}
      {isAuditing && !report ? (
        <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-[#2A3240] rounded-lg bg-slate-50/50 dark:bg-[#1C222D]/50">
          <Loader2 className="w-4 h-4 animate-spin text-indigo-600 dark:text-indigo-400" />
          <span>Đang đối soát từng tệp với Google Drive, Firestore và IndexedDB...</span>
        </div>
      ) : !report || report.rows.length === 0 ? (
        <div
          data-testid={`drive-audit-empty-${viewContext}`}
          className="py-6 px-4 text-center border border-slate-200 dark:border-[#2A3240] rounded-lg bg-slate-50/50 dark:bg-[#1C222D]/50 space-y-2"
        >
          <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Kênh &ldquo;{channelName}&rdquo; chưa có tài sản media nào trong bộ nhớ để đối soát.
          </p>
          <p className="text-xs text-slate-500 dark:text-[#8B98AB]">
            Khi bạn tạo ảnh, video, giọng đọc (6a/6b) hoặc xuất bản dựng hoàn chỉnh / FCPXML (6c), từng tệp sẽ xuất hiện tại đây để đối soát 3 tầng.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto border border-slate-200 dark:border-[#2A3240] rounded-lg bg-white dark:bg-[#161B22]">
          <table
            data-testid={`drive-audit-table-${viewContext}`}
            className="w-full text-left border-collapse text-xs min-w-[760px]"
          >
            <thead>
              <tr className="border-b border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] text-slate-600 dark:text-slate-400 font-semibold">
                <th className="py-2 px-3">Tệp &amp; Ô vị trí</th>
                <th className="py-2 px-3">Thư mục chuẩn (01..04)</th>
                <th className="py-2 px-3">Google Drive thực tế</th>
                <th className="py-2 px-3">Firestore &amp; Local Blob</th>
                <th className="py-2 px-3 text-right">Hành động 1 chạm</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[#212836]">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-5 px-3 text-center text-slate-500 dark:text-[#8B98AB]">
                    Không có tệp nào thuộc nhóm lọc đang chọn.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const fsInfo = renderFirestoreStateText(row.firestoreState);
                  const blobInfo = renderLocalBlobStateText(row.localBlobState);
                  const isRowHealing = healingAssetId === row.assetId || isAutoHealing;
                  const folderMismatch =
                    Boolean(row.actualTypeFolderKey) &&
                    row.actualTypeFolderKey !== row.expectedTypeFolderKey;

                  return (
                    <tr
                      key={row.assetId}
                      data-testid={`drive-audit-row-${row.slotKey}`}
                      className="hover:bg-slate-50/70 dark:hover:bg-[#1F2631]/70 align-top"
                    >
                      <td className="py-2.5 px-3 max-w-[240px]">
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 break-all leading-snug">
                          {row.driveFileName}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-[#8B98AB] font-mono tabular-nums flex flex-wrap items-center gap-x-1.5">
                          <span>{row.slotKey}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatUploadBytesVi(row.sizeBytes)}</span>
                          {row.isStep6cAsset && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-indigo-700 dark:text-indigo-300 font-semibold">Bước 6c</span>
                            </>
                          )}
                        </div>
                      </td>

                      <td className="py-2.5 px-3">
                        <div className="font-mono text-slate-800 dark:text-slate-200 font-medium">
                          {row.expectedTypeFolderKey}
                        </div>
                        {folderMismatch ? (
                          <div className="mt-0.5 text-[11px] text-amber-700 dark:text-amber-300 font-mono">
                            Hiện ở: {row.actualTypeFolderKey}
                          </div>
                        ) : (
                          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-[#8B98AB] truncate max-w-[180px]" title={row.expectedFolderPath}>
                            {row.expectedFolderPath}
                          </div>
                        )}
                      </td>

                      <td className="py-2.5 px-3">
                        <div>{renderDriveStateLabel(row)}</div>
                        <p className="mt-0.5 text-[11px] text-slate-500 dark:text-[#8B98AB] leading-snug max-w-[220px]">
                          {row.summaryVi}
                        </p>
                      </td>

                      <td className="py-2.5 px-3">
                        <div className={`text-[11px] ${fsInfo.className}`}>{fsInfo.text}</div>
                        <div className={`mt-0.5 text-[11px] ${blobInfo.className}`}>
                          {blobInfo.text}
                        </div>
                      </td>

                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {row.status === 'healthy' ? (
                            row.driveWebViewLink ? (
                              <a
                                href={row.driveWebViewLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[30px] text-xs font-medium text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 border border-indigo-200 dark:border-indigo-500/35 rounded-md transition-colors"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span>Mở Drive</span>
                              </a>
                            ) : (
                              <span className="text-emerald-700 dark:text-emerald-300 font-medium">Đã khớp</span>
                            )
                          ) : row.recommendedAction === 'connect_drive' ? (
                            <button
                              type="button"
                              disabled={isRowHealing}
                              onClick={() => onRunAudit(true)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[30px] text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 rounded-md transition-colors"
                            >
                              <CloudUpload className="w-3 h-3" />
                              <span>Kết nối &amp; quét</span>
                            </button>
                          ) : row.canAutoHeal ? (
                            <button
                              type="button"
                              disabled={isRowHealing}
                              data-testid={`drive-audit-heal-row-btn-${row.slotKey}`}
                              onClick={() => onHealRow(row)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[30px] text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-md shadow-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35"
                            >
                              {isRowHealing ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : row.recommendedAction === 'download_blob_from_drive' ? (
                                <HardDriveDownload className="w-3 h-3" />
                              ) : (
                                <Wrench className="w-3 h-3" />
                              )}
                              <span>{row.actionLabelVi}</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-rose-700 dark:text-rose-300 font-medium">
                              {row.actionLabelVi}
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
