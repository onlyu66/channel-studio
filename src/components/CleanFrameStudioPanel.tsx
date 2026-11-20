import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  Maximize2,
  RefreshCw,
  ShieldCheck,
  Type,
  Upload,
  Wand2,
  AlertCircle
} from 'lucide-react';
import {
  AgentOutput,
  CalendarItem,
  Channel,
  DriveMediaAsset
} from '../types/domain';
import {
  buildCleanFrameJsonFromChannelOutputs,
  CleanFrameEngineProvider,
  CleanFrameImageSize,
  CleanSceneFrame,
  formatAllCleanPromptsForCopy,
  formatAllVideoPromptsForCopy,
  mapCleanFrameToChannelSlotKey,
  SupportedAspectRatio,
  syncImageAndVideoStoryboards
} from '../utils/cleanFrameStoryboard';
import { fetchWithFirebaseAuth } from '../firebase';
import { readResponseJsonSafe } from '../utils/safeHttpJson';

interface CleanFrameGenerationState {
  status: 'idle' | 'loading' | 'success' | 'error';
  imageUrl?: string;
  queueInfo?: string;
  error?: string;
  modelUsed?: string;
}

export interface CleanFrameStudioPanelProps {
  channel: Channel;
  item: CalendarItem;
  imageOutput: AgentOutput | null;
  videoOutput: AgentOutput | null;
  assets: DriveMediaAsset[];
  allowGeminiImageApi: boolean;
  resolveAssetPreviewUrl: (asset: DriveMediaAsset | null | undefined) => string | null;
  onRegisterAssetWithBlob: (params: {
    slotKey: string;
    sceneNumber: number | null;
    kind: DriveMediaAsset['kind'];
    source: DriveMediaAsset['source'];
    fileName: string;
    mimeType: string;
    blob: Blob;
    promptUsed?: string;
    modelUsed?: string;
    estimatedCostUsd?: number;
  }) => Promise<DriveMediaAsset>;
  onOpenCanvasForSlot: (slotKey: string) => void;
  onOpenLightbox: (asset: DriveMediaAsset) => void;
  onLedgerSpendUpdate?: (spentUsd: number) => void;
  onStatusBanner: (banner: { type: 'success' | 'error' | 'info'; text: string } | null) => void;
}

