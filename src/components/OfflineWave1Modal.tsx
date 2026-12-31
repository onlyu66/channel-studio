import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  Save,
  ShieldCheck,
  Sparkles,
  Square,
  Video,
  X,
  Zap
} from 'lucide-react';
import type {
  AgentId,
  AgentOutput,
  AgentResultPayload,
  CalendarItem,
  ChannelCharacter,
  ChannelLocation,
  ChannelStyleLock
} from '../types/domain';
import { getFirebaseAuthHeaders } from '../firebase';
import {
  buildOfflineTurnsFromScript,
  createStableOfflineChainIds,
  generateOfflineImageGenResult,
  generateOfflineProductionChain,
  generateOfflineProductionResult,
  generateOfflineQaResult,
  generateOfflineVideoEditResult,
  generateOfflineVideoGenResult,
  OFFLINE_ENRICH_CHUNK_SIZE,
  runSequentialShotEnrich,
  type OfflineChainIds,
  type OfflineGroupingMode,
  type OfflineProductionChainResult,
  type OfflineTransitionDefault,
  type ShotEnrichChunkResponse
} from '../utils/offlineWave1Generators';
import { copyTextToClipboardSafe } from '../utils/agentJsonEditPromptHelper';
import {
  FIRESTORE_QUOTA_EXHAUSTED_MESSAGE_VI,
  isFirestoreResourceExhaustedError,
  tripFirestoreWriteQuotaCircuitBreaker
} from '../utils/firestoreWriteGuard';

export type OfflineWave1StepId = 'production' | 'image_gen' | 'video_gen' | 'video_edit' | 'qa';

export interface OfflineWave1ModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode: 'single' | 'chain';
  singleAgentId?: OfflineWave1StepId;
  item: CalendarItem;
  ownerId: string;
  channelId: string;
  platformId: string;
  scriptOutput?: AgentOutput | null;
  existingOutputs: AgentOutput[];
  channelCharacters: ChannelCharacter[];
  channelLocations: ChannelLocation[];
  styleLock?: ChannelStyleLock | null;
  onSaveSingleOutput?: (output: AgentOutput) => Promise<void>;
  onSaveProductionChain?: (chain: OfflineProductionChainResult) => Promise<void>;
}

const STEP_LABELS: Record<OfflineWave1StepId, string> = {
  production: 'Bước 6 · Kế hoạch sản xuất',
  image_gen: 'Bước 6a · Ảnh & Storyboard',
  video_gen: 'Bước 6b · Video & Âm thanh',
  video_edit: 'Bước 6c · Dựng phim & Phụ đề',
  qa: 'Bước 7 · Kiểm duyệt QA'
};

function shortStepLabel(step: OfflineWave1StepId): string {
  if (step === 'production') return 'Bước 6';
  if (step === 'image_gen') return 'Bước 6a';
  if (step === 'video_gen') return 'Bước 6b';
  if (step === 'video_edit') return 'Bước 6c';
  return 'Bước 7 QA';
}

function makeStableSingleOutputId(agentId: OfflineWave1StepId, itemId: string): string {
  const safe = itemId.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase().slice(0, 20) || 'item';
  return `out_off_${agentId}_${safe}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`.slice(0, 96);
}

function findLatestOutputForStep(
  existingOutputs: AgentOutput[],
  channelId: string,
  itemId: string,
  agentId: AgentId
): AgentOutput | null {
  const matching = existingOutputs
    .filter((o) => o.channelId === channelId && (o.itemId ?? null) === itemId && o.agentId === agentId)
    .sort((a, b) => {
      if (a.status === 'approved' && b.status !== 'approved') return -1;
      if (b.status === 'approved' && a.status !== 'approved') return 1;
      return b.version - a.version;
    });
  return matching[0] || null;
}

