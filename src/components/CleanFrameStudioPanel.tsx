import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  Code2,
  Columns2,
  Copy,
  Download,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  Maximize2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Type,
  Upload,
  UserPlus,
  Users,
  Wand2,
  X
} from 'lucide-react';
import {
  AgentOutput,
  CalendarItem,
  CameraAngleId,
  CastSheetProposal,
  Channel,
  ChannelCharacter,
  DiscoveredGeminiModel,
  DriveMediaAsset,
  GeminiModelsDiscoveryResponse,
  ImageReferencePayload,
  SCHEMA_VERSION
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
import {
  buildShotContinuityPlan,
  CAMERA_ANGLE_LIST,
  CAMERA_ANGLE_PRESETS,
  createCustomAngleShotForScene,
  extractCastProposalsFromImageOutput,
  groupFramesBySceneWithAnchors,
  isChildShotStaleAgainstAnchor,
  MAX_IMAGE_CONDITIONING_REFS,
  normalizeCameraAngleId
} from '../utils/characterContinuity';
import {
  compressBlobToReferenceBase64,
  imageUrlOrDataUrlToCompressedBase64,
  loadCharacterSheetBlob,
  loadCharacterSheetObjectUrl
} from '../services/characterAssetStore';
import { fetchWithFirebaseAuth } from '../firebase';
import { readResponseJsonSafe } from '../utils/safeHttpJson';
import { ChannelCharacterBiblePanel } from './ChannelCharacterBiblePanel';
import { ContinuityCompareModal } from './ContinuityCompareModal';

interface CleanFrameGenerationState {
  status: 'idle' | 'loading' | 'success' | 'error';
  imageUrl?: string;
  queueInfo?: string;
  error?: string;
  modelUsed?: string;
  referenceCountUsed?: number;
}

export interface CleanFrameStudioPanelProps {
  channel: Channel;
  item: CalendarItem;
  ownerId?: string;
  channelCharacters?: ChannelCharacter[];
  onSaveCharacter?: (character: ChannelCharacter) => Promise<void>;
  onDeleteCharacter?: (characterId: string) => Promise<void>;
  imageOutput: AgentOutput | null;
  videoOutput: AgentOutput | null;
  assets: DriveMediaAsset[];
  allowVideoRender?: boolean;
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
  ownerId = 'local',
  channelCharacters = [],
  onSaveCharacter,
  onDeleteCharacter,
  imageOutput,
  videoOutput,
  assets,
  allowVideoRender = true,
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

  // User-added multi-angle shots per calendar item (e.g. + Thêm góc quay 1B, 1C)
  const [customAngleFrames, setCustomAngleFrames] = useState<CleanSceneFrame[]>([]);
  const [addAngleForScene, setAddAngleForScene] = useState<number | null>(null);
  const [newAngleType, setNewAngleType] = useState<CameraAngleId>('over_the_shoulder');
  const [newAngleChars, setNewAngleChars] = useState<string[]>([]);
  const [newAngleBlocking, setNewAngleBlocking] = useState<string>('');
  const [newAngleActionEn, setNewAngleActionEn] = useState<string>('');

  // Per-frame disabled reference IDs (user can toggle individual ref chips on/off)
  const [disabledRefsByFrame, setDisabledRefsByFrame] = useState<Record<string, string[]>>({});
  const [charSheetUrls, setCharSheetUrls] = useState<Record<string, string>>({});
  const [showBibleModal, setShowBibleModal] = useState<boolean>(false);
  const [compareFrameId, setCompareFrameId] = useState<string | null>(null);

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
  const [availableImageModels, setAvailableImageModels] = useState<DiscoveredGeminiModel[]>([]);
  const [serverImageModel, setServerImageModel] = useState<string>('gemini-nano-banana-2.1');
  const [selectedImageModel, setSelectedImageModel] = useState<string>('');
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

  // Load IndexedDB preview URLs for channel characters
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next: Record<string, string> = {};
      for (const ch of channelCharacters) {
        if (ch.referenceSheetLocalKey) {
          const url = await loadCharacterSheetObjectUrl(ch.referenceSheetLocalKey);
          if (url) next[ch.id] = url;
        }
      }
      if (!cancelled) {
        setCharSheetUrls(next);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [channelCharacters]);

  const availableCharSheetIds = useMemo(
    () => new Set(Object.keys(charSheetUrls)),
    [charSheetUrls]
  );

  // Tự động lấy danh sách model tạo ảnh khả dụng từ GEMINI_API_KEY
  useEffect(() => {
    let active = true;
    void fetchWithFirebaseAuth('/api/gemini/models', { method: 'GET' })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: Partial<GeminiModelsDiscoveryResponse> | null) => {
        if (!active || !payload?.ok) return;
        const imgModels = (payload.models || []).filter((m) => Boolean(m.isImageGenerationModel));
        if (imgModels.length > 0) {
          setAvailableImageModels(imgModels);
        }
        if (payload.currentConfig?.modelImage) {
          setServerImageModel(payload.currentConfig.modelImage);
        }
      })
      .catch(() => {
        // ignore network errors
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!hasManualEdit) {
      setRawImageJson(autoSynced.rawImageJson);
      setRawVideoJson(autoSynced.rawVideoJson);
    }
  }, [autoSynced.rawImageJson, autoSynced.rawVideoJson, hasManualEdit]);

  // Reset per-item state when switching calendar item
  useEffect(() => {
    setHasManualEdit(false);
    setRawImageJson(autoSynced.rawImageJson);
    setRawVideoJson(autoSynced.rawVideoJson);
    setFrameStates({});
    setCustomAngleFrames([]);
    setAddAngleForScene(null);
    setDisabledRefsByFrame({});
    setCompareFrameId(null);
  }, [item.id]);

  const synced = useMemo(
    () => syncImageAndVideoStoryboards(rawImageJson, rawVideoJson),
    [rawImageJson, rawVideoJson]
  );

  const effectiveAspectRatio: SupportedAspectRatio =
    aspectRatioOverride === 'auto' ? synced.aspectRatio : aspectRatioOverride;

  // Combine parsed frames + user-added custom angle frames
  const allFrames = useMemo(
    () => [...synced.frames, ...customAngleFrames],
    [synced.frames, customAngleFrames]
  );

  const groupedStoryboard = useMemo(
    () => groupFramesBySceneWithAnchors(allFrames),
    [allFrames]
  );

  // Extract cast_sheet proposals from Agent 6a output
  const castProposals = useMemo(
    () =>
      extractCastProposalsFromImageOutput(
        imageOutput?.result as Record<string, unknown> | undefined,
        channelCharacters
      ),
    [imageOutput?.result, channelCharacters]
  );

  const newCastProposals = useMemo(
    () => castProposals.filter((p) => p.isNewProposal),
    [castProposals]
  );

  const markCopied = useCallback((key: string) => {
    setCopiedId(key);
    setTimeout(() => {
      setCopiedId((prev) => (prev === key ? null : prev));
    }, 1800);
  }, []);

  const handleResyncFromAgents = () => {
    setHasManualEdit(false);
    setRawImageJson(autoSynced.rawImageJson);
    setRawVideoJson(allowVideoRender ? autoSynced.rawVideoJson : '');
    onStatusBanner({
      type: 'info',
      text: allowVideoRender
        ? 'Đã đồng bộ lại JSON Ảnh (6a) và Video Motion (6b) mới nhất từ Channel Studio.'
        : 'Đã đồng bộ lại JSON Ảnh (6a) mới nhất từ Channel Studio.'
    });
  };

  const handleSaveCastProposalToBible = async (proposal: CastSheetProposal) => {
    if (!onSaveCharacter) return;
    const nowIso = new Date().toISOString();
    const newChar: ChannelCharacter = {
      id: `char_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      ownerId,
      channelId: channel.id,
      code: proposal.code,
      name: proposal.name,
      roleVi: proposal.roleVi,
      visualDnaVi: proposal.visualDnaVi,
      visualDnaEn: proposal.visualDnaEn || proposal.visualDnaVi,
      defaultOutfitEn: proposal.defaultOutfitEn,
      ...(proposal.signaturePropsEn ? { signaturePropsEn: proposal.signaturePropsEn } : {}),
      referenceSheetLocalKey: null,
      referenceSheetDriveFileId: null,
      referenceSheetDriveUrl: null,
      referenceSheetMimeType: null,
      referenceSheetSource: null,
      isLocked: true,
      schemaVersion: SCHEMA_VERSION,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    await onSaveCharacter(newChar);
    onStatusBanner({
      type: 'success',
      text: `Đã lưu nhân vật ${newChar.code} (${newChar.name}) vào Thư viện Nhân vật của kênh.`
    });
  };

  const toggleRefForFrame = (frameId: string, refId: string) => {
    setDisabledRefsByFrame((prev) => {
      const current = new Set(prev[frameId] || []);
      if (current.has(refId)) {
        current.delete(refId);
      } else {
        current.add(refId);
      }
      return { ...prev, [frameId]: Array.from(current) };
    });
  };

  const openAddAngleForm = (sceneNumber: number, anchorFrame: CleanSceneFrame) => {
    setAddAngleForScene(sceneNumber);
    setNewAngleType('over_the_shoulder');
    const initialChars =
      anchorFrame.charactersPresent && anchorFrame.charactersPresent.length > 0
        ? anchorFrame.charactersPresent
        : channelCharacters.slice(0, 2).map((c) => c.code);
    setNewAngleChars(initialChars);
    setNewAngleBlocking(anchorFrame.spatialBlocking || '');
    setNewAngleActionEn('');
  };

  const handleConfirmAddAngle = (sceneNumber: number, existingSceneFrames: CleanSceneFrame[]) => {
    const visualStyleGuide = synced.imageStatus.ok ? synced.imageStatus.visualStyleGuide : '';
    const consistencyNotes = synced.imageStatus.ok
      ? synced.imageStatus.characterConsistencyNotes
      : '';

    const created = createCustomAngleShotForScene({
      sceneNumber,
      existingSceneFrames,
      cameraAngle: newAngleType,
      charactersPresent: newAngleChars,
      spatialBlocking: newAngleBlocking,
      actionNotesEn: newAngleActionEn,
      aspectRatio: effectiveAspectRatio,
      visualStyleGuide,
      characterConsistencyNotes: consistencyNotes
    });

    setCustomAngleFrames((prev) => [...prev, created]);
    setAddAngleForScene(null);
    onStatusBanner({
      type: 'success',
      text: `Đã thêm góc quay ${created.shotCode} (${CAMERA_ANGLE_PRESETS[newAngleType].shortLabelVi}) vào Cảnh ${sceneNumber}.`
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

  const findAnchorForFrame = useCallback(
    (frame: CleanSceneFrame): CleanSceneFrame | null => {
      if (frame.kind !== 'scene' || frame.sceneNumber === null) return null;
      const group = groupedStoryboard.scenes.find((s) => s.sceneNumber === frame.sceneNumber);
      return group ? group.anchorFrame : null;
    },
    [groupedStoryboard.scenes]
  );

  const getContinuityPlanForFrame = useCallback(
    (frame: CleanSceneFrame, overrideAnchorUrl?: string | null) => {
      const anchorFrame = findAnchorForFrame(frame);
      const anchorSlotKey = anchorFrame ? mapCleanFrameToChannelSlotKey(anchorFrame) : null;
      const anchorAsset = anchorSlotKey
        ? assets.find((a) => a.slotKey === anchorSlotKey && a.kind === 'image') || null
        : null;
      const anchorPreviewUrl =
        overrideAnchorUrl ||
        (anchorFrame ? frameStates[anchorFrame.id]?.imageUrl : null) ||
        resolveAssetPreviewUrl(anchorAsset);

      return {
        anchorFrame,
        anchorAsset,
        anchorPreviewUrl,
        plan: buildShotContinuityPlan({
          frame,
          anchorFrame,
          anchorSlotKey,
          anchorAssetAvailable: Boolean(anchorPreviewUrl),
          characters: channelCharacters,
          availableCharacterSheetIds: availableCharSheetIds,
          disabledRefIds: new Set(disabledRefsByFrame[frame.id] || []),
          provider,
          visualStyleGuide: synced.imageStatus.ok ? synced.imageStatus.visualStyleGuide : undefined
        })
      };
    },
    [
      assets,
      availableCharSheetIds,
      channelCharacters,
      disabledRefsByFrame,
      findAnchorForFrame,
      frameStates,
      provider,
      resolveAssetPreviewUrl,
      synced.imageStatus
    ]
  );

  const handleGenerateSingleFrame = useCallback(
    async (
      frame: CleanSceneFrame,
      overrideAnchorDataUrl?: string | null
    ): Promise<string | null> => {
      const slotKey = mapCleanFrameToChannelSlotKey(frame);
      const targetRatio =
        aspectRatioOverride === 'auto' ? frame.aspectRatio : aspectRatioOverride;

      const { anchorPreviewUrl, plan } = getContinuityPlanForFrame(frame, overrideAnchorDataUrl);

      setFrameStates((prev) => ({
        ...prev,
        [frame.id]: {
          status: 'loading',
          queueInfo:
            provider === 'free-horde'
              ? 'Đang gửi tới AI Horde ($0)...'
              : plan.activeReferences.length > 0
                ? `Đang khóa ${plan.activeReferences.length} ảnh tham chiếu & tạo ảnh Gemini...`
                : 'Đang tạo ảnh Gemini...'
        }
      }));

      try {
        // Compress & attach up to 4 reference images when using Gemini Image
        const referenceImages: ImageReferencePayload[] = [];
        if (provider === 'gemini' && plan.activeReferences.length > 0) {
          for (const ref of plan.activeReferences.slice(0, MAX_IMAGE_CONDITIONING_REFS)) {
            if (ref.role === 'scene_anchor' && anchorPreviewUrl) {
              const encoded = await imageUrlOrDataUrlToCompressedBase64(anchorPreviewUrl, 1024);
              if (encoded) {
                referenceImages.push({
                  role: 'scene_anchor',
                  label: ref.labelEn,
                  mimeType: encoded.mimeType,
                  base64Data: encoded.base64Data
                });
              }
            } else if (ref.role === 'character_sheet' && ref.characterId) {
              const ch = channelCharacters.find((c) => c.id === ref.characterId);
              if (ch?.referenceSheetLocalKey) {
                const blob = await loadCharacterSheetBlob(ch.referenceSheetLocalKey);
                if (blob) {
                  const encoded = await compressBlobToReferenceBase64(blob, 1024);
                  referenceImages.push({
                    role: 'character_sheet',
                    label: ref.labelEn,
                    mimeType: encoded.mimeType,
                    base64Data: encoded.base64Data
                  });
                }
              }
            }
          }
        }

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
            ...(provider === 'gemini' && selectedImageModel ? { model: selectedImageModel } : {}),
            promptEn: plan.finalPromptEn,
            ...(referenceImages.length > 0 ? { referenceImages } : {})
          })
        });

        const parsed = await readResponseJsonSafe<{
          pending?: boolean;
          jobId?: string;
          dataUrl?: string;
          mimeType?: string;
          modelUsed?: string;
          referenceCountUsed?: number;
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
        let finalModel =
          data.modelUsed ||
          (provider === 'free-horde'
            ? 'ai-horde-community'
            : selectedImageModel || serverImageModel);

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
          promptUsed: plan.finalPromptEn,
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
              modelUsed: finalModel,
              referenceCountUsed: data.referenceCountUsed ?? referenceImages.length
            }
          }));
          const refText =
            referenceImages.length > 0
              ? ` (đã khóa ${referenceImages.length} ảnh tham chiếu đồng nhất)`
              : '';
          onStatusBanner({
            type: 'success',
            text: `Đã tạo "${frame.label}"${refText} và tự động nạp vào ô ${slotKey}.`
          });
        }
        return finalDataUrl;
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
        return null;
      }
    },
    [
      aspectRatioOverride,
      channel.id,
      channelCharacters,
      getContinuityPlanForFrame,
      imageSize,
      item.id,
      onLedgerSpendUpdate,
      onRegisterAssetWithBlob,
      onStatusBanner,
      pollAiHordeUntilDone,
      provider,
      selectedImageModel,
      serverImageModel
    ]
  );

  // Batch generate 2-stage: Cover -> Master Anchor (1A) -> Child Angles (1B, 1C...) per scene
  const handleGenerateAllFrames = async () => {
    if (isGeneratingAll || allFrames.length === 0) return;
    setIsGeneratingAll(true);
    try {
      if (groupedStoryboard.coverFrame) {
        await handleGenerateSingleFrame(groupedStoryboard.coverFrame);
      }
      for (const sceneGroup of groupedStoryboard.scenes) {
        const anchorDataUrl = await handleGenerateSingleFrame(sceneGroup.anchorFrame);
        for (const childFrame of sceneGroup.childFrames) {
          await handleGenerateSingleFrame(childFrame, anchorDataUrl);
        }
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
    const text = formatAllCleanPromptsForCopy(allFrames, effectiveAspectRatio);
    if (await copyToClipboardSafe(text)) {
      markCopied('all-images');
    }
  };

  const handleCopyAllVideoPrompts = async () => {
    const text = formatAllVideoPromptsForCopy(allFrames, effectiveAspectRatio);
    if (!text) return;
    if (await copyToClipboardSafe(text)) {
      markCopied('all-videos');
    }
  };

  const totalExcludedFields = useMemo(
    () =>
      allFrames.reduce(
        (sum, f) => sum + f.excludedFields.length + (f.videoPrompt?.excludedFields.length ?? 0),
        0
      ),
    [allFrames]
  );

  const filledChannelSlotsCount = useMemo(
    () =>
      allFrames.filter((f) =>
        assets.some((a) => a.slotKey === mapCleanFrameToChannelSlotKey(f) && a.kind === 'image')
      ).length,
    [assets, allFrames]
  );

  const framesWithVideoCount = useMemo(
    () => allFrames.filter((f) => Boolean(f.videoPrompt)).length,
    [allFrames]
  );

  const compareFrame = useMemo(
    () => (compareFrameId ? allFrames.find((f) => f.id === compareFrameId) || null : null),
    [allFrames, compareFrameId]
  );

  const renderShotCard = (frame: CleanSceneFrame, sceneAnchorFrame?: CleanSceneFrame | null) => {
    const slotKey = mapCleanFrameToChannelSlotKey(frame);
    const matchedAsset = assets.find((a) => a.slotKey === slotKey && a.kind === 'image') || null;
    const channelPreviewUrl = resolveAssetPreviewUrl(matchedAsset);
    const genState = frameStates[frame.id] || { status: 'idle' };
    const displayImageUrl = genState.imageUrl || channelPreviewUrl;
    const isLoading = genState.status === 'loading';

    const { anchorAsset, plan } = getContinuityPlanForFrame(frame);
    const isStaleAgainstAnchor =
      plan.isChildShot &&
      isChildShotStaleAgainstAnchor(anchorAsset?.updatedAt, matchedAsset?.updatedAt);
    const disabledSet = new Set(disabledRefsByFrame[frame.id] || []);
    const angleLabel = frame.cameraAngle
      ? CAMERA_ANGLE_PRESETS[normalizeCameraAngleId(frame.cameraAngle)].shortLabelVi
      : null;

    return (
      <article
        key={frame.id}
        data-testid={`cleanframe-card-${slotKey}`}
        className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] overflow-hidden flex flex-col justify-between"
      >
        <div className="p-3 space-y-2.5">
          {/* Card Header */}
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="font-bold text-slate-900 dark:text-slate-100 truncate">
                  {frame.label}
                </span>
                {frame.kind === 'scene' && frame.isSceneAnchor !== false && (
                  <span className="font-mono text-[10px] font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 px-1.5 py-0.5 rounded">
                    Neo Master
                  </span>
                )}
                {angleLabel &&
                  frame.isSceneAnchor === false &&
                  !frame.label.includes(angleLabel) && (
                    <span className="text-[11px] text-slate-500 dark:text-[#8B98AB]">
                      · {angleLabel}
                    </span>
                  )}
              </div>
              <div className="flex flex-wrap items-center gap-x-1.5 text-[11px] font-mono text-slate-500 dark:text-[#8B98AB] tabular-nums">
                <span>{effectiveAspectRatio}</span>
                {allowVideoRender && frame.videoPrompt?.durationSec && (
                  <span>· {frame.videoPrompt.durationSec}s</span>
                )}
                {plan.references.length > 0 && provider === 'gemini' && (
                  <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                    · {plan.activeReferences.length}/{MAX_IMAGE_CONDITIONING_REFS} ảnh neo
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {(displayImageUrl || plan.references.length > 0) && frame.kind === 'scene' && (
                <button
                  type="button"
                  data-testid={`cleanframe-compare-btn-${slotKey}`}
                  onClick={() => setCompareFrameId(frame.id)}
                  aria-label={`So sánh đồng nhất cho ${frame.label}`}
                  title="So sánh đối chiếu với Ảnh Nhân vật & Neo 1A"
                  className="p-1 rounded border border-slate-200 dark:border-[#2A3240] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1F2631]"
                >
                  <Columns2 className="w-3.5 h-3.5" />
                </button>
              )}
              {matchedAsset ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Đã nạp</span>
                </span>
              ) : (
                <span className="text-[11px] text-slate-400 dark:text-slate-500 whitespace-nowrap">
                  Chưa có ảnh
                </span>
              )}
            </div>
          </div>

          {/* Reference Chips (Toggleable Scene Anchor + Character Sheets) */}
          {plan.references.length > 0 && (
            <div
              data-testid={`cleanframe-refs-${slotKey}`}
              className="flex flex-wrap items-center gap-1.5 pt-0.5"
            >
              {plan.references.map((ref) => {
                const isDisabled = disabledSet.has(ref.id);
                const isActive = ref.available && !isDisabled;
                const thumbUrl =
                  ref.role === 'character_sheet' && ref.characterId
                    ? charSheetUrls[ref.characterId]
                    : null;
                return (
                  <button
                    key={ref.id}
                    type="button"
                    disabled={!ref.available}
                    onClick={() => toggleRefForFrame(frame.id, ref.id)}
                    title={
                      !ref.available
                        ? `${ref.labelVi}: Chưa có ảnh chuẩn`
                        : isActive
                          ? `Đang đính kèm ${ref.labelVi} (bấm để tắt)`
                          : `Đang tắt ${ref.labelVi} (bấm để bật)`
                    }
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-medium transition-colors ${
                      !ref.available
                        ? 'border-amber-200 dark:border-amber-500/35 bg-amber-50/70 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 cursor-not-allowed'
                        : isActive
                          ? 'border-emerald-300 dark:border-emerald-500/45 bg-emerald-50/80 dark:bg-emerald-500/15 text-emerald-900 dark:text-emerald-200'
                          : 'border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] text-slate-400 line-through'
                    }`}
                  >
                    {thumbUrl && (
                      <img
                        src={thumbUrl}
                        alt=""
                        className="w-3.5 h-3.5 rounded-xs object-cover shrink-0"
                      />
                    )}
                    <span className="font-mono">{ref.code}</span>
                    {!ref.available && <span>(chưa có ảnh)</span>}
                  </button>
                );
              })}
            </div>
          )}

          {/* Missing Anchor or Stale Child Warnings */}
          {plan.missingAnchorWarningVi && (
            <div className="rounded-md border border-amber-200 dark:border-amber-500/35 bg-amber-50/70 dark:bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{plan.missingAnchorWarningVi}</span>
            </div>
          )}
          {isStaleAgainstAnchor && (
            <div className="rounded-md border border-amber-200 dark:border-amber-500/35 bg-amber-50/70 dark:bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                Ảnh Neo {sceneAnchorFrame?.shotCode || `${frame.sceneNumber}A`} vừa được cập nhật mới hơn góc này. Nên tạo lại góc {plan.shotCode} để đồng bộ ánh sáng &amp; bối cảnh.
              </span>
            </div>
          )}

          {/* Image Preview Box */}
          <div className="relative rounded-lg bg-slate-900/95 border border-slate-200 dark:border-[#2A3240] min-h-[140px] max-h-[210px] flex items-center justify-center overflow-hidden">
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
              <div className="flex flex-col items-center gap-1 py-8 text-slate-400 dark:text-slate-500 text-xs">
                <ImageIcon className="w-5 h-5" />
                <span>Chưa tạo khung hình ({slotKey})</span>
              </div>
            )}
          </div>

          {genState.status === 'error' && genState.error && (
            <div className="rounded-md border border-rose-200 dark:border-rose-500/35 bg-rose-50 dark:bg-rose-500/15 px-2.5 py-2 text-[11px] text-rose-800 dark:text-rose-300">
              {genState.error}
            </div>
          )}

          {/* Spatial Blocking note if present */}
          {frame.spatialBlocking && (
            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
              <span className="font-semibold text-slate-800 dark:text-slate-200">Trục 180°: </span>
              {frame.spatialBlocking}
            </p>
          )}

          {/* Clean Sanitized Image Prompt */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                Prompt Ảnh sạch (Zero-Text)
              </span>
              <span className="text-emerald-700 dark:text-emerald-300 font-medium tabular-nums">
                Đã lọc {frame.excludedFields.length} trường chữ
              </span>
            </div>
            <div className="bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-md p-2">
              <p
                className="text-[11px] font-mono leading-relaxed text-slate-700 dark:text-slate-300 line-clamp-3"
                title={plan.finalPromptEn}
              >
                {plan.finalPromptEn}
              </p>
            </div>
          </div>

          {/* Paired Video Motion Prompt */}
          {allowVideoRender && frame.videoPrompt && (
            <div className="space-y-1 pt-1 border-t border-slate-100 dark:border-[#212836]">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-violet-800 dark:text-violet-300 flex items-center gap-1">
                  <Film className="w-3 h-3" />
                  <span>Prompt Chuyển động Video (6b)</span>
                </span>
                {frame.videoPrompt.durationSec && (
                  <span className="font-mono text-slate-500 dark:text-[#8B98AB] tabular-nums">
                    {frame.videoPrompt.durationSec}s
                  </span>
                )}
              </div>
              <div className="bg-violet-50/40 dark:bg-violet-500/15 border border-violet-200/80 dark:border-violet-500/35 rounded-md p-2">
                <p
                  className="text-[11px] font-mono leading-relaxed text-slate-700 dark:text-slate-300 line-clamp-2"
                  title={frame.videoPrompt.cleanMotionPrompt}
                >
                  {frame.videoPrompt.cleanMotionPrompt}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Card Actions */}
        <div className="px-3 py-2.5 bg-slate-50 dark:bg-[#1C222D] border-t border-slate-100 dark:border-[#212836] grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={isLoading}
            data-testid={`cleanframe-gen-btn-${slotKey}`}
            onClick={() => void handleGenerateSingleFrame(frame)}
            className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 min-h-[40px] sm:min-h-[32px] rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-[11px] font-semibold whitespace-nowrap"
          >
            {isLoading ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Wand2 className="w-3 h-3" />
            )}
            <span>
              {provider === 'free-horde'
                ? 'Tạo ($0)'
                : plan.activeReferences.length > 0
                  ? `Tạo (${plan.activeReferences.length} neo)`
                  : 'Tạo Gemini'}
            </span>
          </button>

          <button
            type="button"
            onClick={async () => {
              if (await copyToClipboardSafe(plan.finalPromptEn)) {
                markCopied(`img-${frame.id}`);
              }
            }}
            className="inline-flex items-center justify-center gap-1 px-2 py-1.5 min-h-[32px] rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] text-[11px] font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap"
          >
            {copiedId === `img-${frame.id}` ? (
              <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="w-3 h-3" />
            )}
            <span>{copiedId === `img-${frame.id}` ? 'Đã chép' : 'Prompt Ảnh'}</span>
          </button>

          {allowVideoRender && frame.videoPrompt && (
            <button
              type="button"
              onClick={async () => {
                if (await copyToClipboardSafe(frame.videoPrompt!.cleanMotionPrompt)) {
                  markCopied(`vid-${frame.id}`);
                }
              }}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 min-h-[32px] rounded-md border border-violet-300 dark:border-violet-500/45 bg-white dark:bg-[#161B22] hover:bg-violet-50 dark:hover:bg-violet-500/15 text-[11px] font-semibold text-violet-800 dark:text-violet-300 whitespace-nowrap"
            >
              {copiedId === `vid-${frame.id}` ? (
                <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Film className="w-3 h-3" />
              )}
              <span>{copiedId === `vid-${frame.id}` ? 'Đã chép' : 'Prompt Motion'}</span>
            </button>
          )}

          <label className="inline-flex items-center justify-center gap-1 px-2 py-1.5 min-h-[32px] rounded-md border border-emerald-300 dark:border-emerald-500/45 bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 cursor-pointer whitespace-nowrap">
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
                className="inline-flex items-center justify-center gap-1 px-2 py-1.5 min-h-[32px] rounded-md bg-blue-50 dark:bg-blue-500/15 hover:bg-blue-100 dark:hover:bg-blue-500/25 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-500/35 text-[11px] font-semibold whitespace-nowrap transition-colors"
              >
                <Type className="w-3 h-3" />
                <span>Chèn chữ TV</span>
              </button>

              {displayImageUrl && (
                <a
                  href={displayImageUrl}
                  download={`${slotKey}_cleanframe.png`}
                  className="inline-flex items-center justify-center gap-1 px-2 py-1.5 min-h-[32px] rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] text-[11px] font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap"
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
  };

  return (
    <section
      data-testid="cleanframe-studio-panel"
      aria-label="CleanFrame Studio - Tạo ảnh đa góc quay đồng nhất nhân vật"
      className="rounded-xl border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] p-3.5 sm:p-4 space-y-3.5"
    >
      {/* Header & View Mode Switch */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 dark:border-[#212836] pb-3">
        <div className="space-y-1 min-w-0">
          <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 tracking-tight">
            {allowVideoRender
              ? 'CleanFrame Studio — Ảnh đa góc quay đồng nhất & Motion Prompt'
              : 'CleanFrame Studio — Ảnh đa góc quay đồng nhất nhân vật'}
          </h4>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-[#8B98AB] tabular-nums">
            <span>{allFrames.length} khung hình</span>
            <span aria-hidden="true">·</span>
            <span>{filledChannelSlotsCount}/{allFrames.length} đã nạp vào Kênh</span>
            {allowVideoRender && (
              <>
                <span aria-hidden="true">·</span>
                <span>{framesWithVideoCount} prompt chuyển động video</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="text-emerald-700 dark:text-emerald-300 font-medium">
              Đã tách {totalExcludedFields} trường chữ TV khỏi prompt
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div
            role="tablist"
            aria-label="Chế độ xem CleanFrame"
            className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-[#1F2631] p-0.5 border border-slate-200 dark:border-[#2A3240]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'storyboard'}
              data-testid="cleanframe-tab-storyboard"
              onClick={() => setViewMode('storyboard')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                viewMode === 'storyboard'
                  ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Khung hình ({allFrames.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'audit'}
              data-testid="cleanframe-tab-audit"
              onClick={() => setViewMode('audit')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                viewMode === 'audit'
                  ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Kiểm tra Prompt ({totalExcludedFields})
            </button>
          </div>

          <button
            type="button"
            data-testid="cleanframe-toggle-json-btn"
            onClick={() => setShowJsonEditor((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-50 dark:hover:bg-[#1F2631] text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0"
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>{showJsonEditor ? 'Ẩn JSON' : allowVideoRender ? 'JSON 6a/6b' : 'JSON 6a'}</span>
          </button>

          <button
            type="button"
            data-testid="cleanframe-resync-btn"
            onClick={handleResyncFromAgents}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-50 dark:hover:bg-[#1F2631] text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{allowVideoRender ? 'Đồng bộ 6a/6b' : 'Đồng bộ 6a'}</span>
          </button>
        </div>
      </div>

      {/* Compact Cast Bar (Channel Character Bible + Agent 6a Proposals) */}
      <div
        data-testid="cleanframe-cast-bar"
        className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#1C222D]/70 px-3 py-2.5 space-y-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs">
            <Users className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              Dàn nhân vật khóa đồng nhất ({channelCharacters.length})
            </span>
            <span className="text-[11px] text-slate-500 dark:text-[#8B98AB] hidden sm:inline">
              · Góc phụ (1B, 1C) tự đính kèm Neo 1A + Ảnh Nhân vật (tối đa {MAX_IMAGE_CONDITIONING_REFS} ảnh)
            </span>
          </div>
          {onSaveCharacter && onDeleteCharacter && (
            <button
              type="button"
              data-testid="cleanframe-open-bible-btn"
              onClick={() => setShowBibleModal(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] text-[11px] font-semibold text-slate-800 dark:text-slate-200"
            >
              <Lock className="w-3 h-3" />
              <span>Quản lý Thư viện Nhân vật</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {channelCharacters.length === 0 && newCastProposals.length === 0 ? (
            <span className="text-xs text-slate-500 dark:text-[#8B98AB]">
              Chưa có nhân vật nào trong Thư viện Kênh. Bấm &quot;Quản lý Thư viện Nhân vật&quot; để thêm CHAR_01 kèm ảnh chuẩn 3 góc.
            </span>
          ) : (
            <>
              {channelCharacters.map((ch) => {
                const hasSheet = Boolean(charSheetUrls[ch.id]);
                return (
                  <div
                    key={ch.id}
                    data-testid={`cast-bar-item-${ch.code}`}
                    className="inline-flex items-center gap-2 px-2 py-1 rounded-md border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] text-xs"
                  >
                    {charSheetUrls[ch.id] ? (
                      <img
                        src={charSheetUrls[ch.id]}
                        alt={ch.name}
                        className="w-5 h-5 rounded-xs object-cover border border-slate-200 dark:border-[#2A3240]"
                      />
                    ) : (
                      <span className="w-5 h-5 rounded-xs bg-slate-100 dark:bg-[#1F2631] flex items-center justify-center text-[10px] font-mono text-slate-500">
                        ?
                      </span>
                    )}
                    <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {ch.code}
                    </span>
                    <span className="text-slate-700 dark:text-slate-300">{ch.name}</span>
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        ch.isLocked && hasSheet ? 'bg-emerald-500' : 'bg-amber-500'
                      }`}
                      title={
                        ch.isLocked && hasSheet
                          ? 'Đã khóa Ảnh Chuẩn'
                          : 'Chưa có Ảnh Chuẩn 3 góc'
                      }
                    />
                  </div>
                );
              })}

              {newCastProposals.map((prop) => (
                <div
                  key={`prop-${prop.code}`}
                  className="inline-flex items-center gap-2 px-2 py-1 rounded-md border border-dashed border-indigo-300 dark:border-indigo-500/45 bg-indigo-50/60 dark:bg-indigo-500/15 text-xs"
                >
                  <span className="font-mono font-bold text-indigo-800 dark:text-indigo-200">
                    {prop.code}
                  </span>
                  <span className="text-indigo-900 dark:text-indigo-100">{prop.name}</span>
                  {onSaveCharacter && (
                    <button
                      type="button"
                      onClick={() => void handleSaveCastProposalToBible(prop)}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-semibold"
                    >
                      <UserPlus className="w-3 h-3" />
                      <span>Lưu vào Kênh</span>
                    </button>
                  )}
                </div>
              ))}
            </>
          )}
        </div>
      </div>

      {/* Toolbar: Engine, Resolution, Ratio & Batch Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-50/80 dark:bg-[#1C222D]/80 px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Engine:</span>
            <div className="inline-flex rounded-lg bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] p-0.5">
              <button
                type="button"
                data-testid="cleanframe-engine-free"
                onClick={() => setProvider('free-horde')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  provider === 'free-horde'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252E3D]'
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
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                }`}
              >
                Gemini Image API
              </button>
            </div>
          </div>

          {provider === 'gemini' && (
            <>
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="cleanframe-image-model-select"
                  className="text-[11px] font-semibold text-slate-600 dark:text-slate-400"
                >
                  Model ảnh:
                </label>
                <select
                  id="cleanframe-image-model-select"
                  data-testid="cleanframe-image-model-select"
                  value={selectedImageModel}
                  onChange={(e) => setSelectedImageModel(e.target.value)}
                  className="px-2 py-1 rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] text-[11px] font-mono text-slate-800 dark:text-slate-200 max-w-[230px] truncate"
                >
                  <option value="">Mặc định ({serverImageModel})</option>
                  {availableImageModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.displayName} ({m.id})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Độ phân giải:</span>
                <div className="inline-flex rounded-lg bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] p-0.5">
                  {(['1K', '2K', '4K'] as CleanFrameImageSize[]).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setImageSize(sz)}
                      className={`px-2 py-1 rounded-md font-mono text-[11px] font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                        imageSize === sz
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          <div className="flex items-center gap-1.5">
            <label htmlFor="cleanframe-ratio-select" className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
              Tỷ lệ:
            </label>
            <select
              id="cleanframe-ratio-select"
              value={aspectRatioOverride}
              onChange={(e) =>
                setAspectRatioOverride(e.target.value as 'auto' | SupportedAspectRatio)
              }
              className="px-2 py-1 rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] text-[11px] font-mono text-slate-800 dark:text-slate-200"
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
            disabled={allFrames.length === 0}
            data-testid="cleanframe-copy-all-images-btn"
            onClick={() => void handleCopyAllImagePrompts()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] disabled:opacity-50 text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            {copiedId === 'all-images' ? (
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copiedId === 'all-images' ? 'Đã chép Ảnh' : 'Chép tất cả Prompt Ảnh'}</span>
          </button>

          {allowVideoRender && framesWithVideoCount > 0 && (
            <button
              type="button"
              data-testid="cleanframe-copy-all-videos-btn"
              onClick={() => void handleCopyAllVideoPrompts()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              {copiedId === 'all-videos' ? (
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Film className="w-3.5 h-3.5" />
              )}
              <span>{copiedId === 'all-videos' ? 'Đã chép Motion' : 'Chép tất cả Prompt Motion'}</span>
            </button>
          )}

          <button
            type="button"
            disabled={isGeneratingAll || allFrames.length === 0}
            data-testid="cleanframe-generate-all-btn"
            onClick={() => void handleGenerateAllFrames()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[40px] sm:min-h-[34px] rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap shrink-0"
          >
            {isGeneratingAll ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Wand2 className="w-3.5 h-3.5" />
            )}
            <span>
              {isGeneratingAll
                ? 'Đang tạo 2 tầng...'
                : provider === 'free-horde'
                  ? 'Tạo tất cả ($0)'
                  : 'Tạo 2 tầng (Neo 1A → Góc phụ)'}
            </span>
          </button>
        </div>
      </div>

      {/* AI Horde DNA Note */}
      {provider === 'free-horde' && channelCharacters.length > 0 && (
        <div className="rounded-lg border border-amber-200 dark:border-amber-500/35 bg-amber-50/60 dark:bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>
            AI Horde ($0) chỉ nhận văn bản nên hệ thống tự bơm Visual DNA khóa cứng vào prompt. Muốn khóa chuẩn pixel từ Ảnh Nhân vật &amp; Neo 1A, hãy chọn <strong>Gemini Image API</strong>.
          </span>
        </div>
      )}

      {/* Collapsible Dual JSON Editor */}
      {showJsonEditor && (
        <div className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-lg bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] p-0.5">
              <button
                type="button"
                onClick={() => setActiveJsonTab('image')}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  (!allowVideoRender || activeJsonTab === 'image')
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                JSON Ảnh (Agent 6a)
              </button>
              {allowVideoRender && (
                <button
                  type="button"
                  onClick={() => setActiveJsonTab('video')}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    activeJsonTab === 'video'
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  JSON Video Motion (Agent 6b)
                </button>
              )}
            </div>
            <span className="text-[11px] text-slate-500 dark:text-[#8B98AB]">
              Hỗ trợ cả JSON cũ (1 ảnh/cảnh) và JSON đa góc quay (<code>shot_code</code>, <code>is_scene_anchor</code>, <code>characters_present</code>).
            </span>
          </div>

          <textarea
            rows={7}
            spellCheck={false}
            value={!allowVideoRender || activeJsonTab === 'image' ? rawImageJson : rawVideoJson}
            onChange={(e) => {
              setHasManualEdit(true);
              if (!allowVideoRender || activeJsonTab === 'image') {
                setRawImageJson(e.target.value);
              } else {
                setRawVideoJson(e.target.value);
              }
            }}
            placeholder={
              !allowVideoRender || activeJsonTab === 'image'
                ? 'Dán JSON từ Agent 6a (chứa platform.cover_image & platform.scene_images)...'
                : 'Dán JSON từ Agent 6b (chứa platform.scene_clips)...'
            }
            className="w-full rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] p-2.5 font-mono text-[11px] text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />

          {!synced.imageStatus.ok && rawImageJson.trim() && (
            <p className="text-xs text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{synced.imageStatus.error}</span>
            </p>
          )}
          {allowVideoRender && synced.videoStatus.error && (
            <p className="text-xs text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{synced.videoStatus.error}</span>
            </p>
          )}
        </div>
      )}

      {/* Empty State */}
      {allFrames.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 dark:border-[#394457] bg-slate-50/70 dark:bg-[#1C222D]/70 p-6 text-center space-y-2">
          <ImageIcon className="w-7 h-7 text-slate-400 dark:text-slate-500 mx-auto" />
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            {allowVideoRender
              ? 'Chưa có dữ liệu khung hình từ Agent 6a hoặc Agent 6b'
              : 'Chưa có dữ liệu khung hình từ Agent 6a'}
          </p>
          <p className="text-xs text-slate-500 dark:text-[#8B98AB] max-w-md mx-auto">
            Hãy chạy bước <strong>6a. Tạo Ảnh</strong> để CleanFrame Studio tự động nạp toàn bộ khung hình đa góc quay, hoặc bấm <strong>JSON 6a</strong> để dán JSON thủ công.
          </p>
        </div>
      ) : viewMode === 'storyboard' ? (
        /* Grouped Scene -> Master Anchor (1A) + Child Angles (1B, 1C) Board */
        <div className="space-y-4">
          {groupedStoryboard.coverFrame && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Ảnh bìa (Cover)
              </div>
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                {renderShotCard(groupedStoryboard.coverFrame, null)}
              </div>
            </div>
          )}

          {groupedStoryboard.scenes.map((sceneGroup) => (
            <div
              key={`scene-group-${sceneGroup.sceneNumber}`}
              data-testid={`cleanframe-scene-group-${sceneGroup.sceneNumber}`}
              className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-[#212836]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <Camera className="w-3.5 h-3.5 text-slate-500" />
                  <span className="font-bold text-slate-900 dark:text-slate-100">
                    Cảnh {sceneGroup.sceneNumber}
                  </span>
                  <span className="text-slate-500 dark:text-[#8B98AB] tabular-nums">
                    · {sceneGroup.allFrames.length} góc quay (1 Neo Master + {sceneGroup.childFrames.length} góc phụ)
                  </span>
                </div>
                <button
                  type="button"
                  data-testid={`cleanframe-add-angle-btn-${sceneGroup.sceneNumber}`}
                  onClick={() => openAddAngleForm(sceneGroup.sceneNumber, sceneGroup.anchorFrame)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-50 dark:hover:bg-[#1F2631] text-[11px] font-semibold text-slate-800 dark:text-slate-200"
                >
                  <Plus className="w-3 h-3" />
                  <span>Thêm góc quay</span>
                </button>
              </div>

              {/* Inline Add Custom Camera Angle Form */}
              {addAngleForScene === sceneGroup.sceneNumber && (
                <div
                  data-testid={`cleanframe-add-angle-form-${sceneGroup.sceneNumber}`}
                  className="rounded-lg border border-indigo-200 dark:border-indigo-500/35 bg-indigo-50/40 dark:bg-indigo-500/10 p-3 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Thêm góc máy mới cho Cảnh {sceneGroup.sceneNumber} (tự động neo theo {sceneGroup.anchorFrame.shotCode || `${sceneGroup.sceneNumber}A`})
                    </span>
                    <button
                      type="button"
                      onClick={() => setAddAngleForScene(null)}
                      aria-label="Đóng biểu mẫu thêm góc quay"
                      className="p-0.5 text-slate-500 hover:text-slate-800"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor={`angle-select-${sceneGroup.sceneNumber}`}
                        className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Chọn góc máy (Camera Angle)
                      </label>
                      <select
                        id={`angle-select-${sceneGroup.sceneNumber}`}
                        data-testid="add-angle-type-select"
                        value={newAngleType}
                        onChange={(e) => setNewAngleType(e.target.value as CameraAngleId)}
                        className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-md"
                      >
                        {CAMERA_ANGLE_LIST.map((preset) => (
                          <option key={preset.id} value={preset.id}>
                            {preset.labelVi}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <span className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Nhân vật trong khung hình
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {channelCharacters.length === 0 ? (
                          <span className="text-[11px] text-slate-500">Chưa có nhân vật trong Thư viện Kênh</span>
                        ) : (
                          channelCharacters.map((ch) => {
                            const checked = newAngleChars.includes(ch.code);
                            return (
                              <label
                                key={ch.id}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] cursor-pointer ${
                                  checked
                                    ? 'border-indigo-400 bg-indigo-50 dark:bg-indigo-500/20 text-indigo-900 dark:text-indigo-200 font-semibold'
                                    : 'border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] text-slate-600 dark:text-slate-400'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setNewAngleChars((prev) =>
                                      prev.includes(ch.code)
                                        ? prev.filter((c) => c !== ch.code)
                                        : [...prev, ch.code]
                                    )
                                  }
                                  className="w-3 h-3"
                                />
                                <span className="font-mono">{ch.code}</span>
                                <span>{ch.name}</span>
                              </label>
                            );
                          })
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor={`angle-blocking-${sceneGroup.sceneNumber}`}
                        className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Vị trí trái/phải theo trục 180° (Spatial Blocking)
                      </label>
                      <input
                        id={`angle-blocking-${sceneGroup.sceneNumber}`}
                        type="text"
                        value={newAngleBlocking}
                        onChange={(e) => setNewAngleBlocking(e.target.value)}
                        placeholder="Ví dụ: Qua vai CHAR_01 bên trái, nhìn sang CHAR_02 bên phải"
                        className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-md"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`angle-action-${sceneGroup.sceneNumber}`}
                        className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Hành động / Biểu cảm bổ sung (English, tùy chọn)
                      </label>
                      <input
                        id={`angle-action-${sceneGroup.sceneNumber}`}
                        type="text"
                        value={newAngleActionEn}
                        onChange={(e) => setNewAngleActionEn(e.target.value)}
                        placeholder="Ví dụ: CHAR_02 leans forward smiling warmly while holding notebook"
                        className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-md"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setAddAngleForScene(null)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] rounded-md"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      data-testid="confirm-add-angle-btn"
                      onClick={() =>
                        handleConfirmAddAngle(sceneGroup.sceneNumber, sceneGroup.allFrames)
                      }
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md"
                    >
                      Thêm góc quay vào Cảnh {sceneGroup.sceneNumber}
                    </button>
                  </div>
                </div>
              )}

              {/* Scene Shots Grid */}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                {sceneGroup.allFrames.map((frame) => renderShotCard(frame, sceneGroup.anchorFrame))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        /* Prompt Audit View */
        <div data-testid="cleanframe-audit-view" className="space-y-3">
          <div className="rounded-lg border border-emerald-200 dark:border-emerald-500/35 bg-emerald-50/60 dark:bg-emerald-500/15 px-3 py-2.5 flex items-start gap-2.5 text-xs text-emerald-950 dark:text-emerald-200">
            <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-300 shrink-0 mt-0.5" />
            <p>
              Mọi trường chữ tiếng Việt (<code>overlay_text_vi</code>, <code>spoken_line_vi</code>,{' '}
              <code>on_screen_caption_vi</code>) đều được tách sạch, đồng thời chỉ dẫn neo góc máy &amp; Visual DNA nhân vật được ghép tự động trước khi gửi tới mô hình ảnh.
            </p>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-[#2A3240] rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22]">
            {allFrames.map((frame) => {
              const { plan } = getContinuityPlanForFrame(frame);
              const allExcluded = [
                ...frame.excludedFields,
                ...(frame.videoPrompt?.excludedFields ?? [])
              ];
              return (
                <div key={frame.id} className="p-3 grid grid-cols-1 lg:grid-cols-12 gap-3">
                  <div className="lg:col-span-7 space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-slate-100">
                      <Layers className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                      <span>{frame.label} — Prompt gửi đi ({plan.activeReferences.length} ảnh neo)</span>
                    </div>
                    <pre className="whitespace-pre-wrap font-mono text-[11px] text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-md p-2.5">
                      {plan.finalPromptEn}
                    </pre>
                  </div>
                  <div className="lg:col-span-5 space-y-1.5">
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      Trường đã tách bỏ ({allExcluded.length})
                    </span>
                    {allExcluded.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-[#8B98AB]">Không có trường chữ thừa cần tách.</p>
                    ) : (
                      <ul className="space-y-1.5">
                        {allExcluded.map((ex, i) => (
                          <li
                            key={`${frame.id}-${ex.key}-${i}`}
                            className="rounded-md border border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] px-2.5 py-1.5 text-[11px]"
                          >
                            <span className="font-mono font-semibold text-rose-700 dark:text-rose-300">{ex.key}:</span>{' '}
                            <span className="text-slate-700 dark:text-slate-300">{ex.value}</span>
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

      {/* Continuity Side-by-Side Compare Modal */}
      {compareFrame && (() => {
        const slotKey = mapCleanFrameToChannelSlotKey(compareFrame);
        const asset = assets.find((a) => a.slotKey === slotKey && a.kind === 'image') || null;
        const frameUrl = frameStates[compareFrame.id]?.imageUrl || resolveAssetPreviewUrl(asset);
        const { anchorFrame, anchorPreviewUrl } = getContinuityPlanForFrame(compareFrame);
        return (
          <ContinuityCompareModal
            frame={compareFrame}
            frameImageUrl={frameUrl}
            anchorFrame={anchorFrame}
            anchorImageUrl={anchorPreviewUrl}
            characters={channelCharacters}
            characterSheetUrls={charSheetUrls}
            onClose={() => setCompareFrameId(null)}
          />
        );
      })()}

      {/* Quick Character Bible Drawer Modal */}
      {showBibleModal && onSaveCharacter && onDeleteCharacter && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Quản lý Thư viện Nhân vật của Kênh"
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
          onClick={() => setShowBibleModal(false)}
        >
          <div
            className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl max-w-4xl w-full max-h-[88vh] overflow-y-auto p-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-end px-2 pt-1">
              <button
                type="button"
                onClick={() => setShowBibleModal(false)}
                aria-label="Đóng Thư viện Nhân vật"
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ChannelCharacterBiblePanel
              channel={channel}
              ownerId={ownerId}
              characters={channelCharacters}
              onSaveCharacter={onSaveCharacter}
              onDeleteCharacter={onDeleteCharacter}
              compact
            />
          </div>
        </div>
      )}
    </section>
  );
};