async function copyToClipboardSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export const CleanFrameStudioPanel: React.FC<CleanFrameStudioPanelProps> = ({
  channel,
  item,
  imageOutput,
  videoOutput,
  assets,
  allowGeminiImageApi,
  resolveAssetPreviewUrl,
  onRegisterAssetWithBlob,
  onOpenCanvasForSlot,
  onOpenLightbox,
  onLedgerSpendUpdate,
  onStatusBanner
}) => {
  const autoSynced = useMemo(
    () => buildCleanFrameJsonFromChannelOutputs(imageOutput, videoOutput),
    [imageOutput, videoOutput]
  );

  const [rawImageJson, setRawImageJson] = useState<string>(autoSynced.rawImageJson);
  const [rawVideoJson, setRawVideoJson] = useState<string>(autoSynced.rawVideoJson);
  const [hasManualEdit, setHasManualEdit] = useState<boolean>(false);

  const [viewMode, setViewMode] = useState<'storyboard' | 'audit'>('storyboard');
  const [showJsonEditor, setShowJsonEditor] = useState<boolean>(false);
  const [activeJsonTab, setActiveJsonTab] = useState<'image' | 'video'>('image');
  const [provider, setProvider] = useState<CleanFrameEngineProvider>(
    allowGeminiImageApi ? 'gemini' : 'free-horde'
  );
  const [imageSize, setImageSize] = useState<CleanFrameImageSize>('1K');
  const [aspectRatioOverride, setAspectRatioOverride] = useState<'auto' | SupportedAspectRatio>(
    'auto'
  );
  const [frameStates, setFrameStates] = useState<Record<string, CleanFrameGenerationState>>({});
  const [isGeneratingAll, setIsGeneratingAll] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Tự động đồng bộ lại khi người dùng chuyển mục lịch hoặc khi Agent 6a/6b có kết quả mới
  useEffect(() => {
    if (!hasManualEdit) {
      setRawImageJson(autoSynced.rawImageJson);
      setRawVideoJson(autoSynced.rawVideoJson);
    }
  }, [autoSynced.rawImageJson, autoSynced.rawVideoJson, hasManualEdit]);

  // Reset khi đổi sang mục lịch khác
  useEffect(() => {
    setHasManualEdit(false);
    setRawImageJson(autoSynced.rawImageJson);
    setRawVideoJson(autoSynced.rawVideoJson);
    setFrameStates({});
  }, [item.id]);

  const synced = useMemo(
    () => syncImageAndVideoStoryboards(rawImageJson, rawVideoJson),
    [rawImageJson, rawVideoJson]
  );

  const effectiveAspectRatio: SupportedAspectRatio =
    aspectRatioOverride === 'auto' ? synced.aspectRatio : aspectRatioOverride;

  const markCopied = useCallback((key: string) => {
    setCopiedId(key);
    setTimeout(() => {
      setCopiedId((prev) => (prev === key ? null : prev));
    }, 1800);
  }, []);

  const handleResyncFromAgents = () => {
    setHasManualEdit(false);
    setRawImageJson(autoSynced.rawImageJson);
    setRawVideoJson(autoSynced.rawVideoJson);
    onStatusBanner({
      type: 'info',
      text: 'Đã đồng bộ lại JSON Ảnh (6a) và Video Motion (6b) mới nhất từ Channel Studio.'
    });
  };

  const pollAiHordeUntilDone = useCallback(
    async (frameId: string, jobId: string): Promise<{ dataUrl: string; mimeType: string; modelUsed: string }> => {
      const maxAttempts = 45;
      let consecutiveTransientErrors = 0;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (!isMountedRef.current) {
          throw new Error('Đã hủy theo dõi tiến trình tạo ảnh.');
        }
        await new Promise((resolve) => setTimeout(resolve, 2500));
        const res = await fetchWithFirebaseAuth(
          `/api/media/image/horde-status/${encodeURIComponent(jobId)}`,
          { method: 'GET' }
        );
        const parsed = await readResponseJsonSafe<{
          done?: boolean;
          transientRetry?: boolean;
          queuePosition?: number;
          waitTime?: number;
          dataUrl?: string;
          mimeType?: string;
          modelUsed?: string;
          error?: string;
        }>(res, 'AI Horde');

        if (!parsed.ok) {
          if ((parsed.isTransient || parsed.isHtml) && consecutiveTransientErrors < 3) {
            consecutiveTransientErrors += 1;
            continue;
          }
          throw new Error(parsed.error);
        }

        consecutiveTransientErrors = 0;
        const data = parsed.data;
        if (!res.ok) {
          throw new Error(data.error || `Kiểm tra AI Horde thất bại (HTTP ${res.status}).`);
        }
        if (data.done && data.dataUrl) {
          return {
            dataUrl: data.dataUrl,
            mimeType: data.mimeType || 'image/webp',
            modelUsed: data.modelUsed || 'ai-horde-community'
          };
        }
        setFrameStates((prev) => ({
          ...prev,
          [frameId]: {
            status: 'loading',
            queueInfo: data.transientRetry
              ? 'Đang kết nối lại AI Horde...'
              : `Hàng đợi #${data.queuePosition ?? 0} · ~${data.waitTime ?? 0}s`
          }
        }));
      }
      throw new Error('AI Horde quá thời gian chờ. Hãy thử lại hoặc sao chép Prompt sang Gemini Web.');
    },
    []
  );

  const handleGenerateSingleFrame = useCallback(
    async (frame: CleanSceneFrame) => {
      const slotKey = mapCleanFrameToChannelSlotKey(frame);
      const targetRatio =
        aspectRatioOverride === 'auto' ? frame.aspectRatio : aspectRatioOverride;

      setFrameStates((prev) => ({
        ...prev,
        [frame.id]: {
          status: 'loading',
          queueInfo: provider === 'free-horde' ? 'Đang gửi tới AI Horde ($0)...' : 'Đang tạo ảnh Gemini...'
        }
      }));

      try {
        const res = await fetchWithFirebaseAuth('/api/media/image', {
          method: 'POST',
          body: JSON.stringify({
            channelId: channel.id,
            itemId: item.id,
            slotKey,
            sceneNumber: frame.sceneNumber,
            aspectRatio: targetRatio,
            imageSize,
            provider,
            promptEn: frame.cleanPrompt
          })
        });

        const parsed = await readResponseJsonSafe<{
          pending?: boolean;
          jobId?: string;
          dataUrl?: string;
          mimeType?: string;
          modelUsed?: string;
          estimatedCostUsd?: number;
          channelLedger?: { spentUsd?: number };
          error?: string;
        }>(res, provider === 'free-horde' ? 'AI Horde' : 'Gemini Image API');

        if (!parsed.ok) {
          throw new Error(parsed.error);
        }

        const data = parsed.data;
        if (!res.ok) {
          throw new Error(data.error || `Lỗi tạo ảnh (HTTP ${res.status}).`);
        }

        let finalDataUrl = data.dataUrl || '';
        let finalMime = data.mimeType || 'image/png';
        let finalModel = data.modelUsed || (provider === 'free-horde' ? 'ai-horde-community' : 'gemini-nano-banana-2.1');

        if (data.pending && data.jobId) {
          const hordeResult = await pollAiHordeUntilDone(frame.id, data.jobId);
          finalDataUrl = hordeResult.dataUrl;
          finalMime = hordeResult.mimeType;
          finalModel = hordeResult.modelUsed;
        }

        if (!finalDataUrl) {
          throw new Error('Không nhận được dữ liệu ảnh từ máy chủ.');
        }

        const blob = await (await fetch(finalDataUrl)).blob();
        const ext = finalMime.includes('webp') ? 'webp' : finalMime.includes('jpeg') ? 'jpg' : 'png';

        await onRegisterAssetWithBlob({
          slotKey,
          sceneNumber: frame.sceneNumber,
          kind: 'image',
          source: 'api_generated',
          fileName: `${slotKey}_cleanframe.${ext}`,
          mimeType: finalMime,
          blob,
          promptUsed: frame.cleanPrompt,
          modelUsed: finalModel,
          estimatedCostUsd: data.estimatedCostUsd ?? 0
        });

        if (typeof data.channelLedger?.spentUsd === 'number' && onLedgerSpendUpdate) {
          onLedgerSpendUpdate(data.channelLedger.spentUsd);
        }

        if (isMountedRef.current) {
          setFrameStates((prev) => ({
            ...prev,
            [frame.id]: {
              status: 'success',
              imageUrl: finalDataUrl,
              modelUsed: finalModel
            }
          }));
          onStatusBanner({
            type: 'success',
            text: `CleanFrame Studio đã tạo "${frame.label}" và tự động nạp vào ô ${slotKey} (sẵn sàng cho Canvas chữ TV & Google Drive).`
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Lỗi không xác định khi tạo khung hình.';
        if (isMountedRef.current) {
          setFrameStates((prev) => ({
            ...prev,
            [frame.id]: {
              status: 'error',
              error: msg
            }
          }));
        }
      }
    },
    [
      aspectRatioOverride,
      channel.id,
      imageSize,
      item.id,
      onLedgerSpendUpdate,
      onRegisterAssetWithBlob,
      onStatusBanner,
      pollAiHordeUntilDone,
      provider
    ]
  );

  const handleGenerateAllFrames = async () => {
    if (isGeneratingAll || synced.frames.length === 0) return;
    setIsGeneratingAll(true);
    try {
      for (const frame of synced.frames) {
        await handleGenerateSingleFrame(frame);
      }
    } finally {
      if (isMountedRef.current) {
        setIsGeneratingAll(false);
      }
    }
  };

  const handleManualFrameUpload = async (frame: CleanSceneFrame, file: File) => {
    const slotKey = mapCleanFrameToChannelSlotKey(frame);
    try {
      await onRegisterAssetWithBlob({
        slotKey,
        sceneNumber: frame.sceneNumber,
        kind: 'image',
        source: 'manual_imported',
        fileName: file.name,
        mimeType: file.type || 'image/png',
        blob: file,
        promptUsed: frame.cleanPrompt,
        estimatedCostUsd: 0
      });
      onStatusBanner({
        type: 'success',
        text: `Đã nạp ảnh "${file.name}" vào ${frame.label} (${slotKey}) và đưa vào hàng đợi Google Drive.`
      });
    } catch (err) {
      onStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không thể nạp tệp ảnh.'
      });
    }
  };

  const handleCopyAllImagePrompts = async () => {
    const text = formatAllCleanPromptsForCopy(synced.frames, effectiveAspectRatio);
    if (await copyToClipboardSafe(text)) {
      markCopied('all-images');
    }
  };

  const handleCopyAllVideoPrompts = async () => {
    const text = formatAllVideoPromptsForCopy(synced.frames, effectiveAspectRatio);
    if (!text) return;
    if (await copyToClipboardSafe(text)) {
      markCopied('all-videos');
    }
  };

  const totalExcludedFields = useMemo(
    () =>
      synced.frames.reduce(
        (sum, f) => sum + f.excludedFields.length + (f.videoPrompt?.excludedFields.length ?? 0),
        0
      ),
    [synced.frames]
  );

  const filledChannelSlotsCount = useMemo(
    () =>
      synced.frames.filter((f) =>
        assets.some((a) => a.slotKey === mapCleanFrameToChannelSlotKey(f) && a.kind === 'image')
      ).length,
    [assets, synced.frames]
  );

  const framesWithVideoCount = useMemo(
    () => synced.frames.filter((f) => Boolean(f.videoPrompt)).length,
    [synced.frames]
  );

  return (
    <section
      data-testid="cleanframe-studio-panel"
      aria-label="CleanFrame Studio - Tạo ảnh & Motion Prompt sạch"
      className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 space-y-3.5"
    >
      {/* Header & View Mode Switch */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-bold text-slate-900 tracking-tight">
              CleanFrame Studio — Ảnh nền &amp; Motion Prompt sạch
            </h4>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 tabular-nums">
            <span>{synced.frames.length} khung hình</span>
            <span aria-hidden="true">·</span>
            <span>{filledChannelSlotsCount}/{synced.frames.length} đã nạp vào Kênh</span>
            <span aria-hidden="true">·</span>
            <span>{framesWithVideoCount} prompt chuyển động video</span>
            <span aria-hidden="true">·</span>
            <span className="text-emerald-700 font-medium">
              Đã tách {totalExcludedFields} trường chữ TV khỏi prompt
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div
            role="tablist"
            aria-label="Chế độ xem CleanFrame"
            className="inline-flex items-center rounded-lg bg-slate-100 p-0.5 border border-slate-200"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'storyboard'}
              data-testid="cleanframe-tab-storyboard"
              onClick={() => setViewMode('storyboard')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                viewMode === 'storyboard'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Khung hình ({synced.frames.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'audit'}
              data-testid="cleanframe-tab-audit"
              onClick={() => setViewMode('audit')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                viewMode === 'audit'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Kiểm tra Prompt ({totalExcludedFields})
            </button>
          </div>

          <button
            type="button"
            data-testid="cleanframe-toggle-json-btn"
            onClick={() => setShowJsonEditor((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0"
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>{showJsonEditor ? 'Ẩn JSON' : 'JSON 6a/6b'}</span>
          </button>

          <button
            type="button"
            data-testid="cleanframe-resync-btn"
            onClick={handleResyncFromAgents}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Đồng bộ 6a/6b</span>
          </button>
        </div>
      </div>

      {/* Toolbar: Engine, Resolution, Ratio & Batch Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-600">Engine:</span>
            <div className="inline-flex rounded-lg bg-white border border-slate-200 p-0.5">
              <button
                type="button"
                data-testid="cleanframe-engine-free"
                onClick={() => setProvider('free-horde')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  provider === 'free-horde'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                Miễn phí AI Horde ($0)
              </button>
              <button
                type="button"
                data-testid="cleanframe-engine-gemini"
                onClick={() => setProvider('gemini')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  provider === 'gemini'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                Gemini Image API
              </button>
            </div>
          </div>

          {provider === 'gemini' && (
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-600">Độ phân giải:</span>
              <div className="inline-flex rounded-lg bg-white border border-slate-200 p-0.5">
                {(['1K', '2K', '4K'] as CleanFrameImageSize[]).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => setImageSize(sz)}
                    className={`px-2 py-1 rounded-md font-mono text-[11px] font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                      imageSize === sz
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center gap-1.5">
            <label htmlFor="cleanframe-ratio-select" className="text-[11px] font-semibold text-slate-600">
              Tỷ lệ:
            </label>
            <select
              id="cleanframe-ratio-select"
              value={aspectRatioOverride}
              onChange={(e) =>
                setAspectRatioOverride(e.target.value as 'auto' | SupportedAspectRatio)
              }
              className="px-2 py-1 rounded-md border border-slate-300 bg-white text-[11px] font-mono text-slate-800"
            >
              <option value="auto">Tự động ({synced.aspectRatio})</option>
              <option value="9:16">9:16 (Dọc)</option>
              <option value="16:9">16:9 (Ngang)</option>
              <option value="3:4">3:4 (Chân dung)</option>
              <option value="4:3">4:3</option>
              <option value="1:1">1:1 (Vuông)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={synced.frames.length === 0}
            data-testid="cleanframe-copy-all-images-btn"
            onClick={() => void handleCopyAllImagePrompts()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-50 text-xs font-semibold text-slate-800 whitespace-nowrap shrink-0"
          >
            {copiedId === 'all-images' ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copiedId === 'all-images' ? 'Đã chép Ảnh' : 'Chép tất cả Prompt Ảnh'}</span>
          </button>

          {framesWithVideoCount > 0 && (
            <button
              type="button"
              data-testid="cleanframe-copy-all-videos-btn"
              onClick={() => void handleCopyAllVideoPrompts()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-800 whitespace-nowrap shrink-0"
            >
              {copiedId === 'all-videos' ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Film className="w-3.5 h-3.5" />
              )}
              <span>{copiedId === 'all-videos' ? 'Đã chép Motion' : 'Chép tất cả Prompt Motion'}</span>
            </button>
          )}

          <button
            type="button"
            disabled={isGeneratingAll || synced.frames.length === 0}
            data-testid="cleanframe-generate-all-btn"
            onClick={() => void handleGenerateAllFrames()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap shrink-0"
          >
            {isGeneratingAll ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Wand2 className="w-3.5 h-3.5" />
            )}
            <span>
              {isGeneratingAll
                ? 'Đang tạo hàng loạt...'
                : provider === 'free-horde'
                  ? 'Tạo tất cả ($0)'
                  : 'Tạo tất cả (Gemini)'}
            </span>
          </button>
        </div>
      </div>

      {/* Collapsible Dual JSON Editor */}
      {showJsonEditor && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-lg bg-white border border-slate-200 p-0.5">
              <button
                type="button"
                onClick={() => setActiveJsonTab('image')}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 ${
                  activeJsonTab === 'image'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                JSON Ảnh (Agent 6a)
              </button>
              <button
                type="button"
                onClick={() => setActiveJsonTab('video')}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 ${
                  activeJsonTab === 'video'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                JSON Video Motion (Agent 6b)
              </button>
            </div>
            <span className="text-[11px] text-slate-500">
              Tự động nạp từ Agent 6a/6b — bạn có thể dán hoặc tinh chỉnh JSON trực tiếp tại đây.
            </span>
          </div>

          <textarea
            rows={7}
            spellCheck={false}
            value={activeJsonTab === 'image' ? rawImageJson : rawVideoJson}
            onChange={(e) => {
              setHasManualEdit(true);
              if (activeJsonTab === 'image') {
                setRawImageJson(e.target.value);
              } else {
                setRawVideoJson(e.target.value);
              }
            }}
            placeholder={
              activeJsonTab === 'image'
                ? 'Dán JSON từ Agent 6a (chứa platform.cover_image & platform.scene_images)...'
                : 'Dán JSON từ Agent 6b (chứa platform.scene_clips)...'
            }
            className="w-full rounded-lg border border-slate-300 bg-white p-2.5 font-mono text-[11px] text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />

          {!synced.imageStatus.ok && rawImageJson.trim() && (
            <p className="text-xs text-rose-700 flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{synced.imageStatus.error}</span>
            </p>
          )}
          {synced.videoStatus.error && (
            <p className="text-xs text-amber-800 flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{synced.videoStatus.error}</span>
            </p>
          )}
        </div>
      )}

      {/* Empty State */}
      {synced.frames.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center space-y-2">
          <ImageIcon className="w-7 h-7 text-slate-400 mx-auto" />
          <p className="text-sm font-semibold text-slate-800">
            Chưa có dữ liệu khung hình từ Agent 6a hoặc Agent 6b
          </p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Hãy chạy bước <strong>6a. Tạo Ảnh</strong> hoặc <strong>6b. Tạo Video</strong> trước để CleanFrame Studio tự động nạp toàn bộ khung hình, hoặc bấm <strong>JSON 6a/6b</strong> ở trên để dán JSON thủ công.
          </p>
        </div>
      ) : viewMode === 'storyboard' ? (
        /* Storyboard Grid View */
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {synced.frames.map((frame) => {
            const slotKey = mapCleanFrameToChannelSlotKey(frame);
            const matchedAsset = assets.find((a) => a.slotKey === slotKey && a.kind === 'image') || null;
            const channelPreviewUrl = resolveAssetPreviewUrl(matchedAsset);
            const genState = frameStates[frame.id] || { status: 'idle' };
            const displayImageUrl = genState.imageUrl || channelPreviewUrl;
            const isLoading = genState.status === 'loading';

            return (
              <article
                key={frame.id}
                data-testid={`cleanframe-card-${slotKey}`}
                className="rounded-lg border border-slate-200 bg-white overflow-hidden flex flex-col justify-between"
              >
                <div className="p-3 space-y-2.5">
                  {/* Card Header */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-bold text-slate-900 truncate">
                        {frame.label}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500 tabular-nums shrink-0">
                        {effectiveAspectRatio}
                        {frame.videoPrompt?.durationSec ? ` · ${frame.videoPrompt.durationSec}s` : ''}
                      </span>
                    </div>
                    {matchedAsset ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 whitespace-nowrap shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Đã nạp vào Kênh</span>
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-400 whitespace-nowrap shrink-0">
                        Chưa có ảnh
                      </span>
                    )}
                  </div>

                  {/* Image Preview Box */}
                  <div className="relative rounded-lg bg-slate-900/95 border border-slate-200 min-h-[140px] max-h-[210px] flex items-center justify-center overflow-hidden">
                    {isLoading ? (
                      <div className="flex flex-col items-center gap-1.5 py-8 text-slate-200 text-xs">
                        <Loader2 className="w-5 h-5 animate-spin text-indigo-400" />
                        <span>{genState.queueInfo || 'Đang vẽ khung hình sạch...'}</span>
                      </div>
                    ) : displayImageUrl ? (
                      <>
                        <img
                          src={displayImageUrl}
                          alt={frame.label}
                          referrerPolicy="no-referrer"
                          className="max-h-[208px] w-auto object-contain"
                        />
                        {matchedAsset && (
                          <button
                            type="button"
                            onClick={() => onOpenLightbox(matchedAsset)}
                            aria-label={`Phóng to ${frame.label}`}
                            className="absolute bottom-2 right-2 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-950/80 hover:bg-indigo-600 text-white text-[10px] font-semibold"
                          >
                            <Maximize2 className="w-3 h-3" />
                            <span>Xem lớn</span>
                          </button>
                        )}
                      </>
                    ) : (
                      <div className="flex flex-col items-center gap-1 py-8 text-slate-400 text-xs">
                        <ImageIcon className="w-5 h-5" />
                        <span>Chưa tạo khung hình ({slotKey})</span>
                      </div>
                    )}
                  </div>

                  {genState.status === 'error' && genState.error && (
                    <div className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] text-rose-800">
                      {genState.error}
                    </div>
                  )}

                  {/* Clean Sanitized Image Prompt */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-700">
                        Prompt Ảnh sạch (Zero-Text)
                      </span>
                      <span className="text-emerald-700 font-medium tabular-nums">
                        Đã lọc {frame.excludedFields.length} trường chữ
                      </span>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded-md p-2">
                      <p
                        className="text-[11px] font-mono leading-relaxed text-slate-700 line-clamp-3"
                        title={frame.cleanPrompt}
                      >
                        {frame.cleanPrompt}
                      </p>
                    </div>
                  </div>

                  {/* Paired Video Motion Prompt */}
                  {frame.videoPrompt && (
                    <div className="space-y-1 pt-1 border-t border-slate-100">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-violet-800 flex items-center gap-1">
                          <Film className="w-3 h-3" />
                          <span>Prompt Chuyển động Video (6b)</span>
                        </span>
                        {frame.videoPrompt.durationSec && (
                          <span className="font-mono text-slate-500 tabular-nums">
                            {frame.videoPrompt.durationSec}s
                          </span>
                        )}
                      </div>
                      <div className="bg-violet-50/40 border border-violet-200/80 rounded-md p-2">
                        <p
                          className="text-[11px] font-mono leading-relaxed text-slate-700 line-clamp-2"
                          title={frame.videoPrompt.cleanMotionPrompt}
                        >
                          {frame.videoPrompt.cleanMotionPrompt}
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Card Actions */}
                <div className="px-3 py-2.5 bg-slate-50 border-t border-slate-100 grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={isLoading}
                    data-testid={`cleanframe-gen-btn-${slotKey}`}
                    onClick={() => void handleGenerateSingleFrame(frame)}
                    className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-h-[32px] rounded-md bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-[11px] font-semibold whitespace-nowrap"
                  >
                    {isLoading ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Wand2 className="w-3 h-3" />
                    )}
                    <span>{provider === 'free-horde' ? 'Tạo ($0)' : 'Tạo Gemini'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      if (await copyToClipboardSafe(frame.cleanPrompt)) {
                        markCopied(`img-${frame.id}`);
                      }
                    }}
                    className="inline-flex items-center justify-center gap-1 px-2 py-1.5 min-h-[32px] rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700 whitespace-nowrap"
                  >
                    {copiedId === `img-${frame.id}` ? (
                      <Check className="w-3 h-3 text-emerald-600" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>{copiedId === `img-${frame.id}` ? 'Đã chép' : 'Prompt Ảnh'}</span>
                  </button>

                  {frame.videoPrompt && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (await copyToClipboardSafe(frame.videoPrompt!.cleanMotionPrompt)) {
                          markCopied(`vid-${frame.id}`);
                        }
                      }}
                      className="inline-flex items-center justify-center gap-1 px-2 py-1.5 min-h-[32px] rounded-md border border-violet-300 bg-white hover:bg-violet-50 text-[11px] font-semibold text-violet-800 whitespace-nowrap"
                    >
                      {copiedId === `vid-${frame.id}` ? (
                        <Check className="w-3 h-3 text-emerald-600" />
                      ) : (
                        <Film className="w-3 h-3" />
                      )}
                      <span>{copiedId === `vid-${frame.id}` ? 'Đã chép' : 'Prompt Motion'}</span>
                    </button>
                  )}

                  <label className="inline-flex items-center justify-center gap-1 px-2 py-1.5 min-h-[32px] rounded-md border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-[11px] font-semibold text-emerald-800 cursor-pointer whitespace-nowrap">
                    <Upload className="w-3 h-3" />
                    <span>Nhập ảnh</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleManualFrameUpload(frame, f);
                        e.target.value = '';
                      }}
                    />
                  </label>

                  {matchedAsset && (
                    <>
                      <button
                        type="button"
                        onClick={() => onOpenCanvasForSlot(slotKey)}
                        className="inline-flex items-center justify-center gap-1 px-2 py-1.5 min-h-[32px] rounded-md bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold whitespace-nowrap"
                      >
                        <Type className="w-3 h-3" />
                        <span>Chèn chữ TV</span>
                      </button>

                      {displayImageUrl && (
                        <a
                          href={displayImageUrl}
                          download={`${slotKey}_cleanframe.png`}
                          className="inline-flex items-center justify-center gap-1 px-2 py-1.5 min-h-[32px] rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700 whitespace-nowrap"
                        >
                          <Download className="w-3 h-3" />
                          <span>Tải</span>
                        </a>
                      )}
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        /* Prompt Audit View */
        <div data-testid="cleanframe-audit-view" className="space-y-3">
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2.5 flex items-start gap-2.5 text-xs text-emerald-950">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <p>
              Mọi trường chữ tiếng Việt (<code>overlay_text_vi</code>, <code>spoken_line_vi</code>,{' '}
              <code>on_screen_caption_vi</code>) và ghi chú bố cục đều được tách hoàn toàn trước khi gửi tới mô hình vẽ ảnh/video để tránh lỗi vỡ chữ trên hình.
            </p>
          </div>

          <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
            {synced.frames.map((frame) => {
              const allExcluded = [
                ...frame.excludedFields,
                ...(frame.videoPrompt?.excludedFields ?? [])
              ];
              return (
                <div key={frame.id} className="p-3 grid grid-cols-1 lg:grid-cols-12 gap-3">
                  <div className="lg:col-span-7 space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                      <Layers className="w-3.5 h-3.5 text-indigo-600" />
                      <span>{frame.label} — Prompt gửi đi</span>
                    </div>
                    <pre className="whitespace-pre-wrap font-mono text-[11px] text-slate-700 bg-slate-50 border border-slate-200 rounded-md p-2.5">
                      {frame.cleanPrompt}
                    </pre>
                  </div>
                  <div className="lg:col-span-5 space-y-1.5">
                    <span className="text-xs font-bold text-slate-700">
                      Trường đã tách bỏ ({allExcluded.length})
                    </span>
                    {allExcluded.length === 0 ? (
                      <p className="text-xs text-slate-500">Không có trường chữ thừa cần tách.</p>
                    ) : (
                      <ul className="space-y-1.5">
                        {allExcluded.map((ex, i) => (
                          <li
                            key={`${frame.id}-${ex.key}-${i}`}
                            className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px]"
                          >
                            <span className="font-mono font-semibold text-rose-700">{ex.key}:</span>{' '}
                            <span className="text-slate-700">{ex.value}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};
