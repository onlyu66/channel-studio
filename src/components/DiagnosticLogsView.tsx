import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Database,
  RefreshCw,
  ShieldAlert
} from 'lucide-react';
import {
  DIAGNOSTIC_LOGS_COLLECTION,
  FirestoreDiagnosticLogEntry,
  getFirestoreDiagnosticLogs,
  loadPersistedDiagnosticLogs,
  subscribeFirestoreDiagnosticLogs
} from '../firebase';
import {
  evaluateSuspiciousLogEntry,
  formatDateTimeVN,
  formatDiagnosticEntryForClipboard
} from '../utils/contextBuilder';

export { evaluateSuspiciousLogEntry, formatDiagnosticEntryForClipboard };

function mergeAndPrioritizeDiagnosticEntries(
  ...lists: Array<FirestoreDiagnosticLogEntry[] | undefined | null>
): FirestoreDiagnosticLogEntry[] {
  const byId = new Map<string, FirestoreDiagnosticLogEntry>();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || !item.id) continue;
      const prev = byId.get(item.id);
      byId.set(item.id, prev ? { ...prev, ...item } : item);
    }
  }
  const all = Array.from(byId.values()).sort((a, b) =>
    String(b.timestamp || '').localeCompare(String(a.timestamp || ''))
  );
  if (all.length <= 20) return all;

  const top20 = all.slice(0, 20);
  const topIds = new Set(top20.map((x) => x.id));
  const importantTail = all
    .slice(20)
    .filter(
      (item) =>
        !topIds.has(item.id) &&
        (item.status === 'error' || evaluateSuspiciousLogEntry(item).isSuspicious)
    )
    .slice(0, 5);

  if (importantTail.length === 0) return top20;
  return [...top20.slice(0, 20 - importantTail.length), ...importantTail];
}

