import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileJson,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import { DEFAULT_AGENTS_CONFIG } from '../config/agents.config';
import {
  AgentId,
  AgentOutput,
  CalendarItem,
  Channel,
  ChannelCharacter,
  ChannelLocation,
  PlatformProfile
} from '../types/domain';
import {
  ImportAgentOutputParams,
  ImportJsonParseResult,
  buildManualImportOutputMetadata,
  evaluateActiveRunImportGuard,
  formatBytesCompact,
  generateAgentJsonTemplateString,
  parseAndValidateImportedAgentJson,
  prettifyRawAgentJson,
  resolveDefaultApproveImmediately
} from '../utils/agentJsonImportHelper';
import { AGENT_SHORT_LABEL_VI } from '../utils/agentSyncNoticeHelper';

export interface ImportJsonModalProps {
  isOpen: boolean;
  agentId: AgentId;
  item?: CalendarItem | null;
  adapterMode?: 'REPURPOSE' | 'MIGRATE';
  channel?: Channel;
  platformProfile?: PlatformProfile;
  existingOutput?: AgentOutput | null;
  allChannelOutputs: AgentOutput[];
  channelItemsCount: number;
  hasExistingItemOutputsOrMedia: boolean;
  channelCharacters?: ChannelCharacter[];
  channelLocations?: ChannelLocation[];
  runningAgents: Record<string, boolean>;
  isSaving?: boolean;
  onClose: () => void;
  onApply: (params: ImportAgentOutputParams) => Promise<void>;
}

const MAX_UPLOAD_RAW_BYTES = 2 * 1024 * 1024; // 2 MB

