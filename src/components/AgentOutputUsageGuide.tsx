import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  CornerDownRight,
  Layers,
  Sparkles
} from 'lucide-react';
import { AgentId } from '../types/domain';
import {
  getAgentOutputUsageGuide,
  getAgentQuickCopyTargets,
  GuideJumpTarget,
  parseGuideTextWithJumpLinks,
  resolveGuideFieldJumpTarget
} from '../config/agentOutputGuides.config';

export interface AgentOutputUsageGuideProps {
  agentId: AgentId;
  hasOutput?: boolean;
  isApproved?: boolean;
  defaultExpanded?: boolean;
  compact?: boolean;
  allowVideoRender?: boolean;
  onEnsureVisualView?: () => void;
}

export const AgentOutputUsageGuide: React.FC<AgentOutputUsageGuideProps> = ({
  agentId,
  hasOutput = false,
  isApproved = false,
  defaultExpanded = false,
  compact = false,
  allowVideoRender = true,
  onEnsureVisualView
}) => {
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded);
  const [jumpNotice, setJumpNotice] = useState<{
    message: string;
    tone: 'ready' | 'missing';
  } | null>(null);
  const guideRef = useRef<HTMLDivElement>(null);
  const clearTimerRef = useRef<number | null>(null);

  const guide = getAgentOutputUsageGuide(agentId);
  const quickTargets = getAgentQuickCopyTargets(agentId);

  useEffect(() => {
    return () => {
      if (clearTimerRef.current !== null) {
        window.clearTimeout(clearTimerRef.current);
      }
    };
  }, []);

  if (!guide) return null;

  const effectiveDownstreamFlowVi =
    !allowVideoRender && agentId === 'image_gen'
      ? '7. QA Agent · 7b. Bài đăng'
      : guide.downstreamFlowVi;

  const scheduleClearNotice = (ms = 2400) => {
    if (clearTimerRef.current !== null) {
      window.clearTimeout(clearTimerRef.current);
    }
    clearTimerRef.current = window.setTimeout(() => {
      setJumpNotice(null);
    }, ms);
  };

  const applyTemporaryHighlight = (targetEl: HTMLElement) => {
    const highlightClasses = [
      'ring-2',
      'ring-blue-500',
      'ring-offset-1',
      'dark:ring-offset-[#161B22]',
      'bg-blue-50/50',
      'dark:bg-blue-500/15',
      'transition-all',
      'duration-300'
    ];
    targetEl.classList.add(...highlightClasses);

    const copyBtn = targetEl.querySelector<HTMLElement>('[data-copy-btn="true"]');
    const btnHighlightClasses = ['ring-2', 'ring-blue-600', 'bg-blue-50', 'dark:bg-blue-500/20', 'text-blue-900', 'dark:text-blue-200'];
    if (copyBtn) {
      copyBtn.classList.add(...btnHighlightClasses);
    }

    window.setTimeout(() => {
      targetEl.classList.remove(...highlightClasses);
      if (copyBtn) {
        copyBtn.classList.remove(...btnHighlightClasses);
      }
    }, 1800);
  };

  const handleJumpToTarget = (target: GuideJumpTarget) => {
    onEnsureVisualView?.();

    const runFindAndScroll = () => {
      const rootEl = guideRef.current;
      const stepScope =
        (rootEl?.closest(
          '[data-testid^="step-card-"], [data-testid^="production-drawer"], [data-testid="convert-adapter-view"], article, section'
        ) as HTMLElement | null) || document;

      let matchedEl: HTMLElement | null = null;
      for (const selectorKey of target.candidateSelectors) {
        const safeKey = selectorKey.replace(/"/g, '');
        matchedEl =
          stepScope.querySelector<HTMLElement>(`[data-output-field="${safeKey}"]`) ||
          document.querySelector<HTMLElement>(`[data-output-field="${safeKey}"]`);
        if (matchedEl) break;
      }

      if (matchedEl) {
        const cardEl =
          (matchedEl.closest('[data-output-card]') as HTMLElement | null) || matchedEl;
        cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        applyTemporaryHighlight(cardEl);
        setJumpNotice({
          message: `Đã chuyển tới: ${target.displayLabelVi}`,
          tone: 'ready'
        });
        scheduleClearNotice(2200);
        return;
      }

      // Khi Agent chưa có kết quả hoặc mục chưa xuất hiện: cuộn nhẹ tới nút Chạy Agent hoặc ô nhập ghi chú
      const fallbackActionEl =
        stepScope.querySelector<HTMLElement>(
          `[data-testid="run-button-${agentId}"], [data-testid="drawer-run-btn-${agentId}"], input[type="text"], button`
        ) || null;
      if (fallbackActionEl) {
        fallbackActionEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      setJumpNotice({
        message: hasOutput
          ? `Không tìm thấy trường "${target.rawLabel}" trong phiên bản hiện tại.`
          : `Hãy chạy Agent bước này trước để tạo và sao chép "${target.displayLabelVi}".`,
        tone: 'missing'
      });
      scheduleClearNotice(2800);
    };

    // Cho phép React render lại khoảng 30ms nếu vừa tự động thoát chế độ Xem JSON
    window.setTimeout(runFindAndScroll, 25);
  };

  const renderRichTextWithJumpLinks = (text: string, keyPrefix: string) => {
    const segments = parseGuideTextWithJumpLinks(text, agentId);
    return segments.map((seg, idx) => {
      if (seg.type === 'link' && seg.target) {
        const target = seg.target;
        return (
          <button
            key={`${keyPrefix}-link-${idx}`}
            type="button"
            data-testid={`guide-inline-link-${agentId}-${target.primaryKey}-${idx}`}
            title={`Chuyển tới nơi chứa ${target.displayLabelVi} để đọc & sao chép`}
            onClick={(e) => {
              e.stopPropagation();
              handleJumpToTarget(target);
            }}
            className="inline-flex items-center gap-0.5 px-1 py-0.2 mx-0.5 rounded font-medium text-blue-700 dark:text-blue-300 hover:text-blue-900 dark:hover:text-blue-200 bg-blue-50/90 dark:bg-blue-500/15 hover:bg-blue-100/90 dark:hover:bg-blue-500/25 underline decoration-blue-400/80 underline-offset-2 transition-colors cursor-pointer align-baseline"
          >
            <span>{seg.text}</span>
            <ArrowDownRight className="w-2.5 h-2.5 shrink-0 opacity-80" />
          </button>
        );
      }
      return <React.Fragment key={`${keyPrefix}-txt-${idx}`}>{seg.text}</React.Fragment>;
    });
  };

  return (
    <div
      ref={guideRef}
      data-testid={`output-usage-guide-${agentId}`}
      className={`rounded-lg border transition-colors ${
        hasOutput && !isApproved
          ? 'bg-blue-50/40 dark:bg-blue-500/15 border-blue-200/80 dark:border-blue-500/35'
          : 'bg-slate-50/80 dark:bg-[#1C222D]/80 border-slate-200/80 dark:border-[#2A3240]/80'
      } ${compact ? 'px-2.5 py-1.5' : 'px-3 py-2'}`}
    >
      {/* Thanh tóm tắt 1 dòng gọn gàng (Thu gọn mặc định thành 1 hàng bấm trên màn nhỏ < md) */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div
          onClick={() => {
            if (typeof window !== 'undefined' && window.innerWidth < 768) {
              setExpanded((prev) => !prev);
            }
          }}
          className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 cursor-pointer md:cursor-default"
        >
          <Compass className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 shrink-0 whitespace-nowrap">
            Cách dùng Output
          </span>
          <span className="hidden md:inline text-xs text-slate-600 dark:text-slate-400 min-w-0 truncate">
            : {renderRichTextWithJumpLinks(guide.quickSummaryVi, 'quick')}
          </span>
          {!expanded && (
            <span className="md:hidden text-[11px] text-slate-500 dark:text-[#8B98AB] truncate">
              · Chạm để xem
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {jumpNotice && (
            <span
              data-testid={`guide-jump-notice-${agentId}`}
              role="status"
              aria-live="polite"
              className={`hidden sm:inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded border transition-opacity ${
                jumpNotice.tone === 'ready'
                  ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-800 dark:text-blue-300 border-blue-200 dark:border-blue-500/35'
                  : 'bg-amber-50 dark:bg-amber-500/15 text-amber-900 dark:text-amber-200 border-amber-200 dark:border-amber-500/35'
              }`}
            >
              <CornerDownRight className="w-3 h-3 shrink-0" />
              <span className="truncate max-w-[220px]">{jumpNotice.message}</span>
            </span>
          )}

          <span
            title={`Khi duyệt bước này, dữ liệu sẽ truyền sang: ${effectiveDownstreamFlowVi}`}
            className="hidden xl:inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-[#8B98AB] bg-white dark:bg-[#161B22] px-2 py-0.5 rounded border border-slate-200/80 dark:border-[#2A3240]/80"
          >
            <ArrowRight className="w-3 h-3 text-slate-400 dark:text-slate-500 shrink-0" />
            <span className="truncate max-w-[200px]">{effectiveDownstreamFlowVi}</span>
          </span>

          <button
            type="button"
            data-testid={`toggle-output-guide-${agentId}`}
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center justify-center gap-1 px-2.5 py-1 min-h-[36px] md:min-h-[28px] text-xs font-medium text-blue-700 dark:text-blue-300 hover:text-blue-900 dark:hover:text-blue-200 bg-white dark:bg-[#161B22] hover:bg-blue-50 dark:hover:bg-blue-500/15 border border-slate-200/90 dark:border-[#2A3240]/90 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <BookOpen className="w-3 h-3 shrink-0" />
            <span className="hidden sm:inline">{expanded ? 'Thu gọn' : 'Hướng dẫn chi tiết'}</span>
            <span className="sm:hidden">{expanded ? 'Đóng' : 'Xem'}</span>
            {expanded ? (
              <ChevronUp className="w-3 h-3 shrink-0" />
            ) : (
              <ChevronDown className="w-3 h-3 shrink-0" />
            )}
          </button>
        </div>
      </div>

      {/* Hiện dòng tóm tắt ngắn + thông báo nhảy nhanh trên màn nhỏ khi mở rộng */}
      {expanded && (
        <div className="md:hidden mt-2 pt-2 border-t border-slate-200/70 dark:border-[#2A3240]/70 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
          {renderRichTextWithJumpLinks(guide.quickSummaryVi, 'quick-mobile')}
        </div>
      )}

      {jumpNotice && (
        <div
          role="status"
          aria-live="polite"
          className={`sm:hidden mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded border ${
            jumpNotice.tone === 'ready'
              ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-800 dark:text-blue-300 border-blue-200 dark:border-blue-500/35'
              : 'bg-amber-50 dark:bg-amber-500/15 text-amber-900 dark:text-amber-200 border-amber-200 dark:border-amber-500/35'
          }`}
        >
          <CornerDownRight className="w-3 h-3 shrink-0" />
          <span className="truncate">{jumpNotice.message}</span>
        </div>
      )}

      {/* Thanh phím tắt Đi nhanh tới mục cần sao chép ngay khi đã có Output (desktop hiện sẵn, mobile mở trong mục Xem) */}
      {hasOutput && !expanded && quickTargets.length > 0 && (
        <div
          data-testid={`guide-quick-jump-bar-${agentId}`}
          className="hidden md:flex mt-1.5 pt-1.5 border-t border-slate-200/60 dark:border-[#2A3240]/60 flex-wrap items-center gap-1.5"
        >
          <span className="text-[11px] font-medium text-slate-500 dark:text-[#8B98AB] inline-flex items-center gap-1 shrink-0">
            <CornerDownRight className="w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
            <span>Đi nhanh tới mục copy:</span>
          </span>
          {quickTargets.slice(0, 6).map((target, idx) => (
            <button
              key={`quick-chip-${target.primaryKey}-${idx}`}
              type="button"
              data-testid={`guide-quick-jump-${agentId}-${target.primaryKey}`}
              title={`Cuộn xuống và làm nổi bật: ${target.displayLabelVi}`}
              onClick={() => handleJumpToTarget(target)}
              className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono text-slate-700 dark:text-slate-300 hover:text-blue-800 dark:hover:text-blue-200 bg-white dark:bg-[#161B22] hover:bg-blue-50 dark:hover:bg-blue-500/15 border border-slate-200/90 dark:border-[#2A3240]/90 hover:border-blue-300 dark:hover:border-blue-400/50 rounded transition-colors cursor-pointer"
            >
              <span>{target.rawLabel}</span>
              <ArrowDownRight className="w-2.5 h-2.5 text-blue-600 dark:text-blue-400 shrink-0" />
            </button>
          ))}
        </div>
      )}

      {/* Khung chi tiết 3 cột khi mở rộng (Progressive Disclosure) */}
      {expanded && (
        <div
          data-testid={`output-usage-guide-panel-${agentId}`}
          className="mt-2.5 pt-2.5 border-t border-slate-200/80 dark:border-[#2A3240]/80 grid grid-cols-1 lg:grid-cols-3 gap-2.5 text-xs"
        >
          {/* Cột 1: Giải thích Lớp LÕI (Core) & Lớp NỀN TẢNG (Platform) kèm Link nhảy thẳng tới từng trường */}
          <div className="p-2.5 bg-white dark:bg-[#161B22] border border-slate-200/80 dark:border-[#2A3240]/80 rounded-lg space-y-2">
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                <Layers className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400 shrink-0" />
                <span>1. Đọc & Sao chép gì trong Output?</span>
              </div>
              <span className="text-[10px] text-blue-700 dark:text-blue-300 font-medium">
                Bấm tên mục để nhảy tới ↓
              </span>
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                {guide.coreLayer.titleVi}
              </div>
              <div className="flex flex-wrap gap-1">
                {guide.coreLayer.keyFields.map((field, idx) => {
                  const target = resolveGuideFieldJumpTarget(field, agentId);
                  return (
                    <button
                      key={`core-${field}-${idx}`}
                      type="button"
                      data-testid={`guide-jump-field-${agentId}-${target.primaryKey}`}
                      title={`Nhảy tới ${target.displayLabelVi} ở phần kết quả bên dưới`}
                      onClick={() => handleJumpToTarget(target)}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono bg-slate-100 dark:bg-[#1F2631] hover:bg-blue-50 dark:hover:bg-blue-500/15 text-slate-800 dark:text-slate-200 hover:text-blue-800 dark:hover:text-blue-200 border border-slate-200/80 dark:border-[#2A3240]/80 hover:border-blue-300 dark:hover:border-blue-400/50 rounded transition-colors cursor-pointer"
                    >
                      <span>{field}</span>
                      <ArrowDownRight className="w-2.5 h-2.5 text-slate-500 dark:text-[#8B98AB] shrink-0" />
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                {renderRichTextWithJumpLinks(guide.coreLayer.usageSummaryVi, 'core-desc')}
              </p>
            </div>

            <div className="pt-1.5 border-t border-slate-100 dark:border-[#212836] space-y-1">
              <div className="text-[11px] font-semibold text-blue-900 dark:text-blue-200">
                {guide.platformLayer.titleVi}
              </div>
              <div className="flex flex-wrap gap-1">
                {guide.platformLayer.keyFields.map((field, idx) => {
                  const target = resolveGuideFieldJumpTarget(field, agentId);
                  return (
                    <button
                      key={`plat-${field}-${idx}`}
                      type="button"
                      data-testid={`guide-jump-field-${agentId}-${target.primaryKey}`}
                      title={`Nhảy tới ${target.displayLabelVi} ở phần kết quả bên dưới`}
                      onClick={() => handleJumpToTarget(target)}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono bg-blue-50 dark:bg-blue-500/15 hover:bg-blue-100/80 dark:hover:bg-blue-500/25 text-blue-900 dark:text-blue-200 border border-blue-200/80 dark:border-blue-500/35 hover:border-blue-300 dark:hover:border-blue-400/50 rounded transition-colors cursor-pointer"
                    >
                      <span>{field}</span>
                      <ArrowDownRight className="w-2.5 h-2.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                {renderRichTextWithJumpLinks(guide.platformLayer.usageSummaryVi, 'plat-desc')}
              </p>
            </div>
          </div>

          {/* Cột 2: 3 Bước thao tác thực tế kèm Link nhảy thẳng tới thành phần được nhắc */}
          <div className="p-2.5 bg-white dark:bg-[#161B22] border border-slate-200/80 dark:border-[#2A3240]/80 rounded-lg space-y-2">
            <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>2. Quy trình 3 bước khai thác</span>
            </div>
            <ol className="space-y-1.5 text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed">
              {guide.actionStepsVi.map((stepText, idx) => (
                <li key={idx} className="flex items-start gap-1.5">
                  <span className="inline-flex items-center justify-center w-4 h-4 rounded bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-500/35 text-[10px] font-bold shrink-0 mt-0.5 tabular-nums">
                    {idx + 1}
                  </span>
                  <span className="flex-1">
                    {renderRichTextWithJumpLinks(stepText, `step-${idx}`)}
                  </span>
                </li>
              ))}
            </ol>
          </div>

          {/* Cột 3: Luồng truyền dữ liệu & Mẹo thực chiến */}
          <div className="p-2.5 bg-white dark:bg-[#161B22] border border-slate-200/80 dark:border-[#2A3240]/80 rounded-lg flex flex-col justify-between gap-2">
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                <ArrowRight className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>3. Tác động khi bấm Duyệt</span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                Khi bước này ở trạng thái <strong className="text-emerald-700 dark:text-emerald-300">Đã duyệt</strong>, hệ thống tự động đóng gói kết quả vào thẻ <code className="text-slate-800 dark:text-slate-200">&lt;approved_context&gt;</code> để gửi cho:
              </p>
              <div className="p-1.5 bg-slate-50 dark:bg-[#1C222D] border border-slate-200/80 dark:border-[#2A3240]/80 rounded text-[11px] font-medium text-slate-800 dark:text-slate-200 min-w-0 [overflow-wrap:anywhere]">
                {effectiveDownstreamFlowVi}
              </div>
            </div>

            <div className="p-2 bg-amber-50/70 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-500/35 rounded space-y-0.5">
              <div className="flex items-center gap-1 text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                <Sparkles className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>Mẹo thực chiến:</span>
              </div>
              <p className="text-[11px] text-amber-900/90 dark:text-amber-200 leading-relaxed">
                {renderRichTextWithJumpLinks(guide.proTipVi, 'protip')}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