export function DiagnosticLogsView({
  liveLogs
}: {
  liveLogs?: FirestoreDiagnosticLogEntry[];
}) {
  const [entries, setEntries] = useState<FirestoreDiagnosticLogEntry[]>(() =>
    mergeAndPrioritizeDiagnosticEntries(liveLogs, getFirestoreDiagnosticLogs())
  );
  const [loading, setLoading] = useState(false);
  const [copiedEntryId, setCopiedEntryId] = useState<string | null>(null);
  const [lastCopiedPreview, setLastCopiedPreview] = useState<string | null>(null);
  const [viewFilter, setViewFilter] = useState<'all' | 'suspicious' | 'error'>('all');

  const handleFetchLast20 = async () => {
    setLoading(true);
    try {
      const fetched = await loadPersistedDiagnosticLogs(20);
      setEntries((prev) =>
        mergeAndPrioritizeDiagnosticEntries(fetched, liveLogs, getFirestoreDiagnosticLogs(), prev)
      );
    } finally {
      setLoading(false);
    }
  };

  const handleCopyEntry = async (
    entry: FirestoreDiagnosticLogEntry,
    reasons: string[]
  ) => {
    const text = formatDiagnosticEntryForClipboard(entry, reasons);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error('Clipboard API unavailable');
      }
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', 'true');
      textarea.className = 'sr-only';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopiedEntryId(entry.id);
    setLastCopiedPreview(text);
    setTimeout(() => {
      setCopiedEntryId((prev) => (prev === entry.id ? null : prev));
    }, 2500);
  };

  useEffect(() => {
    void handleFetchLast20();
    const unsub = subscribeFirestoreDiagnosticLogs((updatedLogs) => {
      if (Array.isArray(updatedLogs)) {
        if (updatedLogs.length === 0) {
          setEntries([]);
        } else {
          setEntries((prev) =>
            mergeAndPrioritizeDiagnosticEntries(updatedLogs, liveLogs, prev)
          );
        }
      }
    });
    return () => {
      unsub();
    };
  }, []);

  useEffect(() => {
    if (Array.isArray(liveLogs)) {
      if (liveLogs.length === 0 && getFirestoreDiagnosticLogs().length === 0) {
        setEntries([]);
      } else if (liveLogs.length > 0) {
        setEntries((prev) =>
          mergeAndPrioritizeDiagnosticEntries(liveLogs, getFirestoreDiagnosticLogs(), prev)
        );
      }
    }
  }, [liveLogs]);

  const evaluatedEntries = entries.slice(0, 20).map((entry) => ({
    entry,
    evaluation: evaluateSuspiciousLogEntry(entry)
  }));

  const suspiciousCount = evaluatedEntries.filter((x) => x.evaluation.isSuspicious).length;
  const errorCount = evaluatedEntries.filter((x) => x.entry.status === 'error').length;

  const displayedEntries = evaluatedEntries.filter(({ entry, evaluation }) => {
    if (viewFilter === 'suspicious') return evaluation.isSuspicious;
    if (viewFilter === 'error') return entry.status === 'error';
    return true;
  });

  return (
    <section
      data-testid="diagnostic-logs-view"
      className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-3.5 sm:p-5 space-y-4 min-w-0"
    >
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-start sm:items-center gap-2">
            <Database className="w-4 h-4 text-blue-700 dark:text-blue-300 shrink-0 mt-0.5 sm:mt-0" />
            <span className="leading-snug">
              Nhật ký Chẩn đoán <code>{DIAGNOSTIC_LOGS_COLLECTION}</code> (20 bản ghi gần nhất: {entries.length}/20)
            </span>
          </h3>
          <p className="text-xs text-slate-500 dark:text-[#8B98AB] mt-1 leading-relaxed">
            Hiển thị 20 bản ghi gần nhất từ bộ sưu tập Firestore <code>{DIAGNOSTIC_LOGS_COLLECTION}</code> kèm biểu tượng cảnh báo màu đỏ cho các dòng có định dạng đường dẫn (Document Path) hoặc UID bất thường để hỗ trợ gỡ lỗi <code>Missing or insufficient permissions</code>.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full lg:w-auto min-w-0 shrink-0">
          <select
            aria-label="Lọc bản ghi logs_diagnostic"
            value={viewFilter}
            onChange={(e) =>
              setViewFilter(e.target.value as 'all' | 'suspicious' | 'error')
            }
            className="w-full sm:w-auto min-h-[40px] sm:min-h-[34px] min-w-0 max-w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-[#1C222D] border border-slate-300 dark:border-[#394457] rounded-lg text-slate-800 dark:text-slate-200 font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/40 truncate"
          >
            <option value="all">Tất cả 20 bản ghi ({entries.length})</option>
            <option value="suspicious">Chỉ dòng bất thường ({suspiciousCount})</option>
            <option value="error">Chỉ lỗi phân quyền ({errorCount})</option>
          </select>

          <button
            type="button"
            data-testid="refresh-diagnostic-logs-btn"
            onClick={() => void handleFetchLast20()}
            disabled={loading}
            className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[40px] sm:min-h-[34px] text-xs font-semibold text-slate-800 dark:text-slate-200 bg-slate-100 dark:bg-[#1F2631] border border-slate-200 dark:border-[#2A3240] hover:bg-slate-200 dark:hover:bg-[#2E384A] disabled:opacity-50 rounded-lg whitespace-nowrap transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Đang tải...' : 'Làm mới 20 bản ghi gần nhất'}</span>
          </button>
        </div>
      </div>

      {/* Tóm tắt nhanh số dòng bất thường */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 sm:gap-3 text-xs">
        <div className="p-3 bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-lg flex items-center justify-between">
          <span className="text-slate-600 dark:text-slate-400">Bản ghi từ {DIAGNOSTIC_LOGS_COLLECTION}</span>
          <strong className="text-slate-900 dark:text-slate-100 font-mono text-sm tabular-nums">
            {entries.length} / 20
          </strong>
        </div>
        <div className="p-3 bg-red-50/70 dark:bg-red-500/15 border border-red-200 dark:border-red-500/35 rounded-lg flex items-center justify-between">
          <span className="text-red-900 dark:text-red-200 font-medium flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />
            <span>Dòng có Path / UID bất thường</span>
          </span>
          <strong
            data-testid="suspicious-rows-count"
            className="text-red-700 dark:text-red-300 font-mono text-sm tabular-nums"
          >
            {suspiciousCount}
          </strong>
        </div>
        <div className="p-3 bg-amber-50/70 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/35 rounded-lg flex items-center justify-between">
          <span className="text-amber-900 dark:text-amber-200 font-medium flex items-center gap-1.5">
            <ShieldAlert className="w-3.5 h-3.5 text-amber-700 dark:text-amber-300 shrink-0" />
            <span>Lỗi Missing/Insufficient Permissions</span>
          </span>
          <strong className="text-amber-900 dark:text-amber-200 font-mono text-sm tabular-nums">
            {errorCount}
          </strong>
        </div>
      </div>

      {lastCopiedPreview && (
        <div
          data-testid="copied-diagnostic-preview"
          className="p-3 bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/35 rounded-lg text-xs text-emerald-950 dark:text-emerald-200 space-y-1"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold flex items-center gap-1.5 text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Đã sao chép thông tin chẩn đoán vào bộ nhớ tạm (Clipboard):</span>
            </span>
            <button
              type="button"
              onClick={() => setLastCopiedPreview(null)}
              className="text-[11px] text-emerald-700 dark:text-emerald-300 hover:underline"
            >
              Đóng
            </button>
          </div>
          <pre className="p-2 bg-white/90 dark:bg-[#161B22]/90 border border-emerald-200 dark:border-emerald-500/35 rounded font-mono text-[11px] text-slate-800 dark:text-slate-200 overflow-x-auto whitespace-pre-wrap">
            {lastCopiedPreview}
          </pre>
        </div>
      )}

      {displayedEntries.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-[#8B98AB]">
          Chưa có bản ghi nào khớp với bộ lọc hiện tại trong bộ sưu tập <code>{DIAGNOSTIC_LOGS_COLLECTION}</code>.
        </p>
      ) : (
        <>
          {/* Danh sách Thẻ chẩn đoán trên Mobile, Tablet & Laptop nhỏ (< 1280px) */}
          <div data-testid="diagnostic-logs-mobile-cards" className="xl:hidden space-y-3">
            {displayedEntries.map(({ entry, evaluation }) => {
              const { isSuspicious, pathSuspicious, uidSuspicious, reasons } = evaluation;
              const isCopied = copiedEntryId === entry.id;
              return (
                <div
                  key={`card_${entry.id}`}
                  className={`border rounded-xl p-3.5 space-y-2.5 text-xs ${
                    isSuspicious
                      ? 'bg-red-50/40 dark:bg-red-500/15 border-red-200 dark:border-red-500/35'
                      : 'bg-white dark:bg-[#161B22] border-slate-200 dark:border-[#2A3240]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isSuspicious ? (
                        <span
                          title={reasons.join(' | ')}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-100 dark:bg-red-500/20 border border-red-300 dark:border-red-500/45 text-red-700 dark:text-red-300 font-semibold"
                        >
                          <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />
                          <span className="text-[11px]">Bất thường</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/35 text-emerald-700 dark:text-emerald-300 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          <span className="text-[11px]">Hợp lệ</span>
                        </span>
                      )}
                      <span className="font-mono font-semibold uppercase text-slate-800 dark:text-slate-200 px-1.5 py-0.5 bg-slate-100 dark:bg-[#1F2631] rounded">
                        {entry.operation}
                      </span>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-semibold ${
                          entry.status === 'success'
                            ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/35 text-emerald-800 dark:text-emerald-300'
                            : entry.status === 'error'
                            ? 'bg-red-50 dark:bg-red-500/15 border-red-200 dark:border-red-500/35 text-red-800 dark:text-red-300'
                            : 'bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-500/35 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {entry.status === 'success'
                          ? 'Thành công'
                          : entry.status === 'error'
                          ? 'Lỗi quyền'
                          : 'Đang xử lý'}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-500 dark:text-[#8B98AB] tabular-nums whitespace-nowrap">
                      {formatDateTimeVN(entry.timestamp)}
                    </span>
                  </div>

                  {(pathSuspicious || uidSuspicious) && (
                    <div className="flex flex-wrap gap-1.5">
                      {pathSuspicious && (
                        <span className="inline-block px-1.5 py-0.5 rounded bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/35 text-[10px] font-mono text-red-800 dark:text-red-300">
                          Path lỗi
                        </span>
                      )}
                      {uidSuspicious && (
                        <span className="inline-block px-1.5 py-0.5 rounded bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/35 text-[10px] font-mono text-red-800 dark:text-red-300">
                          UID lệch/local
                        </span>
                      )}
                    </div>
                  )}

                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#1C222D] border border-slate-200/80 dark:border-[#2A3240]/80 space-y-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                      Đường dẫn Tài liệu (Document Path)
                    </div>
                    <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 [overflow-wrap:anywhere] break-all">
                      {entry.path}
                    </div>
                    {reasons.length > 0 && (
                      <ul className="mt-1 space-y-0.5 text-[11px] text-red-700 dark:text-red-300 font-sans list-disc list-inside leading-relaxed">
                        {reasons.map((reason, idx) => (
                          <li key={idx}>{reason}</li>
                        ))}
                      </ul>
                    )}
                    {entry.errorMessage && (
                      <div className="mt-1 p-2 rounded bg-red-100/80 dark:bg-red-500/20 border border-red-200 dark:border-red-500/35 text-[11px] font-mono text-red-800 dark:text-red-300 [overflow-wrap:anywhere] leading-relaxed">
                        Lỗi: {entry.errorMessage}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 p-2 rounded-lg bg-slate-50/70 dark:bg-[#1C222D]/70 border border-slate-200/70 dark:border-[#2A3240]/70 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                    <div className="truncate" title={entry.authUid || 'null'}>
                      authUid:{' '}
                      <strong
                        className={
                          !entry.authUid || entry.authUid === 'local'
                            ? 'text-red-700 dark:text-red-300'
                            : 'text-slate-900 dark:text-slate-100'
                        }
                      >
                        {entry.authUid || 'null'}
                      </strong>
                    </div>
                    <div className="truncate" title={entry.pathUid || 'null'}>
                      pathUid:{' '}
                      <strong
                        className={
                          !entry.pathUid ||
                          entry.pathUid === 'local' ||
                          (entry.authUid && entry.pathUid !== entry.authUid)
                            ? 'text-red-700 dark:text-red-300'
                            : 'text-slate-900 dark:text-slate-100'
                        }
                      >
                        {entry.pathUid || 'null'}
                      </strong>
                    </div>
                    <div className="truncate" title={entry.payloadOwnerId || 'N/A'}>
                      ownerId:{' '}
                      <strong
                        className={
                          entry.payloadOwnerId === 'local' ||
                          (entry.authUid &&
                            entry.payloadOwnerId &&
                            entry.payloadOwnerId !== entry.authUid)
                            ? 'text-red-700 dark:text-red-300'
                            : 'text-slate-600 dark:text-slate-400'
                        }
                      >
                        {entry.payloadOwnerId || 'N/A'}
                      </strong>
                    </div>
                  </div>

                  <button
                    type="button"
                    aria-label={`Copy to Clipboard (${entry.path})`}
                    onClick={() => void handleCopyEntry(entry, reasons)}
                    className={`w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors ${
                      isCopied
                        ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-300 dark:border-emerald-500/45 text-emerald-800 dark:text-emerald-300'
                        : 'bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] border-slate-300 dark:border-[#394457] text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {isCopied ? (
                      <>
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span>Đã sao chép chi tiết chẩn đoán</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4 text-slate-600 dark:text-slate-400 shrink-0" />
                        <span>Sao chép chi tiết chẩn đoán</span>
                      </>
                    )}
                  </button>
                </div>
              );
            })}
          </div>

          {/* Bảng chẩn đoán trên Desktop rộng (>= 1280px) */}
          <div className="hidden xl:block overflow-x-auto border border-slate-200 dark:border-[#2A3240] rounded-xl">
            <table className="w-full min-w-[780px] text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#1C222D] border-b border-slate-200 dark:border-[#2A3240] text-slate-600 dark:text-slate-400">
                  <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap sticky-col-th">Chỉ báo</th>
                  <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">Thời gian</th>
                  <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">Thao tác</th>
                  <th className="py-2.5 px-2.5 font-semibold min-w-[245px]">
                    Đường dẫn Tài liệu (Document Path) & Lỗi
                  </th>
                  <th
                    className="py-2.5 px-2.5 font-semibold whitespace-nowrap"
                    title="Định dạng UID (authUid / pathUid / ownerId)"
                  >
                    Đối chiếu UID
                  </th>
                  <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">Trạng thái</th>
                  <th className="py-2.5 px-2.5 font-semibold text-right whitespace-nowrap">Gỡ lỗi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#212836]">
                {displayedEntries.map(({ entry, evaluation }) => {
                  const { isSuspicious, pathSuspicious, uidSuspicious, reasons } = evaluation;
                  const isCopied = copiedEntryId === entry.id;
                  return (
                    <tr
                      key={entry.id}
                      data-testid={`diagnostic-log-row-${entry.id}`}
                      className={
                        isSuspicious
                          ? 'bg-red-50/50 dark:bg-red-500/15 hover:bg-red-50/80 dark:hover:bg-red-500/15 transition-colors'
                          : 'hover:bg-slate-50 dark:hover:bg-[#1F2631] transition-colors'
                      }
                    >
                      <td className="py-2.5 px-2.5 whitespace-nowrap align-top sticky-col-td">
                        {isSuspicious ? (
                          <div className="space-y-1">
                            <span
                              data-testid="suspicious-row-indicator"
                              title={reasons.join(' | ')}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-100 dark:bg-red-500/20 border border-red-300 dark:border-red-500/45 text-red-700 dark:text-red-300 font-semibold"
                            >
                              <AlertTriangle className="w-3.5 h-3.5 text-red-600 dark:text-red-400 shrink-0" />
                              <span className="text-[11px]">Bất thường</span>
                            </span>
                            <div className="flex flex-wrap gap-1">
                              {pathSuspicious && (
                                <span className="inline-block px-1.5 py-0.5 rounded bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/35 text-[10px] font-mono text-red-800 dark:text-red-300">
                                  Path lỗi
                                </span>
                              )}
                              {uidSuspicious && (
                                <span className="inline-block px-1.5 py-0.5 rounded bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/35 text-[10px] font-mono text-red-800 dark:text-red-300">
                                  UID lệch/local
                                </span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <span
                            data-testid="valid-row-indicator"
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/35 text-emerald-700 dark:text-emerald-300 font-medium"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                            <span className="text-[11px]">Hợp lệ</span>
                          </span>
                        )}
                      </td>

                      <td className="py-2.5 px-2.5 text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap align-top">
                        <div>{formatDateTimeVN(entry.timestamp)}</div>
                        <div
                          className="text-[10px] font-mono text-slate-400 dark:text-slate-500 mt-0.5 max-w-[115px] truncate"
                          title={`Hash: ${entry.payloadHash}`}
                        >
                          Hash: {entry.payloadHash}
                        </div>
                      </td>

                      <td className="py-2.5 px-2.5 font-mono font-semibold uppercase text-slate-800 dark:text-slate-200 whitespace-nowrap align-top">
                        <div>{entry.operation}</div>
                        {typeof entry.retryCount === 'number' && entry.retryCount > 0 && (
                          <div className="text-[10px] text-amber-700 dark:text-amber-300 font-sans font-medium mt-0.5">
                            Thử lại: {entry.retryCount}/3
                          </div>
                        )}
                      </td>

                      <td className="py-2.5 px-2.5 font-mono text-slate-900 dark:text-slate-100 min-w-[245px] max-w-xl [overflow-wrap:anywhere] align-top">
                        <div className="font-semibold text-slate-900 dark:text-slate-100 break-all">{entry.path}</div>
                        {reasons.length > 0 && (
                          <ul className="mt-1 space-y-0.5 text-[11px] text-red-700 dark:text-red-300 font-sans list-disc list-inside leading-relaxed">
                            {reasons.map((reason, idx) => (
                              <li key={idx}>{reason}</li>
                            ))}
                          </ul>
                        )}
                        {entry.errorMessage && (
                          <div className="mt-1 p-1.5 rounded bg-red-100/80 dark:bg-red-500/20 border border-red-200 dark:border-red-500/35 text-[11px] font-mono text-red-800 dark:text-red-300 [overflow-wrap:anywhere] leading-relaxed">
                            Lỗi: {entry.errorMessage}
                          </div>
                        )}
                      </td>

                      <td className="py-2.5 px-2.5 font-mono text-[11px] text-slate-700 dark:text-slate-300 align-top max-w-[190px]">
                        <div className="truncate" title={entry.authUid || 'null'}>
                          authUid:{' '}
                          <strong
                            className={
                              !entry.authUid || entry.authUid === 'local'
                                ? 'text-red-700 dark:text-red-300'
                                : 'text-slate-900 dark:text-slate-100'
                            }
                          >
                            {entry.authUid || 'null'}
                          </strong>
                        </div>
                        <div className="truncate" title={entry.pathUid || 'null'}>
                          pathUid:{' '}
                          <strong
                            className={
                              !entry.pathUid ||
                              entry.pathUid === 'local' ||
                              (entry.authUid && entry.pathUid !== entry.authUid)
                                ? 'text-red-700 dark:text-red-300'
                                : 'text-slate-900 dark:text-slate-100'
                            }
                          >
                            {entry.pathUid || 'null'}
                          </strong>
                        </div>
                        <div className="truncate" title={entry.payloadOwnerId || 'N/A'}>
                          ownerId:{' '}
                          <strong
                            className={
                              entry.payloadOwnerId === 'local' ||
                              (entry.authUid &&
                                entry.payloadOwnerId &&
                                entry.payloadOwnerId !== entry.authUid)
                                ? 'text-red-700 dark:text-red-300'
                                : 'text-slate-600 dark:text-slate-400'
                            }
                          >
                            {entry.payloadOwnerId || 'N/A'}
                          </strong>
                        </div>
                      </td>

                      <td className="py-2.5 px-2.5 whitespace-nowrap align-top">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-semibold ${
                            entry.status === 'success'
                              ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/35 text-emerald-800 dark:text-emerald-300'
                              : entry.status === 'error'
                              ? 'bg-red-50 dark:bg-red-500/15 border-red-200 dark:border-red-500/35 text-red-800 dark:text-red-300'
                              : 'bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-500/35 text-amber-800 dark:text-amber-300'
                          }`}
                        >
                          {entry.status === 'success'
                            ? 'Thành công'
                            : entry.status === 'error'
                            ? 'Lỗi quyền'
                            : 'Đang xử lý'}
                        </span>
                      </td>

                      <td className="py-2.5 px-2.5 whitespace-nowrap text-right align-top">
                        <button
                          type="button"
                          data-testid="copy-diagnostic-entry-btn"
                          aria-label={`Copy to Clipboard (${entry.path})`}
                          title="Sao chép chi tiết bản ghi chẩn đoán (Copy to Clipboard)"
                          onClick={() => void handleCopyEntry(entry, reasons)}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-semibold transition-colors ${
                            isCopied
                              ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-300 dark:border-emerald-500/45 text-emerald-800 dark:text-emerald-300'
                              : 'bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] border-slate-300 dark:border-[#394457] text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {isCopied ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                              <span>Đã chép</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400 shrink-0" />
                              <span>Chép</span>
                            </>
                          )}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

export const LogsDiagnosticLast20Viewer = DiagnosticLogsView;
