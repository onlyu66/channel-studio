import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Code2,
  Copy,
  FileText,
  Hash,
  Loader2,
  MessageSquare,
  Package,
  Save,
  Send,
  Sparkles,
  X,
  Zap
} from 'lucide-react';
import type {
  AgentId,
  AgentOutput,
  AgentResultPayload,
  CalendarItem,
  Channel,
  PlatformProfile
} from '../types/domain';
import { getFirebaseAuthHeaders } from '../firebase';
import { copyTextToClipboardSafe } from '../utils/agentJsonEditPromptHelper';
import {
  FIRESTORE_QUOTA_EXHAUSTED_MESSAGE_VI,
  isFirestoreResourceExhaustedError,
  tripFirestoreWriteQuotaCircuitBreaker
} from '../utils/firestoreWriteGuard';
import { countWords } from '../utils/offlineWave1Generators';
import {
  applyPackagingEnrichment,
  buildOfflineWave2SavePayload,
  buildPackagingEnrichRequest,
  executeWave2SaveWithTimeout,
  generatePackagingOffline,
  generatePostPublisherOffline,
  makeStableWave2OutputId,
  WAVE2_SAVE_TIMEOUT_MS,
  type OfflineWave2Meta,
  type PackagingEnrichResponse
} from '../utils/offlineWave2Generators';

export type OfflineWave2StepId = 'packaging' | 'post_publisher';

export interface OfflineWave2ModalProps {
  isOpen: boolean;
  onClose: () => void;
  agentId: OfflineWave2StepId;
  item: CalendarItem;
  ownerId: string;
  channel: Channel;
  platformProfile?: PlatformProfile | null;
  existingOutputs: AgentOutput[];
  scriptOutput?: AgentOutput | null;
  packagingOutput?: AgentOutput | null;
  qaOutput?: AgentOutput | null;
  onSaveSingleOutput?: (output: AgentOutput) => Promise<void>;
  onNavigateToStep?: (stepId: AgentId) => void;
}

const STEP_LABELS: Record<OfflineWave2StepId, string> = {
  packaging: 'Bước 5 · Đóng gói (Packaging)',
  post_publisher: 'Bước 7b · Đăng bài (Post Publisher)'
};

const CAPTION_ANGLE_LABELS: string[] = [
  '1. Góc kịch tính (vào thẳng cao trào)',
  '2. Góc kể chuyện ngắn (nút thắt + câu hỏi tranh luận)',
  '3. Góc tối giản Reels/Shorts (CTA gọn)'
];

function findLatestOutputForStep(
  existingOutputs: AgentOutput[],
  channelId: string,
  itemId: string,
  agentId: AgentId
): AgentOutput | null {
  const matching = existingOutputs
    .filter(
      (o) =>
        o.channelId === channelId &&
        (o.itemId ?? null) === itemId &&
        o.agentId === agentId
    )
    .sort((a, b) => {
      if (a.status === 'approved' && b.status !== 'approved') return -1;
      if (b.status === 'approved' && a.status !== 'approved') return 1;
      return b.version - a.version;
    });
  return matching[0] || null;
}

