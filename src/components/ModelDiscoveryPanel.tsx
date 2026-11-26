import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  Image as ImageIcon,
  KeyRound,
  Music2,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Volume2,
  Zap
} from 'lucide-react';
import { fetchWithFirebaseAuth } from '../firebase';
import {
  AgentModelTier,
  DiscoveredGeminiModel,
  DiscoveryModelTier,
  GeminiModelsDiscoveryResponse,
  SystemStatusResponse,
  TierModelRecommendation
} from '../types/domain';

interface ModelDiscoveryPanelProps {
  statusData?: SystemStatusResponse | null;
  onRefreshStatus?: () => Promise<void>;
}

type CategoryFilter =
  | 'text_agent'
  | 'image_gen'
  | 'tts_voice'
  | 'music_gen'
  | 'media_or_specialized'
  | 'all';

interface TierPingResult {
  loading: boolean;
  ok?: boolean;
  message?: string;
}

const TIER_ORDER: DiscoveryModelTier[] = [
  'MODEL_PRO',
  'MODEL_FLASH',
  'MODEL_LITE',
  'MODEL_IMAGE',
  'MODEL_TTS',
  'MODEL_MUSIC'
];

const TEXT_TIERS: AgentModelTier[] = ['MODEL_PRO', 'MODEL_FLASH', 'MODEL_LITE'];

const TIER_META: Record<
  DiscoveryModelTier,
  {
    shortLabel: string;
    pingParam?: 'pro' | 'flash' | 'lite';
    badgeClass: string;
    cardAccentClass: string;
    activeChipClass: string;
  }
> = {
  MODEL_PRO: {
    shortLabel: 'PRO',
    pingParam: 'pro',
    badgeClass:
      'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-500/35',
    cardAccentClass: 'border-blue-200/80 dark:border-blue-500/30',
    activeChipClass: 'bg-blue-600'
  },
  MODEL_FLASH: {
    shortLabel: 'FLASH',
    pingParam: 'flash',
    badgeClass:
      'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/35',
    cardAccentClass: 'border-emerald-200/80 dark:border-emerald-500/30',
    activeChipClass: 'bg-emerald-600'
  },
  MODEL_LITE: {
    shortLabel: 'LITE',
    pingParam: 'lite',
    badgeClass:
      'bg-slate-100 dark:bg-slate-500/20 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-500/40',
    cardAccentClass: 'border-slate-200 dark:border-[#2A3240]',
    activeChipClass: 'bg-slate-700'
  },
  MODEL_IMAGE: {
    shortLabel: 'ẢNH',
    badgeClass:
      'bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-500/35',
    cardAccentClass: 'border-violet-200/80 dark:border-violet-500/30',
    activeChipClass: 'bg-violet-600'
  },
  MODEL_TTS: {
    shortLabel: 'TTS',
    badgeClass:
      'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-500/35',
    cardAccentClass: 'border-indigo-200/80 dark:border-indigo-500/30',
    activeChipClass: 'bg-indigo-600'
  },
  MODEL_MUSIC: {
    shortLabel: 'NHẠC',
    badgeClass:
      'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/35',
    cardAccentClass: 'border-amber-200/80 dark:border-amber-500/30',
    activeChipClass: 'bg-amber-600'
  }
};

function formatTokenCount(n: number | null | undefined): string {
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return '—';
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    const rounded = Math.round(m * 10) / 10;
    return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}M`;
  }
  if (n >= 1_000) {
    const k = n / 1_000;
    const rounded = Math.round(k * 10) / 10;
    return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}K`;
  }
  return String(n);
}

