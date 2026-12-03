import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Upload
} from 'lucide-react';
import { VisionContinuityAuditResult } from '../types/domain';
import { CleanSceneFrame } from '../utils/cleanFrameStoryboard';
import { ShotContinuityPlan } from '../utils/characterContinuity';

export interface VisionAuditAssetPreview {
  dataUrl: string;
  slotKey: string;
  updatedAt?: string;
}

interface VisionContinuityAuditPanelProps {
  frames: CleanSceneFrame[];
  mapSlotKey: (frame: CleanSceneFrame) => string;
  assetsBySlotKey: Record<string, VisionAuditAssetPreview | undefined>;
  getPlanForFrame: (frame: CleanSceneFrame) => ShotContinuityPlan;
  visionAuditBySlotKey: Record<string, VisionContinuityAuditResult | undefined>;
  auditingSlotKey: string | null;
  auditingBatchProgress: { done: number; total: number } | null;
  onRunFullAudit: () => Promise<void>;
  onRunSingleAudit: (frame: CleanSceneFrame) => Promise<void>;
  onRegenerateWithFix: (frame: CleanSceneFrame, fixPatchEn: string) => Promise<void>;
  onCopyPatchedPrompt: (frame: CleanSceneFrame, fixPatchEn: string) => Promise<void>;
  onUploadExternalFrame: (frame: CleanSceneFrame, file: File) => Promise<void>;
  isAuthenticated: boolean;
  allowInAppRegenerate: boolean;
}

type AuditFilter = 'all' | 'needs_fix' | 'pass';

function getScoreTone(score: number): string {
  if (score >= 82) return 'text-emerald-700 dark:text-emerald-400';
  if (score >= 65) return 'text-amber-700 dark:text-amber-400';
  return 'text-rose-700 dark:text-rose-400';
}

function getStatusDisplay(status: VisionContinuityAuditResult['status']): {
  label: string;
  className: string;
  Icon: React.FC<{ className?: string }>;
} {
  if (status === 'pass') {
    return {
      label: 'Khớp chuẩn',
      className: 'text-emerald-700 dark:text-emerald-400',
      Icon: CheckCircle2
    };
  }
  if (status === 'warn') {
    return {
      label: 'Lệch nhẹ',
      className: 'text-amber-700 dark:text-amber-400',
      Icon: AlertTriangle
    };
  }
  return {
    label: 'Cần sửa lại',
    className: 'text-rose-700 dark:text-rose-400',
    Icon: ShieldAlert
  };
}

