import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  CloudUpload,
  Gauge,
  Loader2,
  Play,
  RotateCcw
} from 'lucide-react';
import { DriveMediaAsset } from '../types/domain';
import {
  DriveUploadProgressSnapshot,
  buildChannelDriveUploadSummaryProgress,
  getDriveUploadProgressSnapshot,
  resetDriveUploadProgressForTest,
  runSimulatedDriveUploadProgress,
  subscribeChannelMediaAssets,
  subscribeDriveUploadProgress
} from '../services/driveUploadQueue';

export interface DriveUploadProgressBarProps {
  channelId: string;
  channelName: string;
  itemId?: string | null;
  context: 'pipeline' | 'calendar' | 'media_studio';
  assets?: DriveMediaAsset[];
  onTriggerRealSync?: () => void;
  isExternalSyncing?: boolean;
  compact?: boolean;
}

export function DriveUploadProgressBar({
  channelId,
  channelName,
  itemId = null,
  context,
  assets: externalAssets,
  onTriggerRealSync,
  isExternalSyncing = false,
  compact = false
}: DriveUploadProgressBarProps) {
  const [channelAssets, setChannelAssets] = useState<DriveMediaAsset[]>([]);
  const [progressSnapshot, setProgressSnapshot] = useState<DriveUploadProgressSnapshot>(() =>
    getDriveUploadProgressSnapshot()
  );
  const [isSimulating, setIsSimulating] = useState(false);

  useEffect(() => {
    const unsubProgress = subscribeDriveUploadProgress((snap) => {
      setProgressSnapshot(snap);
    });
    const unsubAssets = subscribeChannelMediaAssets(channelId, (list) => {
      setChannelAssets(list);
    });
    return () => {
      unsubProgress();
      unsubAssets();
    };
  }, [channelId]);

  const effectiveAssets = externalAssets ?? channelAssets;

  const summary = useMemo(
    () =>
      buildChannelDriveUploadSummaryProgress({
        channelId,
        itemId,
        assets: effectiveAssets,
        activeSnapshot: progressSnapshot
      }),
    [channelId, itemId, effectiveAssets, progressSnapshot]
  );

  const isUploading = summary.isActive || isExternalSyncing || isSimulating;
  const displayPercent = isExternalSyncing && summary.percent === 0 ? 15 : summary.percent;

  const handleSimulateUpload = async () => {
    if (isUploading) return;
    setIsSimulating(true);
    try {
      await runSimulatedDriveUploadProgress({
        channelId,
        channelName,
        itemId,
        stepDelayMs: 120
      });
    } finally {
      setIsSimulating(false);
    }
  };

  const handleResetProgress = () => {
    resetDriveUploadProgressForTest();
  };

  const barColorClass =
    summary.phase === 'failed'
      ? 'bg-rose-600'
      : summary.phase === 'completed' || displayPercent === 100
        ? 'bg-emerald-600'
        : isUploading
          ? 'bg-indigo-600'
          : summary.pendingFiles > 0
            ? 'bg-amber-500'
            : 'bg-indigo-500';

  return (
    <div
      data-testid={`drive-upload-progress-container-${context}`}
      className={`rounded-lg border transition-colors ${
        summary.phase === 'failed'
          ? 'bg-rose-50/70 border-rose-200'
          : summary.phase === 'completed' || displayPercent === 100
            ? 'bg-emerald-50/60 border-emerald-200'
            : isUploading
              ? 'bg-indigo-50/70 border-indigo-200'
              : 'bg-slate-50/80 border-slate-200'
      } ${compact ? 'px-3 py-2 space-y-1.5' : 'px-3.5 py-2.5 space-y-2'}`}
    >
      {/* Hàng tiêu đề tiến trình + Thời gian hoàn tất dự kiến (ETA) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {isUploading ? (
            <Loader2 className="w-3.5 h-3.5 text-indigo-600 animate-spin shrink-0" />
          ) : summary.phase === 'completed' || displayPercent === 100 ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          ) : summary.phase === 'failed' ? (
            <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
          ) : (
            <CloudUpload className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
          )}

          <span
            data-testid={`drive-upload-progress-headline-${context}`}
            className="text-xs font-bold text-slate-900 truncate"
          >
            {summary.headlineVi}
          </span>

          <span
            data-testid={`drive-upload-progress-percent-${context}`}
            className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border shrink-0 ${
              summary.phase === 'completed' || displayPercent === 100
                ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                : isUploading
                  ? 'bg-indigo-100 text-indigo-900 border-indigo-300'
                  : 'bg-white text-slate-700 border-slate-200'
            }`}
          >
            {displayPercent}%
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px] min-w-0 max-w-full w-full sm:w-auto">
          {/* Hiển thị thời gian hoàn tất dự kiến (ETA) */}
          <span
            data-testid={`drive-upload-progress-eta-${context}`}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold border min-w-0 max-w-full [overflow-wrap:anywhere] ${
              summary.phase === 'completed' || displayPercent === 100
                ? 'bg-emerald-100/80 text-emerald-900 border-emerald-200'
                : isUploading
                  ? 'bg-indigo-100/90 text-indigo-900 border-indigo-200'
                  : 'bg-white text-slate-700 border-slate-200'
            }`}
            title="Thời gian hoàn tất tải tệp lên dự kiến (Estimated Time to Completion)"
          >
            <Clock className="w-3 h-3 shrink-0" />
            <span className="min-w-0 [overflow-wrap:anywhere]">Thời gian hoàn tất: {summary.formattedEtaVi}</span>
          </span>

          {summary.totalBytes > 0 && (
            <span
              data-testid={`drive-upload-progress-speed-${context}`}
              className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-mono text-slate-600"
              title="Tốc độ truyền tải ước tính & dung lượng đã tải"
            >
              <Gauge className="w-3 h-3 text-slate-400 shrink-0" />
              <span>
                {summary.formattedBytesVi} · {summary.formattedSpeedVi}
              </span>
            </span>
          )}

          {/* Nút kiểm tra / chạy mô phỏng tiến trình tải trực quan */}
          <button
            type="button"
            disabled={isUploading}
            data-testid={`drive-upload-simulate-btn-${context}`}
            onClick={() => void handleSimulateUpload()}
            title="Kiểm tra trực quan thanh tiến trình tải tệp & bộ đếm thời gian hoàn tất (ETA)"
            className="inline-flex items-center justify-center sm:justify-start gap-1 px-2.5 py-1 min-h-[44px] sm:min-h-[28px] w-full sm:w-auto rounded-md text-[10px] font-semibold bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 disabled:opacity-50 transition-colors"
          >
            <Play className="w-2.5 h-2.5 shrink-0" />
            <span>{isSimulating ? 'Đang chạy tiến trình...' : 'Kiểm tra tiến trình tải'}</span>
          </button>

          {onTriggerRealSync && (summary.pendingFiles > 0 || summary.failedFiles > 0) && (
            <button
              type="button"
              disabled={isUploading}
              data-testid={`drive-upload-sync-now-btn-${context}`}
              onClick={onTriggerRealSync}
              className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[44px] sm:min-h-[28px] rounded-md text-[10px] font-semibold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50 transition-colors"
            >
              <CloudUpload className="w-2.5 h-2.5 shrink-0" />
              <span>Tải ngay ({summary.pendingFiles + summary.failedFiles})</span>
            </button>
          )}

          {summary.phase === 'completed' && summary.totalFiles > 0 && (
            <button
              type="button"
              data-testid={`drive-upload-reset-btn-${context}`}
              onClick={handleResetProgress}
              title="Đặt lại thanh tiến trình"
              className="inline-flex items-center gap-0.5 px-2 py-1 min-h-[44px] sm:min-h-[28px] rounded text-[10px] font-medium text-slate-500 hover:text-slate-800 hover:bg-white border border-transparent hover:border-slate-200 transition-colors"
            >
              <RotateCcw className="w-2.5 h-2.5 shrink-0" />
              <span>Đặt lại</span>
            </button>
          )}
        </div>
      </div>

      {/* Thanh Progress Bar chuẩn Accessibility */}
      <div
        role="progressbar"
        aria-label={`Thanh tiến trình tải tệp lên Google Drive (${context})`}
        aria-valuenow={displayPercent}
        aria-valuemin={0}
        aria-valuemax={100}
        data-testid={`drive-upload-progressbar-${context}`}
        className="w-full h-2 rounded-full bg-slate-200/90 overflow-hidden"
      >
        <div
          data-testid={`drive-upload-progressbar-fill-${context}`}
          className={`h-full rounded-full transition-all duration-300 ease-out ${barColorClass}`}
          style={{ width: `${Math.max(isUploading ? 6 : 0, displayPercent)}%` }}
        />
      </div>

      {/* Dòng thông tin chi tiết tệp đang tải & số lượng hoàn thành */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 min-w-0">
        <span
          data-testid={`drive-upload-progress-detail-${context}`}
          className="min-w-0 max-w-full [overflow-wrap:anywhere] sm:truncate"
        >
          {summary.detailVi}
        </span>
        <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-slate-600 min-w-0">
          <span data-testid={`drive-upload-progress-counts-${context}`}>
            Hoàn tất: <strong>{summary.completedFiles}</strong>/{summary.totalFiles} tệp
          </span>
          {summary.activeFolderPath && (
            <span className="px-1.5 py-0.2 rounded bg-white border border-slate-200 text-indigo-900 min-w-0 max-w-full [overflow-wrap:anywhere]">
              📂 {summary.activeFolderPath}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
