import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  ShieldAlert
} from 'lucide-react';
import { AgentId } from '../types/domain';
import {
  PipelineConsistencyFinding,
  PipelineConsistencyReport
} from '../utils/pipelineConsistencyAuditor';

const STEP_ACTION_LABEL_VI: Record<AgentId, string> = {
  research: '1. Research',
  strategy: '2. Strategy',
  planner: '3. Planner',
  script: '4. Script',
  packaging: '5. Packaging',
  production: '6. Production',
  image_gen: '6a. Ảnh & Canvas',
  video_gen: '6b. Video & Audio',
  video_edit: '6c. Edit Video',
  qa: '7. QA',
  post_publisher: '7b. Bài đăng',
  analytics: '8. Analytics',
  adapter: '9. Adapter'
};

export interface PipelineConsistencyBannerProps {
  report: PipelineConsistencyReport;
  titleVi?: string;
  onJumpToStep?: (stepId: AgentId) => void;
  onApplyFixNote?: (stepId: AgentId, fixNoteVi: string) => void;
  className?: string;
}

export const PipelineConsistencyBanner: React.FC<PipelineConsistencyBannerProps> = ({
  report,
  titleVi,
  onJumpToStep,
  onApplyFixNote,
  className = ''
}) => {
  const hasFindings = report.findings.length > 0;
  const hasScriptBanner = Boolean(report.scriptSyncBanner);
  const [expanded, setExpanded] = useState<boolean>(
    hasScriptBanner || report.errorCount > 0
  );
  const urgentSig = `${report.scope}:${report.scriptSyncBanner?.latestScriptVersion ?? 0}:${report.errorCount}:${report.warningCount}`;
  const prevUrgentSigRef = useRef<string>(urgentSig);

  useEffect(() => {
    if (prevUrgentSigRef.current !== urgentSig) {
      prevUrgentSigRef.current = urgentSig;
      if (hasScriptBanner || report.errorCount > 0) {
        setExpanded(true);
      } else if (!hasFindings) {
        setExpanded(false);
      }
    }
  }, [urgentSig, hasScriptBanner, report.errorCount, hasFindings]);

  const scopeTitle =
    titleVi ||
    (report.scope === 'channel'
      ? 'Đối soát mạch Chiến lược (1 → 3)'
      : 'Đối soát mạch Sản xuất (4 → 7b)');

  // Sắp xếp ưu tiên: cảnh báo đồng bộ kịch bản & lỗi nghiêm trọng lên đầu
  const sortedFindings: PipelineConsistencyFinding[] = [...report.findings].sort((a, b) => {
    const score = (f: PipelineConsistencyFinding) =>
      (f.isScriptSyncRequired ? 4 : 0) + (f.severity === 'error' ? 2 : 1);
    return score(b) - score(a);
  });

  const primaryStatusTone = hasScriptBanner || report.errorCount > 0
    ? 'error'
    : report.warningCount > 0
      ? 'warning'
      : 'clean';

  const containerBorder =
    primaryStatusTone === 'error'
      ? 'border-rose-200/90 dark:border-rose-500/30 bg-white dark:bg-[#131820]'
      : primaryStatusTone === 'warning'
        ? 'border-amber-200/90 dark:border-amber-500/30 bg-white dark:bg-[#131820]'
        : 'border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#131820]';

  return (
    <section
      data-testid={`consistency-banner-${report.scope}`}
      aria-label={scopeTitle}
      className={`rounded-xl border transition-colors ${containerBorder} ${className}`}
    >
      {/* Dải thông báo nổi bật khi Kịch bản (Bước 4) vừa sửa đổi */}
      {report.scriptSyncBanner && (
        <div
          data-testid="script-sync-alert-strip"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-2.5 border-b border-amber-200/80 dark:border-amber-500/25 bg-amber-50/80 dark:bg-amber-950/25 rounded-t-xl"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <RefreshCw className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-amber-950 dark:text-amber-200 leading-snug">
                {report.scriptSyncBanner.isManualEdit
                  ? `Kịch bản đã sửa đổi (v${report.scriptSyncBanner.latestScriptVersion}) — Yêu cầu đồng bộ lại`
                  : `Kịch bản đã cập nhật lên v${report.scriptSyncBanner.latestScriptVersion} — Cần đồng bộ lại`}
              </div>
              <p className="text-[11px] text-amber-800/90 dark:text-amber-300/85 mt-0.5 leading-relaxed">
                {report.scriptSyncBanner.editedSummaryVi}{' '}
                {report.scriptSyncBanner.outdatedSteps.length > 0 ? (
                  <span>
                    Các bước cần chạy lại:{' '}
                    <strong className="font-semibold">
                      {report.scriptSyncBanner.outdatedSteps
                        .map((s) => STEP_ACTION_LABEL_VI[s])
                        .join(', ')}
                    </strong>
                    .
                  </span>
                ) : report.scriptSyncBanner.outdatedMediaKinds.length > 0 ? (
                  <span>
                    Các bước agent đã khớp Kịch bản mới — chỉ cần tạo lại các tệp media cũ trong Xưởng Media.
                  </span>
                ) : null}
              </p>
            </div>
          </div>

          {report.scriptSyncBanner.outdatedSteps.length > 0 && onApplyFixNote && (
            <button
              type="button"
              data-testid="script-sync-first-step-btn"
              onClick={() =>
                onApplyFixNote(
                  report.scriptSyncBanner!.outdatedSteps[0],
                  report.scriptSyncBanner!.suggestedSyncNoteVi
                )
              }
              className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-600 hover:bg-amber-700 text-white transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>
                Đồng bộ {STEP_ACTION_LABEL_VI[report.scriptSyncBanner.outdatedSteps[0]]}
              </span>
            </button>
          )}
        </div>
      )}

      {/* Header rút gọn của dải đối soát */}
      <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          {primaryStatusTone === 'clean' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          ) : primaryStatusTone === 'error' ? (
            <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          )}

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 min-w-0">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              {scopeTitle}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Khớp{' '}
              <strong className="font-semibold text-slate-700 dark:text-slate-200">
                {report.passedChecks}/{report.totalChecks}
              </strong>{' '}
              tiêu chí
            </span>
            {hasFindings ? (
              <span className="text-xs tabular-nums">
                {report.errorCount > 0 && (
                  <span className="font-medium text-rose-600 dark:text-rose-400 mr-2">
                    {report.errorCount} lỗi lệch
                  </span>
                )}
                {report.warningCount > 0 && (
                  <span className="font-medium text-amber-600 dark:text-amber-400">
                    {report.warningCount} lưu ý
                  </span>
                )}
              </span>
            ) : (
              <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                Đồng bộ sạch
              </span>
            )}
          </div>
        </div>

        {hasFindings && (
          <button
            type="button"
            aria-expanded={expanded}
            data-testid={`consistency-toggle-${report.scope}`}
            onClick={() => setExpanded((prev) => !prev)}
            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1E2530] transition-colors"
          >
            <span>{expanded ? 'Thu gọn' : `Xem ${report.findings.length} mục`}</span>
            {expanded ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        )}
      </div>

      {/* Danh sách chi tiết điểm lệch */}
      {hasFindings && expanded && (
        <div
          data-testid={`consistency-findings-list-${report.scope}`}
          className="border-t border-slate-200/80 dark:border-[#2A3240] divide-y divide-slate-100 dark:divide-[#202733]"
        >
          {sortedFindings.map((finding) => {
            const isErr = finding.severity === 'error';
            return (
              <div
                key={finding.id}
                data-testid={`consistency-finding-${finding.ruleCode}`}
                className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 bg-slate-50/40 dark:bg-[#0F141B]/60"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                    <span
                      className={`inline-flex items-center gap-1 font-semibold ${
                        isErr
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          isErr ? 'bg-rose-500' : 'bg-amber-500'
                        }`}
                      />
                      {finding.isScriptSyncRequired
                        ? 'Cần đồng bộ kịch bản'
                        : isErr
                          ? 'Lệch dữ liệu'
                          : 'Cần lưu ý'}
                    </span>
                    <span className="text-slate-400 dark:text-slate-500">·</span>
                    <span className="font-medium text-slate-600 dark:text-slate-300">
                      {finding.pairLabelVi}
                    </span>
                    <span className="text-slate-400 dark:text-slate-500 font-mono text-[10px]">
                      [{finding.ruleCode}]
                    </span>
                  </div>
                  <div className="text-xs font-medium text-slate-800 dark:text-slate-100 leading-snug">
                    {finding.titleVi}
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                    {finding.detailVi}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0 sm:pt-0.5">
                  {onJumpToStep && (
                    <button
                      type="button"
                      onClick={() => onJumpToStep(finding.targetStep)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161C26] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1E2530] transition-colors"
                    >
                      <span>Đi tới {STEP_ACTION_LABEL_VI[finding.targetStep]}</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                  {onApplyFixNote && finding.suggestedFixNoteVi.trim().length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        onApplyFixNote(finding.targetStep, finding.suggestedFixNoteVi)
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-[11px] font-medium text-white transition-colors"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Chạy lại kèm ghi chú sửa</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
