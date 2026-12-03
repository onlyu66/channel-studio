import React, { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Edit3,
  RotateCcw,
  ShieldCheck,
  Sparkles
} from 'lucide-react';
import {
  BatchPromptAuditSummary,
  PROMPT_TARGET_BUDGETS,
  PromptAuditDimensionId,
  PromptAuditReport,
  PromptTargetProfile
} from '../utils/imagePromptQuality';

export type PromptAuditFilter = 'all' | 'issues' | 'pass';

const TARGET_ORDER: PromptTargetProfile[] = [
  'in_app_gemini',
  'in_app_horde',
  'external_standard',
  'external_midjourney'
];

export function getGradeTextClass(grade: 'pass' | 'warn' | 'fail'): string {
  if (grade === 'pass') return 'text-emerald-700 dark:text-emerald-400';
  if (grade === 'warn') return 'text-amber-700 dark:text-amber-400';
  return 'text-rose-700 dark:text-rose-400';
}

export function getGradeDotClass(grade: 'pass' | 'warn' | 'fail'): string {
  if (grade === 'pass') return 'bg-emerald-500';
  if (grade === 'warn') return 'bg-amber-500';
  return 'bg-rose-500';
}

export function getGradeLabelVi(grade: 'pass' | 'warn' | 'fail'): string {
  if (grade === 'pass') return 'Đạt chuẩn';
  if (grade === 'warn') return 'Cần tối ưu';
  return 'Cần sửa';
}

export interface PromptQualityHealthBarProps {
  summary: BatchPromptAuditSummary;
  targetProfile: PromptTargetProfile;
  onTargetProfileChange: (next: PromptTargetProfile) => void;
  filter: PromptAuditFilter;
  onFilterChange: (next: PromptAuditFilter) => void;
  fixedCount: number;
  onAutoFixAll: () => void;
  onUndoAllFixes: () => void;
}

