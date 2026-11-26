import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  Loader2,
  Play,
  Search,
  Sparkles,
  XCircle
} from 'lucide-react';
import { fetchWithFirebaseAuth } from '../firebase';
import { readResponseJsonSafe } from '../utils/safeHttpJson';
import type {
  ThreeAgentsSuiteReport,
  VerificationGroupKey
} from '../server/threeAgentsTestSuite';
import type { AgentOutput, Channel } from '../types/domain';

const GROUP_FILTERS: Array<{
  key: 'ALL' | VerificationGroupKey;
  labelVi: string;
}> = [
  { key: 'ALL', labelVi: 'Tất cả (36 kịch bản)' },
  { key: 'A', labelVi: 'Nhóm A · GĐ A: 1–3 & Lịch 30d (6)' },
  { key: 'B', labelVi: 'Nhóm B · GĐ B1: 4–6 Kịch bản/SX (6)' },
  { key: 'C', labelVi: 'Nhóm C · GĐ B2: 6a–6b & Studio (8)' },
  { key: 'D', labelVi: 'Nhóm D · GĐ B3: 7a QA & 7b Đăng (5)' },
  { key: 'E', labelVi: 'Nhóm E · GĐ C–D: 8–9 & Thắng (5)' },
  { key: 'F', labelVi: 'Nhóm F · Hạ tầng & Ngân sách (6)' }
];

export interface ThreeAgentsVerificationRunnerProps {
  activeChannel?: Channel;
  channelOutputs?: AgentOutput[];
}