export const OfflineWave1Modal: React.FC<OfflineWave1ModalProps> = ({
  isOpen,
  onClose,
  mode,
  singleAgentId = 'production',
  item,
  ownerId,
  channelId,
  platformId,
  scriptOutput = null,
  existingOutputs,
  channelCharacters,
  channelLocations,
  styleLock = null,
  onSaveSingleOutput,
  onSaveProductionChain
}) => {
  const [groupingMode, setGroupingMode] = useState<OfflineGroupingMode>('smart_turn');
  const [useKenBurnsForStaticSilent, setUseKenBurnsForStaticSilent] = useState<boolean>(false);
  const [transitionDefault, setTransitionDefault] = useState<OfflineTransitionDefault>('cut');
  const [activeTab, setActiveTab] = useState<'preview' | 'json' | 'production' | 'image_gen' | 'video_gen' | 'video_edit'>(
    mode === 'chain' ? 'image_gen' : 'preview'
  );
  const [rawJsonStep, setRawJsonStep] = useState<'all' | 'production' | 'image_gen' | 'video_gen' | 'video_edit'>('all');
  const [copiedJsonKey, setCopiedJsonKey] = useState<string | null>(null);
  const [copyJsonError, setCopyJsonError] = useState<string | null>(null);
  const [aiTier, setAiTier] = useState<'flash' | 'lite' | 'pro'>('flash');
  const [isEnriching, setIsEnriching] = useState(false);
  const [enrichTargetRunning, setEnrichTargetRunning] = useState<'image_gen' | 'video_gen' | null>(null);
  const [enrichProgress, setEnrichProgress] = useState<{
    completedChunks: number;
    totalChunks: number;
    currentShotCodes: string[];
  } | null>(null);
  const [enrichNotice, setEnrichNotice] = useState<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveIsQuotaExhausted, setSaveIsQuotaExhausted] = useState(false);
  const [isGeneratingOffline, setIsGeneratingOffline] = useState(false);
  const [baseChain, setBaseChain] = useState<OfflineProductionChainResult | null>(null);
  const [singleBundle, setSingleBundle] = useState<{
    output: AgentOutput;
    warnings: string[];
    stats: OfflineProductionChainResult['stats'];
    hasApprovedForStep: boolean;
  } | null>(null);

  // Giữ ID cố định trong suốt phiên mở modal để Retry idempotent 100%
  const stableChainIdsRef = useRef<OfflineChainIds | null>(null);
  const stableSingleIdRef = useRef<string | null>(null);
  const stopEnrichRef = useRef(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Lưu bản đã enrich AI cho 6a / 6b (xóa khi người dùng đổi groupingMode để giữ đồng bộ 1-1)
  const [enrichedOverrides, setEnrichedOverrides] = useState<{
    image_gen?: AgentResultPayload;
    video_gen?: AgentResultPayload;
  }>({});

  useEffect(() => {
    if (isOpen) {
      stableChainIdsRef.current = createStableOfflineChainIds(item.id);
      stableSingleIdRef.current = makeStableSingleOutputId(singleAgentId, item.id);
      setGroupingMode('smart_turn');
      setUseKenBurnsForStaticSilent(false);
      setTransitionDefault('cut');
      setActiveTab(mode === 'chain' ? 'image_gen' : 'preview');
      setRawJsonStep('all');
      setCopiedJsonKey(null);
      setCopyJsonError(null);
      setEnrichedOverrides({});
      setEnrichNotice(null);
      setEnrichProgress(null);
      setIsEnriching(false);
      setEnrichTargetRunning(null);
      setSaveError(null);
      setSaveIsQuotaExhausted(false);
      stopEnrichRef.current = false;
    }
  }, [isOpen, item.id, mode, singleAgentId]);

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
    () => scriptOutput || findLatestOutputForStep(existingOutputs, channelId, item.id, 'script'),
    [scriptOutput, existingOutputs, channelId, item.id]
  );

  const baselineOneLineCount = useMemo(() => {
    if (!isOpen || !effectiveScriptOutput) return 0;
    return buildOfflineTurnsFromScript({
      scriptResult: effectiveScriptOutput.result,
      locations: channelLocations,
      characters: channelCharacters,
      groupingMode: 'one_line_per_shot',
      useKenBurnsForStaticSilent: false
    }).length;
  }, [isOpen, effectiveScriptOutput, channelLocations, channelCharacters]);

  // Xử lý chuỗi 6 -> 6c (bất đồng bộ để dịch batch Vi->En có cache 2 tầng & fallback an toàn)
  useEffect(() => {
    if (!isOpen || mode !== 'chain' || !effectiveScriptOutput) {
      setBaseChain(null);
      if (mode === 'chain') setIsGeneratingOffline(false);
      return;
    }

    let cancelled = false;
    setIsGeneratingOffline(true);
    const chainIds = stableChainIdsRef.current || createStableOfflineChainIds(item.id);

    void (async () => {
      try {
        const result = await generateOfflineProductionChain({
          item,
          ownerId,
          channelId,
          platformId,
          scriptOutput: effectiveScriptOutput,
          existingOutputs,
          characters: channelCharacters,
          locations: channelLocations,
          styleLock,
          groupingMode,
          useKenBurnsForStaticSilent,
          transitionDefault,
          chainIds
        });
        if (!cancelled) {
          setBaseChain(result);
        }
      } finally {
        if (!cancelled) {
          setIsGeneratingOffline(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    isOpen,
    mode,
    effectiveScriptOutput,
    item,
    ownerId,
    channelId,
    platformId,
    existingOutputs,
    channelCharacters,
    channelLocations,
    styleLock,
    groupingMode,
    useKenBurnsForStaticSilent,
    transitionDefault
  ]);

  const finalChain = useMemo<OfflineProductionChainResult | null>(() => {
    if (!baseChain) return null;
    return {
      ...baseChain,
      imageGen: enrichedOverrides.image_gen
        ? { ...baseChain.imageGen, result: enrichedOverrides.image_gen }
        : baseChain.imageGen,
      videoGen: enrichedOverrides.video_gen
        ? { ...baseChain.videoGen, result: enrichedOverrides.video_gen }
        : baseChain.videoGen
    };
  }, [baseChain, enrichedOverrides]);

  // Xử lý chế độ đơn lẻ (6a/6b chạy bất đồng bộ có dịch batch + cache)
  useEffect(() => {
    if (!isOpen || mode !== 'single') {
      setSingleBundle(null);
      if (mode !== 'chain') setIsGeneratingOffline(false);
      return;
    }

    const latestProd = findLatestOutputForStep(existingOutputs, channelId, item.id, 'production');
    const latestImg = findLatestOutputForStep(existingOutputs, channelId, item.id, 'image_gen');
    const latestVid = findLatestOutputForStep(existingOutputs, channelId, item.id, 'video_gen');
    const latestEdit = findLatestOutputForStep(existingOutputs, channelId, item.id, 'video_edit');

    const hasApprovedForStep = existingOutputs.some(
      (o) =>
        o.channelId === channelId &&
        (o.itemId ?? null) === item.id &&
        o.agentId === singleAgentId &&
        o.status === 'approved'
    );

    const versions = existingOutputs
      .filter((o) => o.channelId === channelId && (o.itemId ?? null) === item.id && o.agentId === singleAgentId)
      .map((o) => o.version);
    const nextVersion = versions.length > 0 ? Math.max(...versions) + 1 : 1;

    if (singleAgentId === 'qa') {
      const qaOut = generateOfflineQaResult({
        scriptResult: effectiveScriptOutput?.result || null,
        imageGenResult: latestImg?.result || null,
        videoGenResult: latestVid?.result || null,
        videoEditResult: latestEdit?.result || null,
        characters: channelCharacters
      });
      setIsGeneratingOffline(false);
      setSingleBundle({
        output: {
          id: stableSingleIdRef.current || makeStableSingleOutputId('qa', item.id),
          ownerId,
          channelId,
          agentId: 'qa' as const,
          itemId: item.id,
          version: nextVersion,
          status: 'draft' as const,
          inherited: false,
          notes: '[Offline Wave 1] Kiểm duyệt QA nhanh từ các bước hiện có',
          contextSent: '',
          inputHash: `qa_off_${Date.now().toString(36)}`,
          basedOn: { ...(item.basedOn || {}) },
          platformIdAtCreation: platformId || 'default',
          result: qaOut.result,
          createdAt: new Date().toISOString(),
          approvedAt: null,
          schemaVersion: 1
        },
        warnings: qaOut.warnings,
        stats: qaOut.stats,
        hasApprovedForStep
      });
      return;
    }

    if (!effectiveScriptOutput) {
      setIsGeneratingOffline(false);
      setSingleBundle(null);
      return;
    }

    let cancelled = false;
    setIsGeneratingOffline(true);

    void (async () => {
      try {
        const turns = buildOfflineTurnsFromScript({
          scriptResult: effectiveScriptOutput.result,
          locations: channelLocations,
          characters: channelCharacters,
          groupingMode,
          useKenBurnsForStaticSilent
        });

        let stepOut;
        if (singleAgentId === 'production') {
          stepOut = generateOfflineProductionResult({
            turns,
            locations: channelLocations,
            item,
            groupingMode,
            parentOutputId: effectiveScriptOutput.id,
            sourceScriptVersion: effectiveScriptOutput.version
          });
        } else if (singleAgentId === 'image_gen') {
          stepOut = await generateOfflineImageGenResult({
            turns,
            item,
            characters: channelCharacters,
            locations: channelLocations,
            styleLock,
            groupingMode,
            parentOutputId: latestProd?.id || effectiveScriptOutput.id,
            sourceScriptVersion: effectiveScriptOutput.version
          });
        } else if (singleAgentId === 'video_gen') {
          stepOut = await generateOfflineVideoGenResult({
            turns,
            characters: channelCharacters,
            groupingMode,
            parentOutputId: latestImg?.id || latestProd?.id || effectiveScriptOutput.id,
            sourceScriptVersion: effectiveScriptOutput.version
          });
        } else {
          stepOut = generateOfflineVideoEditResult({
            turns,
            item,
            groupingMode,
            transitionDefault,
            parentOutputId: latestVid?.id || latestImg?.id || effectiveScriptOutput.id,
            sourceScriptVersion: effectiveScriptOutput.version
          });
        }

        if (cancelled) return;

        const overriddenResult =
          singleAgentId === 'image_gen' && enrichedOverrides.image_gen
            ? enrichedOverrides.image_gen
            : singleAgentId === 'video_gen' && enrichedOverrides.video_gen
              ? enrichedOverrides.video_gen
              : stepOut.result;

        setSingleBundle({
          output: {
            id: stableSingleIdRef.current || makeStableSingleOutputId(singleAgentId, item.id),
            ownerId,
            channelId,
            agentId: singleAgentId,
            itemId: item.id,
            version: nextVersion,
            status: 'draft' as const,
            inherited: false,
            notes: `[Offline Wave 1] ${shortStepLabel(singleAgentId)} (${groupingMode}${useKenBurnsForStaticSilent ? '+kb' : ''})`,
            contextSent: '',
            inputHash: `${singleAgentId}_off_${effectiveScriptOutput.version}_${groupingMode}_${useKenBurnsForStaticSilent ? 'kb' : 'vid'}_${turns.length}`,
            basedOn: {
              ...(item.basedOn || {}),
              script: effectiveScriptOutput.version,
              ...(latestProd ? { production: latestProd.version } : {}),
              ...(latestImg ? { image_gen: latestImg.version } : {}),
              ...(latestVid ? { video_gen: latestVid.version } : {})
            },
            platformIdAtCreation: platformId || 'default',
            result: overriddenResult,
            createdAt: new Date().toISOString(),
            approvedAt: null,
            schemaVersion: 1
          },
          warnings: stepOut.warnings,
          stats: stepOut.stats,
          hasApprovedForStep
        });
      } finally {
        if (!cancelled) {
          setIsGeneratingOffline(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    isOpen,
    mode,
    singleAgentId,
    existingOutputs,
    channelId,
    item,
    effectiveScriptOutput,
    channelLocations,
    channelCharacters,
    styleLock,
    groupingMode,
    useKenBurnsForStaticSilent,
    transitionDefault,
    ownerId,
    platformId,
    enrichedOverrides
  ]);

  if (!isOpen) return null;

  const approvedWarningSteps: OfflineWave1StepId[] =
    mode === 'chain'
      ? finalChain?.existingApprovedSteps || []
      : singleBundle?.hasApprovedForStep
        ? [singleAgentId]
        : [];

  const handleToggleGrouping = (nextMode: OfflineGroupingMode) => {
    if (nextMode === groupingMode || isEnriching || isSaving || isGeneratingOffline) return;
    setGroupingMode(nextMode);
    setUseKenBurnsForStaticSilent(nextMode === 'quota_saver');
    if (enrichedOverrides.image_gen || enrichedOverrides.video_gen) {
      setEnrichedOverrides({});
      setEnrichNotice({
        type: 'warning',
        text: 'Đã tái sinh đồng bộ lại theo chế độ gom lượt mới (bản AI enrich trước đó được reset để tránh lệch shot_code).'
      });
    }
  };

  const handleToggleUseKenBurns = (nextVal: boolean) => {
    if (nextVal === useKenBurnsForStaticSilent || isEnriching || isSaving || isGeneratingOffline) return;
    setUseKenBurnsForStaticSilent(nextVal);
    if (enrichedOverrides.image_gen || enrichedOverrides.video_gen) {
      setEnrichedOverrides({});
      setEnrichNotice({
        type: 'warning',
        text: 'Đã cập nhật chế độ Ken Burns cho shot câm tĩnh (reset bản AI enrich để đồng bộ 1-1).'
      });
    }
  };

  const handleRunChunkedEnrich = async (target: 'image_gen' | 'video_gen') => {
    const baseResult =
      mode === 'chain'
        ? target === 'image_gen'
          ? finalChain?.imageGen.result
          : finalChain?.videoGen.result
        : singleAgentId === target
          ? singleBundle?.output.result
          : null;

    if (!baseResult) return;

    stopEnrichRef.current = false;
    setIsEnriching(true);
    setEnrichTargetRunning(target);
    setEnrichNotice(null);
    setEnrichProgress(null);

    try {
      const outcome = await runSequentialShotEnrich({
        target,
        initialResult: baseResult,
        chunkSize: OFFLINE_ENRICH_CHUNK_SIZE,
        shouldStop: () => stopEnrichRef.current,
        onProgress: (info) => {
          setEnrichProgress(info);
        },
        sendChunk: async (chunk) => {
          const headers = await getFirebaseAuthHeaders(false);
          const res = await fetch('/api/script/enrich-raw', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              enrichTarget: target,
              tier: aiTier,
              shots: chunk.shots
            })
          });
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            error?: string;
            enrichment?: ShotEnrichChunkResponse;
          };
          if (!res.ok || !data.ok || !data.enrichment) {
            throw new Error(data.error || `Lỗi máy chủ (${res.status}) khi hoàn thiện lô ${chunk.chunkIndex + 1}.`);
          }
          return data.enrichment;
        }
      });

      if (outcome.completedChunks > 0) {
        setEnrichedOverrides((prev) => ({
          ...prev,
          [target]: outcome.result
        }));
      }

      if (outcome.stoppedByUser) {
        setEnrichNotice({
          type: 'warning',
          text: `Đã dừng giữa chừng. Giữ nguyên ${outcome.completedChunks}/${outcome.totalChunks} lô đã hoàn thiện cho ${shortStepLabel(target)}.`
        });
      } else if (outcome.errorMessage) {
        setEnrichNotice({
          type: 'error',
          text: `Lỗi ở lô ${outcome.completedChunks + 1}/${outcome.totalChunks}: ${outcome.errorMessage}. Đã giữ lại ${outcome.completedChunks} lô hoàn tất trước đó.`
        });
      } else {
        setEnrichNotice({
          type: 'success',
          text: `Hoàn tất AI Enrich-only cho ${shortStepLabel(target)} (${outcome.completedChunks}/${outcome.totalChunks} lô tuần tự).`
        });
      }
    } finally {
      setIsEnriching(false);
      setEnrichTargetRunning(null);
    }
  };

  const handleStopEnrich = () => {
    stopEnrichRef.current = true;
  };

  const handleSave = async () => {
    setSaveError(null);
    setSaveIsQuotaExhausted(false);
    setIsSaving(true);
    try {
      if (mode === 'chain') {
        if (!finalChain || !onSaveProductionChain) {
          throw new Error('Không có dữ liệu chuỗi 6 → 6c để lưu.');
        }
        await onSaveProductionChain(finalChain);
      } else {
        if (!singleBundle || !onSaveSingleOutput) {
          throw new Error('Không có dữ liệu để lưu.');
        }
        await onSaveSingleOutput(singleBundle.output);
      }
      onClose();
    } catch (err) {
      if (isFirestoreResourceExhaustedError(err)) {
        tripFirestoreWriteQuotaCircuitBreaker();
        setSaveIsQuotaExhausted(true);
        setSaveError(FIRESTORE_QUOTA_EXHAUSTED_MESSAGE_VI);
      } else {
        setSaveError(
          err instanceof Error
            ? err.message
            : 'Lưu thất bại. Bạn có thể bấm Thử lại (ID cố định không tạo trùng).'
        );
      }
    } finally {
      setIsSaving(false);
    }
  };

  const stats = mode === 'chain' ? finalChain?.stats : singleBundle?.stats;
  const warnings = mode === 'chain' ? finalChain?.warnings || [] : singleBundle?.warnings || [];

  const getChainStepPayload = (target: 'all' | 'production' | 'image_gen' | 'video_gen' | 'video_edit') => {
    if (!finalChain) return null;
    if (target === 'production') return finalChain.production.result;
    if (target === 'image_gen') return finalChain.imageGen.result;
    if (target === 'video_gen') return finalChain.videoGen.result;
    if (target === 'video_edit') return finalChain.videoEdit.result;
    return {
      production: finalChain.production.result,
      image_gen: finalChain.imageGen.result,
      video_gen: finalChain.videoGen.result,
      video_edit: finalChain.videoEdit.result
    };
  };

  const activeRawJsonKey: 'all' | OfflineWave1StepId =
    mode === 'chain' ? rawJsonStep : singleAgentId;

  const activeRawJsonPayload =
    mode === 'chain'
      ? getChainStepPayload(rawJsonStep)
      : singleBundle?.output.result || null;

  const activeRawJsonLabel =
    mode === 'chain'
      ? rawJsonStep === 'all'
        ? 'Trọn bộ 6 → 6c'
        : shortStepLabel(rawJsonStep)
      : shortStepLabel(singleAgentId);

  const activeTabJsonPayload =
    mode === 'chain'
      ? activeTab === 'json'
        ? activeRawJsonPayload
        : activeTab === 'production' ||
            activeTab === 'image_gen' ||
            activeTab === 'video_gen' ||
            activeTab === 'video_edit'
          ? getChainStepPayload(activeTab)
          : getChainStepPayload('all')
      : singleBundle?.output.result || null;

  const activeTabCopyKey =
    mode === 'chain'
      ? activeTab === 'json'
        ? `json:${rawJsonStep}`
        : `tab:${activeTab}`
      : `single:${singleAgentId}`;

  const activeTabCopyLabel =
    mode === 'chain'
      ? activeTab === 'json'
        ? activeRawJsonLabel
        : activeTab === 'production' ||
            activeTab === 'image_gen' ||
            activeTab === 'video_gen' ||
            activeTab === 'video_edit'
          ? shortStepLabel(activeTab)
          : 'Tất cả'
      : shortStepLabel(singleAgentId);

  const handleCopyJsonPayload = async (payload: unknown, key: string) => {
    if (!payload) return;
    setCopyJsonError(null);
    const ok = await copyTextToClipboardSafe(JSON.stringify(payload, null, 2));
    if (ok) {
      setCopiedJsonKey(key);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedJsonKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } else {
      setCopyJsonError('Không thể tự động sao chép vào clipboard. Hãy chọn văn bản JSON và nhấn Ctrl+C.');
    }
  };

  const missingScript = !effectiveScriptOutput && !(mode === 'single' && singleAgentId === 'qa');

  const canRunEnrichForCurrent =
    !missingScript &&
    ((mode === 'single' && (singleAgentId === 'image_gen' || singleAgentId === 'video_gen')) ||
      (mode === 'chain' && (activeTab === 'image_gen' || activeTab === 'video_gen')));
  const currentEnrichTarget: 'image_gen' | 'video_gen' =
    mode === 'single'
      ? singleAgentId === 'video_gen'
        ? 'video_gen'
        : 'image_gen'
      : activeTab === 'video_gen'
        ? 'video_gen'
        : 'image_gen';

  const renderShotsTable = (step: 'production' | 'image_gen' | 'video_gen' | 'video_edit', result?: AgentResultPayload) => {
    const platform = (result?.platform || {}) as Record<string, unknown>;
    if (step === 'production') {
      const list = Array.isArray(platform.shot_list) ? (platform.shot_list as Array<Record<string, unknown>>) : [];
      return (
        <div className="space-y-2">
          <div className="rounded-lg bg-slate-50 dark:bg-[#1C222D] p-3 text-xs text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-[#2A3240]">
            <div><strong>Tỷ lệ & thời lượng:</strong> {String(platform.aspect_ratio_and_length || '')}</div>
            <div className="mt-1"><strong>Gom bối cảnh quay:</strong> {String(platform.batch_plan || '')}</div>
          </div>
          <div className="overflow-x-auto border border-slate-200 dark:border-[#2A3240] rounded-lg">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-100 dark:bg-[#1C222D] text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="px-3 py-2 font-semibold">Cảnh / Shot</th>
                  <th className="px-3 py-2 font-semibold">Hình ảnh</th>
                  <th className="px-3 py-2 font-semibold">Thoại / Âm thanh</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-[#2A3240]">
                {list.map((row, i) => (
                  <tr key={i} className="align-top">
                    <td className="px-3 py-2 font-mono text-[11px] whitespace-nowrap">{String(row.scene || '')}</td>
                    <td className="px-3 py-2 text-slate-700 dark:text-slate-300">{String(row.visual || '')}</td>
                    <td className="px-3 py-2 text-slate-700 dark:text-slate-300">{String(row.audio_or_dialogue || '')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    }

    if (step === 'image_gen') {
      const images = Array.isArray(platform.scene_images) ? (platform.scene_images as Array<Record<string, unknown>>) : [];
      const meta = ((result?.core || {}) as Record<string, unknown>).offline_generated_meta as
        | { needsEnPolish?: number; aiPolishedShotsCount?: number; translationEngine?: string }
        | undefined;
      return (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-[#1C222D] px-3 py-2 rounded-lg border border-slate-200 dark:border-[#2A3240]">
            <span><strong>Tổng ảnh shot:</strong> {images.length}</span>
            <span><strong>Cần AI hoàn thiện *En:</strong> {meta?.needsEnPolish ?? 0}</span>
            {meta?.translationEngine && (
              <span className="text-slate-500 dark:text-slate-400">
                Nguồn dịch: {meta.translationEngine === 'apps_script' ? 'Apps Script (cache)' : 'Từ điển offline'}
              </span>
            )}
            {(meta?.aiPolishedShotsCount || 0) > 0 && (
              <span className="text-emerald-700 dark:text-emerald-300 font-medium">
                Đã AI enrich: {meta?.aiPolishedShotsCount} shot
              </span>
            )}
          </div>
          <div className="space-y-2">
            {images.map((img, i) => (
              <div key={i} className="p-3 rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300">{String(img.shot_code || '')}</span>
                  <span className="text-slate-500">Cảnh {String(img.scene || '')}</span>
                  <span className="text-slate-500">· {String(img.location_id || '')}</span>
                  <span className="text-slate-500">· {String(img.camera_angle || '')}</span>
                </div>
                <p className="text-[11px] font-mono text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-[#0D1117] p-2 rounded border border-slate-200/70 dark:border-[#2A3240]">
                  {String(img.base_prompt_en || '')}
                </p>
                {Boolean(img.spatial_blocking) && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{String(img.spatial_blocking)}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      );
    }

    if (step === 'video_gen') {
      const clips = Array.isArray(platform.scene_clips) ? (platform.scene_clips as Array<Record<string, unknown>>) : [];
      const meta = ((result?.core || {}) as Record<string, unknown>).offline_generated_meta as
        | { needsEnPolish?: number; aiPolishedShotsCount?: number; translationEngine?: string }
        | undefined;
      return (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-[#1C222D] px-3 py-2 rounded-lg border border-slate-200 dark:border-[#2A3240]">
            <span><strong>Tổng clip:</strong> {clips.length}</span>
            {clips.some((c) => c.render_mode === 'static_ken_burns') && (
              <span className="text-sky-700 dark:text-sky-300 font-medium">
                Video AI: {clips.filter((c) => c.render_mode !== 'static_ken_burns').length} · Ken Burns: {clips.filter((c) => c.render_mode === 'static_ken_burns').length}
              </span>
            )}
            <span><strong>Cần AI hoàn thiện *En:</strong> {meta?.needsEnPolish ?? 0}</span>
            {meta?.translationEngine && (
              <span className="text-slate-500 dark:text-slate-400">
                Nguồn dịch: {meta.translationEngine === 'apps_script' ? 'Apps Script (cache)' : 'Từ điển offline'}
              </span>
            )}
            {(meta?.aiPolishedShotsCount || 0) > 0 && (
              <span className="text-emerald-700 dark:text-emerald-300 font-medium">
                Đã AI enrich: {meta?.aiPolishedShotsCount} shot
              </span>
            )}
          </div>
          <div className="space-y-2">
            {clips.map((clip, i) => {
              const dur = Number(clip.duration_sec) || 0;
              const isSilent = clip.speech_mode === 'silent';
              const isKenBurns = clip.render_mode === 'static_ken_burns';
              const wordCount = String(clip.spoken_line_vi || '').trim().split(/\s+/).filter(Boolean).length;
              const isLong = !isSilent && (groupingMode === 'quota_saver' ? wordCount > 26 : dur > 7.5);
              return (
                <div key={i} className="p-3 rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300">{String(clip.shot_code || '')}</span>
                    <span className="font-mono text-slate-600 dark:text-slate-300">{dur}s</span>
                    <span className={isSilent ? 'text-amber-700 dark:text-amber-300 font-medium' : 'text-emerald-700 dark:text-emerald-300'}>
                      {isSilent ? 'SILENT (bỏ TTS)' : String(clip.speaker_code || '')}
                    </span>
                    {isKenBurns && (
                      <span className="text-sky-700 dark:text-sky-300 text-[11px] font-medium">
                        • Ken Burns ảnh tĩnh (bỏ render AI)
                      </span>
                    )}
                    {isLong && (
                      <span className="text-amber-700 dark:text-amber-300 text-[11px] font-medium">
                        • {groupingMode === 'quota_saver' ? `Thoại dài > 26 từ (${wordCount} từ)` : 'Thoại đơn dài > 7.5s'}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] font-mono text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-[#0D1117] p-2 rounded border border-slate-200/70 dark:border-[#2A3240]">
                    {String(clip.motion_prompt_en || '')}
                  </p>
                  {!isSilent && Boolean(clip.spoken_line_vi) && (
                    <p className="text-xs text-slate-600 dark:text-slate-300">“{String(clip.spoken_line_vi)}”</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      );
    }

    const cuts = Array.isArray(platform.timeline_cuts) ? (platform.timeline_cuts as Array<Record<string, unknown>>) : [];
    const specs = (platform.master_specs || {}) as Record<string, unknown>;
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-[#1C222D] px-3 py-2 rounded-lg border border-slate-200 dark:border-[#2A3240]">
          <span><strong>Độ phân giải:</strong> {String(specs.resolution_preset || '')}</span>
          <span><strong>Tổng thời lượng:</strong> {String(specs.estimated_final_duration_sec || 0)}s</span>
          <span><strong>Transition mặc định:</strong> {transitionDefault}</span>
        </div>
        <div className="overflow-x-auto border border-slate-200 dark:border-[#2A3240] rounded-lg">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-100 dark:bg-[#1C222D] text-slate-600 dark:text-slate-300">
              <tr>
                <th className="px-3 py-2 font-semibold">Shot</th>
                <th className="px-3 py-2 font-semibold">Timeline</th>
                <th className="px-3 py-2 font-semibold">Transition / SFX</th>
                <th className="px-3 py-2 font-semibold">Phụ đề (≤ 2 dòng)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-[#2A3240]">
              {cuts.map((cut, i) => (
                <tr key={i} className="align-top">
                  <td className="px-3 py-2 font-mono font-semibold text-indigo-700 dark:text-indigo-300">{String(cut.shot_code || '')}</td>
                  <td className="px-3 py-2 font-mono whitespace-nowrap">
                    {String(cut.start_sec ?? 0)}s → {String(cut.end_sec ?? 0)}s
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-slate-600 dark:text-slate-300">
                    {String(cut.transition_in || 'cut')} · {String(cut.sfx_cue || 'none')}
                    {cut.mute_bgm_gap ? ' · mute_bgm' : ''}
                  </td>
                  <td className="px-3 py-2 whitespace-pre-line text-slate-700 dark:text-slate-200">
                    {String(cut.overlay_caption_vi || '') || <span className="italic text-slate-400">(SILENT — để trống)</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  const renderQaPreview = (result?: AgentResultPayload) => {
    const core = (result?.core || {}) as Record<string, unknown>;
    const platform = (result?.platform || {}) as Record<string, unknown>;
    const scores = (platform.scores || {}) as Record<string, number>;
    const issues = Array.isArray(platform.issues) ? (platform.issues as Array<{ severity: string; text: string }>) : [];
    const passed = Boolean(platform.pass);

    return (
      <div className="space-y-3">
        <div
          className={`p-3 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
            passed
              ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
              : 'bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200'
          }`}
        >
          <span className="font-semibold">{String(core.summary || '')}</span>
          <span className="font-mono font-bold text-sm">{String(platform.total ?? 0)}/10</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {Object.entries(scores).map(([k, v]) => (
            <div key={k} className="p-2.5 rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] text-center">
              <div className="text-[11px] uppercase tracking-wide text-slate-500">{k}</div>
              <div className="text-base font-bold font-mono text-slate-900 dark:text-slate-100">{v}</div>
            </div>
          ))}
        </div>

        {issues.length === 0 ? (
          <div className="text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" />
            <span>Không phát hiện lỗi cấu trúc hay lệch phương ngữ nào.</span>
          </div>
        ) : (
          <div className="space-y-1.5">
            {issues.map((issue, idx) => (
              <div
                key={idx}
                className={`p-2.5 rounded-lg border text-xs ${
                  issue.severity === 'high'
                    ? 'bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/30 text-red-800 dark:text-red-200'
                    : issue.severity === 'medium'
                      ? 'bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200'
                      : 'bg-slate-50 dark:bg-[#1C222D] border-slate-200 dark:border-[#2A3240] text-slate-700 dark:text-slate-300'
                }`}
              >
                <span className="font-mono uppercase font-semibold mr-2">[{issue.severity}]</span>
                {issue.text}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-3 sm:p-5">
      <div className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#2A3240] flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              {mode === 'chain' ? (
                <Layers className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : (
                <Zap className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
              )}
              <span className="truncate">
                {mode === 'chain'
                  ? 'Sinh trọn bộ 6 → 6c Offline (1 WriteBatch)'
                  : `Tạo nhanh Offline · ${STEP_LABELS[singleAgentId]}`}
              </span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              Mục lịch: Ngày {item.day} — {item.topic}
            </p>
          </div>
          <button
            type="button"
            disabled={isSaving || isEnriching}
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#252E3D] disabled:opacity-40"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {missingScript ? (
            <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-sm text-amber-900 dark:text-amber-200">
              Cần có đầu ra <strong>Bước 4 (Kịch bản)</strong> trước khi sinh nhanh Offline cho bước này.
            </div>
          ) : (
            <>
              {/* Cảnh báo ghi đè approved */}
              {approvedWarningSteps.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/40 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <div>
                    <strong>Lưu ý bảo vệ bản đã duyệt:</strong>{' '}
                    {approvedWarningSteps.map(shortStepLabel).join(', ')} hiện đã có phiên bản{' '}
                    <strong>Đã duyệt (approved)</strong>. Dữ liệu sinh offline mới sẽ lưu dưới dạng{' '}
                    <strong>Bản nháp (draft)</strong> mới và tuyệt đối không ghi đè bản đã duyệt.
                  </div>
                </div>
              )}

              {/* Controls: Grouping toggle + transition_in toggle + AI Enrich-only */}
              <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240]">
                <div className="flex flex-wrap items-center gap-3">
                  {!(mode === 'single' && singleAgentId === 'qa') && (
                    <div className="flex flex-wrap items-center gap-2.5 text-xs">
                      <div className="flex items-center gap-1.5">
                        <span className="text-slate-600 dark:text-slate-400 font-medium">Gom lượt:</span>
                        <div className="inline-flex rounded-lg border border-slate-300 dark:border-[#394457] overflow-hidden bg-white dark:bg-[#0D1117]">
                          <button
                            type="button"
                            disabled={isEnriching || isSaving || isGeneratingOffline}
                            onClick={() => handleToggleGrouping('smart_turn')}
                            className={`px-2.5 py-1.5 font-medium transition-colors ${
                              groupingMode === 'smart_turn'
                                ? 'bg-emerald-600 text-white'
                                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1F2631]'
                            }`}
                          >
                            Chuẩn (smart_turn)
                          </button>
                          <button
                            type="button"
                            disabled={isEnriching || isSaving || isGeneratingOffline}
                            onClick={() => handleToggleGrouping('quota_saver')}
                            className={`px-2.5 py-1.5 font-medium border-l border-slate-300 dark:border-[#394457] transition-colors ${
                              groupingMode === 'quota_saver'
                                ? 'bg-emerald-600 text-white'
                                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1F2631]'
                            }`}
                          >
                            Tiết kiệm lượt video (≤ 26 từ/clip)
                          </button>
                          <button
                            type="button"
                            disabled={isEnriching || isSaving || isGeneratingOffline}
                            onClick={() => handleToggleGrouping('one_line_per_shot')}
                            className={`px-2.5 py-1.5 font-medium border-l border-slate-300 dark:border-[#394457] transition-colors ${
                              groupingMode === 'one_line_per_shot'
                                ? 'bg-emerald-600 text-white'
                                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1F2631]'
                            }`}
                          >
                            1 dòng = 1 shot
                          </button>
                        </div>
                      </div>
                      {groupingMode === 'quota_saver' && (
                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={useKenBurnsForStaticSilent}
                            disabled={isEnriching || isSaving || isGeneratingOffline}
                            onChange={(e) => handleToggleUseKenBurns(e.target.checked)}
                            className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                          />
                          <span>Dùng Ken Burns ảnh tĩnh cho shot câm ít chuyển động</span>
                        </label>
                      )}
                    </div>
                  )}

                  {(mode === 'chain' || (mode === 'single' && singleAgentId === 'video_edit')) && (
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="text-slate-600 dark:text-slate-400 font-medium">Transition 6c:</span>
                      <div className="inline-flex rounded-lg border border-slate-300 dark:border-[#394457] overflow-hidden bg-white dark:bg-[#0D1117]">
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => setTransitionDefault('cut')}
                          className={`px-2.5 py-1.5 font-medium ${
                            transitionDefault === 'cut'
                              ? 'bg-indigo-600 text-white'
                              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1F2631]'
                          }`}
                        >
                          cut
                        </button>
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => setTransitionDefault('crossfade')}
                          className={`px-2.5 py-1.5 font-medium border-l border-slate-300 dark:border-[#394457] ${
                            transitionDefault === 'crossfade'
                              ? 'bg-indigo-600 text-white'
                              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1F2631]'
                          }`}
                        >
                          crossfade
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {canRunEnrichForCurrent && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={aiTier}
                      disabled={isEnriching || isSaving}
                      onChange={(e) => setAiTier(e.target.value as 'flash' | 'lite' | 'pro')}
                      className="text-xs px-2 py-1.5 rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#0D1117] text-slate-800 dark:text-slate-200"
                    >
                      <option value="flash">Flash</option>
                      <option value="lite">Lite</option>
                      <option value="pro">Pro</option>
                    </select>
                    {isEnriching ? (
                      <button
                        type="button"
                        onClick={handleStopEnrich}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-600 hover:bg-red-700 text-white"
                      >
                        <Square className="w-3.5 h-3.5 fill-current" />
                        <span>Dừng giữa chừng</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isSaving || isGeneratingOffline}
                        onClick={() => void handleRunChunkedEnrich(currentEnrichTarget)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>
                          AI hoàn thiện {shortStepLabel(currentEnrichTarget)} (chia lô 8–10 shot)
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Progress / Enrich Notice */}
              {isGeneratingOffline && (
                <div className="px-3 py-2.5 rounded-lg bg-slate-100 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] text-xs text-slate-700 dark:text-slate-200 flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>Đang tổng hợp prompt &amp; dịch chỉ dẫn hành động...</span>
                </div>
              )}

              {isEnriching && enrichProgress && (
                <div className="px-3 py-2 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/35 text-xs text-indigo-800 dark:text-indigo-200 flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>
                    Đang xử lý tuần tự {enrichTargetRunning ? shortStepLabel(enrichTargetRunning) : ''}: lô{' '}
                    <strong>{enrichProgress.completedChunks + 1}/{enrichProgress.totalChunks}</strong> (
                    {enrichProgress.currentShotCodes.join(', ')})...
                  </span>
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

              {/* Metrics strip */}
              {stats && !(mode === 'single' && singleAgentId === 'qa') && (
                <div className="space-y-2">
                  {groupingMode === 'quota_saver' && baselineOneLineCount > 0 && (() => {
                    const aiVideoCount = stats.videoShots ?? stats.totalShots - (stats.kenBurnsShots || 0);
                    const savedCount = Math.max(0, baselineOneLineCount - aiVideoCount);
                    return (
                      <div className="px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-xs text-emerald-800 dark:text-emerald-200 font-medium">
                        {aiVideoCount} clip video
                        {(stats.kenBurnsShots || 0) > 0 ? ` + ${stats.kenBurnsShots} Ken Burns` : ''}
                        {savedCount > 0
                          ? ` (tiết kiệm ${savedCount} lượt so với ${baselineOneLineCount} clip gốc · giữ 100% lời thoại)`
                          : ` (so với ${baselineOneLineCount} clip gốc · giữ 100% lời thoại)`}
                      </div>
                    );
                  })()}
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
                    <div className="p-2 rounded-lg border border-slate-200 dark:border-[#2A3240]">
                      <div className="text-[10px] uppercase text-slate-500">Số cảnh</div>
                      <div className="text-sm font-bold font-mono">{stats.totalScenes}</div>
                    </div>
                    <div className="p-2 rounded-lg border border-slate-200 dark:border-[#2A3240]">
                      <div className="text-[10px] uppercase text-slate-500">Số shot</div>
                      <div className="text-sm font-bold font-mono">{stats.totalShots}</div>
                    </div>
                    <div className="p-2 rounded-lg border border-slate-200 dark:border-[#2A3240]">
                      <div className="text-[10px] uppercase text-slate-500">SILENT</div>
                      <div className="text-sm font-bold font-mono">{stats.silentShots}</div>
                    </div>
                    <div className="p-2 rounded-lg border border-slate-200 dark:border-[#2A3240]">
                      <div className="text-[10px] uppercase text-slate-500">
                        {groupingMode === 'quota_saver' ? 'Thoại > 26 từ' : 'Thoại > 7.5s'}
                      </div>
                      <div className={`text-sm font-bold font-mono ${stats.longSingleLines > 0 && groupingMode !== 'quota_saver' ? 'text-amber-600 dark:text-amber-400' : ''}`}>
                        {stats.longSingleLines}
                      </div>
                    </div>
                    <div className="p-2 rounded-lg border border-slate-200 dark:border-[#2A3240]">
                      <div className="text-[10px] uppercase text-slate-500">Thời lượng</div>
                      <div className="text-sm font-bold font-mono">~{stats.estimatedDurationSec}s</div>
                    </div>
                    <div className="p-2 rounded-lg border border-slate-200 dark:border-[#2A3240]">
                      <div className="text-[10px] uppercase text-slate-500">Cần *En</div>
                      <div className="text-sm font-bold font-mono">{stats.needsEnPolish}</div>
                    </div>
                  </div>
                </div>
              )}

              {/* Warnings */}
              {warnings.length > 0 && !(mode === 'single' && singleAgentId === 'qa') && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] text-xs space-y-1">
                  <div className="font-semibold text-slate-700 dark:text-slate-200">Lưu ý phát hiện ({warnings.length}):</div>
                  <ul className="list-disc pl-4 text-slate-600 dark:text-slate-300 space-y-0.5">
                    {warnings.slice(0, 6).map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Tabs */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-[#2A3240]">
                <div className="flex flex-wrap items-center gap-1">
                  {mode === 'chain' ? (
                    <>
                      {(
                        [
                          { id: 'production', label: '6 · Hậu cần', Icon: Film },
                          { id: 'image_gen', label: '6a · Ảnh', Icon: ImageIcon },
                          { id: 'video_gen', label: '6b · Video', Icon: Video },
                          { id: 'video_edit', label: '6c · Dựng', Icon: Layers },
                          { id: 'json', label: 'JSON thô', Icon: Code2 }
                        ] as const
                      ).map(({ id, label, Icon }) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setActiveTab(id)}
                          className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
                            activeTab === id
                              ? 'border-emerald-600 text-emerald-700 dark:text-emerald-300'
                              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          <span>{label}</span>
                        </button>
                      ))}
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setActiveTab('preview')}
                        className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 ${
                          activeTab === 'preview'
                            ? 'border-emerald-600 text-emerald-700 dark:text-emerald-300'
                            : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                        }`}
                      >
                        {singleAgentId === 'qa' ? <ShieldCheck className="w-3.5 h-3.5" /> : <Film className="w-3.5 h-3.5" />}
                        <span>Xem trước</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('json')}
                        className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 ${
                          activeTab === 'json'
                            ? 'border-emerald-600 text-emerald-700 dark:text-emerald-300'
                            : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                        }`}
                      >
                        <Code2 className="w-3.5 h-3.5" />
                        <span>JSON thô</span>
                      </button>
                    </>
                  )}
                </div>

                {activeTab !== 'json' && activeTabJsonPayload && (
                  <button
                    type="button"
                    disabled={isGeneratingOffline}
                    onClick={() => void handleCopyJsonPayload(activeTabJsonPayload, activeTabCopyKey)}
                    className={`mb-1 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap disabled:opacity-50 ${
                      copiedJsonKey === activeTabCopyKey
                        ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                        : 'bg-white dark:bg-[#1C222D] border-slate-300 dark:border-[#394457] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                    }`}
                  >
                    {copiedJsonKey === activeTabCopyKey ? (
                      <Check className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>
                      {copiedJsonKey === activeTabCopyKey
                        ? `Đã sao chép ${activeTabCopyLabel}`
                        : `Copy JSON ${activeTabCopyLabel}`}
                    </span>
                  </button>
                )}
              </div>

              {copyJsonError && (
                <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-xs text-amber-900 dark:text-amber-200">
                  {copyJsonError}
                </div>
              )}

              {/* Tab Content */}
              <div>
                {activeTab === 'json' ? (
                  <div className="space-y-2.5">
                    {mode === 'chain' && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {(
                            [
                              { id: 'all', label: 'Tất cả (6 → 6c)' },
                              { id: 'production', label: '6 · Hậu cần' },
                              { id: 'image_gen', label: '6a · Ảnh' },
                              { id: 'video_gen', label: '6b · Video' },
                              { id: 'video_edit', label: '6c · Dựng' }
                            ] as const
                          ).map((sub) => (
                            <button
                              key={sub.id}
                              type="button"
                              onClick={() => setRawJsonStep(sub.id)}
                              className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
                                rawJsonStep === sub.id
                                  ? 'bg-emerald-600 text-white border-emerald-600'
                                  : 'bg-white dark:bg-[#1C222D] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#2A3240] hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                              }`}
                            >
                              {sub.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="rounded-xl overflow-hidden border border-slate-800 bg-slate-950">
                      <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-slate-800 bg-slate-900/90 text-[11px] text-slate-300">
                        <span className="font-mono">
                          {activeRawJsonLabel} · {activeRawJsonKey === 'all' ? 'chain_bundle' : activeRawJsonKey}
                        </span>
                        <button
                          type="button"
                          disabled={!activeRawJsonPayload || isGeneratingOffline}
                          onClick={() => void handleCopyJsonPayload(activeRawJsonPayload, `pre:${activeRawJsonKey}`)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors disabled:opacity-40 ${
                            copiedJsonKey === `pre:${activeRawJsonKey}`
                              ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                              : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                          }`}
                        >
                          {copiedJsonKey === `pre:${activeRawJsonKey}` ? (
                            <Check className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <Copy className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span>{copiedJsonKey === `pre:${activeRawJsonKey}` ? 'Đã sao chép' : 'Copy JSON'}</span>
                        </button>
                      </div>
                      <pre className="p-4 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-[380px] whitespace-pre-wrap select-text">
                        {activeRawJsonPayload ? JSON.stringify(activeRawJsonPayload, null, 2) : 'Đang tạo dữ liệu JSON...'}
                      </pre>
                    </div>
                  </div>
                ) : mode === 'chain' && finalChain ? (
                  activeTab === 'production' ? (
                    renderShotsTable('production', finalChain.production.result)
                  ) : activeTab === 'image_gen' ? (
                    renderShotsTable('image_gen', finalChain.imageGen.result)
                  ) : activeTab === 'video_gen' ? (
                    renderShotsTable('video_gen', finalChain.videoGen.result)
                  ) : (
                    renderShotsTable('video_edit', finalChain.videoEdit.result)
                  )
                ) : singleBundle ? (
                  singleAgentId === 'qa' ? (
                    renderQaPreview(singleBundle.output.result)
                  ) : (
                    renderShotsTable(singleAgentId, singleBundle.output.result)
                  )
                ) : null}
              </div>
            </>
          )}

          {saveError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-xs text-red-800 dark:text-red-200 space-y-1.5"
            >
              <div>{saveError}</div>
              {saveIsQuotaExhausted && activeTabJsonPayload && (
                <button
                  type="button"
                  onClick={() => void handleCopyJsonPayload(activeTabJsonPayload, 'quota_copy_json')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-white dark:bg-[#0D1117] border border-red-300 dark:border-red-500/40 text-red-800 dark:text-red-200 hover:bg-red-100 dark:hover:bg-red-500/20"
                >
                  {copiedJsonKey === 'quota_copy_json' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedJsonKey === 'quota_copy_json' ? 'Đã sao chép JSON' : 'Copy JSON tạm'}</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-[#2A3240] bg-slate-50/80 dark:bg-[#12161D] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Lưu dưới dạng <strong>Bản nháp (draft)</strong>. Nếu lỗi mạng khi lưu, bấm Thử lại vẫn dùng nguyên ID cố định để không tạo bản trùng.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isSaving || isEnriching}
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-[#394457] hover:bg-slate-100 dark:hover:bg-[#252E3D] disabled:opacity-50"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={missingScript || isSaving || isEnriching || isGeneratingOffline}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
            >
              {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>
                {saveError
                  ? 'Thử lại'
                  : mode === 'chain'
                    ? 'Lưu chuỗi 6 → 6c (WriteBatch)'
                    : 'Lưu bản nháp'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