export const OfflineWave2Modal: React.FC<OfflineWave2ModalProps> = ({
  isOpen,
  onClose,
  agentId,
  item,
  ownerId,
  channel,
  platformProfile = null,
  existingOutputs,
  scriptOutput = null,
  packagingOutput = undefined,
  qaOutput = undefined,
  onSaveSingleOutput,
  onNavigateToStep
}) => {
  const [activeTab, setActiveTab] = useState<'primary' | 'secondary' | 'json'>('primary');
  const [aiTier, setAiTier] = useState<'flash' | 'lite' | 'pro'>('flash');
  const [isEnriching, setIsEnriching] = useState(false);
  const [enrichNotice, setEnrichNotice] = useState<{
    type: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);
  const [enrichedPackagingResult, setEnrichedPackagingResult] = useState<AgentResultPayload | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveIsQuotaExhausted, setSaveIsQuotaExhausted] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

  const stableOutputIdRef = useRef<string | null>(null);
  const stableGeneratedAtRef = useRef<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (isOpen) {
      stableOutputIdRef.current = makeStableWave2OutputId(agentId, item.id);
      stableGeneratedAtRef.current = new Date().toISOString();
      setActiveTab('primary');
      setEnrichedPackagingResult(null);
      setEnrichNotice(null);
      setIsEnriching(false);
      setIsSaving(false);
      setSaveError(null);
      setSaveIsQuotaExhausted(false);
      setCopiedKey(null);
      setCopyError(null);
    }
  }, [isOpen, agentId, item.id]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving && !isEnriching) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isSaving, isEnriching, onClose]);

  const effectiveScriptOutput = useMemo(
    () => scriptOutput || findLatestOutputForStep(existingOutputs, channel.id, item.id, 'script'),
    [scriptOutput, existingOutputs, channel.id, item.id]
  );

  const effectivePackagingOutput = useMemo(() => {
    if (packagingOutput !== undefined) return packagingOutput;
    return findLatestOutputForStep(existingOutputs, channel.id, item.id, 'packaging');
  }, [packagingOutput, existingOutputs, channel.id, item.id]);

  const effectiveQaOutput = useMemo(() => {
    if (qaOutput !== undefined) return qaOutput;
    return findLatestOutputForStep(existingOutputs, channel.id, item.id, 'qa');
  }, [qaOutput, existingOutputs, channel.id, item.id]);

  const packagingGen = useMemo(() => {
    if (!isOpen || agentId !== 'packaging') return null;
    return generatePackagingOffline({
      item,
      ownerId,
      channelId: channel.id,
      channel,
      platformProfile,
      scriptOutput: effectiveScriptOutput,
      existingOutputs,
      outputId: stableOutputIdRef.current || undefined,
      nowIso: stableGeneratedAtRef.current || undefined
    });
  }, [
    isOpen,
    agentId,
    item,
    ownerId,
    channel,
    platformProfile,
    effectiveScriptOutput,
    existingOutputs
  ]);

  const publisherGen = useMemo(() => {
    if (!isOpen || agentId !== 'post_publisher') return null;
    return generatePostPublisherOffline({
      item,
      ownerId,
      channelId: channel.id,
      channel,
      platformProfile,
      scriptOutput: effectiveScriptOutput,
      packagingOutput: effectivePackagingOutput,
      qaOutput: effectiveQaOutput,
      existingOutputs,
      outputId: stableOutputIdRef.current || undefined,
      nowIso: stableGeneratedAtRef.current || undefined
    });
  }, [
    isOpen,
    agentId,
    item,
    ownerId,
    channel,
    platformProfile,
    effectiveScriptOutput,
    effectivePackagingOutput,
    effectiveQaOutput,
    existingOutputs
  ]);

  const activeGen = agentId === 'packaging' ? packagingGen : publisherGen;

  const finalResult: AgentResultPayload | null = useMemo(() => {
    if (!activeGen || !activeGen.ok) return null;
    if (agentId === 'packaging' && enrichedPackagingResult) {
      return enrichedPackagingResult;
    }
    return activeGen.result;
  }, [activeGen, agentId, enrichedPackagingResult]);

  const finalOutput: AgentOutput | null = useMemo(() => {
    if (!activeGen || !activeGen.ok || !finalResult) return null;
    return {
      ...activeGen.output,
      status: 'draft',
      approvedAt: null,
      result: finalResult
    };
  }, [activeGen, finalResult]);

  if (!isOpen) return null;

  const handleCopyText = async (text: string, key: string) => {
    setCopyError(null);
    const ok = await copyTextToClipboardSafe(text);
    if (ok) {
      setCopiedKey(key);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } else {
      setCopyError('Không thể tự động sao chép vào clipboard. Hãy chọn văn bản và nhấn Ctrl+C.');
    }
  };

  const handleRunPackagingEnrich = async () => {
    if (agentId !== 'packaging' || !effectiveScriptOutput || !finalResult) return;
    setIsEnriching(true);
    setEnrichNotice(null);
    try {
      const payload = buildPackagingEnrichRequest({
        tier: aiTier,
        item,
        scriptOutput: effectiveScriptOutput,
        packagingResult: finalResult,
        channel,
        platformProfile
      });
      const headers = await getFirebaseAuthHeaders(false);
      const res = await fetch('/api/script/enrich-raw', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload)
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        modelUsed?: string;
        error?: string;
        enrichment?: PackagingEnrichResponse;
      };
      if (!res.ok || !data.ok || !data.enrichment) {
        throw new Error(data.error || `Lỗi máy chủ (${res.status}) khi hoàn thiện Bước 5 Packaging.`);
      }

      const nextResult = applyPackagingEnrichment({
        baseResult: finalResult,
        enrichment: data.enrichment,
        modelUsed: data.modelUsed || data.enrichment.modelUsed || null
      });
      setEnrichedPackagingResult(nextResult);
      const nextHookCount = Array.isArray(data.enrichment.hookVariants)
        ? data.enrichment.hookVariants.length
        : 0;
      const nextCaptionCount = Array.isArray(data.enrichment.captionOptions)
        ? data.enrichment.captionOptions.length
        : 0;
      setEnrichNotice({
        type: 'success',
        text: `Đã hoàn thiện Bước 5 bằng ${data.modelUsed || aiTier} (${nextHookCount} biến thể hook A/B, ${nextCaptionCount} mẫu caption). CTA gốc của Bước 4 được giữ nguyên.`
      });
    } catch (err) {
      setEnrichNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không thể gọi AI hoàn thiện Bước 5.'
      });
    } finally {
      setIsEnriching(false);
    }
  };

  const handleSave = async () => {
    if (!finalOutput || !onSaveSingleOutput || isSaving) return;
    const errorTag =
      agentId === 'packaging' ? '[Step5OfflineSaveError]' : '[Step7bOfflineSaveError]';
    const sanitizedPayload = buildOfflineWave2SavePayload({
      ...finalOutput,
      status: 'draft',
      approvedAt: null
    });

    setSaveError(null);
    setSaveIsQuotaExhausted(false);
    setIsSaving(true);
    try {
      const saveRes = await executeWave2SaveWithTimeout({
        agentId,
        output: sanitizedPayload,
        saveOutput: onSaveSingleOutput,
        timeoutMs: WAVE2_SAVE_TIMEOUT_MS
      });
      if (!saveRes.ok) {
        if (isMountedRef.current) {
          setSaveIsQuotaExhausted(Boolean(saveRes.isQuotaExhausted));
          setSaveError(
            saveRes.errorMessage ||
              'Lưu bản nháp thất bại. Vui lòng thử lại (ID cố định không tạo bản trùng).'
          );
        }
        return;
      }
      onClose();
    } catch (err) {
      console.error(errorTag, err, sanitizedPayload);
      const isQuota = isFirestoreResourceExhaustedError(err);
      if (isQuota) {
        tripFirestoreWriteQuotaCircuitBreaker();
      }
      if (isMountedRef.current) {
        setSaveIsQuotaExhausted(isQuota);
        setSaveError(
          isQuota
            ? FIRESTORE_QUOTA_EXHAUSTED_MESSAGE_VI
            : err instanceof Error && err.message.trim()
              ? err.message.trim()
              : 'Lưu thất bại. Bạn có thể bấm Thử lại (ID cố định không tạo bản trùng).'
        );
      }
    } finally {
      if (isMountedRef.current) {
        setIsSaving(false);
      }
    }
  };

  const missingStep4 = activeGen && !activeGen.ok ? activeGen : null;
  const warnings = activeGen && activeGen.ok ? activeGen.warnings : [];
  const hasApprovedForStep = activeGen && activeGen.ok ? activeGen.hasApprovedForStep : false;
  const rawJsonText = finalResult ? JSON.stringify(finalResult, null, 2) : '';

  const coreObj = (finalResult?.core || {}) as Record<string, unknown>;
  const platObj = (finalResult?.platform || {}) as Record<string, unknown>;
  const offlineMeta = (coreObj.offline_generated_meta || {}) as Partial<OfflineWave2Meta>;

  // Các trường Bước 5
  const pkgCaptions = Array.isArray(platObj.caption_options)
    ? platObj.caption_options.map((c) => String(c || ''))
    : [];
  const pkgCoverText = String(platObj.cover_text || '');
  const pkgHashtags = Array.isArray(platObj.hashtags_or_keywords)
    ? platObj.hashtags_or_keywords.map((h) => String(h || ''))
    : [];
  const pkgFirstComment = String(platObj.pinned_or_first_comment || '');
  const pkgDiscussionQuestion = String(platObj.discussion_question || '');
  const pkgRationale = String(platObj.rationale || '');
  const pkgHookVariants = Array.isArray(coreObj.hook_variants)
    ? coreObj.hook_variants.map((h) => String(h || '')).filter(Boolean)
    : [];

  // Các trường Bước 7b
  const pubSummary = String(coreObj.publish_summary || '');
  const pubCrossPostNotes = String(coreObj.cross_post_notes || '');
  const pubTitle = String(platObj.final_title_or_hook || '');
  const pubCaption = String(platObj.final_caption || '');
  const pubHashtags = Array.isArray(platObj.hashtags)
    ? platObj.hashtags.map((h) => String(h || ''))
    : [];
  const pubFirstComment = String(platObj.first_comment || '');
  const pubBestWindow = String(platObj.best_posting_window || '');
  const pubChecks = Array.isArray(platObj.pre_publish_checks)
    ? platObj.pre_publish_checks.map((c) => String(c || ''))
    : [];
  const assumptions = Array.isArray(finalResult?.assumptions)
    ? finalResult!.assumptions.map((a) => String(a || ''))
    : [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Tạo nhanh Offline · ${STEP_LABELS[agentId]}`}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-3 sm:p-5"
    >
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#2A3240] flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              {agentId === 'packaging' ? (
                <Package className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
              ) : (
                <Send className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              )}
              <span className="truncate">Tạo nhanh Offline · {STEP_LABELS[agentId]}</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-[#8B98AB] mt-0.5 truncate">
              Mục lịch: Ngày {item.day} — {item.topic} · Nền tảng:{' '}
              {platformProfile?.name || channel.platformId}
            </p>
          </div>
          <button
            type="button"
            disabled={isSaving || isEnriching}
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 dark:text-[#8B98AB] hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#252E3D] disabled:opacity-40"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {missingStep4 ? (
            <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-sm text-amber-900 dark:text-amber-200 space-y-3">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <p>{missingStep4.messageVi}</p>
              </div>
              {onNavigateToStep && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onNavigateToStep('script');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white"
                >
                  <span>Đi tới Bước 4 (Kịch bản)</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Cảnh báo bảo vệ bản đã duyệt */}
              {hasApprovedForStep && (
                <div
                  data-testid="wave2-approved-warning"
                  className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/40 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <div>
                    <strong>Lưu ý bảo vệ bản đã duyệt:</strong>{' '}
                    {agentId === 'packaging' ? 'Bước 5 (Packaging)' : 'Bước 7b (Post Publisher)'}{' '}
                    hiện đã có phiên bản <strong>Đã duyệt (approved)</strong>. Kết quả mới tạo sẽ
                    chỉ được lưu dưới dạng <strong>Bản nháp (draft)</strong>, không ghi đè bản đã
                    duyệt và không tự gắn <code>stale</code> cho các bước sau.
                  </div>
                </div>
              )}

              {/* Thanh điều khiển AI hoàn thiện (CHỈ dành cho Bước 5) */}
              {agentId === 'packaging' && (
                <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240]">
                  <div className="text-xs text-slate-600 dark:text-slate-300">
                    <span className="font-medium text-slate-800 dark:text-slate-100">
                      Chế độ Hybrid (tùy chọn):
                    </span>{' '}
                    Đánh bóng thêm biến thể hook và 3 góc caption để A/B test; giữ nguyên sự kiện
                    cốt lõi và CTA gốc của Bước 4.
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      aria-label="Chọn model AI hoàn thiện Bước 5"
                      value={aiTier}
                      disabled={isEnriching || isSaving}
                      onChange={(e) => setAiTier(e.target.value as 'flash' | 'lite' | 'pro')}
                      className="text-xs px-2 py-1.5 rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#0D1117] text-slate-800 dark:text-slate-200"
                    >
                      <option value="flash">Flash</option>
                      <option value="lite">Lite</option>
                      <option value="pro">Pro</option>
                    </select>
                    <button
                      type="button"
                      data-testid="wave2-packaging-enrich-button"
                      disabled={isEnriching || isSaving}
                      onClick={() => void handleRunPackagingEnrich()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50"
                    >
                      {isEnriching ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      <span>{isEnriching ? 'Đang hoàn thiện...' : 'AI hoàn thiện'}</span>
                    </button>
                  </div>
                </div>
              )}

              {enrichNotice && (
                <div
                  className={`px-3 py-2 rounded-lg border text-xs ${
                    enrichNotice.type === 'success'
                      ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
                      : enrichNotice.type === 'warning'
                        ? 'bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200'
                        : 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/30 text-red-800 dark:text-red-200'
                  }`}
                >
                  {enrichNotice.text}
                </div>
              )}

              {/* Vùng 1: Tóm tắt chỉ số thực tế */}
              {agentId === 'packaging' && packagingGen?.ok && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240]">
                    <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                      Số mẫu caption
                    </div>
                    <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                      {pkgCaptions.length}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240]">
                    <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                      Độ dài cover_text
                    </div>
                    <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                      {countWords(pkgCoverText)} từ
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240]">
                    <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                      Số hashtag
                    </div>
                    <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                      {pkgHashtags.length}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240]">
                    <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                      Kiểm tra schema
                    </div>
                    <div
                      className={`text-sm font-bold font-mono mt-0.5 ${
                        packagingGen.metrics.validationErrorCount === 0
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-red-700 dark:text-red-300'
                      }`}
                    >
                      {packagingGen.metrics.validationErrorCount} lỗi
                    </div>
                  </div>
                </div>
              )}

              {agentId === 'post_publisher' && publisherGen?.ok && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240]">
                    <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                      Nguồn ghép
                    </div>
                    <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                      Bước {publisherGen.metrics.sourcesUsed.join(' + ')}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240]">
                    <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                      pre_publish_checks
                    </div>
                    <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                      {pubChecks.length} mục
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240]">
                    <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                      Số hashtag
                    </div>
                    <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                      {pubHashtags.length}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240]">
                    <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                      Kiểm tra schema
                    </div>
                    <div
                      className={`text-sm font-bold font-mono mt-0.5 ${
                        publisherGen.metrics.validationErrorCount === 0
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-red-700 dark:text-red-300'
                      }`}
                    >
                      {publisherGen.metrics.validationErrorCount} lỗi
                    </div>
                  </div>
                </div>
              )}

              {/* Cảnh báo fallback / thiếu QA / thiếu cta */}
              {warnings.length > 0 && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#1C222D] border border-amber-200/80 dark:border-amber-500/30 space-y-1 text-xs text-amber-900 dark:text-amber-200">
                  {warnings.map((w, idx) => (
                    <div key={idx} className="flex items-start gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Vùng 2: Tabs trực quan + JSON thô */}
              <div className="border-b border-slate-200 dark:border-[#2A3240] flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 overflow-x-auto">
                  <button
                    type="button"
                    onClick={() => setActiveTab('primary')}
                    className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                      activeTab === 'primary'
                        ? 'border-emerald-600 text-emerald-700 dark:text-emerald-300'
                        : 'border-transparent text-slate-600 dark:text-[#8B98AB] hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>{agentId === 'packaging' ? 'Caption & Hook A/B' : 'Gói đăng bài'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('secondary')}
                    className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                      activeTab === 'secondary'
                        ? 'border-emerald-600 text-emerald-700 dark:text-emerald-300'
                        : 'border-transparent text-slate-600 dark:text-[#8B98AB] hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {agentId === 'packaging' ? (
                      <MessageSquare className="w-3.5 h-3.5" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {agentId === 'packaging' ? 'Cover, Hashtag & CTA' : 'Checklist & Đăng chéo'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('json')}
                    className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                      activeTab === 'json'
                        ? 'border-emerald-600 text-emerald-700 dark:text-emerald-300'
                        : 'border-transparent text-slate-600 dark:text-[#8B98AB] hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    <span>JSON thô</span>
                  </button>
                </div>

                {activeTab === 'json' && (
                  <button
                    type="button"
                    onClick={() => void handleCopyText(rawJsonText, 'json')}
                    className="mb-1 inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium border border-slate-300 dark:border-[#394457] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#252E3D] shrink-0"
                  >
                    {copiedKey === 'json' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedKey === 'json' ? 'Đã chép' : 'Sao chép JSON'}</span>
                  </button>
                )}
              </div>

              {copyError && (
                <div className="text-xs text-red-700 dark:text-red-300">{copyError}</div>
              )}

              {/* Tab Content: Bước 5 Packaging */}
              {agentId === 'packaging' && activeTab === 'primary' && (
                <div className="space-y-3">
                  {pkgHookVariants.length > 0 && (
                    <div className="p-3 rounded-xl bg-indigo-50/60 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 space-y-1.5">
                      <div className="text-xs font-semibold text-indigo-900 dark:text-indigo-200">
                        Biến thể Hook A/B (AI hoàn thiện ·{' '}
                        {offlineMeta.aiModelUsed || aiTier})
                      </div>
                      <ul className="list-disc pl-5 text-xs text-slate-800 dark:text-slate-200 space-y-1">
                        {pkgHookVariants.map((h, i) => (
                          <li key={i}>{h}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {pkgCaptions.map((cap, idx) => (
                    <div
                      key={idx}
                      className="p-3.5 rounded-xl bg-white dark:bg-[#0D1117] border border-slate-200 dark:border-[#2A3240] space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                          {CAPTION_ANGLE_LABELS[idx] || `Mẫu caption ${idx + 1}`}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyText(cap, `cap_${idx}`)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1C222D]"
                        >
                          {copiedKey === `cap_${idx}` ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{copiedKey === `cap_${idx}` ? 'Đã chép' : 'Chép'}</span>
                        </button>
                      </div>
                      <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                        {cap}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {agentId === 'packaging' && activeTab === 'secondary' && (
                <div className="space-y-3 text-xs">
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] space-y-1">
                    <div className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                      Chữ trên ảnh bìa 9:16 (cover_text · {countWords(pkgCoverText)} từ)
                    </div>
                    <div className="text-base font-bold text-slate-900 dark:text-slate-100">
                      {pkgCoverText}
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl bg-white dark:bg-[#0D1117] border border-slate-200 dark:border-[#2A3240] space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                      <Hash className="w-3.5 h-3.5" />
                      <span>Hashtags / Từ khóa ({pkgHashtags.length})</span>
                    </div>
                    <p className="font-mono text-slate-800 dark:text-slate-200 leading-relaxed">
                      {pkgHashtags.join(' ')}
                    </p>
                  </div>

                  <div className="p-3.5 rounded-xl bg-white dark:bg-[#0D1117] border border-slate-200 dark:border-[#2A3240] space-y-1">
                    <div className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                      Câu hỏi thảo luận (discussion_question)
                    </div>
                    <p className="text-slate-800 dark:text-slate-200">{pkgDiscussionQuestion}</p>
                  </div>

                  <div className="p-3.5 rounded-xl bg-white dark:bg-[#0D1117] border border-slate-200 dark:border-[#2A3240] space-y-1">
                    <div className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                      Bình luận ghim (pinned_or_first_comment)
                    </div>
                    <p className="text-slate-800 dark:text-slate-200">{pkgFirstComment}</p>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] space-y-1">
                    <div className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                      Căn cứ đóng gói (rationale)
                    </div>
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                      {pkgRationale}
                    </p>
                  </div>
                </div>
              )}

              {/* Tab Content: Bước 7b Post Publisher */}
              {agentId === 'post_publisher' && activeTab === 'primary' && (
                <div className="space-y-3 text-xs">
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] space-y-1">
                    <div className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                      Tóm tắt gói đăng bài (publish_summary)
                    </div>
                    <p className="text-slate-800 dark:text-slate-200 leading-relaxed">
                      {pubSummary}
                    </p>
                  </div>

                  <div className="p-3.5 rounded-xl bg-white dark:bg-[#0D1117] border border-slate-200 dark:border-[#2A3240] space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                        Tiêu đề / Hook chốt (final_title_or_hook)
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyText(pubTitle, 'pub_title')}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1C222D]"
                      >
                        {copiedKey === 'pub_title' ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedKey === 'pub_title' ? 'Đã chép' : 'Chép'}</span>
                      </button>
                    </div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {pubTitle}
                    </p>
                  </div>

                  <div className="p-3.5 rounded-xl bg-white dark:bg-[#0D1117] border border-slate-200 dark:border-[#2A3240] space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                        Caption chốt (final_caption)
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyText(pubCaption, 'pub_caption')}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1C222D]"
                      >
                        {copiedKey === 'pub_caption' ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedKey === 'pub_caption' ? 'Đã chép' : 'Chép'}</span>
                      </button>
                    </div>
                    <p className="text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                      {pubCaption}
                    </p>
                    <p className="font-mono text-slate-600 dark:text-slate-400 pt-1">
                      {pubHashtags.join(' ')}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3.5 rounded-xl bg-white dark:bg-[#0D1117] border border-slate-200 dark:border-[#2A3240] space-y-1">
                      <div className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                        Bình luận đầu tiên (first_comment)
                      </div>
                      <p className="text-slate-800 dark:text-slate-200">{pubFirstComment}</p>
                    </div>
                    <div className="p-3.5 rounded-xl bg-white dark:bg-[#0D1117] border border-slate-200 dark:border-[#2A3240] space-y-1">
                      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                        <Clock className="w-3.5 h-3.5" />
                        <span>Khung giờ vàng (best_posting_window)</span>
                      </div>
                      <p className="text-slate-800 dark:text-slate-200">{pubBestWindow}</p>
                    </div>
                  </div>
                </div>
              )}

              {agentId === 'post_publisher' && activeTab === 'secondary' && (
                <div className="space-y-3 text-xs">
                  <div className="p-3.5 rounded-xl bg-white dark:bg-[#0D1117] border border-slate-200 dark:border-[#2A3240] space-y-2">
                    <div className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                      Checklist trước khi đăng (pre_publish_checks · {pubChecks.length} mục)
                    </div>
                    <ul className="space-y-1.5">
                      {pubChecks.map((chk, idx) => (
                        <li
                          key={idx}
                          className="flex items-start gap-2 text-slate-700 dark:text-slate-300"
                        >
                          <span className="font-mono text-[11px] text-slate-400 mt-0.5">
                            {idx + 1}.
                          </span>
                          <span>{chk}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] space-y-1">
                    <div className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                      Ghi chú đăng chéo (cross_post_notes)
                    </div>
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                      {pubCrossPostNotes}
                    </p>
                  </div>

                  {assumptions.length > 0 && (
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] space-y-1.5">
                      <div className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-[#8B98AB]">
                        Ghi nhận nguồn &amp; giả định (assumptions)
                      </div>
                      <ul className="list-disc pl-5 text-slate-600 dark:text-slate-300 space-y-1">
                        {assumptions.map((a, idx) => (
                          <li key={idx}>{a}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* Tab Content: JSON thô */}
              {activeTab === 'json' && (
                <pre className="p-3.5 rounded-xl bg-slate-900 dark:bg-[#0D1117] border border-slate-800 dark:border-[#2A3240] text-[11px] font-mono text-slate-100 overflow-x-auto max-h-[420px] whitespace-pre-wrap">
                  {rawJsonText}
                </pre>
              )}
            </>
          )}
        </div>

        {/* Banner lỗi lưu luôn hiển thị ngay trên thanh Footer (không bị khuất khi cuộn) */}
        {saveError && (
          <div
            role="alert"
            data-testid="wave2-save-error-banner"
            className="mx-5 mb-2.5 p-3 rounded-lg bg-red-50 dark:bg-red-500/15 border border-red-300 dark:border-red-500/40 text-xs text-red-800 dark:text-red-200 flex items-start gap-2 shrink-0"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
            <div className="min-w-0 flex-1 break-words space-y-1.5">
              <div>
                <strong className="font-semibold">Lưu bản nháp thất bại: </strong>
                <span>{saveError}</span>
              </div>
              {saveIsQuotaExhausted && rawJsonText && (
                <button
                  type="button"
                  onClick={() => void handleCopyText(rawJsonText, 'quota_copy_json')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-white dark:bg-[#0D1117] border border-red-300 dark:border-red-500/40 text-red-800 dark:text-red-200 hover:bg-red-100 dark:hover:bg-red-500/20"
                >
                  {copiedKey === 'quota_copy_json' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedKey === 'quota_copy_json' ? 'Đã sao chép JSON' : 'Copy JSON tạm'}</span>
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setSaveError(null);
                setSaveIsQuotaExhausted(false);
              }}
              className="p-0.5 rounded text-red-600 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-500/20 shrink-0"
              aria-label="Ẩn thông báo lỗi"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#0D1117]/60 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="text-[11px] text-slate-500 dark:text-[#8B98AB] flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              Mặc định lưu thành phiên bản <strong>draft</strong> (không ghi đè bản{' '}
              <strong>approved</strong>)
              {offlineMeta.sourceScriptVersion ? ` · Nguồn Bước 4 v${offlineMeta.sourceScriptVersion}` : ''}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isSaving || isEnriching}
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-[#394457] hover:bg-slate-100 dark:hover:bg-[#252E3D] disabled:opacity-40"
            >
              Đóng
            </button>
            {!missingStep4 && finalOutput && onSaveSingleOutput && (
              <button
                type="button"
                data-testid="wave2-save-draft-button"
                disabled={isSaving || isEnriching}
                onClick={() => void handleSave()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
              >
                {isSaving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>{isSaving ? 'Đang lưu...' : 'Lưu bản nháp (draft)'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