export const ThreeAgentsVerificationRunner: React.FC<ThreeAgentsVerificationRunnerProps> = ({
  activeChannel,
  channelOutputs = []
}) => {
  const [runMode, setRunMode] = useState<'mock' | 'live_api'>('mock');
  const [sourceMode, setSourceMode] = useState<'sandbox_12_steps' | 'selected_channel'>(
    'sandbox_12_steps'
  );
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [report, setReport] = useState<ThreeAgentsSuiteReport | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedGroup, setSelectedGroup] = useState<'ALL' | VerificationGroupKey>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const handleRunSuite = async () => {
    setIsRunning(true);
    setErrorMsg(null);
    try {
      const payload: Record<string, unknown> = {
        mode: runMode,
        sourceMode
      };
      if (sourceMode === 'selected_channel' && activeChannel) {
        payload.customChannelContext = {
          channel: activeChannel,
          outputs: channelOutputs.filter((o) => o.channelId === activeChannel.id)
        };
      }

      const res = await fetchWithFirebaseAuth('/api/testing/run-three-agents-suite', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      const parsed = await readResponseJsonSafe<ThreeAgentsSuiteReport & { error?: string }>(
        res,
        'Bộ kiểm thử 12 Agent'
      );
      if (!parsed.ok) {
        throw new Error(parsed.error);
      }
      const data = parsed.data;
      if (!res.ok || !Array.isArray(data.scenarios)) {
        throw new Error(data.error || 'Không thể chạy bộ kiểm thử toàn trình 12 Agent.');
      }
      setReport(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi kết nối máy chủ kiểm thử.');
    } finally {
      setIsRunning(false);
    }
  };

  const handleExportReportJson = () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], {
      type: 'application/json;charset=utf-8'
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `channel_studio_12agents_e2e_report_${report.mode}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredScenarios = useMemo(() => {
    if (!report) return [];
    const q = searchQuery.trim().toLowerCase();
    return report.scenarios.filter((item) => {
      if (selectedGroup !== 'ALL' && item.group !== selectedGroup) {
        return false;
      }
      if (!q) return true;
      return (
        item.id.toLowerCase().includes(q) ||
        item.titleVi.toLowerCase().includes(q) ||
        item.inputSummaryVi.toLowerCase().includes(q) ||
        item.actualSummaryVi.toLowerCase().includes(q)
      );
    });
  }, [report, selectedGroup, searchQuery]);

  return (
    <section
      data-testid="three-agents-verification-runner"
      className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-[#2A3240] pb-4">
        <div className="space-y-1 max-w-2xl">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              01. Trung tâm Kiểm thử Toàn trình 12 Bước (Từ 1. Nghiên cứu Ngách đến 9. Chuyển đổi Đa nền tảng)
            </h3>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Thực thi tự động 36 kịch bản nghiệm thu xuyên suốt 6 nhóm giai đoạn: Nghiên cứu & Lịch 30 ngày
            (Bước 1–3), Kịch bản & Sản xuất (Bước 4–6), Studio Hình ảnh/Video/TTS/SRT (Bước 6a–6b),
            Kiểm duyệt QA & Đăng bài (Bước 7a–7b), Thư viện thắng, Chẩn đoán số liệu & Chuyển đổi kênh
            (Bước 8–9), cùng Rào chắn 5 Chế độ Sản xuất & Sổ Ngân sách.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full min-w-0">
          {/* Công tắc chọn nguồn dữ liệu kênh */}
          <div
            role="group"
            aria-label="Nguồn dữ liệu kênh kiểm thử"
            className="grid grid-cols-1 sm:flex items-center gap-1 p-1 bg-slate-100 dark:bg-[#1F2631] rounded-lg w-full sm:w-auto min-w-0"
          >
            <button
              type="button"
              data-testid="source-mode-sandbox-btn"
              onClick={() => setSourceMode('sandbox_12_steps')}
              className={`min-h-[40px] sm:min-h-0 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors truncate ${
                sourceMode === 'sandbox_12_steps'
                  ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Kênh Mẫu Cô lập (12 Bước)
            </button>
            <button
              type="button"
              data-testid="source-mode-selected-btn"
              onClick={() => setSourceMode('selected_channel')}
              className={`min-h-[40px] sm:min-h-0 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors truncate ${
                sourceMode === 'selected_channel'
                  ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Kênh Đang chọn ({activeChannel?.name ? activeChannel.name.slice(0, 18) : 'Hiện tại'})
            </button>
          </div>

          {/* Công tắc chế độ API */}
          <div
            role="group"
            aria-label="Chế độ thực thi kiểm thử"
            className="grid grid-cols-1 sm:flex items-center gap-1 p-1 bg-slate-100 dark:bg-[#1F2631] rounded-lg w-full sm:w-auto min-w-0"
          >
            <button
              type="button"
              data-testid="test-mode-mock-btn"
              onClick={() => setRunMode('mock')}
              className={`min-h-[40px] sm:min-h-0 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors truncate ${
                runMode === 'mock'
                  ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Giả lập An toàn (Mock · $0)
            </button>
            <button
              type="button"
              data-testid="test-mode-live-btn"
              onClick={() => setRunMode('live_api')}
              className={`min-h-[40px] sm:min-h-0 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors truncate ${
                runMode === 'live_api'
                  ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Gọi Gemini API Thật
            </button>
          </div>

          <button
            type="button"
            data-testid="run-three-agents-suite-btn"
            disabled={isRunning}
            onClick={() => void handleRunSuite()}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg shadow-2xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35"
          >
            {isRunning ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>Đang chạy 36 kịch bản...</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 shrink-0" />
                <span>Chạy Kiểm thử Toàn trình (36 Kịch bản)</span>
              </>
            )}
          </button>

          {report && (
            <button
              type="button"
              data-testid="export-three-agents-report-btn"
              onClick={handleExportReportJson}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] rounded-lg transition-colors"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>Tải Báo cáo (.JSON)</span>
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-3 rounded-lg bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/35 text-xs text-red-800 dark:text-red-300 flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {!report && !isRunning && (
        <div className="p-6 rounded-lg bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] text-center space-y-2">
          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
            Sẵn sàng kiểm chứng toàn trình 12 Agent (36 kịch bản từ T-A1 đến T-F6)
          </div>
          <p className="text-xs text-slate-500 dark:text-[#8B98AB] max-w-xl mx-auto">
            Chọn &ldquo;Kênh Mẫu Cô lập (12 Bước)&rdquo; để kiểm tra toàn bộ dây chuyền với dữ liệu chuẩn 12 bước,
            hoặc chọn &ldquo;Kênh Đang chọn&rdquo; để đối chiếu trực tiếp trạng thái sẵn sàng của từng bước trên kênh hiện tại của bạn.
          </p>
        </div>
      )}

      {report && (
        <div className="space-y-4">
          {/* Thanh tóm tắt kết quả với metadata không đóng hộp pill (Zero-Pill Discipline) */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-lg bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] text-xs">
            <div className="flex flex-wrap items-center gap-2 text-slate-700 dark:text-slate-300">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Kết quả tổng hợp: {report.passedCount}/{report.totalCount} kịch bản ĐẠT
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">Lỗi: {report.failedCount}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Tổng thời gian: {report.totalDurationMs} ms
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Chi phí: ${report.totalEstimatedCostUsd.toFixed(4)}
              </span>
              <span aria-hidden="true">·</span>
              <span>Kênh đối chiếu: {report.evaluatedChannelName}</span>
            </div>

            <div className="flex items-center gap-1.5 font-semibold">
              {report.failedCount === 0 ? (
                <span
                  data-testid="suite-all-passed-indicator"
                  className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>ĐẠT 100% NGHIỆM THU TOÀN TRÌNH (36/36)</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-300">
                  <XCircle className="w-4 h-4 shrink-0" />
                  <span>CÓ {report.failedCount} KỊCH BẢN CẦN KIỂM TRA</span>
                </span>
              )}
            </div>
          </div>

          {/* Bản đồ Dây chuyền 12 Bước (12-Step Pipeline Progress Map) */}
          {Array.isArray(report.stepSummaries) && report.stepSummaries.length > 0 && (
            <div
              data-testid="twelve-steps-pipeline-map"
              className="space-y-2 pt-1"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  Bản đồ Dây chuyền 12 Bước ({report.evaluatedChannelName})
                </span>
                <span>
                  Đã duyệt hợp lệ:{' '}
                  <strong className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {report.stepSummaries.filter((s) => s.status === 'passed').length}/12
                  </strong>{' '}
                  bước
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                {report.stepSummaries.map((step) => {
                  const isPassed = step.status === 'passed';
                  const isStale = step.status === 'stale';
                  return (
                    <div
                      key={step.agentId}
                      data-testid={`pipeline-map-step-${step.agentId}`}
                      className={`p-2.5 rounded-lg border text-xs space-y-1 ${
                        isPassed
                          ? 'bg-slate-50/70 dark:bg-[#1C222D]/70 border-slate-200 dark:border-[#2A3240] text-slate-900 dark:text-slate-100'
                          : isStale
                            ? 'bg-amber-50/60 dark:bg-amber-500/15 border-amber-200 dark:border-amber-500/35 text-amber-950 dark:text-amber-200'
                            : 'bg-slate-50/40 dark:bg-[#1C222D]/40 border-slate-200 dark:border-[#2A3240] text-slate-500 dark:text-[#8B98AB]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-semibold truncate">{step.shortLabelVi}</span>
                        {isPassed ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        ) : isStale ? (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        ) : (
                          <Clock className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                        )}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-[#8B98AB] truncate">
                        GĐ {step.phase} · {step.summaryVi}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Bộ lọc Nhóm & Tìm kiếm nhanh */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-[#1F2631] rounded-lg">
              {GROUP_FILTERS.map((gf) => (
                <button
                  key={gf.key}
                  type="button"
                  data-testid={`group-filter-btn-${gf.key}`}
                  onClick={() => setSelectedGroup(gf.key)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    selectedGroup === gf.key
                      ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {gf.labelVi}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                aria-label="Tìm kịch bản kiểm thử theo mã hoặc tên"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm mã T-A1, Planner, QA, Adapter..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          {/* Thẻ kết quả kiểm thử trên Mobile (< 768px) */}
          <div data-testid="three-agents-mobile-cards" className="md:hidden space-y-2.5">
            {filteredScenarios.map((sc) => (
              <div
                key={`card_${sc.id}`}
                className="border border-slate-200 dark:border-[#2A3240] rounded-xl p-3.5 bg-white dark:bg-[#161B22] space-y-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-slate-900 dark:text-slate-100 px-2 py-0.5 bg-slate-100 dark:bg-[#1F2631] rounded">
                      {sc.id}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-[#8B98AB]">
                      {sc.durationMs} ms
                    </span>
                  </div>
                  {sc.passed ? (
                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>ĐẠT</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 font-semibold text-red-700 dark:text-red-300">
                      <XCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>LỖI</span>
                    </span>
                  )}
                </div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">{sc.titleVi}</div>
                <div className="text-[11px] text-slate-500 dark:text-[#8B98AB] [overflow-wrap:anywhere]">
                  <span>{sc.groupLabelVi}</span>
                  <span aria-hidden="true"> · </span>
                  <span>Đầu vào: {sc.inputSummaryVi}</span>
                </div>
                <div className="p-2 rounded-lg bg-slate-50 dark:bg-[#1C222D] border border-slate-200/70 dark:border-[#2A3240]/70 font-mono text-[11px] text-slate-700 dark:text-slate-300 [overflow-wrap:anywhere]">
                  {sc.actualSummaryVi}
                </div>
              </div>
            ))}
          </div>

          {/* Bảng dữ liệu mật độ cao (High-Density Data Grid) trên Tablet & Desktop (>= 768px) */}
          <div className="hidden md:block overflow-x-auto border border-slate-200 dark:border-[#2A3240] rounded-xl">
            <table className="w-full min-w-[720px] text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#1C222D] border-b border-slate-200 dark:border-[#2A3240] text-slate-600 dark:text-slate-400">
                  <th className="py-2.5 px-3 font-semibold w-20 whitespace-nowrap sticky-col-th">Mã</th>
                  <th className="py-2.5 px-3 font-semibold min-w-[220px]">Kịch bản & Điều kiện đầu vào</th>
                  <th className="py-2.5 px-3 font-semibold min-w-[220px]">Kết quả thực tế (Actual)</th>
                  <th className="py-2.5 px-3 font-semibold text-right w-24 whitespace-nowrap">Thời gian</th>
                  <th className="py-2.5 px-3 font-semibold text-right w-24 whitespace-nowrap">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#212836]">
                {filteredScenarios.map((sc) => (
                  <tr
                    key={sc.id}
                    data-testid={`scenario-row-${sc.id}`}
                    className="hover:bg-slate-50/80 dark:hover:bg-[#1F2631]/80 transition-colors"
                  >
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-900 dark:text-slate-100 align-top whitespace-nowrap sticky-col-td">
                      {sc.id}
                    </td>
                    <td className="py-2.5 px-3 align-top space-y-0.5 min-w-[220px]">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{sc.titleVi}</div>
                      <div className="text-[11px] text-slate-500 dark:text-[#8B98AB]">
                        <span>{sc.groupLabelVi}</span>
                        <span aria-hidden="true"> · </span>
                        <span>Đầu vào: {sc.inputSummaryVi}</span>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700 dark:text-slate-300 align-top min-w-[220px]">
                      {sc.actualSummaryVi}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-600 dark:text-slate-400 align-top whitespace-nowrap">
                      {sc.durationMs} ms
                    </td>
                    <td className="py-2.5 px-3 text-right align-top whitespace-nowrap">
                      {sc.passed ? (
                        <span className="inline-flex items-center justify-end gap-1 font-semibold text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>ĐẠT</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center justify-end gap-1 font-semibold text-red-700 dark:text-red-300">
                          <XCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>LỖI</span>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
};