export const VisionContinuityAuditPanel: React.FC<VisionContinuityAuditPanelProps> = ({
  frames,
  mapSlotKey,
  assetsBySlotKey,
  getPlanForFrame,
  visionAuditBySlotKey,
  auditingSlotKey,
  auditingBatchProgress,
  onRunFullAudit,
  onRunSingleAudit,
  onRegenerateWithFix,
  onCopyPatchedPrompt,
  onUploadExternalFrame,
  isAuthenticated,
  allowInAppRegenerate
}) => {
  const [filter, setFilter] = useState<AuditFilter>('all');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetFrameRef = useRef<CleanSceneFrame | null>(null);

  const stats = useMemo(() => {
    let withImage = 0;
    let audited = 0;
    let passed = 0;
    let needsFix = 0;
    let sumOverall = 0;

    for (const fr of frames) {
      const key = mapSlotKey(fr);
      if (assetsBySlotKey[key]?.dataUrl) withImage += 1;
      const res = visionAuditBySlotKey[key];
      if (res) {
        audited += 1;
        sumOverall += res.overallScore;
        if (res.status === 'pass') passed += 1;
        else needsFix += 1;
      }
    }

    return {
      totalFrames: frames.length,
      withImage,
      audited,
      passed,
      needsFix,
      avgScore: audited > 0 ? Math.round(sumOverall / audited) : null
    };
  }, [frames, mapSlotKey, assetsBySlotKey, visionAuditBySlotKey]);

  const visibleFrames = useMemo(() => {
    return frames.filter((fr) => {
      const key = mapSlotKey(fr);
      const res = visionAuditBySlotKey[key];
      if (filter === 'all') return true;
      if (filter === 'pass') return res?.status === 'pass';
      return res?.status === 'warn' || res?.status === 'fail';
    });
  }, [frames, mapSlotKey, visionAuditBySlotKey, filter]);

  const handleTriggerUpload = (frame: CleanSceneFrame) => {
    uploadTargetFrameRef.current = frame;
    uploadInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const target = uploadTargetFrameRef.current;
    uploadTargetFrameRef.current = null;
    if (!file || !target) return;
    await onUploadExternalFrame(target, file);
  };

  const handleCopyFix = async (frame: CleanSceneFrame, fixPatchEn: string) => {
    const key = mapSlotKey(frame);
    await onCopyPatchedPrompt(frame, fixPatchEn);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
  };

  const isBatchRunning = auditingBatchProgress !== null;

  return (
    <div
      data-testid="vision-audit-panel"
      className="rounded-xl border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#151921] overflow-hidden"
    >
      <input
        ref={uploadInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={handleFileChange}
        className="hidden"
      />

      <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-[#2B3342] flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <Eye className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
              Kiểm tra lệch cảnh tự động bằng AI Vision (Gemini Vision QA)
            </h4>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Đối soát từng ảnh đã tạo (hoặc ảnh bạn tải từ Google Flow / Whisk / Midjourney lên) với Ảnh Nhân vật, Bối cảnh Trống và Khóa Phong cách để phát hiện lệch mặt, đổi trang phục, sai đồ vật hoặc lệch tông màu.
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs pt-0.5">
            <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
              {stats.withImage}/{stats.totalFrames} cảnh đã có ảnh
            </span>
            <span className="text-slate-300 dark:text-slate-600">·</span>
            <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
              Đã chấm: {stats.audited}
            </span>
            {stats.avgScore !== null && (
              <>
                <span className="text-slate-300 dark:text-slate-600">·</span>
                <span className={`font-mono tabular-nums font-semibold ${getScoreTone(stats.avgScore)}`}>
                  Điểm trung bình: {stats.avgScore}/100
                </span>
              </>
            )}
            {stats.needsFix > 0 && (
              <>
                <span className="text-slate-300 dark:text-slate-600">·</span>
                <span className="font-mono tabular-nums font-medium text-rose-700 dark:text-rose-400">
                  {stats.needsFix} cảnh cần vá lỗi
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-[#2B3342] bg-slate-50 dark:bg-[#0D1017] p-0.5 text-xs">
            {(
              [
                { id: 'all', label: `Tất cả (${frames.length})` },
                { id: 'needs_fix', label: `Cần sửa (${stats.needsFix})` },
                { id: 'pass', label: `Đạt chuẩn (${stats.passed})` }
              ] as Array<{ id: AuditFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                  filter === tab.id
                    ? 'bg-white dark:bg-[#1C2230] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            data-testid="vision-audit-run-all-btn"
            onClick={onRunFullAudit}
            disabled={isBatchRunning || stats.withImage === 0 || !isAuthenticated}
            title={
              !isAuthenticated
                ? 'Cần đăng nhập để gọi Gemini Vision QA trên máy chủ'
                : stats.withImage === 0
                  ? 'Hãy tạo ảnh hoặc tải ảnh từ Google Flow lên ít nhất 1 cảnh trước'
                  : 'Quét đồng nhất bằng AI Vision cho toàn bộ cảnh đã có ảnh'
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap"
          >
            {isBatchRunning ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Đang kiểm duyệt {auditingBatchProgress.done}/{auditingBatchProgress.total}...
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                Quét đồng nhất AI Vision ({stats.withImage})
              </>
            )}
          </button>
        </div>
      </div>

      {!isAuthenticated && (
        <div className="px-5 py-3 bg-amber-50 dark:bg-amber-500/10 border-b border-amber-200 dark:border-amber-500/20 text-xs text-amber-800 dark:text-amber-300">
          Chức năng AI Vision QA gọi Gemini Vision trên máy chủ — hãy đăng nhập tài khoản để chạy đối soát tự động. Bạn vẫn có thể tải ảnh tạo từ Google Flow / Whisk lên từng cảnh để lưu và so sánh trực quan ngay bên dưới.
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 dark:border-[#2B3342] bg-slate-50 dark:bg-[#0D1017] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <th className="py-2.5 px-4">Khung hình</th>
              <th className="py-2.5 px-3">Điểm 4 chiều</th>
              <th className="py-2.5 px-3">Chẩn đoán lệch cảnh & Gợi ý vá lỗi</th>
              <th className="py-2.5 px-4 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-[#2B3342] text-xs">
            {visibleFrames.length === 0 ? (
              <tr>
                <td colSpan={4} className="py-8 text-center text-slate-500 dark:text-slate-400">
                  Không có khung hình nào trong bộ lọc này.
                </td>
              </tr>
            ) : (
              visibleFrames.map((frame) => {
                const slotKey = mapSlotKey(frame);
                const asset = assetsBySlotKey[slotKey];
                const audit = visionAuditBySlotKey[slotKey];
                const plan = getPlanForFrame(frame);
                const isAuditingThis = auditingSlotKey === slotKey;
                const statusInfo = audit ? getStatusDisplay(audit.status) : null;

                return (
                  <tr
                    key={frame.id}
                    data-testid={`vision-audit-row-${slotKey}`}
                    className="align-top hover:bg-slate-50/70 dark:hover:bg-[#1A202C]/60 transition-colors"
                  >
                    <td className="py-3.5 px-4 w-56">
                      <div className="flex items-start gap-3">
                        <div className="w-20 aspect-video rounded-md border border-slate-200 dark:border-[#2B3342] bg-slate-100 dark:bg-[#0D1017] overflow-hidden shrink-0 flex items-center justify-center">
                          {asset?.dataUrl ? (
                            <img
                              src={asset.dataUrl}
                              alt={frame.label}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span className="text-[10px] text-slate-400">Trống</span>
                          )}
                        </div>
                        <div className="min-w-0 space-y-0.5">
                          <div className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                            {plan.shotCode}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[120px]">
                            {frame.label}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {plan.matchedLocation?.id || 'LOC_01'}
                            {plan.matchedCharacterCodes.length > 0
                              ? ` · ${plan.matchedCharacterCodes.join(', ')}`
                              : ''}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="py-3.5 px-3 w-52">
                      {audit && statusInfo ? (
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-2">
                            <span
                              className={`font-mono tabular-nums text-base font-bold ${getScoreTone(
                                audit.overallScore
                              )}`}
                            >
                              {audit.overallScore}
                            </span>
                            <span className="text-[11px] text-slate-400">/100</span>
                            <span className={`inline-flex items-center gap-1 text-[11px] font-medium ${statusInfo.className}`}>
                              <statusInfo.Icon className="w-3.5 h-3.5" />
                              {statusInfo.label}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
                            <span>
                              NV:{' '}
                              <strong className={getScoreTone(audit.scores.character)}>
                                {audit.scores.character}
                              </strong>
                            </span>
                            <span>
                              Đồ:{' '}
                              <strong className={getScoreTone(audit.scores.outfit)}>
                                {audit.scores.outfit}
                              </strong>
                            </span>
                            <span>
                              Bối cảnh:{' '}
                              <strong className={getScoreTone(audit.scores.location)}>
                                {audit.scores.location}
                              </strong>
                            </span>
                            <span>
                              Màu:{' '}
                              <strong className={getScoreTone(audit.scores.styleColor)}>
                                {audit.scores.styleColor}
                              </strong>
                            </span>
                          </div>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400 dark:text-slate-500">
                          {asset?.dataUrl ? 'Chưa chấm điểm' : 'Chưa có ảnh khung hình'}
                        </span>
                      )}
                    </td>

                    <td className="py-3.5 px-3 min-w-[260px]">
                      {audit ? (
                        <div className="space-y-1.5">
                          {audit.driftIssuesVi.length > 0 ? (
                            <ul className="space-y-1 text-slate-700 dark:text-slate-200 list-disc pl-4">
                              {audit.driftIssuesVi.map((issue, idx) => (
                                <li key={idx} className="leading-snug">
                                  {issue}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="text-emerald-700 dark:text-emerald-400 font-medium">
                              Không phát hiện lệch nhân vật, bối cảnh hay tông màu.
                            </p>
                          )}
                          {audit.fixPromptPatchEn && (
                            <div className="mt-1.5 rounded-md border border-slate-200 dark:border-[#2B3342] bg-slate-50 dark:bg-[#0D1017] px-2.5 py-1.5 text-[11px] font-mono text-slate-700 dark:text-slate-300">
                              <span className="text-indigo-600 dark:text-indigo-400 font-semibold">
                                Vá lỗi (EN):{' '}
                              </span>
                              {audit.fixPromptPatchEn}
                            </div>
                          )}
                        </div>
                      ) : (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                          {asset?.dataUrl
                            ? 'Bấm Kiểm tra để AI Vision đối chiếu ảnh này với Nhân vật, Bối cảnh Trống và Khóa Phong cách.'
                            : 'Tạo ảnh trong tab Bảng phân cảnh hoặc bấm Tải ảnh ngoài (từ Google Flow / Midjourney) để kiểm tra lệch cảnh.'}
                        </p>
                      )}
                    </td>

                    <td className="py-3.5 px-4 text-right w-52">
                      <div className="flex flex-col items-end gap-1.5">
                        {asset?.dataUrl ? (
                          <button
                            type="button"
                            data-testid={`vision-audit-check-${slotKey}`}
                            onClick={() => onRunSingleAudit(frame)}
                            disabled={isAuditingThis || isBatchRunning || !isAuthenticated}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#1C2230] hover:bg-slate-50 dark:hover:bg-[#232A3B] disabled:opacity-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap"
                          >
                            {isAuditingThis ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Eye className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />
                            )}
                            {audit ? 'Kiểm tra lại' : 'Kiểm tra AI Vision'}
                          </button>
                        ) : null}

                        <button
                          type="button"
                          data-testid={`vision-audit-upload-${slotKey}`}
                          onClick={() => handleTriggerUpload(frame)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-[#2B3342] bg-white dark:bg-[#1C2230] hover:bg-slate-50 dark:hover:bg-[#232A3B] px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap"
                        >
                          <Upload className="w-3 h-3" />
                          {asset?.dataUrl ? 'Thay bằng ảnh ngoài' : 'Tải ảnh ngoài (Flow/AI)'}
                        </button>

                        {audit?.fixPromptPatchEn && (
                          <>
                            {allowInAppRegenerate && (
                              <button
                                type="button"
                                data-testid={`vision-audit-fix-regen-${slotKey}`}
                                onClick={() => onRegenerateWithFix(frame, audit.fixPromptPatchEn)}
                                className="inline-flex items-center gap-1 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white px-2.5 py-1 text-[11px] font-medium whitespace-nowrap"
                              >
                                <RefreshCw className="w-3 h-3" />
                                Tạo lại (Đã vá lỗi)
                              </button>
                            )}
                            <button
                              type="button"
                              data-testid={`vision-audit-copy-fix-${slotKey}`}
                              onClick={() => handleCopyFix(frame, audit.fixPromptPatchEn)}
                              className="inline-flex items-center gap-1 rounded-md border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/10 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 px-2.5 py-1 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 whitespace-nowrap"
                            >
                              {copiedKey === slotKey ? (
                                <Check className="w-3 h-3 text-emerald-500" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              Chép Prompt đã vá lỗi
                            </button>
                          </>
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
    </div>
  );
};