export const PromptQualityHealthBar: React.FC<PromptQualityHealthBarProps> = ({
  summary,
  targetProfile,
  onTargetProfileChange,
  filter,
  onFilterChange,
  fixedCount,
  onAutoFixAll,
  onUndoAllFixes
}) => {
  const avgGrade: 'pass' | 'warn' | 'fail' =
    summary.averageScore >= 85 && summary.failCount === 0
      ? 'pass'
      : summary.averageScore >= 65
        ? 'warn'
        : 'fail';
  const activeBudget = PROMPT_TARGET_BUDGETS[targetProfile];
  const issueFramesCount = summary.warnCount + summary.failCount;

  return (
    <section
      data-testid="prompt-quality-health-bar"
      aria-label="Kiểm định chất lượng Prompt render ảnh"
      className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] px-3 py-2.5 space-y-2"
    >
      {/* Row 1: Score summary + primary Auto-Fix action */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
            <ShieldCheck className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <span>Chất lượng Prompt:</span>
            <span
              data-testid="prompt-quality-avg-score"
              className={`font-mono font-bold tabular-nums ${getGradeTextClass(avgGrade)}`}
            >
              {summary.averageScore}/100
            </span>
          </span>

          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
            |
          </span>

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] tabular-nums">
            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              <span>{summary.passCount} đạt chuẩn</span>
            </span>
            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
              <span>{summary.warnCount} cần tối ưu</span>
            </span>
            <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-400 font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
              <span>{summary.failCount} cần sửa</span>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {fixedCount > 0 && (
            <button
              type="button"
              data-testid="prompt-quality-undo-all-btn"
              onClick={onUndoAllFixes}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-50 dark:hover:bg-[#1F2631] text-[11px] font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0 transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Hoàn tác ({fixedCount})</span>
            </button>
          )}

          <button
            type="button"
            data-testid="prompt-quality-autofix-all-btn"
            disabled={summary.autoFixableFramesCount === 0}
            onClick={onAutoFixAll}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-700 disabled:opacity-45 disabled:cursor-not-allowed text-white text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors"
          >
            <Sparkles className="w-3 h-3" />
            <span>
              {summary.autoFixableFramesCount > 0
                ? `Tự sửa toàn bộ lỗi (${summary.autoFixableFramesCount})`
                : 'Tất cả đã tối ưu'}
            </span>
          </button>
        </div>
      </div>

      {/* Row 2: Target profile switcher + status filter */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-[#212836]">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-slate-500 dark:text-[#8B98AB]">
            Đích kiểm định:
          </span>
          <div
            role="group"
            aria-label="Chọn đích kiểm định prompt"
            className="inline-flex flex-wrap items-center rounded-md border border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] p-0.5"
          >
            {TARGET_ORDER.map((id) => {
              const cfg = PROMPT_TARGET_BUDGETS[id];
              const isActive = targetProfile === id;
              return (
                <button
                  key={id}
                  type="button"
                  data-testid={`prompt-target-${id}`}
                  aria-pressed={isActive}
                  title={cfg.descriptionVi}
                  onClick={() => onTargetProfileChange(id)}
                  className={`px-2 py-0.5 rounded text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    isActive
                      ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {cfg.shortLabelVi}
                </button>
              );
            })}
          </div>
          <span className="text-[11px] text-slate-500 dark:text-[#8B98AB] hidden xl:inline">
            {activeBudget.descriptionVi}
          </span>
        </div>

        <div
          role="group"
          aria-label="Lọc khung hình theo chất lượng prompt"
          className="inline-flex items-center rounded-md border border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] p-0.5 shrink-0"
        >
          {(
            [
              { id: 'all', label: `Tất cả (${summary.totalCount})` },
              { id: 'issues', label: `Có lỗi (${issueFramesCount})` },
              { id: 'pass', label: `Đạt chuẩn (${summary.passCount})` }
            ] as const
          ).map((item) => {
            const active = filter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`prompt-filter-${item.id}`}
                aria-pressed={active}
                onClick={() => onFilterChange(item.id)}
                className={`px-2 py-0.5 rounded text-[11px] font-semibold whitespace-nowrap shrink-0 tabular-nums transition-colors ${
                  active
                    ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
};

export interface PromptQualityCardSectionProps {
  slotKey: string;
  report: PromptAuditReport;
  currentPrompt: string;
  originalPromptBeforeFix?: string | null;
  changesSummaryVi?: string[];
  scoreBeforeFix?: number | null;
  onAutoFix: () => void;
  onUndoFix?: () => void;
  onManualEditPrompt: (nextPrompt: string) => void;
  defaultOpen?: boolean;
}

export const PromptQualityCardSection: React.FC<PromptQualityCardSectionProps> = ({
  slotKey,
  report,
  currentPrompt,
  originalPromptBeforeFix,
  changesSummaryVi = [],
  scoreBeforeFix,
  onAutoFix,
  onUndoFix,
  onManualEditPrompt,
  defaultOpen = false
}) => {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [showDiff, setShowDiff] = useState(false);
  const [isEditing, setIsEditing] = useState(false);

  const hasAppliedFix = Boolean(
    originalPromptBeforeFix && originalPromptBeforeFix.trim() !== currentPrompt.trim()
  );
  const scoreDelta =
    typeof scoreBeforeFix === 'number' ? report.totalScore - scoreBeforeFix : null;

  const lengthLabel =
    report.metrics.targetMaxChars !== null
      ? `${report.metrics.charCount}/${report.metrics.targetMaxChars} ký tự`
      : `${report.metrics.wordCount} từ`;

  return (
    <div
      data-testid={`prompt-quality-section-${slotKey}`}
      className="rounded-md border border-slate-200 dark:border-[#2A3240] bg-slate-50/60 dark:bg-[#1C222D]/60 divide-y divide-slate-200/80 dark:divide-[#2A3240]"
    >
      {/* Compact Score Header Row */}
      <div className="px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] min-w-0">
          <button
            type="button"
            data-testid={`prompt-audit-toggle-${slotKey}`}
            aria-expanded={isOpen}
            onClick={() => setIsOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200 hover:text-indigo-700 dark:hover:text-indigo-300 transition-colors"
          >
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${getGradeDotClass(report.grade)}`} />
            <span
              data-testid={`prompt-score-${slotKey}`}
              className={`font-mono font-bold tabular-nums ${getGradeTextClass(report.grade)}`}
            >
              {report.totalScore}/100
            </span>
            <span className="text-slate-600 dark:text-slate-400 font-medium">
              · {getGradeLabelVi(report.grade)}
            </span>
            {isOpen ? (
              <ChevronUp className="w-3 h-3 text-slate-400" />
            ) : (
              <ChevronDown className="w-3 h-3 text-slate-400" />
            )}
          </button>

          <span className="font-mono text-[10px] text-slate-500 dark:text-[#8B98AB] tabular-nums">
            {lengthLabel}
          </span>

          {report.issues.length > 0 && (
            <span className="text-[10px] text-slate-600 dark:text-slate-400 tabular-nums">
              · {report.issues.length} lỗi
            </span>
          )}

          {hasAppliedFix && scoreDelta !== null && scoreDelta > 0 && (
            <span
              data-testid={`prompt-score-delta-${slotKey}`}
              className="font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums"
            >
              (+{scoreDelta})
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {hasAppliedFix && (
            <>
              <button
                type="button"
                data-testid={`prompt-diff-toggle-${slotKey}`}
                onClick={() => {
                  setIsOpen(true);
                  setShowDiff((v) => !v);
                }}
                className="px-1.5 py-0.5 rounded text-[10px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-[#252E3D] whitespace-nowrap"
              >
                {showDiff ? 'Ẩn Trước/Sau' : 'Trước / Sau'}
              </button>
              {onUndoFix && (
                <button
                  type="button"
                  data-testid={`prompt-undo-btn-${slotKey}`}
                  onClick={onUndoFix}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] text-[10px] font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap"
                >
                  <RotateCcw className="w-2.5 h-2.5" />
                  <span>Hoàn tác</span>
                </button>
              )}
            </>
          )}

          <button
            type="button"
            data-testid={`prompt-edit-toggle-${slotKey}`}
            onClick={() => {
              setIsOpen(true);
              setIsEditing((v) => !v);
            }}
            aria-label={`Chỉnh sửa prompt ${slotKey}`}
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] text-[10px] font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap"
          >
            <Edit3 className="w-2.5 h-2.5" />
            <span>{isEditing ? 'Xong' : 'Sửa tay'}</span>
          </button>

          {report.autoFixableCount > 0 && (
            <button
              type="button"
              data-testid={`prompt-autofix-btn-${slotKey}`}
              onClick={onAutoFix}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-semibold whitespace-nowrap transition-colors"
            >
              <Sparkles className="w-2.5 h-2.5" />
              <span>Tự sửa lỗi</span>
            </button>
          )}
        </div>
      </div>

      {/* Applied Auto-Fix Summary Strip */}
      {hasAppliedFix && changesSummaryVi.length > 0 && (
        <div
          data-testid={`prompt-fix-summary-${slotKey}`}
          className="px-2.5 py-1.5 bg-emerald-50/50 dark:bg-emerald-500/10 text-[11px] text-emerald-900 dark:text-emerald-200 flex items-start gap-1.5"
        >
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          <span className="leading-snug">{changesSummaryVi.join(' · ')}</span>
        </div>
      )}

      {/* Expandable 5-Dimension Rubric + Issues + Diff / Editor */}
      {isOpen && (
        <div
          data-testid={`prompt-audit-drawer-${slotKey}`}
          className="p-2.5 space-y-2.5 bg-white dark:bg-[#161B22]"
        >
          {/* 5 Dimensions Table */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
            {report.dimensions.map((dim) => {
              const pct = dim.maxScore > 0 ? Math.round((dim.score / dim.maxScore) * 100) : 0;
              const shortLabelMap: Record<PromptAuditDimensionId, string> = {
                character_specificity: 'Nhân vật',
                language_zero_text: 'Sạch TV',
                scene_camera_blocking: 'Bối cảnh',
                dedup_coherence: 'Trùng lặp',
                length_density: 'Độ dài'
              };
              return (
                <div key={dim.id} className="space-y-1 min-w-0">
                  <div className="flex items-center justify-between gap-1 text-[10px] min-w-0">
                    <span
                      className="text-slate-600 dark:text-slate-400 truncate min-w-0"
                      title={dim.labelVi}
                    >
                      {shortLabelMap[dim.id]}
                    </span>
                    <span
                      className={`font-mono font-bold tabular-nums shrink-0 ${getGradeTextClass(dim.status)}`}
                    >
                      {dim.score}/{dim.maxScore}
                    </span>
                  </div>
                  <div className="h-[3px] w-full rounded-full bg-slate-200 dark:bg-[#2A3240] overflow-hidden">
                    <div
                      className={`h-full transition-all ${getGradeDotClass(dim.status)}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Detected Issues List */}
          {report.issues.length === 0 ? (
            <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-400 pt-1 border-t border-slate-100 dark:border-[#212836]">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>Không phát hiện lỗi nào cho đích {PROMPT_TARGET_BUDGETS[report.target].shortLabelVi}.</span>
            </div>
          ) : (
            <ul className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-[#212836]">
              {report.issues.map((issue) => (
                <li
                  key={issue.id}
                  className="flex items-start gap-2 text-[11px] leading-snug"
                >
                  {issue.severity === 'critical' ? (
                    <AlertCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {issue.titleVi}:{' '}
                    </span>
                    <span className="text-slate-600 dark:text-slate-400">{issue.detailVi}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {/* Before / After Diff View */}
          {showDiff && hasAppliedFix && originalPromptBeforeFix && (
            <div
              data-testid={`prompt-diff-panel-${slotKey}`}
              className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-2 border-t border-slate-100 dark:border-[#212836]"
            >
              <div className="space-y-1">
                <div className="text-[10px] font-semibold text-slate-500 dark:text-[#8B98AB]">
                  Bản gốc trước khi sửa ({scoreBeforeFix ?? '—'}/100)
                </div>
                <pre className="p-2 rounded border border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] font-mono text-[10px] leading-relaxed text-slate-600 dark:text-slate-400 whitespace-pre-wrap max-h-[150px] overflow-y-auto">
                  {originalPromptBeforeFix}
                </pre>
              </div>
              <div className="space-y-1">
                <div className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                  Bản sau khi tối ưu ({report.totalScore}/100)
                </div>
                <pre className="p-2 rounded border border-emerald-200 dark:border-emerald-500/35 bg-emerald-50/40 dark:bg-emerald-500/10 font-mono text-[10px] leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap max-h-[150px] overflow-y-auto">
                  {currentPrompt}
                </pre>
              </div>
            </div>
          )}

          {/* Live Manual Editor */}
          {isEditing && (
            <div className="space-y-1 pt-2 border-t border-slate-100 dark:border-[#212836]">
              <label
                htmlFor={`prompt-editor-${slotKey}`}
                className="block text-[10px] font-semibold text-slate-700 dark:text-slate-300"
              >
                Chỉnh sửa trực tiếp Prompt (điểm số tự cập nhật theo thời gian thực)
              </label>
              <textarea
                id={`prompt-editor-${slotKey}`}
                data-testid={`prompt-editor-textarea-${slotKey}`}
                value={currentPrompt}
                onChange={(e) => onManualEditPrompt(e.target.value)}
                rows={5}
                className="w-full p-2 rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#0D1117] font-mono text-[11px] leading-relaxed text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export interface CompactCharacterPromptAuditRowProps {
  testIdPrefix: string;
  labelVi: string;
  report: PromptAuditReport;
  hasFix: boolean;
  onAutoFix: () => void;
  onUndoFix: () => void;
}

export const CompactCharacterPromptAuditRow: React.FC<CompactCharacterPromptAuditRowProps> = ({
  testIdPrefix,
  labelVi,
  report,
  hasFix,
  onAutoFix,
  onUndoFix
}) => {
  const [expanded, setExpanded] = useState(false);

  return (
    <div
      data-testid={`${testIdPrefix}-audit`}
      className="rounded border border-slate-200/90 dark:border-[#2A3240] bg-white dark:bg-[#161B22] px-2 py-1 space-y-1.5"
    >
      <div className="flex items-center justify-between gap-1.5 text-[10px]">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1 min-w-0 font-medium text-slate-700 dark:text-slate-300 hover:text-indigo-700 dark:hover:text-indigo-300"
        >
          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${getGradeDotClass(report.grade)}`} />
          <span className="truncate">{labelVi}:</span>
          <span
            data-testid={`${testIdPrefix}-score`}
            className={`font-mono font-bold tabular-nums ${getGradeTextClass(report.grade)}`}
          >
            {report.totalScore}/100
          </span>
          <span className="font-mono text-slate-400 tabular-nums">({report.metrics.wordCount}t)</span>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          {hasFix && (
            <button
              type="button"
              onClick={onUndoFix}
              className="text-[10px] font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              title="Khôi phục prompt gốc"
            >
              Hoàn tác
            </button>
          )}
          {report.autoFixableCount > 0 && (
            <button
              type="button"
              data-testid={`${testIdPrefix}-autofix`}
              onClick={onAutoFix}
              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-semibold whitespace-nowrap"
            >
              <Sparkles className="w-2.5 h-2.5" />
              <span>Tối ưu</span>
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="pt-1 border-t border-slate-100 dark:border-[#212836] space-y-1 text-[10px]">
          {report.issues.length === 0 ? (
            <p className="text-emerald-700 dark:text-emerald-400">
              Prompt {labelVi.toLowerCase()} đạt chuẩn sạch chữ &amp; đủ chi tiết nhận diện.
            </p>
          ) : (
            <ul className="space-y-0.5 text-slate-600 dark:text-slate-400">
              {report.issues.map((issue) => (
                <li key={issue.id} className="flex items-start gap-1">
                  <span
                    className={`w-1.5 h-1.5 rounded-full mt-1 shrink-0 ${
                      issue.severity === 'critical' ? 'bg-rose-500' : 'bg-amber-500'
                    }`}
                  />
                  <span>{issue.titleVi}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};
