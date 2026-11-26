import React, { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, Loader2, X } from 'lucide-react';
import { DEFAULT_AGENTS_CONFIG } from '../config/agents.config';
import { AgentId, CalendarItem, Channel } from '../types/domain';
import { formatElapsedCompact } from '../utils/activeAgentRuns';

export interface ActiveRunBannerItem {
  lockKey: string;
  channelId: string;
  agentId: AgentId;
  itemId: string | null;
  startedAt: number;
  recoveredAfterReload?: boolean;
}

interface ActiveAgentRunsBannerProps {
  runs: ActiveRunBannerItem[];
  channels: Channel[];
  items: CalendarItem[];
  activeChannelId: string | null;
  recoveredNotice: string | null;
  onDismissRecoveredNotice: () => void;
  onJumpToRun: (run: ActiveRunBannerItem) => void;
  onCancelRun: (run: ActiveRunBannerItem) => void;
}

export const ActiveAgentRunsBanner: React.FC<ActiveAgentRunsBannerProps> = ({
  runs,
  channels,
  items,
  activeChannelId,
  recoveredNotice,
  onDismissRecoveredNotice,
  onJumpToRun,
  onCancelRun
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (runs.length === 0) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [runs.length]);

  if (runs.length === 0 && !recoveredNotice) {
    return null;
  }

  return (
    <div className="space-y-2" data-testid="active-agent-runs-banner">
      {runs.length > 0 && (
        <section
          role="status"
          aria-live="polite"
          className="bg-blue-50/90 dark:bg-blue-950/35 border border-blue-200 dark:border-blue-500/35 rounded-xl px-3.5 py-2.5 flex flex-col gap-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Loader2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
              <span className="text-xs font-semibold text-blue-950 dark:text-blue-100">
                {runs.length === 1
                  ? 'Đang có 1 bước Agent chạy trên máy chủ'
                  : `Đang có ${runs.length} bước Agent chạy trên máy chủ`}
              </span>
              {runs.some((r) => r.recoveredAfterReload) && (
                <span className="text-[11px] text-blue-700 dark:text-blue-300 font-medium">
                  · Đã tự động kết nối lại sau khi tải trang
                </span>
              )}
            </div>
            <span className="text-[11px] text-blue-700/90 dark:text-blue-300/90">
              Kết quả sẽ tự cập nhật ngay khi hoàn tất
            </span>
          </div>

          <div className="space-y-1.5">
            {runs.map((run) => {
              const agentName = DEFAULT_AGENTS_CONFIG[run.agentId]?.name || run.agentId;
              const channelName =
                run.channelId !== activeChannelId
                  ? channels.find((c) => c.id === run.channelId)?.name || null
                  : null;
              const calendarItem = run.itemId
                ? items.find((i) => i.id === run.itemId) || null
                : null;
              const elapsedLabel = formatElapsedCompact(run.startedAt, nowMs);

              return (
                <div
                  key={run.lockKey}
                  data-testid={`active-run-row-${run.agentId}`}
                  className="flex flex-wrap items-center justify-between gap-2 bg-white/85 dark:bg-[#161B22]/90 border border-blue-200/80 dark:border-blue-500/25 rounded-lg px-3 py-2"
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0 text-xs">
                    <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {agentName}
                    </span>
                    {calendarItem && (
                      <span className="text-slate-600 dark:text-slate-300 truncate max-w-[260px]">
                        · Ngày {calendarItem.day}: {calendarItem.topic}
                      </span>
                    )}
                    {channelName && (
                      <span className="text-slate-500 dark:text-slate-400 truncate">
                        · Kênh: {channelName}
                      </span>
                    )}
                    <span
                      data-testid={`active-run-elapsed-${run.agentId}`}
                      className="font-mono tabular-nums text-[11px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/15 px-1.5 py-0.5 rounded"
                    >
                      {elapsedLabel}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onJumpToRun(run)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/15 hover:bg-blue-100 dark:hover:bg-blue-500/25 border border-blue-200 dark:border-blue-500/30 rounded-md transition-colors"
                    >
                      <span>Xem bước</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Hủy ${agentName}`}
                      data-testid={`active-run-cancel-${run.agentId}`}
                      onClick={() => onCancelRun(run)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 hover:bg-red-100 dark:hover:bg-red-500/25 border border-red-200 dark:border-red-500/30 rounded-md transition-colors"
                    >
                      <X className="w-3 h-3" />
                      <span>Hủy</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {recoveredNotice && (
        <div
          role="status"
          data-testid="recovered-agent-run-notice"
          className="bg-emerald-50/90 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-500/35 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-emerald-900 dark:text-emerald-200"
        >
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="font-medium">{recoveredNotice}</span>
          </div>
          <button
            type="button"
            aria-label="Đóng thông báo khôi phục"
            onClick={onDismissRecoveredNotice}
            className="p-1 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 rounded-md shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