export function ImportJsonModal({
  isOpen,
  agentId,
  item = null,
  adapterMode = 'REPURPOSE',
  channel,
  platformProfile,
  existingOutput = null,
  allChannelOutputs,
  channelItemsCount,
  hasExistingItemOutputsOrMedia,
  channelCharacters = [],
  channelLocations = [],
  runningAgents,
  isSaving = false,
  onClose,
  onApply
}: ImportJsonModalProps) {
  const [rawText, setRawText] = useState('');
  const [debouncedRawText, setDebouncedRawText] = useState('');
  const [sourceMethod, setSourceMethod] = useState<'paste' | 'file_upload'>('paste');
  const [uploadedFileName, setUploadedFileName] = useState<string>('');
  const [fileErrorVi, setFileErrorVi] = useState<string | null>(null);
  const [prettifyFeedback, setPrettifyFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [copiedTemplate, setCopiedTemplate] = useState(false);
  const [userNote, setUserNote] = useState('');
  const [approveImmediately, setApproveImmediately] = useState(true);
  const [confirmRelatedRun, setConfirmRelatedRun] = useState(false);
  const [applyErrorVi, setApplyErrorVi] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const itemId = item?.id ?? null;
  const agentConfig = DEFAULT_AGENTS_CONFIG[agentId];

  const defaultApprovePolicy = useMemo(
    () =>
      resolveDefaultApproveImmediately({
        agentId,
        channelItemsCount,
        hasExistingItemOutputsOrMedia
      }),
    [agentId, channelItemsCount, hasExistingItemOutputsOrMedia]
  );

  // Khởi tạo lại trạng thái mỗi khi mở modal cho bước/mục khác nhau
  useEffect(() => {
    if (!isOpen) return;
    setRawText('');
    setDebouncedRawText('');
    setSourceMethod('paste');
    setUploadedFileName('');
    setFileErrorVi(null);
    setPrettifyFeedback(null);
    setCopiedTemplate(false);
    setUserNote('');
    setApproveImmediately(defaultApprovePolicy.defaultApproveImmediately);
    setConfirmRelatedRun(false);
    setApplyErrorVi(null);
  }, [isOpen, agentId, itemId, adapterMode, defaultApprovePolicy.defaultApproveImmediately]);

  // Debounce ~220ms khi gõ/dán JSON lớn để UI mượt mà
  useEffect(() => {
    if (!isOpen) return;
    if (!rawText.trim()) {
      setDebouncedRawText('');
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedRawText(rawText);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [isOpen, rawText]);

  // Phím Escape đóng modal (trừ lúc đang lưu)
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isSaving, onClose]);

  const activeRunGuard = useMemo(
    () =>
      evaluateActiveRunImportGuard({
        agentId,
        itemId,
        runningAgents
      }),
    [agentId, itemId, runningAgents]
  );

  const existingStepVersions = useMemo(
    () =>
      allChannelOutputs.filter(
        (o) => o.agentId === agentId && (o.itemId ?? null) === itemId
      ),
    [allChannelOutputs, agentId, itemId]
  );

  const nextVersionNumber = useMemo(() => {
    const maxVer = existingStepVersions.reduce((m, o) => (o.version > m ? o.version : m), 0);
    return maxVer + 1;
  }, [existingStepVersions]);

  const latestExistingOutput = useMemo(() => {
    if (existingOutput) return existingOutput;
    if (existingStepVersions.length === 0) return null;
    return [...existingStepVersions].sort((a, b) => b.version - a.version)[0];
  }, [existingOutput, existingStepVersions]);

  const parseResult: ImportJsonParseResult | null = useMemo(() => {
    if (!isOpen || !debouncedRawText.trim()) return null;
    return parseAndValidateImportedAgentJson({
      rawText: debouncedRawText,
      agentId,
      itemId,
      adapterMode,
      existingOutput: latestExistingOutput,
      allChannelOutputs,
      channelCharacters,
      channelLocations
    });
  }, [
    isOpen,
    debouncedRawText,
    agentId,
    itemId,
    adapterMode,
    latestExistingOutput,
    allChannelOutputs,
    channelCharacters,
    channelLocations
  ]);

  const isDebouncing = rawText.trim().length > 0 && rawText !== debouncedRawText;

  if (!isOpen) return null;

  const handleCopyTemplate = async () => {
    const templateStr = generateAgentJsonTemplateString(agentId, adapterMode);
    try {
      await navigator.clipboard.writeText(templateStr);
      setCopiedTemplate(true);
      window.setTimeout(() => setCopiedTemplate(false), 2000);
    } catch {
      // Fallback: đưa thẳng JSON mẫu vào textarea nếu môi trường chặn clipboard API
      setRawText(templateStr);
      setDebouncedRawText(templateStr);
      setSourceMethod('paste');
      setUploadedFileName('');
      setPrettifyFeedback({
        type: 'success',
        message: 'Đã chèn khung JSON mẫu trực tiếp vào ô nhập.'
      });
    }
  };

  const handleDownloadTemplate = () => {
    const templateStr = generateAgentJsonTemplateString(agentId, adapterMode);
    const suffix = agentId === 'adapter' ? `_${adapterMode.toLowerCase()}` : '';
    const blob = new Blob([templateStr], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `template_${agentId}${suffix}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handlePrettify = () => {
    setFileErrorVi(null);
    const res = prettifyRawAgentJson(rawText);
    if (res.ok) {
      setRawText(res.formatted);
      setDebouncedRawText(res.formatted);
      setPrettifyFeedback({
        type: 'success',
        message: 'Đã bóc vỏ markdown (nếu có) và định dạng JSON gọn gàng.'
      });
    } else {
      setDebouncedRawText(rawText);
      setPrettifyFeedback({
        type: 'error',
        message: res.errorVi
      });
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input để có thể chọn lại cùng 1 tệp sau khi người dùng sửa ngoài editor
    e.target.value = '';
    if (!file) return;

    setFileErrorVi(null);
    setPrettifyFeedback(null);
    setApplyErrorVi(null);

    if (file.size > MAX_UPLOAD_RAW_BYTES) {
      setFileErrorVi(
        `Tệp "${file.name}" quá lớn (${formatBytesCompact(file.size)} > 2.00 MB). Vui lòng loại bỏ dữ liệu ảnh/video mã hóa base64 hoặc rút gọn trước khi tải lên.`
      );
      return;
    }

    try {
      const content = await file.text();
      setRawText(content);
      setDebouncedRawText(content);
      setSourceMethod('file_upload');
      setUploadedFileName(file.name);
    } catch {
      setFileErrorVi(`Không thể đọc tệp "${file.name}". Vui lòng kiểm tra định dạng UTF-8.`);
    }
  };

  const handleClear = () => {
    setRawText('');
    setDebouncedRawText('');
    setSourceMethod('paste');
    setUploadedFileName('');
    setFileErrorVi(null);
    setPrettifyFeedback(null);
    setApplyErrorVi(null);
    textareaRef.current?.focus();
  };

  const canApply =
    Boolean(parseResult?.ok && parseResult.normalizedPayload && parseResult.preview) &&
    !isDebouncing &&
    !activeRunGuard.blocked &&
    (!activeRunGuard.requiresConfirmation || confirmRelatedRun) &&
    !isSaving;

  const handleSubmit = async () => {
    if (!canApply || !parseResult?.normalizedPayload || !parseResult.preview) return;
    setApplyErrorVi(null);

    try {
      const metaBundle = buildManualImportOutputMetadata({
        agentId,
        itemId,
        allChannelOutputs,
        normalizedResult: parseResult.normalizedPayload,
        sourceMethod,
        fileName: sourceMethod === 'file_upload' ? uploadedFileName : undefined,
        summaryVi: parseResult.preview.summaryVi,
        userNote
      });

      await onApply({
        agentId,
        itemId,
        item,
        adapterMode: agentId === 'adapter' ? adapterMode : undefined,
        normalizedResult: parseResult.normalizedPayload,
        importMeta: metaBundle.importMeta,
        approveImmediately,
        userNote: userNote.trim() || undefined
      });
    } catch (err) {
      setApplyErrorVi(
        err instanceof Error
          ? err.message
          : 'Không thể lưu dữ liệu Import JSON. Vui lòng thử lại.'
      );
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-json-modal-title"
      data-testid="import-json-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-900/60 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isSaving) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-3xl max-h-[90dvh] flex flex-col bg-white dark:bg-[#161B22] rounded-2xl border border-slate-200 dark:border-[#2A3240] shadow-2xl overflow-hidden">
        {/* Header cố định */}
        <div className="shrink-0 flex items-start justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-[#2A3240] bg-slate-50/80 dark:bg-[#1C2330]/80">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <FileJson className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <h2
                id="import-json-modal-title"
                className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                Import JSON — {agentConfig?.name || AGENT_SHORT_LABEL_VI[agentId]}
              </h2>
              {agentId === 'adapter' && (
                <span className="px-2 py-0.5 text-[11px] font-semibold bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-500/35 rounded">
                  {adapterMode}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 dark:text-[#9AA7B8]">
              {channel && <span>Kênh: {channel.name}</span>}
              {platformProfile && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{platformProfile.name}</span>
                </>
              )}
              {item && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-slate-800 dark:text-slate-200 truncate max-w-[240px] sm:max-w-xs">
                    Ngày {item.day}: {item.topic}
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className="font-medium text-indigo-700 dark:text-indigo-300 tabular-nums">
                {latestExistingOutput
                  ? `Nâng v${latestExistingOutput.version} → v${nextVersionNumber}`
                  : 'Tạo mới v1'}
              </span>
            </div>
          </div>
          <button
            type="button"
            aria-label="Đóng hộp thoại Import JSON"
            disabled={isSaving}
            onClick={onClose}
            className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-[#2A3240] rounded-lg transition-colors shrink-0 disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Nội dung cuộn duy nhất */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4">
          {/* Cảnh báo khóa tiến trình chạy ngầm */}
          {activeRunGuard.blocked && activeRunGuard.messageVi && (
            <div
              role="alert"
              data-testid="import-json-run-blocked"
              className="flex items-start gap-2.5 p-3 rounded-xl border border-red-200 dark:border-red-500/40 bg-red-50 dark:bg-red-500/10 text-xs text-red-800 dark:text-red-200"
            >
              <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">Đang có tiến trình chạy cho bước này</p>
                <p className="leading-relaxed">{activeRunGuard.messageVi}</p>
              </div>
            </div>
          )}

          {activeRunGuard.requiresConfirmation && activeRunGuard.messageVi && (
            <div
              role="alert"
              data-testid="import-json-run-warning"
              className="p-3 rounded-xl border border-amber-200 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 text-xs text-amber-900 dark:text-amber-200 space-y-2"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <p className="leading-relaxed">{activeRunGuard.messageVi}</p>
              </div>
              <label className="flex items-center gap-2 pl-6 cursor-pointer select-none font-medium">
                <input
                  type="checkbox"
                  checked={confirmRelatedRun}
                  onChange={(e) => setConfirmRelatedRun(e.target.checked)}
                  className="rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                />
                <span>Tôi hiểu bước liên quan đang chạy ngầm và vẫn muốn nạp JSON này</span>
              </label>
            </div>
          )}

          {/* Thanh công cụ khung mẫu & nạp file */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid="import-json-copy-template"
                  onClick={() => void handleCopyTemplate()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 border border-indigo-200 dark:border-indigo-500/35 rounded-lg transition-colors"
                >
                  {copiedTemplate ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedTemplate ? 'Đã sao chép mẫu' : 'Copy JSON mẫu'}</span>
                </button>
                <button
                  type="button"
                  data-testid="import-json-download-template"
                  onClick={handleDownloadTemplate}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] border border-slate-200 dark:border-[#344054] rounded-lg transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Tải khung chuẩn (.json)</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  data-testid="import-json-file-input"
                  onChange={(e) => void handleFileChange(e)}
                  className="sr-only"
                />
                <button
                  type="button"
                  data-testid="import-json-upload-button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#161B22] hover:bg-slate-50 dark:hover:bg-[#1F2631] border border-slate-300 dark:border-[#394457] rounded-lg transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Tải tệp .json</span>
                </button>
                <button
                  type="button"
                  data-testid="import-json-prettify"
                  disabled={!rawText.trim()}
                  onClick={handlePrettify}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-[#161B22] hover:bg-slate-50 dark:hover:bg-[#1F2631] border border-slate-300 dark:border-[#394457] disabled:opacity-45 rounded-lg transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Định dạng JSON</span>
                </button>
                {rawText.length > 0 && (
                  <button
                    type="button"
                    aria-label="Xóa nội dung JSON đang nhập"
                    onClick={handleClear}
                    className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 rounded-lg transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Xóa</span>
                  </button>
                )}
              </div>
            </div>

            {/* Ô nhập JSON */}
            <div className="space-y-1.5">
              <label
                htmlFor="import-json-textarea"
                className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                <span>Nội dung JSON đầu ra (hỗ trợ tự bóc vỏ ```json ... ``` từ chat AI)</span>
                <span className="text-[11px] font-normal text-slate-500 dark:text-[#8B98AB] tabular-nums">
                  {sourceMethod === 'file_upload' && uploadedFileName
                    ? `Tệp: ${uploadedFileName}`
                    : 'Dán trực tiếp'}
                  {rawText.trim()
                    ? ` · ${formatBytesCompact(new TextEncoder().encode(rawText).length)}`
                    : ''}
                </span>
              </label>
              <textarea
                id="import-json-textarea"
                ref={textareaRef}
                data-testid="import-json-textarea"
                value={rawText}
                onChange={(e) => {
                  setRawText(e.target.value);
                  setSourceMethod('paste');
                  setUploadedFileName('');
                  setFileErrorVi(null);
                  setPrettifyFeedback(null);
                  setApplyErrorVi(null);
                }}
                spellCheck={false}
                placeholder={`Dán JSON hợp lệ cho ${agentConfig?.name || agentId} tại đây hoặc bấm "Copy JSON mẫu" để lấy cấu trúc chuẩn...`}
                className="w-full h-52 sm:h-60 p-3 font-mono text-xs leading-relaxed text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-[#0D1117] border border-slate-300 dark:border-[#344054] rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500 resize-y"
              />
            </div>

            {fileErrorVi && (
              <p role="alert" className="text-xs text-red-600 dark:text-red-400 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{fileErrorVi}</span>
              </p>
            )}

            {prettifyFeedback && (
              <p
                className={`text-xs flex items-center gap-1.5 ${
                  prettifyFeedback.type === 'success'
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {prettifyFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{prettifyFeedback.message}</span>
              </p>
            )}
          </div>

          {/* Trạng thái đang kiểm tra debounce */}
          {isDebouncing && (
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-[#8B98AB]">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Đang kiểm tra cú pháp & cấu trúc schema...</span>
            </div>
          )}

          {/* Danh sách lỗi chặn (Blocking Errors) */}
          {parseResult && parseResult.errors.length > 0 && (
            <div
              role="alert"
              data-testid="import-json-errors"
              className="p-3.5 rounded-xl border border-red-200 dark:border-red-500/40 bg-red-50/90 dark:bg-red-500/10 space-y-2"
            >
              <div className="flex items-center gap-2 text-xs font-semibold text-red-800 dark:text-red-200">
                <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                <span>
                  Phát hiện {parseResult.errors.length} lỗi cấu trúc cần sửa trước khi áp dụng
                </span>
              </div>
              <ul className="space-y-1.5 text-xs text-red-800 dark:text-red-200">
                {parseResult.errors.map((err, idx) => (
                  <li
                    key={`${err.path}-${err.code}-${idx}`}
                    className="flex flex-col sm:flex-row sm:items-baseline gap-0.5 sm:gap-2 leading-relaxed"
                  >
                    <code className="text-[11px] font-mono font-semibold text-red-900 dark:text-red-100 bg-red-100/90 dark:bg-red-500/20 px-1.5 py-0.5 rounded shrink-0">
                      {err.path}
                    </code>
                    <span>{err.messageVi}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Danh sách cảnh báo không chặn (Warnings) */}
          {parseResult && parseResult.warnings.length > 0 && (
            <div
              data-testid="import-json-warnings"
              className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-500/40 bg-amber-50/90 dark:bg-amber-500/10 space-y-2"
            >
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>
                  {parseResult.warnings.length} lưu ý đối chiếu (không chặn áp dụng)
                </span>
              </div>
              <ul className="space-y-1.5 text-xs text-amber-900 dark:text-amber-100">
                {parseResult.warnings.map((warn, idx) => (
                  <li
                    key={`${warn.path}-${warn.code}-${idx}`}
                    className="flex flex-col sm:flex-row sm:items-baseline gap-0.5 sm:gap-2 leading-relaxed"
                  >
                    <code className="text-[11px] font-mono font-semibold text-amber-950 dark:text-amber-100 bg-amber-100/90 dark:bg-amber-500/20 px-1.5 py-0.5 rounded shrink-0">
                      {warn.path}
                    </code>
                    <span>{warn.messageVi}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Thẻ Xem trước thay đổi (Preview Diff) */}
          {parseResult?.ok && parseResult.preview && (
            <div
              data-testid="import-json-preview"
              className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-500/35 bg-emerald-50/60 dark:bg-emerald-500/10 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>JSON hợp lệ · Sẵn sàng áp dụng</span>
                </div>
                <span className="text-[11px] font-medium text-emerald-800 dark:text-emerald-300 tabular-nums">
                  {parseResult.preview.willOverwriteExisting &&
                  parseResult.preview.previousVersion !== null
                    ? `Ghi phiên bản v${parseResult.preview.previousVersion} → v${parseResult.preview.nextVersion}`
                    : `Tạo mới v${parseResult.preview.nextVersion}`}
                  {' · '}
                  {formatBytesCompact(parseResult.preview.payloadBytes)}
                </span>
              </div>

              {parseResult.preview.metrics.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {parseResult.preview.metrics.map((m, idx) => (
                    <div
                      key={`${m.labelVi}-${idx}`}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/85 dark:bg-[#161B22]/85 border border-emerald-200/70 dark:border-emerald-500/25 text-xs"
                    >
                      <span className="text-slate-600 dark:text-slate-300 truncate">
                        {m.labelVi}
                      </span>
                      <span className="inline-flex items-center gap-1 font-semibold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
                        <span className="text-slate-400 dark:text-slate-500 font-normal">
                          {m.before}
                        </span>
                        <ArrowRight className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                        <span className="text-emerald-700 dark:text-emerald-300">{m.after}</span>
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {parseResult.autoFilledDefaults.length > 0 && (
                <p className="text-[11px] text-slate-600 dark:text-[#9AA7B8] leading-relaxed">
                  Đã tự động chuẩn hóa an toàn (0 token):{' '}
                  <span className="font-mono text-slate-800 dark:text-slate-200">
                    {parseResult.autoFilledDefaults.join(' · ')}
                  </span>
                </p>
              )}

              {approveImmediately && parseResult.preview.affectedDownstreamSteps.length > 0 && (
                <p className="text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed">
                  Khi áp dụng &amp; duyệt ngay, các bước phụ thuộc phía sau sẽ nhận cảnh báo đồng bộ:{' '}
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {parseResult.preview.affectedDownstreamSteps
                      .map((step) => AGENT_SHORT_LABEL_VI[step])
                      .join(', ')}
                  </span>
                  .
                </p>
              )}
            </div>
          )}

          {/* Ghi chú ngắn tùy chọn & Tùy chọn Duyệt ngay */}
          <div className="space-y-3 pt-1 border-t border-slate-200/80 dark:border-[#2A3240]">
            <div className="space-y-1">
              <label
                htmlFor="import-json-note-input"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Ghi chú lịch sử phiên bản (tùy chọn)
              </label>
              <input
                id="import-json-note-input"
                data-testid="import-json-note-input"
                type="text"
                maxLength={240}
                value={userNote}
                onChange={(e) => setUserNote(e.target.value)}
                placeholder="Ví dụ: Bản chỉnh sửa thoại từ Claude / tối ưu hook ngày 1..."
                className="w-full px-3 py-2 text-xs text-slate-900 dark:text-slate-100 bg-white dark:bg-[#0D1117] border border-slate-300 dark:border-[#344054] rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500"
              />
            </div>

            <div className="space-y-2">
              <label className="flex items-start gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  data-testid="import-json-approve-checkbox"
                  checked={approveImmediately}
                  onChange={(e) => setApproveImmediately(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 dark:border-[#394457] text-indigo-600 focus:ring-indigo-500"
                />
                <span className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
                  <strong className="font-semibold">Duyệt &amp; áp dụng ngay</strong>
                  <span className="block text-[11px] text-slate-500 dark:text-[#8B98AB]">
                    {approveImmediately
                      ? 'Lưu bản mới ở trạng thái Đã duyệt, tự động đồng bộ Nhân vật/Bối cảnh (nếu có) và cập nhật cảnh báo cho các bước phía sau.'
                      : 'Lưu bản mới ở trạng thái Chờ duyệt để bạn kiểm tra trước rồi mới bấm Duyệt thủ công.'}
                  </span>
                </span>
              </label>

              {/* Ngoại lệ an toàn đỏ cho Planner khi kênh đã có lịch/media */}
              {defaultApprovePolicy.isPlannerOverwriteRisk &&
                defaultApprovePolicy.plannerWarningVi && (
                  <div
                    role="alert"
                    data-testid="import-json-planner-warning"
                    className={`p-3 rounded-xl border text-xs leading-relaxed flex items-start gap-2.5 transition-colors ${
                      approveImmediately
                        ? 'border-red-400 dark:border-red-500/70 bg-red-50 dark:bg-red-500/15 text-red-900 dark:text-red-100'
                        : 'border-red-200 dark:border-red-500/40 bg-red-50/70 dark:bg-red-500/10 text-red-800 dark:text-red-200'
                    }`}
                  >
                    <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="font-semibold">
                        {approveImmediately
                          ? 'Xác nhận rủi ro: Bạn đang bật "Duyệt & áp dụng ngay" cho Planner'
                          : 'An toàn Planner: Đã mặc định lưu ở trạng thái Chờ duyệt'}
                      </p>
                      <p>{defaultApprovePolicy.plannerWarningVi}</p>
                    </div>
                  </div>
                )}
            </div>
          </div>

          {applyErrorVi && (
            <div
              role="alert"
              data-testid="import-json-apply-error"
              className="p-3 rounded-xl border border-red-200 dark:border-red-500/40 bg-red-50 dark:bg-red-500/10 text-xs text-red-800 dark:text-red-200 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <span>{applyErrorVi}</span>
            </div>
          )}
        </div>

        {/* Footer cố định */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-[#2A3240] bg-slate-50/80 dark:bg-[#1C2330]/80">
          <p className="text-[11px] text-slate-500 dark:text-[#8B98AB]">
            Không gọi LLM · Lưu nguyên tử theo cơ chế phiên bản của pipeline
          </p>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              data-testid="import-json-cancel-button"
              disabled={isSaving}
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] border border-slate-300 dark:border-[#394457] rounded-lg transition-colors disabled:opacity-50"
            >
              Hủy
            </button>
            <button
              type="button"
              data-testid="import-json-apply-button"
              disabled={!canApply}
              onClick={() => void handleSubmit()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-45 disabled:cursor-not-allowed rounded-lg shadow-2xs transition-colors"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Đang lưu...</span>
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>
                    {approveImmediately
                      ? `Áp dụng & duyệt v${nextVersionNumber}`
                      : `Lưu Chờ duyệt v${nextVersionNumber}`}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