function formatTimeVN(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function ModelDiscoveryPanel({
  statusData,
  onRefreshStatus
}: ModelDiscoveryPanelProps) {
  const [data, setData] = useState<GeminiModelsDiscoveryResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [actionNotice, setActionNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [applying, setApplying] = useState<boolean>(false);

  const [copiedEnv, setCopiedEnv] = useState<boolean>(false);
  const [copiedModelId, setCopiedModelId] = useState<string | null>(null);
  const [showEnvSnippet, setShowEnvSnippet] = useState<boolean>(false);
  const [showAllModels, setShowAllModels] = useState<boolean>(false);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('text_agent');
  const [tierPings, setTierPings] = useState<Partial<Record<AgentModelTier, TierPingResult>>>({});

  const loadModels = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError('');
    try {
      const url = forceRefresh ? '/api/gemini/models?refresh=1' : '/api/gemini/models';
      const res = await fetchWithFirebaseAuth(url, { method: 'GET' });
      const body = (await res.json().catch(() => ({}))) as Partial<GeminiModelsDiscoveryResponse>;
      if (!res.ok || !body.ok) {
        setError(
          body.error || `Không thể tải danh sách model từ Gemini API (HTTP ${res.status}).`
        );
        return;
      }
      setData(body as GeminiModelsDiscoveryResponse);
    } catch (err) {
      setError(
        err instanceof Error
          ? `Lỗi kết nối khi quét model: ${err.message}`
          : 'Không thể kết nối tới máy chủ để quét danh sách model.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadModels(false);
  }, [loadModels]);

  const showNotice = useCallback((ok: boolean, text: string) => {
    setActionNotice({ ok, text });
    window.setTimeout(() => {
      setActionNotice((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  }, []);

  const applyTierSelection = async (
    payload:
      | { reset: true }
      | {
          modelPro?: string;
          modelFlash?: string;
          modelLite?: string;
          modelImage?: string;
          modelTts?: string;
          modelMusic?: string;
        },
    successMessage: string
  ) => {
    setApplying(true);
    try {
      const res = await fetchWithFirebaseAuth('/api/gemini/models/apply-tiers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || !body.ok) {
        showNotice(false, body.error || `Không thể cập nhật phân tầng model (HTTP ${res.status}).`);
        return;
      }
      if (onRefreshStatus) {
        await onRefreshStatus();
      }
      await loadModels(false);
      showNotice(true, successMessage);
    } catch (err) {
      showNotice(
        false,
        err instanceof Error ? err.message : 'Lỗi không xác định khi cập nhật phân tầng model.'
      );
    } finally {
      setApplying(false);
    }
  };

  const handleApplyAllRecommendations = async () => {
    if (!data) return;
    const recPro = data.recommendations.MODEL_PRO.recommendedModel;
    const recFlash = data.recommendations.MODEL_FLASH.recommendedModel;
    const recLite = data.recommendations.MODEL_LITE.recommendedModel;
    const recImage = data.recommendations.MODEL_IMAGE?.recommendedModel;
    const recTts = data.recommendations.MODEL_TTS?.recommendedModel;
    const recMusic = data.recommendations.MODEL_MUSIC?.recommendedModel;
    if (!recPro && !recFlash && !recLite && !recImage && !recTts && !recMusic) {
      showNotice(false, 'Chưa có gợi ý model khả dụng để áp dụng.');
      return;
    }
    await applyTierSelection(
      {
        modelPro: recPro || undefined,
        modelFlash: recFlash || undefined,
        modelLite: recLite || undefined,
        modelImage: recImage || undefined,
        modelTts: recTts || undefined,
        modelMusic: recMusic || undefined
      },
      'Đã áp dụng bộ model gợi ý khả dụng cho phiên hiện tại. Để lưu cố định sau khi khởi động lại, hãy cập nhật .env / Secrets.'
    );
  };

  const handleResetToEnv = async () => {
    await applyTierSelection(
      { reset: true },
      'Đã khôi phục toàn bộ phân tầng model về đúng giá trị cấu hình trong .env.'
    );
  };

  const handleAssignModelToTier = async (modelId: string, tier: DiscoveryModelTier) => {
    const payload =
      tier === 'MODEL_PRO'
        ? { modelPro: modelId }
        : tier === 'MODEL_FLASH'
          ? { modelFlash: modelId }
          : tier === 'MODEL_LITE'
            ? { modelLite: modelId }
            : tier === 'MODEL_IMAGE'
              ? { modelImage: modelId }
              : tier === 'MODEL_TTS'
                ? { modelTts: modelId }
                : { modelMusic: modelId };
    await applyTierSelection(
      payload,
      `Đã gán "${modelId}" làm ${tier} cho phiên hiện tại.`
    );
  };

  const handleCopyEnvSnippet = async () => {
    if (!data?.suggestedEnvSnippet) return;
    try {
      await navigator.clipboard.writeText(data.suggestedEnvSnippet);
      setCopiedEnv(true);
      window.setTimeout(() => setCopiedEnv(false), 2200);
    } catch {
      setShowEnvSnippet(true);
    }
  };

  const handleCopyModelId = async (modelId: string) => {
    try {
      await navigator.clipboard.writeText(modelId);
      setCopiedModelId(modelId);
      window.setTimeout(() => setCopiedModelId((prev) => (prev === modelId ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handlePingTier = async (tier: AgentModelTier) => {
    const pingParam = TIER_META[tier].pingParam;
    if (!pingParam) return;
    setTierPings((prev) => ({
      ...prev,
      [tier]: { loading: true, message: 'Đang kiểm tra...' }
    }));
    try {
      const res = await fetchWithFirebaseAuth('/api/gemini/ping', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelType: pingParam })
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        model?: string;
        latencyMs?: number;
        error?: string;
      };
      if (res.ok && body.ok) {
        setTierPings((prev) => ({
          ...prev,
          [tier]: {
            loading: false,
            ok: true,
            message: `OK (${body.latencyMs ?? 0}ms)`
          }
        }));
      } else {
        setTierPings((prev) => ({
          ...prev,
          [tier]: {
            loading: false,
            ok: false,
            message: body.error || `Lỗi HTTP ${res.status}`
          }
        }));
      }
    } catch (err) {
      setTierPings((prev) => ({
        ...prev,
        [tier]: {
          loading: false,
          ok: false,
          message: err instanceof Error ? err.message : 'Lỗi kết nối'
        }
      }));
    }
  };

  const imageGenCount = useMemo(() => {
    if (!data) return 0;
    if (typeof data.imageGenCount === 'number') return data.imageGenCount;
    return data.models.filter((m) => Boolean(m.isImageGenerationModel)).length;
  }, [data]);

  const ttsCount = useMemo(() => {
    if (!data) return 0;
    if (typeof data.ttsCount === 'number') return data.ttsCount;
    return data.models.filter((m) => Boolean(m.isTtsModel)).length;
  }, [data]);

  const musicCount = useMemo(() => {
    if (!data) return 0;
    if (typeof data.musicCount === 'number') return data.musicCount;
    return data.models.filter((m) => Boolean(m.isMusicModel)).length;
  }, [data]);

  const filteredModels = useMemo(() => {
    if (!data?.models) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.models.filter((m) => {
      if (categoryFilter === 'image_gen') {
        if (!m.isImageGenerationModel) return false;
      } else if (categoryFilter === 'tts_voice') {
        if (!m.isTtsModel) return false;
      } else if (categoryFilter === 'music_gen') {
        if (!m.isMusicModel) return false;
      } else if (categoryFilter !== 'all' && m.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        m.id.toLowerCase().includes(q) ||
        m.displayName.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q)
      );
    });
  }, [data?.models, categoryFilter, searchQuery]);

  const anyRecommendationDiffers = useMemo(() => {
    if (!data) return false;
    return TIER_ORDER.some((tier) => {
      const rec = data.recommendations[tier];
      return Boolean(rec?.recommendedModel) && !rec.matchesRecommendation;
    });
  }, [data]);

  const missingCoreTiers = useMemo(() => {
    if (!data) return [] as DiscoveryModelTier[];
    return (['MODEL_PRO', 'MODEL_FLASH', 'MODEL_LITE', 'MODEL_IMAGE'] as DiscoveryModelTier[]).filter(
      (tier) => {
        const rec = data.recommendations[tier];
        return Boolean(rec) && !rec.currentAvailableOnKey;
      }
    );
  }, [data]);

  const missingAudioTiers = useMemo(() => {
    if (!data) return [] as DiscoveryModelTier[];
    return (['MODEL_TTS', 'MODEL_MUSIC'] as DiscoveryModelTier[]).filter((tier) => {
      const rec = data.recommendations[tier];
      return Boolean(rec) && !rec.currentAvailableOnKey;
    });
  }, [data]);

  const isAdmin = statusData?.isAdmin !== false;
  const runtimeOverrideActive = Boolean(
    data?.currentConfig.runtimeOverrideActive ?? statusData?.runtimeModelOverridesActive
  );

  return (
    <section
      data-testid="model-discovery-panel"
      className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl p-4 sm:p-5 space-y-4"
    >
      {/* Header */}
      <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-3">
        <div className="flex-1 space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Cpu className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Khám phá Model khả dụng từ API Key &amp; Gợi ý 6 tầng (Văn bản &amp; Media)
            </h3>
            {data && (
              <span
                data-testid="model-discovery-count-badge"
                className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-slate-100 dark:bg-[#1F2631] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-[#2A3240] tabular-nums"
              >
                {data.textAgentCount} Agent · {imageGenCount} Ảnh · {ttsCount} Giọng đọc · {musicCount} Nhạc nền
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-[#8B98AB] leading-relaxed">
            Đọc trực tiếp danh sách model từ <code className="font-mono">GEMINI_API_KEY</code> trên máy chủ, kiểm tra cấu hình <code className="font-mono">PRO / FLASH / LITE / IMAGE / TTS / MUSIC</code> và không tự động fallback sang model khác khi lỗi.
            {data?.fetchedAt && (
              <span className="ml-1.5 text-slate-400 dark:text-slate-500">
                (Cập nhật lúc {formatTimeVN(data.fetchedAt)}{data.fromCache ? ' · cache 60s' : ''})
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="model-discovery-refresh-btn"
            onClick={() => void loadModels(true)}
            disabled={loading || refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] disabled:opacity-50 border border-slate-300 dark:border-[#394457] rounded-lg transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Đang quét...' : 'Quét lại từ API key'}</span>
          </button>
        </div>
      </div>

      {/* Warning if any current .env model is missing from API key */}
      {data && (missingCoreTiers.length > 0 || missingAudioTiers.length > 0) && (
        <div
          data-testid="model-discovery-missing-warning"
          className="p-3 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-300 dark:border-amber-500/40 text-xs text-amber-950 dark:text-amber-200 flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <span>
            {missingCoreTiers.length > 0
              ? `Các tầng ${[...missingCoreTiers, ...missingAudioTiers].join(', ')} đang cấu hình chưa có trong danh sách model khả dụng của API key hiện tại. Vì hệ thống không tự động chuyển model dự phòng, hãy áp dụng gợi ý hoặc cập nhật lại biến môi trường.`
              : `API key hiện tại chưa liệt kê ${missingAudioTiers.join(' & ')} trong danh sách models. Nếu gọi API giọng đọc/nhạc nền bị lỗi 404/403 (không tự fallback), bạn có thể dùng engine miễn phí ($0) trong Phonic Studio hoặc đổi sang API key có mở quyền TTS/Lyria.`}
          </span>
        </div>
      )}

      {/* Runtime override indicator */}
      {runtimeOverrideActive && data && (
        <div
          data-testid="model-discovery-runtime-override-banner"
          className="p-3 rounded-lg bg-blue-50/80 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/35 text-xs text-blue-950 dark:text-blue-200 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="space-y-0.5 min-w-0">
            <div className="font-semibold">
              Đang dùng cấu hình model ghi đè cho phiên hiện tại (khác với .env gốc)
            </div>
            <div className="text-[11px] font-mono text-blue-800/90 dark:text-blue-300/90 break-all">
              .env gốc: PRO={data.currentConfig.envModels.modelPro} · FLASH={data.currentConfig.envModels.modelFlash} · LITE={data.currentConfig.envModels.modelLite} · IMAGE={data.currentConfig.envModels.modelImage} · TTS={data.currentConfig.envModels.modelTts} · MUSIC={data.currentConfig.envModels.modelMusic}
            </div>
          </div>
          {isAdmin && (
            <button
              type="button"
              data-testid="model-discovery-reset-env-btn"
              onClick={() => void handleResetToEnv()}
              disabled={applying}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-blue-900 dark:text-blue-100 bg-white dark:bg-[#161B22] hover:bg-blue-100 dark:hover:bg-[#1F2631] border border-blue-300 dark:border-blue-500/40 rounded-lg shrink-0 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Khôi phục về .env gốc</span>
            </button>
          )}
        </div>
      )}

      {/* Inline action notice */}
      {actionNotice && (
        <div
          data-testid="model-discovery-action-notice"
          className={`p-3 rounded-lg border text-xs font-medium flex items-start gap-2 ${
            actionNotice.ok
              ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/35 text-emerald-900 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-500/15 border-rose-200 dark:border-rose-500/35 text-rose-900 dark:text-rose-200'
          }`}
        >
          {actionNotice.ok ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{actionNotice.text}</span>
        </div>
      )}

      {/* Loading skeleton */}
      {loading && !data && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3" aria-busy="true">
          {TIER_ORDER.map((tier) => (
            <div
              key={tier}
              className="p-3.5 rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#1C222D] animate-pulse space-y-2.5"
            >
              <div className="h-4 w-24 bg-slate-200 dark:bg-[#2A3240] rounded" />
              <div className="h-5 w-40 bg-slate-200 dark:bg-[#2A3240] rounded" />
              <div className="h-3 w-full bg-slate-200 dark:bg-[#2A3240] rounded" />
              <div className="h-3 w-3/4 bg-slate-200 dark:bg-[#2A3240] rounded" />
            </div>
          ))}
        </div>
      )}

      {/* Error state */}
      {error && !loading && (
        <div
          data-testid="model-discovery-error"
          className="p-3.5 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/35 text-xs text-rose-900 dark:text-rose-200 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
            <span className="break-words">{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadModels(true)}
            className="px-2.5 py-1 text-xs font-semibold bg-white dark:bg-[#161B22] text-rose-800 dark:text-rose-200 border border-rose-300 dark:border-rose-500/40 rounded-md hover:bg-rose-100 dark:hover:bg-rose-500/20 shrink-0"
          >
            Thử lại
          </button>
        </div>
      )}

      {/* 6-Tier Recommendation Cards (Row 1: PRO / FLASH / LITE · Row 2: IMAGE / TTS / MUSIC) */}
      {data && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {TIER_ORDER.map((tier) => {
              const rec: TierModelRecommendation | undefined = data.recommendations[tier];
              if (!rec) return null;
              const meta = TIER_META[tier];
              const isImageTier = tier === 'MODEL_IMAGE';
              const isTtsTier = tier === 'MODEL_TTS';
              const isMusicTier = tier === 'MODEL_MUSIC';
              const isMediaTier = isImageTier || isTtsTier || isMusicTier;
              const ping = !isMediaTier ? tierPings[tier as AgentModelTier] : undefined;
              const currentLabel = isImageTier
                ? 'Model xuất ảnh đang dùng:'
                : isTtsTier
                  ? 'Model giọng đọc đang dùng:'
                  : isMusicTier
                    ? 'Model nhạc nền đang dùng:'
                    : `Đang cấu hình (${rec.agentCount} agent):`;
              const recColorClass = isImageTier
                ? 'text-violet-700 dark:text-violet-300'
                : isTtsTier
                  ? 'text-indigo-700 dark:text-indigo-300'
                  : isMusicTier
                    ? 'text-amber-700 dark:text-amber-300'
                    : 'text-blue-700 dark:text-blue-300';

              return (
                <div
                  key={tier}
                  data-testid={`tier-recommendation-card-${tier}`}
                  className={`p-3.5 rounded-lg border bg-slate-50/70 dark:bg-[#1C222D] flex flex-col justify-between gap-3 ${meta.cardAccentClass}`}
                >
                  <div className="space-y-2 min-w-0">
                    <div className="flex items-center justify-between gap-1.5">
                      <span
                        className={`px-2 py-0.5 text-[11px] font-bold rounded border ${meta.badgeClass}`}
                      >
                        {tier}
                      </span>
                      <span
                        data-testid={`tier-availability-${tier}`}
                        className={`px-2 py-0.5 text-[10px] font-semibold rounded border ${
                          rec.currentAvailableOnKey
                            ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/35'
                            : 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/35'
                        }`}
                      >
                        {rec.currentAvailableOnKey ? 'Khả dụng' : 'Không có trên key'}
                      </span>
                    </div>

                    <div className="space-y-1">
                      <div className="text-[11px] text-slate-500 dark:text-[#8B98AB]">
                        {currentLabel}
                      </div>
                      <div
                        className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 truncate"
                        title={rec.currentModel}
                      >
                        {rec.currentModel}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-200/80 dark:border-[#2A3240] space-y-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 inline-flex items-center gap-1">
                          {isImageTier ? (
                            <ImageIcon className="w-3 h-3 text-violet-600 dark:text-violet-400" />
                          ) : isTtsTier ? (
                            <Volume2 className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />
                          ) : isMusicTier ? (
                            <Music2 className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                          ) : (
                            <Sparkles className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                          )}
                          <span>Gợi ý tốt nhất:</span>
                        </span>
                        {rec.requiresPaidKey && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                            <KeyRound className="w-2.5 h-2.5" />
                            <span>Paid key</span>
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-1.5">
                        <code
                          data-testid={`tier-recommended-model-${tier}`}
                          className={`text-xs font-mono font-bold truncate ${recColorClass}`}
                          title={rec.recommendedModel || 'Chưa liệt kê trên key'}
                        >
                          {rec.recommendedModel || 'Chưa liệt kê trên key'}
                        </code>
                        {rec.matchesRecommendation && (
                          <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">
                            Đang khớp
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                        {rec.reasonVi}
                      </p>
                      <div className="text-[10px] text-slate-500 dark:text-[#8B98AB] flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5">
                        {!isMediaTier && (
                          <span className="tabular-nums">
                            Vào {formatTokenCount(rec.inputTokenLimit)} · Ra {formatTokenCount(rec.outputTokenLimit)}
                          </span>
                        )}
                        <span>{isMediaTier ? rec.agentSummaryVi : `· ${rec.agentSummaryVi}`}</span>
                      </div>
                    </div>
                  </div>

                  {/* Per-tier actions */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80 dark:border-[#2A3240]">
                    {isImageTier ? (
                      <button
                        type="button"
                        data-testid="tier-browse-image-models-btn"
                        onClick={() => {
                          setCategoryFilter('image_gen');
                          setShowAllModels(true);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-violet-700 dark:text-violet-300 bg-white dark:bg-[#161B22] hover:bg-violet-50 dark:hover:bg-violet-500/15 border border-violet-200 dark:border-violet-500/35 rounded-md transition-colors"
                      >
                        <ImageIcon className="w-3 h-3" />
                        <span>Chọn ({imageGenCount} model ảnh)</span>
                      </button>
                    ) : isTtsTier ? (
                      <button
                        type="button"
                        data-testid="tier-browse-tts-models-btn"
                        onClick={() => {
                          setCategoryFilter('tts_voice');
                          setShowAllModels(true);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 bg-white dark:bg-[#161B22] hover:bg-indigo-50 dark:hover:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/35 rounded-md transition-colors"
                      >
                        <Volume2 className="w-3 h-3" />
                        <span>Chọn ({ttsCount} model TTS)</span>
                      </button>
                    ) : isMusicTier ? (
                      <button
                        type="button"
                        data-testid="tier-browse-music-models-btn"
                        onClick={() => {
                          setCategoryFilter('music_gen');
                          setShowAllModels(true);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-800 dark:text-amber-300 bg-white dark:bg-[#161B22] hover:bg-amber-50 dark:hover:bg-amber-500/15 border border-amber-200 dark:border-amber-500/35 rounded-md transition-colors"
                      >
                        <Music2 className="w-3 h-3" />
                        <span>Chọn ({musicCount} model nhạc)</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        data-testid={`tier-ping-btn-${tier}`}
                        onClick={() => void handlePingTier(tier as AgentModelTier)}
                        disabled={Boolean(ping?.loading)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#232B38] border border-slate-300 dark:border-[#394457] rounded-md transition-colors disabled:opacity-50"
                      >
                        <Zap className="w-3 h-3" />
                        <span>{ping?.loading ? 'Đang Ping...' : `Ping ${meta.shortLabel}`}</span>
                      </button>
                    )}

                    {isAdmin && rec.recommendedModel && !rec.matchesRecommendation && (
                      <button
                        type="button"
                        onClick={() => void handleAssignModelToTier(rec.recommendedModel!, tier)}
                        disabled={applying}
                        className="px-2.5 py-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/15 hover:bg-blue-100 dark:hover:bg-blue-500/25 border border-blue-200 dark:border-blue-500/35 rounded-md transition-colors disabled:opacity-50"
                      >
                        Dùng gợi ý này
                      </button>
                    )}

                    {ping?.message && !ping.loading && (
                      <div
                        data-testid={`tier-ping-result-${tier}`}
                        className={`w-full text-[11px] font-medium break-words ${
                          ping.ok
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : 'text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {ping.message}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Global Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              {isAdmin && (
                <button
                  type="button"
                  data-testid="model-discovery-apply-recommended-btn"
                  onClick={() => void handleApplyAllRecommendations()}
                  disabled={applying || !anyRecommendationDiffers}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>
                    {applying
                      ? 'Đang áp dụng...'
                      : anyRecommendationDiffers
                        ? 'Áp dụng gợi ý ngay (phiên hiện tại)'
                        : 'Các tầng khả dụng đang khớp gợi ý'}
                  </span>
                </button>
              )}

              <button
                type="button"
                data-testid="model-discovery-copy-env-btn"
                onClick={() => void handleCopyEnvSnippet()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] border border-slate-300 dark:border-[#394457] rounded-lg transition-colors"
              >
                {copiedEnv ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Đã sao chép .env</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Sao chép cấu hình .env</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setShowEnvSnippet((v) => !v)}
                aria-expanded={showEnvSnippet}
                className="px-2.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
              >
                {showEnvSnippet ? 'Ẩn đoạn .env' : 'Xem đoạn .env'}
              </button>
            </div>

            <button
              type="button"
              data-testid="model-discovery-toggle-list-btn"
              onClick={() => setShowAllModels((v) => !v)}
              aria-expanded={showAllModels}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-[#1C222D] hover:bg-slate-50 dark:hover:bg-[#232B38] border border-slate-300 dark:border-[#394457] rounded-lg transition-colors"
            >
              <span>
                {showAllModels
                  ? 'Thu gọn danh sách model'
                  : `Xem tất cả ${data.totalModels} model khả dụng`}
              </span>
              {showAllModels ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {/* Collapsible .env Snippet */}
          {showEnvSnippet && (
            <pre
              data-testid="model-discovery-env-snippet"
              className="p-3 rounded-lg bg-slate-900 text-slate-100 text-xs font-mono overflow-x-auto border border-slate-700"
            >
              {data.suggestedEnvSnippet}
            </pre>
          )}

          {/* Expandable Full Model Directory */}
          {showAllModels && (
            <div
              data-testid="model-discovery-directory"
              className="pt-3 border-t border-slate-200 dark:border-[#2A3240] space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Lọc nhóm model">
                  {(
                    [
                      { key: 'text_agent', label: `Văn bản (${data.textAgentCount})` },
                      { key: 'image_gen', label: `Tạo ảnh (${imageGenCount})` },
                      { key: 'tts_voice', label: `Giọng đọc (${ttsCount})` },
                      { key: 'music_gen', label: `Nhạc nền (${musicCount})` },
                      { key: 'media_or_specialized', label: `Đa phương tiện (${data.mediaCount})` },
                      { key: 'all', label: `Tất cả (${data.totalModels})` }
                    ] as Array<{ key: CategoryFilter; label: string }>
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      role="tab"
                      aria-selected={categoryFilter === tab.key}
                      onClick={() => setCategoryFilter(tab.key)}
                      className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                        categoryFilter === tab.key
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-slate-50 dark:bg-[#1C222D] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-[#2A3240] hover:bg-slate-100 dark:hover:bg-[#232B38]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    aria-label="Tìm kiếm model theo mã hoặc tên"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tìm theo mã model (vd: gemini-4, banana, tts, lyria)..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-[#1C222D] border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/35"
                  />
                </div>
              </div>

              {filteredModels.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500 dark:text-[#8B98AB] bg-slate-50 dark:bg-[#1C222D] rounded-lg border border-slate-200 dark:border-[#2A3240]">
                  {categoryFilter === 'tts_voice'
                    ? 'API key hiện tại chưa liệt kê model Gemini TTS trong danh sách models. Bạn vẫn có thể dùng Edge Neural VI ($0) trong Phonic Studio.'
                    : categoryFilter === 'music_gen'
                      ? 'API key hiện tại chưa liệt kê model Lyria trong danh sách models. Bạn vẫn có thể dùng Bộ tổng hợp trình duyệt ($0 WAV) trong Phonic Studio.'
                      : 'Không tìm thấy model nào phù hợp với bộ lọc hiện tại.'}
                </div>
              ) : (
                <div className="max-h-80 overflow-y-auto border border-slate-200 dark:border-[#2A3240] rounded-lg divide-y divide-slate-100 dark:divide-[#212836]">
                  {filteredModels.map((model: DiscoveredGeminiModel) => {
                    const activeTiers: DiscoveryModelTier[] = [];
                    if (data.currentConfig.modelPro === model.id) activeTiers.push('MODEL_PRO');
                    if (data.currentConfig.modelFlash === model.id) activeTiers.push('MODEL_FLASH');
                    if (data.currentConfig.modelLite === model.id) activeTiers.push('MODEL_LITE');
                    if (data.currentConfig.modelImage === model.id) activeTiers.push('MODEL_IMAGE');
                    if (data.currentConfig.modelTts === model.id) activeTiers.push('MODEL_TTS');
                    if (data.currentConfig.modelMusic === model.id) activeTiers.push('MODEL_MUSIC');
                    const isMediaSpecialist = Boolean(
                      model.isImageGenerationModel || model.isTtsModel || model.isMusicModel
                    );

                    return (
                      <div
                        key={model.id}
                        className="p-3 bg-white dark:bg-[#161B22] hover:bg-slate-50/70 dark:hover:bg-[#1C222D] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <code className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 break-all">
                              {model.id}
                            </code>
                            {model.recommendedTierFit && (
                              <span
                                className={`px-1.5 py-0.5 text-[10px] font-bold rounded border ${
                                  TIER_META[model.recommendedTierFit].badgeClass
                                }`}
                              >
                                Gợi ý {TIER_META[model.recommendedTierFit].shortLabel}
                              </span>
                            )}
                            {activeTiers.map((t) => (
                              <span
                                key={t}
                                className={`px-1.5 py-0.5 text-[10px] font-semibold rounded text-white ${TIER_META[t].activeChipClass}`}
                              >
                                Đang dùng: {TIER_META[t].shortLabel}
                              </span>
                            ))}
                            {model.requiresPaidKey && (
                              <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-500/35">
                                Paid key
                              </span>
                            )}
                            {model.deprecated && (
                              <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-500/35">
                                Cũ / Sắp ngưng
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-[#8B98AB] flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                            <span className="truncate max-w-md">{model.displayName}</span>
                            <span className="font-mono tabular-nums">
                              In: {formatTokenCount(model.inputTokenLimit)} · Out: {formatTokenCount(model.outputTokenLimit)}
                            </span>
                            {model.isImageGenerationModel && (
                              <span className="text-violet-700 dark:text-violet-300 font-medium">
                                Hỗ trợ xuất ảnh trực tiếp
                              </span>
                            )}
                            {model.isTtsModel && (
                              <span className="text-indigo-700 dark:text-indigo-300 font-medium">
                                Hỗ trợ tổng hợp giọng đọc TTS
                              </span>
                            )}
                            {model.isMusicModel && (
                              <span className="text-amber-700 dark:text-amber-300 font-medium">
                                Hỗ trợ tạo nhạc nền Lyria
                              </span>
                            )}
                            {!isMediaSpecialist && model.thinkingMode !== 'none' && (
                              <span>
                                Thinking:{' '}
                                {model.supportedThinkingLevels.length > 0
                                  ? model.supportedThinkingLevels.join('/')
                                  : 'budget'}
                              </span>
                            )}
                            {!isMediaSpecialist && model.omitTemperature && (
                              <span>Temp: tự động</span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {isAdmin && model.category === 'text_agent' && !model.deprecated && (
                            <>
                              {TEXT_TIERS.map((tier) => (
                                <button
                                  key={tier}
                                  type="button"
                                  disabled={applying}
                                  onClick={() => void handleAssignModelToTier(model.id, tier)}
                                  className="px-2 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-[#1F2631] hover:bg-blue-50 dark:hover:bg-blue-500/20 hover:text-blue-700 dark:hover:text-blue-300 border border-slate-200 dark:border-[#394457] rounded transition-colors disabled:opacity-50"
                                  title={`Gán ${model.id} cho ${tier} trong phiên hiện tại`}
                                >
                                  Đặt {TIER_META[tier].shortLabel}
                                </button>
                              ))}
                            </>
                          )}
                          {isAdmin && model.isImageGenerationModel && !model.deprecated && (
                            <button
                              type="button"
                              data-testid={`assign-image-model-${model.id}`}
                              disabled={applying}
                              onClick={() => void handleAssignModelToTier(model.id, 'MODEL_IMAGE')}
                              className="px-2.5 py-1 text-[11px] font-semibold text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-500/15 hover:bg-violet-100 dark:hover:bg-violet-500/25 border border-violet-200 dark:border-violet-500/35 rounded transition-colors disabled:opacity-50"
                              title={`Gán ${model.id} làm MODEL_IMAGE cho CleanFrame Studio & API tạo ảnh`}
                            >
                              Đặt Model Ảnh
                            </button>
                          )}
                          {isAdmin && model.isTtsModel && !model.deprecated && (
                            <button
                              type="button"
                              data-testid={`assign-tts-model-${model.id}`}
                              disabled={applying}
                              onClick={() => void handleAssignModelToTier(model.id, 'MODEL_TTS')}
                              className="px-2.5 py-1 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 border border-indigo-200 dark:border-indigo-500/35 rounded transition-colors disabled:opacity-50"
                              title={`Gán ${model.id} làm MODEL_TTS cho Phonic Studio & API giọng đọc`}
                            >
                              Đặt Model TTS
                            </button>
                          )}
                          {isAdmin && model.isMusicModel && !model.deprecated && (
                            <button
                              type="button"
                              data-testid={`assign-music-model-${model.id}`}
                              disabled={applying}
                              onClick={() => void handleAssignModelToTier(model.id, 'MODEL_MUSIC')}
                              className="px-2.5 py-1 text-[11px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/15 hover:bg-amber-100 dark:hover:bg-amber-500/25 border border-amber-200 dark:border-amber-500/35 rounded transition-colors disabled:opacity-50"
                              title={`Gán ${model.id} làm MODEL_MUSIC cho Phonic Studio & API nhạc nền`}
                            >
                              Đặt Model Nhạc
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={`Sao chép mã model ${model.id}`}
                            onClick={() => void handleCopyModelId(model.id)}
                            className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 bg-slate-100 dark:bg-[#1F2631] rounded border border-slate-200 dark:border-[#394457]"
                            title="Sao chép mã model"
                          >
                            {copiedModelId === model.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
