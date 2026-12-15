import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Loader2,
  Sparkles,
  Wrench
} from 'lucide-react';
import { AgentOutput } from '../types/domain';
import type { EffectiveVideoDurationPolicy } from '../config/durationPresets';
import {
  ProductionAgentStep,
  buildTargetedSurgicalRepairPrompt,
  extractQualityAuditMeta,
  lintProductionJson
} from '../utils/productionJsonQualityLinter';

export interface ProductionQualityBannerProps {
  agentId: ProductionAgentStep;
  output: AgentOutput;
  upstreamImageOutput?: AgentOutput | null;
  targetDurationPolicy?: EffectiveVideoDurationPolicy | null;
  isBusy?: boolean;
  onManualSurgicalRepair?: (output: AgentOutput) => Promise<void> | void;
}

export function ProductionQualityBanner({
  agentId,
  output,
  upstreamImageOutput = null,
  targetDurationPolicy = null,
  isBusy = false,
  onManualSurgicalRepair
}: ProductionQualityBannerProps) {
  const [expanded, setExpanded] = useState(true);
  const [copiedRepairPrompt, setCopiedRepairPrompt] = useState(false);

  const lintResult = useMemo(
    () =>
      lintProductionJson({
        agentId,
        result: output.result,
        upstreamImageResult: agentId === 'video_gen' ? upstreamImageOutput?.result ?? null : null,
        targetDurationPolicy: agentId === 'video_gen' ? targetDurationPolicy : null
      }),
    [agentId, output.result, targetDurationPolicy, upstreamImageOutput?.result]
  );

  const auditMeta = useMemo(() => extractQualityAuditMeta(output.result), [output.result]);

  const hasErrors = lintResult.errorCount > 0;
  const hasWarnings = lintResult.warningCount > 0;
  const isClean = !hasErrors && !hasWarnings;

  const handleCopyRepairPrompt = async () => {
    const promptText = buildTargetedSurgicalRepairPrompt({
      agentId,
      currentResult: output.result,
      issues: lintResult.issues,
      upstreamImageResult: agentId === 'video_gen' ? upstreamImageOutput?.result ?? null : null,
      includeWarnings: !hasErrors
    });
    try {
      await navigator.clipboard.writeText(promptText);
      setCopiedRepairPrompt(true);
      window.setTimeout(() => setCopiedRepairPrompt(false), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const repairNoteSummary = useMemo(() => {
    if (!auditMeta) return null;
    const parts: string[] = [];
    if (auditMeta.autoPatchedNotes.length > 0) {
      parts.push(`tự chuẩn hóa ${auditMeta.autoPatchedNotes.length} mục (0 token)`);
    }
    if (auditMeta.autoRepairedByAi) {
      parts.push('đã tự vá bằng AI (1 lượt)');
    } else if (auditMeta.repairFallbackUsed) {
      parts.push('đã giữ bản gốc an toàn sau lượt tự vá');
    }
    return parts.length > 0 ? parts.join(' · ') : null;
  }, [auditMeta]);

  if (isClean) {
    return (
      <div
        data-testid={`production-quality-banner-${agentId}`}
        data-quality-status="passed"
        className="px-3 py-2 rounded-lg border border-emerald-200 dark:border-emerald-500/35 bg-emerald-50/80 dark:bg-emerald-500/10 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900 dark:text-emerald-200"
      >
        <div className="flex items-center gap-2 min-w-0">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span className="font-semibold">Đạt chuẩn xuất Muse AI</span>
          {repairNoteSummary && (
            <span className="text-[11px] text-emerald-800/90 dark:text-emerald-300/90">
              · {repairNoteSummary}
            </span>
          )}
        </div>
        {auditMeta && auditMeta.autoPatchedNotes.length > 0 && (
          <span
            title={auditMeta.autoPatchedNotes.join('\n')}
            className="text-[11px] text-emerald-700 dark:text-emerald-300 underline decoration-dotted cursor-help"
          >
            Xem chi tiết chuẩn hóa
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid={`production-quality-banner-${agentId}`}
      data-quality-status={hasErrors ? 'error' : 'warning'}
      className={`rounded-lg border text-xs overflow-hidden ${
        hasErrors
          ? 'border-red-200 dark:border-red-500/40 bg-red-50/80 dark:bg-red-500/10 text-red-950 dark:text-red-100'
          : 'border-amber-200 dark:border-amber-500/40 bg-amber-50/80 dark:bg-amber-500/10 text-amber-950 dark:text-amber-100'
      }`}
    >
      <div className="px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {hasErrors ? (
            <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          )}
          <div className="min-w-0">
            <div className="font-semibold flex flex-wrap items-center gap-1.5">
              <span>Kiểm định Muse AI:</span>
              {hasErrors && (
                <span className="px-1.5 py-0.5 text-[11px] font-semibold rounded bg-red-100 dark:bg-red-500/25 text-red-800 dark:text-red-200">
                  {lintResult.errorCount} lỗi cần vá
                </span>
              )}
              {hasWarnings && (
                <span className="px-1.5 py-0.5 text-[11px] font-semibold rounded bg-amber-100 dark:bg-amber-500/25 text-amber-900 dark:text-amber-200">
                  {lintResult.warningCount} lưu ý tối ưu
                </span>
              )}
            </div>
            {repairNoteSummary && (
              <p className="text-[11px] opacity-85 mt-0.5">Trạng thái: {repairNoteSummary}.</p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {onManualSurgicalRepair && (
            <button
              type="button"
              data-testid={`production-quality-ai-repair-btn-${agentId}`}
              disabled={isBusy}
              onClick={() => void onManualSurgicalRepair(output)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 min-h-[30px] text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed rounded transition-colors"
            >
              {isBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Wrench className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>Tự vá bằng AI</span>
            </button>
          )}

          <button
            type="button"
            data-testid={`production-quality-copy-prompt-btn-${agentId}`}
            onClick={() => void handleCopyRepairPrompt()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 min-h-[30px] text-xs font-medium text-slate-800 dark:text-slate-200 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#344054] hover:bg-slate-100 dark:hover:bg-[#252E3D] rounded transition-colors"
          >
            {copiedRepairPrompt ? (
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : (
              <Copy className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{copiedRepairPrompt ? 'Đã copy prompt vá' : 'Copy prompt vá lỗi'}</span>
          </button>

          <button
            type="button"
            aria-expanded={expanded}
            aria-label={expanded ? 'Thu gọn danh sách lỗi kiểm định Muse AI' : 'Mở rộng danh sách lỗi kiểm định Muse AI'}
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center justify-center p-1 min-h-[30px] min-w-[30px] rounded hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
          >
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="px-3 pb-2.5 pt-1 border-t border-black/10 dark:border-white/10 space-y-1.5">
          <ul className="space-y-1.5">
            {lintResult.issues.map((issue, idx) => (
              <li
                key={`${issue.code}-${issue.shotCode || issue.path || idx}-${idx}`}
                className="flex items-start gap-2 leading-relaxed"
              >
                <span
                  className={`mt-0.5 px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded shrink-0 ${
                    issue.severity === 'ERROR'
                      ? 'bg-red-200/80 dark:bg-red-500/30 text-red-900 dark:text-red-100'
                      : 'bg-amber-200/80 dark:bg-amber-500/30 text-amber-950 dark:text-amber-100'
                  }`}
                >
                  {issue.shotCode ? `Shot ${issue.shotCode}` : issue.severity}
                </span>
                <span className="text-[11.5px]">{issue.messageVi}</span>
              </li>
            ))}
          </ul>

          {auditMeta && auditMeta.autoPatchedNotes.length > 0 && (
            <div className="pt-1 text-[11px] opacity-85 flex items-start gap-1.5">
              <Sparkles className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>Đã tự chuẩn hóa (0 token): {auditMeta.autoPatchedNotes.join(' ')}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
