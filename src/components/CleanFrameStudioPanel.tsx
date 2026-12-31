import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Columns2,
  Copy,
  Download,
  Edit3,
  Eye,
  FileText,
  Film,
  Image as ImageIcon,
  Layers,
  Link2,
  Loader2,
  Lock,
  MapPin,
  Maximize2,
  Mic,
  Palette,
  Plus,
  RefreshCw,
  Scissors,
  ShieldCheck,
  Sparkles,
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
  ChannelLocation,
  ChannelStyleLock,
  DiscoveredGeminiModel,
  DriveMediaAsset,
  GeminiModelsDiscoveryResponse,
  ImageReferencePayload,
  SCHEMA_VERSION,
  VisionContinuityAuditResult
} from '../types/domain';
import { fetchGeminiModelsCached } from '../utils/geminiModelsCache';
import {
  buildCleanFrameJsonFromChannelOutputs,
  CleanFrameEngineProvider,
  CleanFrameImageSize,
  CleanSceneFrame,
  ClipSpeechMode,
  evaluateVideoOutputStaleness,
  extractScriptDialogueLines,
  formatAllCleanPromptsForCopy,
  mapCleanFrameToChannelSlotKey,
  MotionAudioExportMode,
  SupportedAspectRatio,
  syncImageAndVideoStoryboards
} from '../utils/cleanFrameStoryboard';
import {
  buildEffectiveCharacterPoolForStoryboard,
  buildExternalCharacterPromptEn,
  buildShotContinuityPlan,
  CAMERA_ANGLE_LIST,
  CAMERA_ANGLE_PRESETS,
  createCustomAngleShotForScene,
  ExternalImagePromptFormat,
  extractAutoSyncCharactersFromOutputs,
  extractCastProposalsFromImageOutput,
  findCrossSceneLocationAnchor,
  groupFramesBySceneWithAnchors,
  isChildShotStaleAgainstAnchor,
  isGenericPlaceholderCharacterDna,
  MAX_IMAGE_CONDITIONING_REFS,
  normalizeCameraAngleId,
  resolveDisplayedStoryboardCast
} from '../utils/characterContinuity';
import {
  applyVisionFixPatchToPromptEn,
  buildEmptyLocationPlatePromptEn,
  buildMultiPlatformExternalRenderPack,
  buildSyncedMotionPromptEn,
  ClipSpeechOverride,
  extractAutoSyncLocationsFromOutputs,
  getMuseWorkflowTemplate,
  mergeChannelLocationsWithSceneBible,
  MUSE_EXPORT_MODE_STORAGE_KEY,
  MUSE_INCLUDE_PHASE5_STORAGE_KEY,
  MUSE_VOICE_ACCENT_STORAGE_KEY,
  MultiPlatformExportFormat,
  MuseExportMode,
  MuseVoiceAccent,
  resolveEffectiveClipSpeech,
  resolvePreviousShotAnchor
} from '../utils/sceneConsistencyEngine';
import {
  buildCinematicCutSheetData,
  buildSubtitlesSrt
} from '../utils/postProductionCutSheet';
import { resolveEffectiveVideoDurationPolicy } from '../config/durationPresets';
import {
  buildStyleAnchorLocalKey,
  compressBlobToReferenceBase64,
  imageUrlOrDataUrlToCompressedBase64,
  loadCharacterSheetBlob,
  loadCharacterSheetObjectUrl,
  saveCharacterSheetBlob
} from '../services/characterAssetStore';
import {
  buildStudioItemKey,
  isCleanFrameRealOutputUpgrade,
  loadCleanFrameStudioState,
  saveCleanFrameStudioState
} from '../services/studioUiStateStore';
import { auth, fetchWithFirebaseAuth, getFirebaseAuthHeaders } from '../firebase';
import { readResponseJsonSafe } from '../utils/safeHttpJson';
import {
  auditImagePrompt,
  autoFixImagePrompt,
  PromptAuditContext,
  PromptAuditReport,
  PromptTargetProfile,
  summarizeBatchPromptAudit
} from '../utils/imagePromptQuality';
import { ChannelCharacterBiblePanel } from './ChannelCharacterBiblePanel';
import { ChannelLocationBiblePanel } from './ChannelLocationBiblePanel';
import { ContinuityCompareModal } from './ContinuityCompareModal';
import {
  PromptAuditFilter,
  PromptQualityCardSection,
  PromptQualityHealthBar
} from './PromptQualityInspector';
import {
  VisionAuditAssetPreview,
  VisionContinuityAuditPanel
} from './VisionContinuityAuditPanel';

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
  channelLocations?: ChannelLocation[];
  onSaveLocation?: (location: ChannelLocation) => Promise<void>;
  onDeleteLocation?: (locationId: string) => Promise<void>;
  styleLock?: ChannelStyleLock | null;
  onSaveStyleLock?: (styleLock: ChannelStyleLock) => Promise<void>;
  imageOutput: AgentOutput | null;
  videoOutput: AgentOutput | null;
  scriptOutput?: AgentOutput | null;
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
  staleVideoWarningVi?: string | null;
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
  channelLocations = [],
  onSaveLocation,
  onDeleteLocation,
  styleLock = null,
  onSaveStyleLock,
  imageOutput,
  videoOutput,
  scriptOutput = null,
  assets,
  allowVideoRender = true,
  allowGeminiImageApi,
  resolveAssetPreviewUrl,
  onRegisterAssetWithBlob,
  onOpenCanvasForSlot,
  onOpenLightbox,
  onLedgerSpendUpdate,
  onStatusBanner,
  staleVideoWarningVi = null
}) => {
  const internalVideoStaleness = useMemo(
    () =>
      evaluateVideoOutputStaleness({
        imageOutput,
        videoOutput,
        scriptOutput
      }),
    [imageOutput, scriptOutput, videoOutput]
  );
  const effectiveStaleVideoWarningVi =
    staleVideoWarningVi || internalVideoStaleness.reasonVi;
  const effectiveVideoOutputForSync = effectiveStaleVideoWarningVi ? null : videoOutput;

  const autoSynced = useMemo(
    () => buildCleanFrameJsonFromChannelOutputs(imageOutput, effectiveVideoOutputForSync),
    [effectiveVideoOutputForSync, imageOutput]
  );

  const currentItemStorageKey = buildStudioItemKey(channel.id, item.id);
  const initialUiState = useMemo(
    () =>
      loadCleanFrameStudioState({
        channelId: channel.id,
        itemId: item.id,
        allowGeminiImageApi
      }),
    // Hydrated synchronously on mount; switching items is handled explicitly below
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [hasManualEdit, setHasManualEdit] = useState<boolean>(initialUiState.hasManualEdit);
  const [rawImageJson, setRawImageJson] = useState<string>(() =>
    initialUiState.hasManualEdit && typeof initialUiState.rawImageJson === 'string'
      ? initialUiState.rawImageJson
      : autoSynced.rawImageJson
  );
  const [rawVideoJson, setRawVideoJson] = useState<string>(() =>
    initialUiState.hasManualEdit && typeof initialUiState.rawVideoJson === 'string'
      ? initialUiState.rawVideoJson
      : autoSynced.rawVideoJson
  );

  // User-added multi-angle shots per calendar item (e.g. + Thêm góc quay 1B, 1C)
  const [customAngleFrames, setCustomAngleFrames] = useState<CleanSceneFrame[]>(
    initialUiState.customAngleFrames
  );
  const [addAngleForScene, setAddAngleForScene] = useState<number | null>(null);
  const [newAngleType, setNewAngleType] = useState<CameraAngleId>('over_the_shoulder');
  const [newAngleChars, setNewAngleChars] = useState<string[]>([]);
  const [newAngleBlocking, setNewAngleBlocking] = useState<string>('');
  const [newAngleActionEn, setNewAngleActionEn] = useState<string>('');

  // Per-frame disabled reference IDs (user can toggle individual ref chips on/off)
  const [disabledRefsByFrame, setDisabledRefsByFrame] = useState<Record<string, string[]>>(
    initialUiState.disabledRefsByFrame
  );
  const [charPortraitUrls, setCharPortraitUrls] = useState<Record<string, string>>({});
  const [charSheetUrls, setCharSheetUrls] = useState<Record<string, string>>({});
  const [locPlateUrls, setLocPlateUrls] = useState<Record<string, string>>({});
  const [styleAnchorUrl, setStyleAnchorUrl] = useState<string | null>(null);
  const [showBibleModal, setShowBibleModal] = useState<boolean>(false);
  const [editingBibleCharId, setEditingBibleCharId] = useState<string | null>(null);
  const [showLocationModal, setShowLocationModal] = useState<boolean>(false);
  const [editingLocationId, setEditingLocationId] = useState<string | null>(null);
  const [showExternalPackModal, setShowExternalPackModal] = useState<boolean>(false);
  const [externalPromptFormat, setExternalPromptFormat] = useState<ExternalImagePromptFormat>(
    initialUiState.externalPromptFormat
  );
  const [externalExportMode, setExternalExportMode] = useState<MultiPlatformExportFormat>(
    initialUiState.externalExportMode
  );
  const [museExportMode, setMuseExportMode] = useState<MuseExportMode>(() => {
    try {
      const saved = window.localStorage.getItem(MUSE_EXPORT_MODE_STORAGE_KEY);
      if (saved === 'single_shot' || saved === 'agent_workflow') {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return 'agent_workflow';
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(MUSE_EXPORT_MODE_STORAGE_KEY, museExportMode);
    } catch {
      // ignore storage errors
    }
  }, [museExportMode]);
  const [museVoiceAccent, setMuseVoiceAccent] = useState<MuseVoiceAccent>(() => {
    try {
      const saved = window.localStorage.getItem(MUSE_VOICE_ACCENT_STORAGE_KEY);
      if (saved === 'auto' || saved === 'northern' || saved === 'southern' || saved === 'central') {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return 'auto';
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(MUSE_VOICE_ACCENT_STORAGE_KEY, museVoiceAccent);
    } catch {
      // ignore storage errors
    }
  }, [museVoiceAccent]);
  const [museIncludePhase5, setMuseIncludePhase5] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(MUSE_INCLUDE_PHASE5_STORAGE_KEY);
      if (saved === 'false') return false;
      if (saved === 'true') return true;
    } catch {
      // ignore storage errors
    }
    return true;
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(MUSE_INCLUDE_PHASE5_STORAGE_KEY, String(museIncludePhase5));
    } catch {
      // ignore storage errors
    }
  }, [museIncludePhase5]);
  const [showCutSheetPreview, setShowCutSheetPreview] = useState<boolean>(false);
  const [postProdPreviewTab, setPostProdPreviewTab] = useState<'capcut' | 'muse_part5'>('capcut');
  const [motionAudioMode, setMotionAudioMode] = useState<MotionAudioExportMode>(
    initialUiState.motionAudioMode
  );
  const [clipSpeechOverrides, setClipSpeechOverrides] = useState<
    Record<string, ClipSpeechOverride>
  >(initialUiState.clipSpeechOverrides);
  const [chainPreviousShot, setChainPreviousShot] = useState<boolean>(
    initialUiState.chainPreviousShot
  );
  const [frameChainOverrides, setFrameChainOverrides] = useState<Record<string, boolean>>(
    initialUiState.frameChainOverrides
  );
  const [frameContinuityNotes, setFrameContinuityNotes] = useState<Record<string, string>>(
    initialUiState.frameContinuityNotes
  );
  const [visionAuditBySlotKey, setVisionAuditBySlotKey] = useState<
    Record<string, VisionContinuityAuditResult>
  >({});
  const [visionFixPatchBySlotKey, setVisionFixPatchBySlotKey] = useState<Record<string, string>>(
    initialUiState.visionFixPatchBySlotKey
  );
  const [auditingSlotKey, setAuditingSlotKey] = useState<string | null>(null);
  const [auditingBatchProgress, setAuditingBatchProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [compareFrameId, setCompareFrameId] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<'storyboard' | 'audit'>(initialUiState.viewMode);
  const [showJsonEditor, setShowJsonEditor] = useState<boolean>(initialUiState.showJsonEditor);
  const [activeJsonTab, setActiveJsonTab] = useState<'image' | 'video'>(
    initialUiState.activeJsonTab
  );
  const [provider, setProvider] = useState<CleanFrameEngineProvider>(initialUiState.provider);
  const [userPickedEngine, setUserPickedEngine] = useState<boolean>(
    initialUiState.userPickedEngine
  );
  const [imageSize, setImageSize] = useState<CleanFrameImageSize>(initialUiState.imageSize);
  const [aspectRatioOverride, setAspectRatioOverride] = useState<'auto' | SupportedAspectRatio>(
    initialUiState.aspectRatioOverride
  );
  const [availableImageModels, setAvailableImageModels] = useState<DiscoveredGeminiModel[]>([]);
  const [serverImageModel, setServerImageModel] = useState<string>('gemini-nano-banana-2.1');
  const [selectedImageModel, setSelectedImageModel] = useState<string>(
    initialUiState.selectedImageModel
  );
  const [frameStates, setFrameStates] = useState<Record<string, CleanFrameGenerationState>>({});
  const [isGeneratingAll, setIsGeneratingAll] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [autoSyncedCount, setAutoSyncedCount] = useState<number>(0);
  const [expandedPromptFrames, setExpandedPromptFrames] = useState<Record<string, boolean>>(
    initialUiState.expandedPromptFrames
  );
  const [auditTargetProfile, setAuditTargetProfile] = useState<PromptTargetProfile>(
    initialUiState.auditTargetProfile
  );
  const [promptFilter, setPromptFilter] = useState<PromptAuditFilter>(initialUiState.promptFilter);
  const [promptOverrides, setPromptOverrides] = useState<Record<string, string>>(
    initialUiState.promptOverrides
  );
  const [promptFixHistory, setPromptFixHistory] = useState<
    Record<string, { originalPrompt: string; changesSummaryVi: string[]; scoreBefore: number }>
  >(initialUiState.promptFixHistory);
  const isMountedRef = useRef(true);
  const userPickedEngineRef = useRef(initialUiState.userPickedEngine);
  const activeItemStorageKeyRef = useRef<string>(currentItemStorageKey);
  const autoSyncedSigRef = useRef<string>('');
  const autoSyncedLocSigRef = useRef<string>('');

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Tự động đồng bộ Engine sang Gemini nếu cấu hình chế độ sản xuất cho phép và người dùng chưa chọn thủ công
  useEffect(() => {
    if (!userPickedEngineRef.current) {
      setProvider(allowGeminiImageApi ? 'gemini' : 'free-horde');
    }
  }, [allowGeminiImageApi]);

  const imageOutputUpdatedAt = imageOutput?.createdAt || null;

  // Chữ ký nội dung nhân vật + bối cảnh + khóa phong cách + bám cảnh liền trước:
  // mỗi khi người dùng chỉnh sửa bất kỳ thông số đồng nhất nào, tự động xóa prompt override cũ để Prompt từng cảnh cập nhật ngay.
  const channelCharactersContentSig = useMemo(() => {
    const charSig = channelCharacters
      .map((c) =>
        [
          c.id,
          c.code,
          c.name,
          c.roleVi,
          c.visualDnaVi,
          c.visualDnaEn,
          c.defaultOutfitEn,
          c.signaturePropsEn || '',
          c.negativeTraitsEn || '',
          c.portraitSheetLocalKey || '',
          c.referenceSheetLocalKey || '',
          c.isLocked ? '1' : '0'
        ].join('~')
      )
      .join('||');
    const locSig = channelLocations
      .map((l) =>
        [
          l.id,
          l.code,
          l.nameVi,
          l.settingDnaEn,
          l.lightingTimeEn,
          l.colorPaletteEn || '',
          l.keyPropsEn || '',
          l.referencePlateLocalKey || '',
          l.isLocked ? '1' : '0'
        ].join('~')
      )
      .join('||');
    const styleSig = styleLock
      ? [
          styleLock.enabled ? '1' : '0',
          styleLock.styleNameVi,
          styleLock.visualStyleEn,
          styleLock.cameraLensEn,
          styleLock.lightingColorGradeEn,
          styleLock.negativeStyleEn,
          styleLock.styleAnchorLocalKey || ''
        ].join('~')
      : 'no-style';
    const chainSig = `${chainPreviousShot ? '1' : '0'}|${JSON.stringify(frameChainOverrides)}|${JSON.stringify(frameContinuityNotes)}|${JSON.stringify(visionFixPatchBySlotKey)}`;
    return `${charSig}###${locSig}###${styleSig}###${chainSig}`;
  }, [
    chainPreviousShot,
    channelCharacters,
    channelLocations,
    frameChainOverrides,
    frameContinuityNotes,
    styleLock,
    visionFixPatchBySlotKey
  ]);
  const prevCharactersContentSigRef = useRef<string>(channelCharactersContentSig);
  useEffect(() => {
    if (prevCharactersContentSigRef.current !== channelCharactersContentSig) {
      const prevSig = prevCharactersContentSigRef.current;
      prevCharactersContentSigRef.current = channelCharactersContentSig;
      // Không xóa promptOverrides đã khôi phục khi dữ liệu kênh từ Firestore vừa tải lần đầu sau reload
      const prevParts = prevSig.split('###');
      const nextParts = channelCharactersContentSig.split('###');
      const isInitialAsyncHydration =
        prevParts[0] === '' &&
        prevParts[1] === '' &&
        prevParts[2] === 'no-style' &&
        prevParts[3] === nextParts[3];
      if (!isInitialAsyncHydration) {
        setPromptOverrides({});
        setPromptFixHistory({});
      }
    }
  }, [channelCharactersContentSig]);

  // Tự động trích xuất & đồng bộ nhân vật từ Agent 6a (cast_sheet / character_consistency_notes) và Agent 4 (dialogue_lines) vào "Dàn nhân vật khóa đồng nhất"
  useEffect(() => {
    if (!onSaveCharacter) return;
    if (!imageOutput?.result && !scriptOutput?.result) return;

    const placeholderCharSig = channelCharacters
      .filter(
        (c) =>
          isGenericPlaceholderCharacterDna(c.visualDnaEn, c.name) || !c.defaultOutfitEn?.trim()
      )
      .map((c) => `${c.id}:${c.updatedAt}`)
      .join(',');

    const sig = [
      channel.id,
      item.id,
      imageOutput?.id || 'none',
      imageOutput?.version ?? 0,
      scriptOutput?.id || 'none',
      scriptOutput?.version ?? 0,
      placeholderCharSig
    ].join('|');
    if (autoSyncedSigRef.current === sig) return;
    autoSyncedSigRef.current = sig;

    const syncRes = extractAutoSyncCharactersFromOutputs({
      imageResult: (imageOutput?.result as unknown as Record<string, unknown>) || null,
      scriptResult: (scriptOutput?.result as unknown as Record<string, unknown>) || null,
      existingCharacters: channelCharacters,
      channelId: channel.id,
      ownerId,
      imageOutputUpdatedAt
    });

    if (syncRes.toUpsert.length === 0) return;

    if (syncRes.newlyAddedCount > 0) {
      setAutoSyncedCount(syncRes.newlyAddedCount);
    }

    for (const ch of syncRes.toUpsert) {
      void onSaveCharacter(ch).catch(() => undefined);
    }
  }, [
    channel.id,
    channelCharacters,
    imageOutput?.id,
    imageOutput?.result,
    imageOutput?.version,
    imageOutputUpdatedAt,
    item.id,
    onSaveCharacter,
    ownerId,
    scriptOutput?.id,
    scriptOutput?.result,
    scriptOutput?.version
  ]);

  // Tự động đồng bộ Bối cảnh khóa ảnh (Location Bible) từ Agent 6a scene_bible
  useEffect(() => {
    if (!onSaveLocation) return;
    if (!imageOutput?.result) return;
    const sig = [
      channel.id,
      item.id,
      imageOutput?.id || 'none',
      imageOutput?.version ?? 0
    ].join('|');
    if (autoSyncedLocSigRef.current === sig) return;
    autoSyncedLocSigRef.current = sig;

    const syncRes = extractAutoSyncLocationsFromOutputs({
      imageResult: imageOutput.result as unknown as Record<string, unknown>,
      existingLocations: channelLocations,
      channelId: channel.id,
      ownerId,
      imageOutputUpdatedAt
    });
    if (syncRes.toUpsert.length === 0) return;
    for (const loc of syncRes.toUpsert) {
      void onSaveLocation(loc).catch(() => undefined);
    }
  }, [
    channel.id,
    channelLocations,
    imageOutput?.id,
    imageOutput?.result,
    imageOutput?.version,
    imageOutputUpdatedAt,
    item.id,
    onSaveLocation,
    ownerId
  ]);

  // Load IndexedDB preview URLs for Location Plates & Master Style Anchor
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const nextPlates: Record<string, string> = {};
      for (const loc of channelLocations) {
        if (loc.referencePlateLocalKey) {
          const url = await loadCharacterSheetObjectUrl(loc.referencePlateLocalKey);
          if (url) nextPlates[loc.id] = url;
        }
      }
      const nextStyleUrl = styleLock?.styleAnchorLocalKey
        ? await loadCharacterSheetObjectUrl(styleLock.styleAnchorLocalKey)
        : null;
      if (!cancelled) {
        setLocPlateUrls(nextPlates);
        setStyleAnchorUrl(nextStyleUrl);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [channelLocations, styleLock?.styleAnchorLocalKey]);

  const availableLocationPlateIds = useMemo(
    () => new Set(Object.keys(locPlateUrls)),
    [locPlateUrls]
  );

  // Load IndexedDB preview URLs for both Portrait & Full-Body sheets
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const nextPortraits: Record<string, string> = {};
      const nextBodies: Record<string, string> = {};
      for (const ch of channelCharacters) {
        if (ch.portraitSheetLocalKey) {
          const pUrl = await loadCharacterSheetObjectUrl(ch.portraitSheetLocalKey);
          if (pUrl) nextPortraits[ch.id] = pUrl;
        }
        if (ch.referenceSheetLocalKey) {
          const bUrl = await loadCharacterSheetObjectUrl(ch.referenceSheetLocalKey);
          if (bUrl) nextBodies[ch.id] = bUrl;
        }
      }
      if (!cancelled) {
        setCharPortraitUrls(nextPortraits);
        setCharSheetUrls(nextBodies);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [channelCharacters]);

  const availablePortraitSheetIds = useMemo(
    () => new Set(Object.keys(charPortraitUrls)),
    [charPortraitUrls]
  );

  const availableCharSheetIds = useMemo(
    () => new Set(Object.keys(charSheetUrls)),
    [charSheetUrls]
  );

  // Tự động lấy danh sách model tạo ảnh khả dụng từ GEMINI_API_KEY (dùng cache chia sẻ 15 phút)
  useEffect(() => {
    let active = true;
    void fetchGeminiModelsCached()
      .then((payload) => {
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

  const imageOutputSyncKey = `${imageOutput?.id ?? 'none'}:${imageOutput?.version ?? 0}:${imageOutput?.createdAt ?? ''}`;
  const videoOutputSyncKey = `${effectiveVideoOutputForSync?.id ?? 'none'}:${effectiveVideoOutputForSync?.version ?? 0}:${effectiveVideoOutputForSync?.createdAt ?? ''}`;
  const prevImageOutputSyncKeyRef = useRef<string>(imageOutputSyncKey);
  const prevVideoOutputSyncKeyRef = useRef<string>(videoOutputSyncKey);

  // Tự động làm mới JSON + xóa cache/override 6b cũ khi Agent 6a thực sự có phiên bản mới (v1 <-> v2),
  // không xóa trạng thái đã lưu khi dữ liệu Agent tải chậm sau lúc reload trang (none -> loaded).
  useEffect(() => {
    const prevImageKey = prevImageOutputSyncKeyRef.current;
    const prevVideoKey = prevVideoOutputSyncKeyRef.current;
    const imageUpgraded = isCleanFrameRealOutputUpgrade(prevImageKey, imageOutputSyncKey);
    const videoUpgraded = isCleanFrameRealOutputUpgrade(prevVideoKey, videoOutputSyncKey);

    if (prevImageKey !== imageOutputSyncKey) {
      prevImageOutputSyncKeyRef.current = imageOutputSyncKey;
    }
    if (prevVideoKey !== videoOutputSyncKey) {
      prevVideoOutputSyncKeyRef.current = videoOutputSyncKey;
    }

    if (imageUpgraded) {
      setHasManualEdit(false);
      setRawImageJson(autoSynced.rawImageJson);
      setRawVideoJson(autoSynced.rawVideoJson);
      setClipSpeechOverrides({});
      setPromptOverrides({});
      setPromptFixHistory({});
      setCustomAngleFrames([]);
      setDisabledRefsByFrame({});
    } else if (!hasManualEdit) {
      setRawImageJson(autoSynced.rawImageJson);
    }

    if (videoUpgraded || Boolean(effectiveStaleVideoWarningVi)) {
      setRawVideoJson(autoSynced.rawVideoJson);
    } else if (!hasManualEdit) {
      setRawVideoJson(autoSynced.rawVideoJson);
    }
  }, [
    autoSynced.rawImageJson,
    autoSynced.rawVideoJson,
    effectiveStaleVideoWarningVi,
    hasManualEdit,
    imageOutputSyncKey,
    videoOutputSyncKey
  ]);

  // Nạp lại đúng trạng thái UI đã lưu khi chuyển sang mục lịch khác (không reset trắng khi mới mount)
  useEffect(() => {
    if (activeItemStorageKeyRef.current === currentItemStorageKey) {
      return;
    }
    activeItemStorageKeyRef.current = currentItemStorageKey;
    const restored = loadCleanFrameStudioState({
      channelId: channel.id,
      itemId: item.id,
      allowGeminiImageApi
    });
    prevImageOutputSyncKeyRef.current = imageOutputSyncKey;
    prevVideoOutputSyncKeyRef.current = videoOutputSyncKey;
    userPickedEngineRef.current = restored.userPickedEngine;
    setUserPickedEngine(restored.userPickedEngine);
    setProvider(restored.provider);
    setSelectedImageModel(restored.selectedImageModel);
    setImageSize(restored.imageSize);
    setAspectRatioOverride(restored.aspectRatioOverride);
    setChainPreviousShot(restored.chainPreviousShot);
    setMotionAudioMode(restored.motionAudioMode);
    setExternalExportMode(restored.externalExportMode);
    setExternalPromptFormat(restored.externalPromptFormat);
    setViewMode(restored.viewMode);
    setShowJsonEditor(restored.showJsonEditor);
    setActiveJsonTab(restored.activeJsonTab);
    setAuditTargetProfile(restored.auditTargetProfile);
    setPromptFilter(restored.promptFilter);
    setHasManualEdit(restored.hasManualEdit);
    setRawImageJson(
      restored.hasManualEdit && typeof restored.rawImageJson === 'string'
        ? restored.rawImageJson
        : autoSynced.rawImageJson
    );
    setRawVideoJson(
      restored.hasManualEdit && typeof restored.rawVideoJson === 'string'
        ? restored.rawVideoJson
        : autoSynced.rawVideoJson
    );
    setFrameStates({});
    setCustomAngleFrames(restored.customAngleFrames);
    setAddAngleForScene(null);
    setDisabledRefsByFrame(restored.disabledRefsByFrame);
    setCompareFrameId(null);
    setAutoSyncedCount(0);
    setExpandedPromptFrames(restored.expandedPromptFrames);
    setPromptOverrides(restored.promptOverrides);
    setPromptFixHistory(restored.promptFixHistory);
    setFrameChainOverrides(restored.frameChainOverrides);
    setFrameContinuityNotes(restored.frameContinuityNotes);
    setClipSpeechOverrides(restored.clipSpeechOverrides);
    setVisionAuditBySlotKey({});
    setVisionFixPatchBySlotKey(restored.visionFixPatchBySlotKey);
    autoSyncedSigRef.current = '';
    autoSyncedLocSigRef.current = '';
  }, [
    allowGeminiImageApi,
    autoSynced.rawImageJson,
    autoSynced.rawVideoJson,
    channel.id,
    currentItemStorageKey,
    imageOutputSyncKey,
    item.id,
    videoOutputSyncKey
  ]);

  // Tự động lưu tức thì mọi lựa chọn nút bấm, checkbox, bộ lọc và thiết lập từng cảnh vào localStorage
  useEffect(() => {
    if (activeItemStorageKeyRef.current !== currentItemStorageKey) return;
    saveCleanFrameStudioState({
      channelId: channel.id,
      itemId: item.id,
      state: {
        provider,
        userPickedEngine,
        selectedImageModel,
        imageSize,
        aspectRatioOverride,
        chainPreviousShot,
        motionAudioMode,
        externalExportMode,
        externalPromptFormat,
        viewMode,
        showJsonEditor,
        activeJsonTab,
        auditTargetProfile,
        promptFilter,
        disabledRefsByFrame,
        frameChainOverrides,
        frameContinuityNotes,
        clipSpeechOverrides,
        customAngleFrames,
        expandedPromptFrames,
        promptOverrides,
        promptFixHistory,
        visionFixPatchBySlotKey,
        hasManualEdit,
        ...(hasManualEdit ? { rawImageJson, rawVideoJson } : {})
      }
    });
  }, [
    activeJsonTab,
    aspectRatioOverride,
    auditTargetProfile,
    chainPreviousShot,
    channel.id,
    clipSpeechOverrides,
    currentItemStorageKey,
    customAngleFrames,
    disabledRefsByFrame,
    expandedPromptFrames,
    externalExportMode,
    externalPromptFormat,
    frameChainOverrides,
    frameContinuityNotes,
    hasManualEdit,
    imageSize,
    item.id,
    motionAudioMode,
    promptFilter,
    promptFixHistory,
    promptOverrides,
    provider,
    rawImageJson,
    rawVideoJson,
    selectedImageModel,
    showJsonEditor,
    userPickedEngine,
    viewMode,
    visionFixPatchBySlotKey
  ]);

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

  const visualStyleGuide = synced.imageStatus.ok ? synced.imageStatus.visualStyleGuide : '';
  const characterConsistencyNotes = synced.imageStatus.ok
    ? synced.imageStatus.characterConsistencyNotes
    : '';

  const castSheetFallback = useMemo(
    () => (synced.imageStatus.ok ? synced.imageStatus.castSheet ?? [] : []),
    [synced.imageStatus]
  );

  const hasAuthoritativeCastSheet = useMemo(
    () => (synced.imageStatus.ok ? Boolean(synced.imageStatus.hasAuthoritativeCastSheet) : false),
    [synced.imageStatus]
  );

  // Synchronously merge saved Bible + Agent 6a (cast_sheet / consistency notes) + Agent 4 (dialogue_lines)
  // so every prompt ALWAYS embeds full Character Visual DNA & outfit immediately (no async lag).
  const effectiveCharacters = useMemo(
    () =>
      extractAutoSyncCharactersFromOutputs({
        imageResult: (imageOutput?.result as unknown as Record<string, unknown>) || null,
        scriptResult: (scriptOutput?.result as unknown as Record<string, unknown>) || null,
        existingCharacters: channelCharacters,
        channelId: channel.id,
        ownerId,
        imageOutputUpdatedAt
      }).mergedCharacters,
    [
      channel.id,
      channelCharacters,
      imageOutput?.result,
      imageOutputUpdatedAt,
      ownerId,
      scriptOutput?.result
    ]
  );

  // Resolved character pool for THIS storyboard (prioritizing user edits after 6a render, and Agent 6a cast_sheet when a code conflicts with an older unrelated channel character)
  const storyboardCharacterPool = useMemo(
    () =>
      buildEffectiveCharacterPoolForStoryboard({
        characters: effectiveCharacters,
        castSheetFallback,
        hasAuthoritativeCastSheet,
        imageOutputUpdatedAt
      }).pool,
    [castSheetFallback, effectiveCharacters, hasAuthoritativeCastSheet, imageOutputUpdatedAt]
  );

  // Dàn nhân vật hiển thị ngay thanh CleanFrame khớp 100% với bản Agent 6a hiện tại & mọi chỉnh sửa thủ công của người dùng
  // (hỗ trợ cả bản mới có cast_sheet lẫn bản cũ chỉ có character_consistency_notes / characters_present).
  const displayedCastCharacters = useMemo(
    () =>
      resolveDisplayedStoryboardCast({
        storyboardCharacterPool,
        castSheetFallback,
        hasAuthoritativeCastSheet,
        characterConsistencyNotes,
        frames: allFrames,
        imageOutputUpdatedAt
      }),
    [
      allFrames,
      castSheetFallback,
      characterConsistencyNotes,
      hasAuthoritativeCastSheet,
      imageOutputUpdatedAt,
      storyboardCharacterPool
    ]
  );

  // Hợp nhất Thư viện Bối cảnh kênh (Location Bible) + Agent 6a scene_bible (ưu tiên bản người dùng sửa sau khi 6a render)
  const mergedLocationsData = useMemo(
    () =>
      mergeChannelLocationsWithSceneBible({
        channelLocations,
        sceneBibleFallback: synced.imageStatus.ok ? synced.imageStatus.sceneBible ?? [] : [],
        frames: allFrames,
        visualStyleGuide,
        imageOutputUpdatedAt
      }),
    [
      allFrames,
      channelLocations,
      imageOutputUpdatedAt,
      synced.imageStatus,
      visualStyleGuide
    ]
  );

  const sceneBible = mergedLocationsData.effectiveSceneBible;
  const displayedLocations = mergedLocationsData.displayedLocations;

  const scriptDialogueLines = useMemo(
    () =>
      extractScriptDialogueLines(
        (scriptOutput?.result as unknown as Record<string, unknown>) || null
      ),
    [scriptOutput?.result]
  );

  const videoOutputMeta = useMemo(() => {
    const res = effectiveVideoOutputForSync?.result as unknown as Record<string, unknown> | undefined;
    const platform = (res?.platform as Record<string, unknown> | undefined) || {};
    const core = (res?.core as Record<string, unknown> | undefined) || {};
    const voiceover = (platform.voiceover as Record<string, unknown> | undefined) || {};
    const bgmObj = (platform.background_music as Record<string, unknown> | undefined) || null;
    const bgmText =
      typeof platform.background_music === 'string'
        ? platform.background_music.trim()
        : bgmObj
          ? [
              bgmObj.mood,
              typeof bgmObj.bpm === 'number' && Number.isFinite(bgmObj.bpm)
                ? `${bgmObj.bpm} BPM`
                : '',
              bgmObj.mood_vi,
              bgmObj.style_vi,
              bgmObj.notes_vi,
              bgmObj.lyria_prompt_en,
              bgmObj.prompt_en
            ]
              .map((v) => (typeof v === 'string' ? v.trim() : ''))
              .filter(Boolean)
              .join(' · ')
          : '';
    const assemblyText =
      typeof platform.assembly_notes === 'string'
        ? platform.assembly_notes.trim()
        : Array.isArray(platform.assembly_notes)
          ? platform.assembly_notes
              .map((v) => String(v || '').trim())
              .filter(Boolean)
              .join(' ')
          : typeof core.audio_direction === 'string'
            ? core.audio_direction.trim()
            : '';
    return {
      speakingStylePrompt:
        typeof voiceover.speaking_style_prompt === 'string'
          ? voiceover.speaking_style_prompt.trim()
          : '',
      backgroundMusicVi: bgmText,
      assemblyNotesVi: assemblyText
    };
  }, [effectiveVideoOutputForSync?.result]);

  const hasVideo6bForPhase5 = useMemo(
    () =>
      Boolean(effectiveVideoOutputForSync) &&
      allFrames.some(
        (frame) =>
          frame.kind !== 'cover' &&
          frame.sceneNumber !== null &&
          Boolean(frame.videoPrompt?.motionPromptEn?.trim())
      ),
    [allFrames, effectiveVideoOutputForSync]
  );

  const effectiveHookTitleForPhase5 = useMemo(() => {
    const coverOverlay = allFrames
      .find((frame) => frame.kind === 'cover')
      ?.overlayTextVi?.trim();
    const topic = item.topic?.trim() || '';
    if (
      coverOverlay &&
      topic &&
      topic.toLowerCase().startsWith(coverOverlay.toLowerCase()) &&
      coverOverlay.split(/\s+/).length <= 6 &&
      topic.split(/\s+/).length > coverOverlay.split(/\s+/).length
    ) {
      return topic;
    }
    return coverOverlay || topic;
  }, [allFrames, item.topic]);

  const effectiveDurationPolicy = useMemo(
    () =>
      resolveEffectiveVideoDurationPolicy({
        channelPreset: channel.profile.targetDurationPreset,
        channelCustomSec: channel.profile.targetDurationCustomSec,
        itemPreset: item.targetDurationPreset,
        itemCustomSec: item.targetDurationCustomSec
      }),
    [
      channel.profile.targetDurationCustomSec,
      channel.profile.targetDurationPreset,
      item.targetDurationCustomSec,
      item.targetDurationPreset
    ]
  );

  // 3-Mode External Render Pack (Google Flow & Whisk / Standard / Midjourney & Video AI / Muse AI)
  const multiPlatformPack = useMemo(
    () =>
      buildMultiPlatformExternalRenderPack({
        format: externalExportMode,
        museExportMode,
        includeMusePhase5PostSpec: museIncludePhase5 && hasVideo6bForPhase5,
        backgroundMusic: videoOutputMeta.backgroundMusicVi,
        assemblyNotes: videoOutputMeta.assemblyNotesVi,
        hookTitle: effectiveHookTitleForPhase5,
        targetDurationPolicy: effectiveDurationPolicy,
        museVoiceAccent,
        voiceoverSpeakingStylePrompt: videoOutputMeta.speakingStylePrompt,
        motionAudioMode,
        clipSpeechOverrides,
        scriptDialogueLines,
        contentLanguage: channel.profile.contentLanguage,
        contentGenre: item.contentGenre || channel.profile.contentGenre,
        topicTitle: item.topic,
        frames: allFrames,
        characters: effectiveCharacters,
        castSheetFallback,
        hasAuthoritativeCastSheet,
        imageOutputUpdatedAt,
        channelLocations: displayedLocations,
        sceneBible,
        styleLock,
        aspectRatio: effectiveAspectRatio,
        visualStyleGuide,
        chainPreviousShot,
        frameChainOverrides,
        frameContinuityNotes,
        mapSlotKey: mapCleanFrameToChannelSlotKey
      }),
    [
      allFrames,
      castSheetFallback,
      chainPreviousShot,
      channel.profile.contentGenre,
      channel.profile.contentLanguage,
      clipSpeechOverrides,
      displayedLocations,
      effectiveAspectRatio,
      effectiveCharacters,
      effectiveDurationPolicy,
      effectiveHookTitleForPhase5,
      externalExportMode,
      frameChainOverrides,
      frameContinuityNotes,
      hasAuthoritativeCastSheet,
      hasVideo6bForPhase5,
      imageOutputUpdatedAt,
      item.contentGenre,
      item.topic,
      motionAudioMode,
      museExportMode,
      museIncludePhase5,
      museVoiceAccent,
      sceneBible,
      scriptDialogueLines,
      styleLock,
      videoOutputMeta.assemblyNotesVi,
      videoOutputMeta.backgroundMusicVi,
      videoOutputMeta.speakingStylePrompt,
      visualStyleGuide
    ]
  );

  const multiPlatformShotByFrameId = useMemo(
    () => new Map(multiPlatformPack.shots.map((s) => [s.frameId, s])),
    [multiPlatformPack.shots]
  );

  const externalRenderPack = useMemo(
    () =>
      buildMultiPlatformExternalRenderPack({
        format: externalPromptFormat === 'midjourney' ? 'midjourney_video' : 'standard',
        targetDurationPolicy: effectiveDurationPolicy,
        motionAudioMode,
        clipSpeechOverrides,
        scriptDialogueLines,
        contentLanguage: channel.profile.contentLanguage,
        contentGenre: item.contentGenre || channel.profile.contentGenre,
        topicTitle: item.topic,
        frames: allFrames,
        characters: effectiveCharacters,
        castSheetFallback,
        hasAuthoritativeCastSheet,
        imageOutputUpdatedAt,
        channelLocations: displayedLocations,
        sceneBible,
        styleLock,
        aspectRatio: effectiveAspectRatio,
        visualStyleGuide,
        chainPreviousShot,
        frameChainOverrides,
        frameContinuityNotes,
        mapSlotKey: mapCleanFrameToChannelSlotKey
      }),
    [
      allFrames,
      castSheetFallback,
      chainPreviousShot,
      channel.profile.contentGenre,
      channel.profile.contentLanguage,
      clipSpeechOverrides,
      displayedLocations,
      effectiveAspectRatio,
      effectiveCharacters,
      effectiveDurationPolicy,
      externalPromptFormat,
      frameChainOverrides,
      frameContinuityNotes,
      hasAuthoritativeCastSheet,
      imageOutputUpdatedAt,
      item.contentGenre,
      item.topic,
      motionAudioMode,
      sceneBible,
      scriptDialogueLines,
      styleLock,
      visualStyleGuide
    ]
  );

  const externalMidjourneyPack = useMemo(
    () =>
      buildMultiPlatformExternalRenderPack({
        format: 'midjourney_video',
        targetDurationPolicy: effectiveDurationPolicy,
        motionAudioMode,
        clipSpeechOverrides,
        scriptDialogueLines,
        contentLanguage: channel.profile.contentLanguage,
        contentGenre: item.contentGenre || channel.profile.contentGenre,
        topicTitle: item.topic,
        frames: allFrames,
        characters: effectiveCharacters,
        castSheetFallback,
        hasAuthoritativeCastSheet,
        imageOutputUpdatedAt,
        channelLocations: displayedLocations,
        sceneBible,
        styleLock,
        aspectRatio: effectiveAspectRatio,
        visualStyleGuide,
        chainPreviousShot,
        frameChainOverrides,
        frameContinuityNotes,
        mapSlotKey: mapCleanFrameToChannelSlotKey
      }),
    [
      allFrames,
      castSheetFallback,
      chainPreviousShot,
      channel.profile.contentGenre,
      channel.profile.contentLanguage,
      clipSpeechOverrides,
      displayedLocations,
      effectiveAspectRatio,
      effectiveCharacters,
      effectiveDurationPolicy,
      frameChainOverrides,
      frameContinuityNotes,
      hasAuthoritativeCastSheet,
      imageOutputUpdatedAt,
      item.contentGenre,
      item.topic,
      motionAudioMode,
      sceneBible,
      scriptDialogueLines,
      styleLock,
      visualStyleGuide
    ]
  );

  const externalShotPromptByFrameId = useMemo(() => {
    const map = new Map<string, string>();
    for (const shot of externalRenderPack.shots) {
      map.set(shot.frameId, shot.imagePromptEn);
    }
    return map;
  }, [externalRenderPack.shots]);

  const midjourneyShotPromptByFrameId = useMemo(() => {
    const map = new Map<string, string>();
    for (const shot of externalMidjourneyPack.shots) {
      map.set(shot.frameId, shot.imagePromptEn);
    }
    return map;
  }, [externalMidjourneyPack.shots]);

  // Extract cast_sheet proposals from Agent 6a output
  const castProposals = useMemo(
    () =>
      extractCastProposalsFromImageOutput(
        imageOutput?.result as Record<string, unknown> | undefined,
        channelCharacters,
        imageOutputUpdatedAt
      ),
    [imageOutput?.result, channelCharacters, imageOutputUpdatedAt]
  );

  const displayedCastCodeSet = useMemo(
    () => new Set(displayedCastCharacters.map((c) => c.code.trim().toUpperCase())),
    [displayedCastCharacters]
  );

  const newCastProposals = useMemo(
    () =>
      castProposals.filter(
        (p) => p.isNewProposal && !displayedCastCodeSet.has(p.code.trim().toUpperCase())
      ),
    [castProposals, displayedCastCodeSet]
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
        if (!isMountedRef.current) {
          throw new Error('Đã hủy theo dõi tiến trình tạo ảnh.');
        }
        const res = await fetchWithFirebaseAuth(
          `/api/media/image/horde-status/${encodeURIComponent(jobId)}`,
          { method: 'GET' }
        );
        if (!isMountedRef.current) {
          throw new Error('Đã hủy theo dõi tiến trình tạo ảnh.');
        }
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
        if (isMountedRef.current) {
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
    (
      frame: CleanSceneFrame,
      overrideAnchorUrl?: string | null,
      overrideLocationAnchorUrl?: string | null
    ) => {
      const slotKey = mapCleanFrameToChannelSlotKey(frame);
      const anchorFrame = findAnchorForFrame(frame);
      const anchorSlotKey = anchorFrame ? mapCleanFrameToChannelSlotKey(anchorFrame) : null;
      const anchorAsset = anchorSlotKey
        ? assets.find((a) => a.slotKey === anchorSlotKey && a.kind === 'image') || null
        : null;
      const anchorPreviewUrl =
        overrideAnchorUrl ||
        (anchorFrame ? frameStates[anchorFrame.id]?.imageUrl : null) ||
        resolveAssetPreviewUrl(anchorAsset);

      const locationAnchorFrame = findCrossSceneLocationAnchor(frame, allFrames);
      const locationAnchorSlotKey = locationAnchorFrame
        ? mapCleanFrameToChannelSlotKey(locationAnchorFrame)
        : null;
      const locationAnchorAsset = locationAnchorSlotKey
        ? assets.find((a) => a.slotKey === locationAnchorSlotKey && a.kind === 'image') || null
        : null;
      const locationAnchorPreviewUrl =
        overrideLocationAnchorUrl ||
        (locationAnchorFrame ? frameStates[locationAnchorFrame.id]?.imageUrl : null) ||
        resolveAssetPreviewUrl(locationAnchorAsset);

      const isPrevChainEnabled =
        frameChainOverrides[slotKey] !== undefined
          ? frameChainOverrides[slotKey]
          : chainPreviousShot;
      const previousShotFrame = isPrevChainEnabled
        ? resolvePreviousShotAnchor(frame, allFrames)
        : null;
      const previousShotSlotKey = previousShotFrame
        ? mapCleanFrameToChannelSlotKey(previousShotFrame)
        : null;
      const previousShotAsset = previousShotSlotKey
        ? assets.find((a) => a.slotKey === previousShotSlotKey && a.kind === 'image') || null
        : null;
      const prevShotPreviewUrl = previousShotFrame
        ? frameStates[previousShotFrame.id]?.imageUrl || resolveAssetPreviewUrl(previousShotAsset)
        : null;

      const syncedShot = multiPlatformShotByFrameId.get(frame.id) || null;
      const syncedSpeech = syncedShot?.speechSpec || null;
      const extraRequiredCharacterCodes =
        syncedShot && syncedShot.matchedCharacterCodes.length > 0
          ? syncedShot.matchedCharacterCodes
          : syncedSpeech?.speechMode === 'on_camera_lipsync' && syncedSpeech.speakerCode
            ? [syncedSpeech.speakerCode]
            : undefined;

      return {
        anchorFrame,
        anchorAsset,
        anchorPreviewUrl,
        locationAnchorFrame,
        locationAnchorPreviewUrl,
        previousShotFrame,
        prevShotPreviewUrl,
        plan: buildShotContinuityPlan({
          frame,
          anchorFrame,
          anchorSlotKey,
          anchorAssetAvailable: Boolean(anchorPreviewUrl),
          locationAnchorFrame,
          locationAnchorSlotKey,
          locationAnchorAssetAvailable: Boolean(locationAnchorPreviewUrl),
          characters: effectiveCharacters,
          castSheetFallback,
          hasAuthoritativeCastSheet,
          imageOutputUpdatedAt,
          sceneBible,
          channelLocations: displayedLocations,
          availableLocationPlateIds,
          styleLock,
          styleAnchorAvailable: Boolean(styleAnchorUrl),
          previousShotFrame,
          previousShotSlotKey,
          previousShotAssetAvailable: Boolean(prevShotPreviewUrl),
          continuityNoteEn: frameContinuityNotes[slotKey] || undefined,
          visionFixPatchEn: visionFixPatchBySlotKey[slotKey] || undefined,
          availableCharacterSheetIds: availableCharSheetIds,
          availablePortraitSheetIds,
          disabledRefIds: new Set(disabledRefsByFrame[frame.id] || []),
          provider,
          visualStyleGuide: synced.imageStatus.ok ? synced.imageStatus.visualStyleGuide : undefined,
          extraRequiredCharacterCodes
        })
      };
    },
    [
      allFrames,
      assets,
      availableCharSheetIds,
      availableLocationPlateIds,
      availablePortraitSheetIds,
      castSheetFallback,
      chainPreviousShot,
      disabledRefsByFrame,
      displayedLocations,
      effectiveCharacters,
      findAnchorForFrame,
      frameChainOverrides,
      frameContinuityNotes,
      frameStates,
      hasAuthoritativeCastSheet,
      imageOutputUpdatedAt,
      multiPlatformShotByFrameId,
      provider,
      resolveAssetPreviewUrl,
      sceneBible,
      styleAnchorUrl,
      styleLock,
      synced.imageStatus,
      visionFixPatchBySlotKey
    ]
  );

  const getFramePromptBundle = useCallback(
    (frame: CleanSceneFrame, target: PromptTargetProfile = auditTargetProfile) => {
      const continuity = getContinuityPlanForFrame(frame);
      const { plan } = continuity;
      const key = `${frame.id}::${target}`;

      let basePrompt = plan.finalPromptEn;
      if (target === 'in_app_horde') {
        basePrompt = plan.textDnaFallbackPromptEn;
      } else if (target === 'external_midjourney') {
        basePrompt = midjourneyShotPromptByFrameId.get(frame.id) || plan.textDnaFallbackPromptEn;
      } else if (target === 'external_standard') {
        basePrompt = externalShotPromptByFrameId.get(frame.id) || plan.textDnaFallbackPromptEn;
      } else {
        basePrompt = plan.finalPromptEn;
      }

      const effectivePrompt = promptOverrides[key] ?? basePrompt;
      const matchedChars = plan.matchedCharacterCodes
        .map((code) => {
          const found = storyboardCharacterPool.find(
            (c) => c.code.toUpperCase() === code.toUpperCase()
          );
          if (found) return found;
          const fallback = castSheetFallback.find(
            (c) => String(c.code || '').trim().toUpperCase() === code.toUpperCase()
          );
          if (!fallback) return null;
          return {
            code,
            name: String(fallback.name || code),
            roleVi: String(fallback.role_vi || ''),
            visualDnaVi: String(fallback.visual_dna_vi || ''),
            visualDnaEn: String(fallback.visual_dna_en || fallback.visual_dna_vi || ''),
            defaultOutfitEn: String(fallback.default_outfit_en || ''),
            signaturePropsEn: fallback.signature_props_en ? String(fallback.signature_props_en) : undefined
          };
        })
        .filter((c): c is NonNullable<typeof c> => Boolean(c));

      const context: PromptAuditContext = {
        target,
        kind: frame.kind === 'cover' ? 'cover' : 'shot',
        aspectRatio: effectiveAspectRatio,
        cameraAngle: frame.cameraAngle,
        isChildShot: plan.isChildShot,
        shotCode: plan.shotCode,
        spatialBlocking: frame.spatialBlocking,
        characters: matchedChars,
        matchedLocation: plan.matchedLocation,
        visualStyleGuide,
        hasReferenceImages: target === 'in_app_gemini' && plan.activeReferences.length > 0
      };

      const report: PromptAuditReport = auditImagePrompt(effectivePrompt, context);
      const fixMeta = promptFixHistory[key] || null;

      return {
        key,
        continuity,
        basePrompt,
        effectivePrompt,
        context,
        report,
        fixMeta
      };
    },
    [
      auditTargetProfile,
      castSheetFallback,
      effectiveAspectRatio,
      externalShotPromptByFrameId,
      getContinuityPlanForFrame,
      midjourneyShotPromptByFrameId,
      promptFixHistory,
      promptOverrides,
      storyboardCharacterPool,
      visualStyleGuide
    ]
  );

  const handleTargetProfileChange = (next: PromptTargetProfile) => {
    setAuditTargetProfile(next);
    if (next === 'external_midjourney') {
      setExternalPromptFormat('midjourney');
    } else if (next === 'external_standard') {
      setExternalPromptFormat('standard');
    } else if (next === 'in_app_horde') {
      userPickedEngineRef.current = true;
      setUserPickedEngine(true);
      setProvider('free-horde');
    } else if (next === 'in_app_gemini' && allowGeminiImageApi) {
      userPickedEngineRef.current = true;
      setUserPickedEngine(true);
      setProvider('gemini');
    }
  };

  const handleAutoFixFrame = useCallback(
    (frame: CleanSceneFrame, targetOverride?: PromptTargetProfile): string => {
      const target = targetOverride || auditTargetProfile;
      const bundle = getFramePromptBundle(frame, target);
      const fixed = autoFixImagePrompt(bundle.effectivePrompt, bundle.context);
      setPromptOverrides((prev) => ({ ...prev, [bundle.key]: fixed.fixedPrompt }));
      setPromptFixHistory((prev) => ({
        ...prev,
        [bundle.key]: {
          originalPrompt: prev[bundle.key]?.originalPrompt || bundle.effectivePrompt,
          changesSummaryVi: fixed.changesSummaryVi,
          scoreBefore: prev[bundle.key]?.scoreBefore ?? fixed.reportBefore.totalScore
        }
      }));
      onStatusBanner({
        type: 'success',
        text: `Đã tối ưu Prompt "${frame.label}" (${fixed.reportBefore.totalScore} → ${fixed.reportAfter.totalScore}/100).`
      });
      return fixed.fixedPrompt;
    },
    [auditTargetProfile, getFramePromptBundle, onStatusBanner]
  );

  const handleUndoFixFrame = useCallback(
    (frame: CleanSceneFrame, targetOverride?: PromptTargetProfile) => {
      const target = targetOverride || auditTargetProfile;
      const key = `${frame.id}::${target}`;
      setPromptOverrides((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setPromptFixHistory((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    },
    [auditTargetProfile]
  );

  const handleManualEditFramePrompt = useCallback(
    (frame: CleanSceneFrame, nextPrompt: string, targetOverride?: PromptTargetProfile) => {
      const target = targetOverride || auditTargetProfile;
      const bundle = getFramePromptBundle(frame, target);
      setPromptOverrides((prev) => ({ ...prev, [bundle.key]: nextPrompt }));
      setPromptFixHistory((prev) => {
        if (prev[bundle.key]) return prev;
        return {
          ...prev,
          [bundle.key]: {
            originalPrompt: bundle.basePrompt,
            changesSummaryVi: ['Đã chỉnh sửa thủ công prompt'],
            scoreBefore: bundle.report.totalScore
          }
        };
      });
    },
    [auditTargetProfile, getFramePromptBundle]
  );

  const handleAutoFixAllFrames = () => {
    const nextOverrides: Record<string, string> = {};
    const nextHistory: Record<
      string,
      { originalPrompt: string; changesSummaryVi: string[]; scoreBefore: number }
    > = {};
    let fixedCount = 0;
    let totalGain = 0;

    for (const frame of allFrames) {
      const bundle = getFramePromptBundle(frame, auditTargetProfile);
      if (bundle.report.autoFixableCount === 0 && bundle.report.totalScore >= 95) continue;
      const fixed = autoFixImagePrompt(bundle.effectivePrompt, bundle.context);
      if (!fixed.changed) continue;
      nextOverrides[bundle.key] = fixed.fixedPrompt;
      nextHistory[bundle.key] = {
        originalPrompt: promptFixHistory[bundle.key]?.originalPrompt || bundle.effectivePrompt,
        changesSummaryVi: fixed.changesSummaryVi,
        scoreBefore: promptFixHistory[bundle.key]?.scoreBefore ?? fixed.reportBefore.totalScore
      };
      fixedCount += 1;
      totalGain += Math.max(0, fixed.scoreDelta);
    }

    if (fixedCount > 0) {
      setPromptOverrides((prev) => ({ ...prev, ...nextOverrides }));
      setPromptFixHistory((prev) => ({ ...prev, ...nextHistory }));
      onStatusBanner({
        type: 'success',
        text: `Đã tự sửa và tối ưu ${fixedCount} khung hình (tăng trung bình +${Math.round(totalGain / fixedCount)} điểm).`
      });
    } else {
      onStatusBanner({
        type: 'info',
        text: 'Tất cả khung hình đã đạt chất lượng tối ưu cho đích đang chọn.'
      });
    }
  };

  const handleUndoAllFixes = () => {
    const suffix = `::${auditTargetProfile}`;
    setPromptOverrides((prev) => {
      const next: Record<string, string> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (!k.endsWith(suffix)) next[k] = v;
      }
      return next;
    });
    setPromptFixHistory((prev) => {
      const next: Record<
        string,
        { originalPrompt: string; changesSummaryVi: string[]; scoreBefore: number }
      > = {};
      for (const [k, v] of Object.entries(prev)) {
        if (!k.endsWith(suffix)) next[k] = v;
      }
      return next;
    });
    onStatusBanner({
      type: 'info',
      text: 'Đã khôi phục toàn bộ prompt về bản gốc.'
    });
  };

  const frameAuditReports = useMemo(() => {
    const map = new Map<string, PromptAuditReport>();
    for (const frame of allFrames) {
      map.set(frame.id, getFramePromptBundle(frame, auditTargetProfile).report);
    }
    return map;
  }, [allFrames, auditTargetProfile, getFramePromptBundle]);

  const batchAuditSummary = useMemo(
    () => summarizeBatchPromptAudit(Array.from(frameAuditReports.values())),
    [frameAuditReports]
  );

  const activeTargetFixedCount = useMemo(() => {
    const suffix = `::${auditTargetProfile}`;
    return Object.keys(promptFixHistory).filter((k) => k.endsWith(suffix)).length;
  }, [auditTargetProfile, promptFixHistory]);

  const frameMatchesFilter = useCallback(
    (frame: CleanSceneFrame): boolean => {
      if (promptFilter === 'all') return true;
      const report = frameAuditReports.get(frame.id);
      if (!report) return true;
      if (promptFilter === 'pass') return report.grade === 'pass';
      return report.grade !== 'pass';
    },
    [frameAuditReports, promptFilter]
  );

  const handleGenerateSingleFrame = useCallback(
    async (
      frame: CleanSceneFrame,
      overrideAnchorDataUrl?: string | null,
      overrideLocationAnchorDataUrl?: string | null,
      autoFixBeforeRender = false
    ): Promise<string | null> => {
      const slotKey = mapCleanFrameToChannelSlotKey(frame);
      const targetRatio =
        aspectRatioOverride === 'auto' ? frame.aspectRatio : aspectRatioOverride;

      const { anchorPreviewUrl, locationAnchorPreviewUrl, prevShotPreviewUrl, plan } =
        getContinuityPlanForFrame(frame, overrideAnchorDataUrl, overrideLocationAnchorDataUrl);
      const renderTarget: PromptTargetProfile =
        provider === 'free-horde' ? 'in_app_horde' : 'in_app_gemini';
      const renderPromptToUse = autoFixBeforeRender
        ? handleAutoFixFrame(frame, renderTarget)
        : getFramePromptBundle(frame, renderTarget).effectivePrompt;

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
            if (ref.role === 'scene_anchor') {
              const sourceUrl = ref.isLocationAnchor
                ? locationAnchorPreviewUrl
                : anchorPreviewUrl;
              if (sourceUrl) {
                const encoded = await imageUrlOrDataUrlToCompressedBase64(sourceUrl, 1024);
                if (encoded) {
                  referenceImages.push({
                    role: 'scene_anchor',
                    label: ref.labelEn,
                    mimeType: encoded.mimeType,
                    base64Data: encoded.base64Data
                  });
                }
              }
            } else if (ref.role === 'location_plate' && ref.locationId) {
              const loc = displayedLocations.find((l) => l.id === ref.locationId);
              if (loc?.referencePlateLocalKey) {
                const blob = await loadCharacterSheetBlob(loc.referencePlateLocalKey);
                if (blob) {
                  const encoded = await compressBlobToReferenceBase64(blob, 1024);
                  referenceImages.push({
                    role: 'location_plate',
                    label: ref.labelEn,
                    mimeType: encoded.mimeType,
                    base64Data: encoded.base64Data
                  });
                }
              }
            } else if (ref.role === 'prev_shot') {
              if (prevShotPreviewUrl) {
                const encoded = await imageUrlOrDataUrlToCompressedBase64(prevShotPreviewUrl, 1024);
                if (encoded) {
                  referenceImages.push({
                    role: 'prev_shot',
                    label: ref.labelEn,
                    mimeType: encoded.mimeType,
                    base64Data: encoded.base64Data
                  });
                }
              }
            } else if (ref.role === 'style_ref') {
              if (styleLock?.styleAnchorLocalKey) {
                const blob = await loadCharacterSheetBlob(styleLock.styleAnchorLocalKey);
                if (blob) {
                  const encoded = await compressBlobToReferenceBase64(blob, 1024);
                  referenceImages.push({
                    role: 'style_ref',
                    label: ref.labelEn,
                    mimeType: encoded.mimeType,
                    base64Data: encoded.base64Data
                  });
                }
              }
            } else if (ref.role === 'character_sheet' && ref.characterId) {
              const ch = channelCharacters.find((c) => c.id === ref.characterId);
              const localKey =
                ref.sheetKind === 'portrait'
                  ? ch?.portraitSheetLocalKey || ch?.referenceSheetLocalKey
                  : ch?.referenceSheetLocalKey || ch?.portraitSheetLocalKey;
              if (localKey) {
                const blob = await loadCharacterSheetBlob(localKey);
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
            promptEn: renderPromptToUse,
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
          promptUsed: renderPromptToUse,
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
      getFramePromptBundle,
      handleAutoFixFrame,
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

  // Batch generate 2-stage: Cover -> Master Anchor (1A) -> Child Angles (1B, 1C...) per scene (carrying Location Master Anchor across scenes sharing LOC_XX)
  const handleGenerateAllFrames = async () => {
    if (isGeneratingAll || allFrames.length === 0) return;
    setIsGeneratingAll(true);
    try {
      const generatedDataUrlByLocationId = new Map<string, string>();
      if (groupedStoryboard.coverFrame) {
        await handleGenerateSingleFrame(groupedStoryboard.coverFrame);
      }
      for (const sceneGroup of groupedStoryboard.scenes) {
        const locId = sceneGroup.anchorFrame.locationId;
        const locAnchorUrl = locId ? generatedDataUrlByLocationId.get(locId) || null : null;
        const anchorDataUrl = await handleGenerateSingleFrame(
          sceneGroup.anchorFrame,
          null,
          locAnchorUrl
        );
        if (locId && anchorDataUrl && !generatedDataUrlByLocationId.has(locId)) {
          generatedDataUrlByLocationId.set(locId, anchorDataUrl);
        }
        for (const childFrame of sceneGroup.childFrames) {
          await handleGenerateSingleFrame(childFrame, anchorDataUrl, locAnchorUrl);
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

  const handleSetFrameAsStyleAnchor = async (frame: CleanSceneFrame, imageUrl: string) => {
    if (!onSaveStyleLock) return;
    try {
      const resp = await fetch(imageUrl);
      const blob = await resp.blob();
      const localKey = buildStyleAnchorLocalKey(channel.id);
      const objUrl = await saveCharacterSheetBlob(localKey, blob);
      setStyleAnchorUrl(objUrl);
      const nowIso = new Date().toISOString();
      const nextLock: ChannelStyleLock = {
        enabled: true,
        styleNameVi: styleLock?.styleNameVi || `Neo phong cách từ ${frame.label}`,
        visualStyleEn:
          styleLock?.visualStyleEn ||
          visualStyleGuide ||
          'Photorealistic cinematic storytelling, consistent color grading and lens optics',
        cameraLensEn: styleLock?.cameraLensEn || '35mm prime film lens, natural depth of field',
        lightingColorGradeEn:
          styleLock?.lightingColorGradeEn || 'Matched lighting and color grading from Style Anchor',
        negativeStyleEn:
          styleLock?.negativeStyleEn || 'cartoon, anime, 3D CGI plastic skin, oversaturated neon',
        styleAnchorLocalKey: localKey,
        styleAnchorDriveFileId: styleLock?.styleAnchorDriveFileId ?? null,
        styleAnchorDriveUrl: styleLock?.styleAnchorDriveUrl ?? null,
        updatedAt: nowIso
      };
      await onSaveStyleLock(nextLock);
      onStatusBanner({
        type: 'success',
        text: `Đã đặt ảnh "${frame.label}" làm Ảnh Neo Phong cách & Tông màu cho toàn kênh.`
      });
    } catch (err) {
      onStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không thể đặt làm Ảnh Neo Phong cách.'
      });
    }
  };

  const assetsBySlotKeyForVision = useMemo(() => {
    const map: Record<string, VisionAuditAssetPreview | undefined> = {};
    for (const frame of allFrames) {
      const slotKey = mapCleanFrameToChannelSlotKey(frame);
      const matched = assets.find((a) => a.slotKey === slotKey && a.kind === 'image') || null;
      const url = frameStates[frame.id]?.imageUrl || resolveAssetPreviewUrl(matched);
      if (url) {
        map[slotKey] = {
          dataUrl: url,
          slotKey,
          updatedAt: matched?.updatedAt
        };
      }
    }
    return map;
  }, [allFrames, assets, frameStates, resolveAssetPreviewUrl]);

  const handleRunSingleVisionAudit = useCallback(
    async (frame: CleanSceneFrame) => {
      const slotKey = mapCleanFrameToChannelSlotKey(frame);
      const assetPreview = assetsBySlotKeyForVision[slotKey];
      if (!assetPreview?.dataUrl) {
        onStatusBanner({
          type: 'info',
          text: `Khung hình "${frame.label}" chưa có ảnh để AI Vision kiểm tra. Hãy tạo ảnh hoặc tải ảnh từ Google Flow / AI ngoài lên.`
        });
        return;
      }

      setAuditingSlotKey(slotKey);
      try {
        const encodedFrame = await imageUrlOrDataUrlToCompressedBase64(assetPreview.dataUrl, 768);
        if (!encodedFrame) {
          throw new Error('Không thể đọc dữ liệu ảnh khung hình để gửi AI Vision.');
        }

        const { anchorPreviewUrl, locationAnchorPreviewUrl, prevShotPreviewUrl, plan } =
          getContinuityPlanForFrame(frame);

        const referenceImages: Array<{
          role: string;
          label: string;
          mimeType: string;
          base64Data: string;
        }> = [];

        for (const ref of plan.activeReferences.slice(0, MAX_IMAGE_CONDITIONING_REFS)) {
          if (ref.role === 'character_sheet' && ref.characterId) {
            const ch = channelCharacters.find((c) => c.id === ref.characterId);
            const localKey =
              ref.sheetKind === 'portrait'
                ? ch?.portraitSheetLocalKey || ch?.referenceSheetLocalKey
                : ch?.referenceSheetLocalKey || ch?.portraitSheetLocalKey;
            if (localKey) {
              const blob = await loadCharacterSheetBlob(localKey);
              if (blob) {
                const enc = await compressBlobToReferenceBase64(blob, 768);
                referenceImages.push({
                  role: 'character_sheet',
                  label: ref.labelEn,
                  mimeType: enc.mimeType,
                  base64Data: enc.base64Data
                });
              }
            }
          } else if (ref.role === 'location_plate' && ref.locationId) {
            const loc = displayedLocations.find((l) => l.id === ref.locationId);
            if (loc?.referencePlateLocalKey) {
              const blob = await loadCharacterSheetBlob(loc.referencePlateLocalKey);
              if (blob) {
                const enc = await compressBlobToReferenceBase64(blob, 768);
                referenceImages.push({
                  role: 'location_plate',
                  label: ref.labelEn,
                  mimeType: enc.mimeType,
                  base64Data: enc.base64Data
                });
              }
            }
          } else if (ref.role === 'scene_anchor') {
            const url = ref.isLocationAnchor ? locationAnchorPreviewUrl : anchorPreviewUrl;
            if (url) {
              const enc = await imageUrlOrDataUrlToCompressedBase64(url, 768);
              if (enc) {
                referenceImages.push({
                  role: 'scene_anchor',
                  label: ref.labelEn,
                  mimeType: enc.mimeType,
                  base64Data: enc.base64Data
                });
              }
            }
          } else if (ref.role === 'prev_shot' && prevShotPreviewUrl) {
            const enc = await imageUrlOrDataUrlToCompressedBase64(prevShotPreviewUrl, 768);
            if (enc) {
              referenceImages.push({
                role: 'prev_shot',
                label: ref.labelEn,
                mimeType: enc.mimeType,
                base64Data: enc.base64Data
              });
            }
          } else if (ref.role === 'style_ref' && styleLock?.styleAnchorLocalKey) {
            const blob = await loadCharacterSheetBlob(styleLock.styleAnchorLocalKey);
            if (blob) {
              const enc = await compressBlobToReferenceBase64(blob, 768);
              referenceImages.push({
                role: 'style_ref',
                label: ref.labelEn,
                mimeType: enc.mimeType,
                base64Data: enc.base64Data
              });
            }
          }
        }

        const expectedCharactersText = plan.matchedCharacterCodes
          .map((code) => {
            const ch = storyboardCharacterPool.find(
              (c) => c.code.toUpperCase() === code.toUpperCase()
            );
            return ch
              ? `${ch.code} (${ch.name}): ${ch.visualDnaEn}; Outfit: ${ch.defaultOutfitEn}`
              : code;
          })
          .join(' | ');

        const expectedLocationText = plan.matchedLocation
          ? `${plan.matchedLocation.id} (${plan.matchedLocation.nameVi}): ${plan.matchedLocation.settingDnaEn} · ${plan.matchedLocation.lightingTimeEn}`
          : '';

        const expectedStyleText = styleLock?.enabled
          ? `${styleLock.visualStyleEn}; ${styleLock.cameraLensEn}; ${styleLock.lightingColorGradeEn}`
          : visualStyleGuide;

        const res = await fetchWithFirebaseAuth('/api/media/continuity-audit', {
          method: 'POST',
          body: JSON.stringify({
            slotKey,
            sceneNumber: frame.sceneNumber,
            shotCode: frame.shotCode,
            targetImage: {
              mimeType: encodedFrame.mimeType,
              base64Data: encodedFrame.base64Data
            },
            references: referenceImages,
            expectedSummary: {
              charactersEn: expectedCharactersText,
              locationEn: expectedLocationText,
              styleEn: expectedStyleText,
              actionEn: frame.basePromptEn,
              continuityNoteEn: frameContinuityNotes[slotKey] || ''
            }
          })
        });

        const parsed = await readResponseJsonSafe<{
          ok?: boolean;
          audit?: VisionContinuityAuditResult;
          error?: string;
        }>(res, 'AI Vision Continuity QA');

        if (!parsed.ok || !res.ok || !parsed.data?.audit) {
          throw new Error(
            (!parsed.ok ? parsed.error : parsed.data?.error) ||
              `Kiểm tra AI Vision thất bại (HTTP ${res.status}).`
          );
        }

        const audit = parsed.data.audit;
        setVisionAuditBySlotKey((prev) => ({
          ...prev,
          [slotKey]: audit
        }));
        onStatusBanner({
          type: audit.status === 'pass' ? 'success' : 'info',
          text: `AI Vision "${frame.label}": ${audit.overallScore}/100 (${audit.status === 'pass' ? 'Khớp chuẩn' : audit.status === 'warn' ? 'Lệch nhẹ' : 'Lệch mạnh'}).`
        });
      } catch (err) {
        onStatusBanner({
          type: 'error',
          text: err instanceof Error ? err.message : 'Lỗi kiểm tra AI Vision.'
        });
      } finally {
        setAuditingSlotKey(null);
      }
    },
    [
      assetsBySlotKeyForVision,
      channel.id,
      channelCharacters,
      displayedLocations,
      getContinuityPlanForFrame,
      item.id,
      onStatusBanner,
      storyboardCharacterPool,
      styleLock,
      visualStyleGuide
    ]
  );

  const handleRunFullVisionAudit = useCallback(async () => {
    const eligible = allFrames.filter((f) => {
      const sk = mapCleanFrameToChannelSlotKey(f);
      return Boolean(assetsBySlotKeyForVision[sk]?.dataUrl);
    });
    if (eligible.length === 0) {
      onStatusBanner({
        type: 'info',
        text: 'Chưa có khung hình nào có ảnh để quét AI Vision. Hãy tạo ảnh hoặc tải ảnh từ Google Flow lên trước.'
      });
      return;
    }
    setAuditingBatchProgress({ done: 0, total: eligible.length });
    try {
      for (let i = 0; i < eligible.length; i++) {
        if (!isMountedRef.current) break;
        await handleRunSingleVisionAudit(eligible[i]);
        setAuditingBatchProgress({ done: i + 1, total: eligible.length });
      }
    } finally {
      setAuditingBatchProgress(null);
    }
  }, [allFrames, assetsBySlotKeyForVision, handleRunSingleVisionAudit, onStatusBanner]);

  const handleRegenerateWithVisionFix = useCallback(
    async (frame: CleanSceneFrame, fixPatchEn: string) => {
      const slotKey = mapCleanFrameToChannelSlotKey(frame);
      if (fixPatchEn.trim()) {
        setVisionFixPatchBySlotKey((prev) => ({ ...prev, [slotKey]: fixPatchEn.trim() }));
        const renderTarget: PromptTargetProfile =
          provider === 'free-horde' ? 'in_app_horde' : 'in_app_gemini';
        const bundle = getFramePromptBundle(frame, renderTarget);
        const patched = applyVisionFixPatchToPromptEn(bundle.effectivePrompt, fixPatchEn.trim());
        setPromptOverrides((prev) => ({ ...prev, [bundle.key]: patched }));
      }
      await handleGenerateSingleFrame(frame);
    },
    [getFramePromptBundle, handleGenerateSingleFrame, provider]
  );

  const handleCopyPatchedPrompt = useCallback(
    async (frame: CleanSceneFrame, fixPatchEn: string) => {
      const bundle = getFramePromptBundle(frame, auditTargetProfile);
      const patched = applyVisionFixPatchToPromptEn(bundle.effectivePrompt, fixPatchEn);
      if (await copyToClipboardSafe(patched)) {
        markCopied(`vision-patch-${frame.id}`);
        onStatusBanner({
          type: 'success',
          text: `Đã sao chép Prompt đã vá lỗi AI Vision cho "${frame.label}" — sẵn sàng dán vào Google Flow / Whisk / AI ngoài.`
        });
      }
    },
    [auditTargetProfile, getFramePromptBundle, markCopied, onStatusBanner]
  );

  const activeExternalTarget: PromptTargetProfile =
    externalExportMode === 'midjourney_video' ? 'external_midjourney' : 'external_standard';

  const effectiveExternalPack = useMemo(() => {
    let fullText = multiPlatformPack.fullText;
    const shots = multiPlatformPack.shots.map((shot) => {
      const override = promptOverrides[`${shot.frameId}::${activeExternalTarget}`];
      if (!override || override === shot.imagePromptEn) return shot;
      fullText = fullText.replace(shot.imagePromptEn, override);
      return { ...shot, imagePromptEn: override };
    });
    return {
      ...multiPlatformPack,
      shots,
      fullText,
      estimatedTokens: Math.round(fullText.length / 4)
    };
  }, [activeExternalTarget, multiPlatformPack, promptOverrides]);

  const handleCopyAllImagePrompts = async () => {
    const text =
      effectiveExternalPack.fullText ||
      formatAllCleanPromptsForCopy(allFrames, effectiveAspectRatio);
    if (await copyToClipboardSafe(text)) {
      markCopied('all-images');
      const modeLabel =
        externalExportMode === 'muse_ai'
          ? `Muse AI (${museExportMode === 'agent_workflow' ? 'Agent Workflow · Dán 1 cục' : 'Thủ công từng cảnh'})`
          : externalExportMode === 'google_flow'
            ? 'Google Flow & Whisk'
            : externalExportMode === 'midjourney_video'
              ? 'Midjourney & Video AI'
              : 'Đa nền tảng';
      onStatusBanner({
        type: 'success',
        text: `Đã sao chép trọn bộ Prompt (${effectiveExternalPack.characters.length} NV · ${effectiveExternalPack.locations.length} bối cảnh · ${effectiveExternalPack.shots.length} khung hình) chế độ ${modeLabel}.`
      });
    }
  };

  const handleDownloadExternalPack = () => {
    const text = effectiveExternalPack.fullText;
    if (!text) return;
    const rawSlug = String(item.topic || 'prompt-pack')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/gi, 'd')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    const modeSuffix =
      externalExportMode === 'muse_ai'
        ? `muse-ai-${museExportMode === 'agent_workflow' ? 'agent-workflow' : 'single-shot'}`
        : externalExportMode;
    const fileName = `${rawSlug || 'prompt-pack'}-${modeSuffix}.txt`;
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onStatusBanner({
      type: 'success',
      text: `Đã tải xuống gói Prompt (${fileName} · ~${effectiveExternalPack.estimatedTokens.toLocaleString()} tokens).`
    });
  };

  const subtitlesSrtResult = useMemo(
    () => buildSubtitlesSrt({ shots: effectiveExternalPack.shots }),
    [effectiveExternalPack.shots]
  );

  const cinematicCutSheet = useMemo(
    () =>
      buildCinematicCutSheetData({
        topicTitle: item.topic,
        shots: effectiveExternalPack.shots,
        backgroundMusicVi: videoOutputMeta.backgroundMusicVi,
        assemblyNotesVi: videoOutputMeta.assemblyNotesVi
      }),
    [
      effectiveExternalPack.shots,
      item.topic,
      videoOutputMeta.assemblyNotesVi,
      videoOutputMeta.backgroundMusicVi
    ]
  );

  const activePostProdTab: 'capcut' | 'muse_part5' =
    postProdPreviewTab === 'muse_part5' && Boolean(effectiveExternalPack.part5PostProductionSpec)
      ? 'muse_part5'
      : 'capcut';

  const buildTopicFileSlug = () =>
    String(item.topic || 'prompt-pack')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/gi, 'd')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'prompt-pack';

  const triggerTextFileDownload = (fileName: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleDownloadSubtitlesSrt = () => {
    if (!subtitlesSrtResult.srtText) return;
    const fileName = `${buildTopicFileSlug()}-subtitles.srt`;
    triggerTextFileDownload(fileName, subtitlesSrtResult.srtText);
    onStatusBanner({
      type: 'success',
      text: `Đã tải phụ đề ${fileName} (${subtitlesSrtResult.cueCount} câu thoại · ${subtitlesSrtResult.totalDurationSec}s).`
    });
  };

  const handleDownloadCutSheetTxt = () => {
    if (!cinematicCutSheet.formattedText) return;
    const fileName = `${buildTopicFileSlug()}-phieu-cat-dung-capcut.txt`;
    triggerTextFileDownload(fileName, cinematicCutSheet.formattedText);
    onStatusBanner({
      type: 'success',
      text: `Đã tải Phiếu cắt dựng CapCut (${fileName}).`
    });
  };

  const packShotByFrameId = useMemo(
    () => new Map(effectiveExternalPack.shots.map((s) => [s.frameId, s])),
    [effectiveExternalPack.shots]
  );

  const updateClipSpeechOverride = useCallback(
    (slotKey: string, patch: Partial<ClipSpeechOverride>) => {
      setClipSpeechOverrides((prev) => ({
        ...prev,
        [slotKey]: {
          ...(prev[slotKey] || {}),
          ...patch
        }
      }));
    },
    []
  );

  const handleCopyAllVideoPrompts = async () => {
    const motionShots = effectiveExternalPack.shots.filter((s) => Boolean(s.motionPromptEn));
    if (motionShots.length === 0) return;
    const modeTitle =
      motionAudioMode === 'veo3_native_lipsync'
        ? 'Veo 3 / Google Flow — Nói trực tiếp (Native Audio Lip-Sync)'
        : 'Lồng tiếng ngoài (Kling Lip Sync / Runway / Voiceover)';
    const lines: string[] = [
      `=== TRỌN BỘ PROMPT MOTION & LIP-SYNC · ${modeTitle} (${effectiveAspectRatio}) ===`,
      ''
    ];
    for (const shot of motionShots) {
      const dur = shot.speechSpec?.durationSec ?? 5;
      lines.push(`--- ${shot.label} (${shot.shotCode} · ${dur}s) ---`);
      lines.push(shot.motionPromptEn);
      if (motionAudioMode === 'external_dubbing' && shot.dialogueCue) {
        lines.push('[PHIẾU THOẠI & LIP-SYNC NGOÀI]');
        lines.push(shot.dialogueCue.cueTextVi);
      }
      lines.push('');
    }
    const text = lines.join('\n').trim();
    if (await copyToClipboardSafe(text)) {
      markCopied('all-videos');
      onStatusBanner({
        type: 'success',
        text: `Đã sao chép ${motionShots.length} Prompt Motion (${motionAudioMode === 'veo3_native_lipsync' ? 'Veo 3 Nói trực tiếp' : 'Lồng tiếng ngoài'}).`
      });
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

    const { anchorAsset, prevShotPreviewUrl, plan } = getContinuityPlanForFrame(frame);
    const prevCandidate = resolvePreviousShotAnchor(frame, allFrames);
    const isPrevChainEnabled =
      frameChainOverrides[slotKey] !== undefined
        ? frameChainOverrides[slotKey]
        : chainPreviousShot;
    const visionAudit = visionAuditBySlotKey[slotKey];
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
                {(plan.matchedLocation || frame.locationId) && (
                  <span
                    data-testid={`cleanframe-loc-tag-${slotKey}`}
                    className="inline-flex items-center gap-0.5 font-mono text-[10px] font-semibold text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-500/15 px-1.5 py-0.5 rounded"
                    title={
                      plan.matchedLocation
                        ? `${plan.matchedLocation.id} · ${plan.matchedLocation.nameVi}: ${plan.matchedLocation.settingDnaEn}`
                        : frame.locationId
                    }
                  >
                    <MapPin className="w-2.5 h-2.5" />
                    <span>{plan.matchedLocation?.id || frame.locationId}</span>
                  </span>
                )}
                {visionAudit && (
                  <span
                    data-testid={`cleanframe-vision-badge-${slotKey}`}
                    className={`inline-flex items-center gap-0.5 font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded tabular-nums ${
                      visionAudit.status === 'pass'
                        ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : visionAudit.status === 'warn'
                          ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          : 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    <Eye className="w-2.5 h-2.5" />
                    <span>Vision {visionAudit.overallScore}/100</span>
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
                {plan.styleLockApplied && (
                  <span className="text-violet-700 dark:text-violet-300 font-semibold">
                    · Khóa Style
                  </span>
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

          {/* Reference Chips (Toggleable Location Plate + Prev Shot + Scene Anchor + Character Sheets + Style Anchor) */}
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
                    ? ref.sheetKind === 'portrait'
                      ? charPortraitUrls[ref.characterId] || charSheetUrls[ref.characterId]
                      : charSheetUrls[ref.characterId] || charPortraitUrls[ref.characterId]
                    : ref.role === 'location_plate' && ref.locationId
                      ? locPlateUrls[ref.locationId] || null
                      : ref.role === 'style_ref'
                        ? styleAnchorUrl
                        : ref.role === 'prev_shot'
                          ? prevShotPreviewUrl
                          : null;
                const sheetTag =
                  ref.role === 'character_sheet' && ref.sheetKind
                    ? ref.sheetKind === 'portrait'
                      ? 'CD'
                      : 'CT'
                    : ref.role === 'location_plate'
                      ? 'Plate'
                      : ref.role === 'prev_shot'
                        ? 'N-1'
                        : ref.role === 'style_ref'
                          ? 'Style'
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
                    <span className="font-mono">
                      {ref.code}
                      {sheetTag ? `·${sheetTag}` : ''}
                    </span>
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

          {/* Previous-Shot Continuity Chaining & Continuity Note */}
          {prevCandidate && (
            <div className="rounded-md border border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#1C222D]/60 px-2.5 py-1.5 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    data-testid={`toggle-chain-shot-${slotKey}`}
                    checked={isPrevChainEnabled}
                    onChange={(e) =>
                      setFrameChainOverrides((prev) => ({
                        ...prev,
                        [slotKey]: e.target.checked
                      }))
                    }
                    className="rounded border-slate-300 dark:border-[#394457] text-blue-600 focus:ring-blue-500"
                  />
                  <Link2 className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                  <span>
                    Bám cảnh liền trước ({prevCandidate.shotCode || prevCandidate.label})
                  </span>
                </label>
                {isPrevChainEnabled && (
                  <span className="text-[10px] font-medium text-blue-700 dark:text-blue-300">
                    Đang khóa tiếp nối N-1
                  </span>
                )}
              </div>
              {isPrevChainEnabled && (
                <input
                  type="text"
                  data-testid={`continuity-note-${slotKey}`}
                  value={frameContinuityNotes[slotKey] || ''}
                  onChange={(e) =>
                    setFrameContinuityNotes((prev) => ({
                      ...prev,
                      [slotKey]: e.target.value
                    }))
                  }
                  placeholder="Ghi chú tiếp nối (EN, VD: Same coffee cup on left hand, camera zooms closer)..."
                  className="w-full px-2 py-1 rounded border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] text-[11px] font-mono text-slate-800 dark:text-slate-200 placeholder:text-slate-400"
                />
              )}
            </div>
          )}

          {/* Clean Sanitized Image Prompt + Quality Audit & 1-Click Auto-Fix */}
          {(() => {
            const activeBundle = getFramePromptBundle(frame, auditTargetProfile);
            const activePrompt = activeBundle.effectivePrompt;
            const isExpanded = Boolean(expandedPromptFrames[frame.id]);
            const embeddedCharLabels = plan.matchedCharacterCodes.map((code) => {
              const found = storyboardCharacterPool.find(
                (c) => c.code.toUpperCase() === code.toUpperCase()
              );
              const cleanName = found && typeof found.name === 'string' && found.name.trim() ? found.name.trim() : '';
              return cleanName ? `${code} (${cleanName})` : code;
            });
            return (
              <div className="space-y-1.5">
                <PromptQualityCardSection
                  slotKey={slotKey}
                  report={activeBundle.report}
                  currentPrompt={activePrompt}
                  originalPromptBeforeFix={activeBundle.fixMeta?.originalPrompt || null}
                  changesSummaryVi={activeBundle.fixMeta?.changesSummaryVi || []}
                  scoreBeforeFix={activeBundle.fixMeta?.scoreBefore ?? null}
                  onAutoFix={() => handleAutoFixFrame(frame)}
                  onUndoFix={() => handleUndoFixFrame(frame)}
                  onManualEditPrompt={(nextVal) => handleManualEditFramePrompt(frame, nextVal)}
                />

                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    Prompt Ảnh sạch (Đầy đủ Nhân vật &amp; Bối cảnh)
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-emerald-700 dark:text-emerald-300 font-medium tabular-nums">
                      Đã lọc {frame.excludedFields.length} trường chữ
                    </span>
                    <button
                      type="button"
                      data-testid={`cleanframe-toggle-prompt-${slotKey}`}
                      onClick={() =>
                        setExpandedPromptFrames((prev) => ({
                          ...prev,
                          [frame.id]: !prev[frame.id]
                        }))
                      }
                      className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 hover:underline"
                    >
                      {isExpanded ? 'Thu gọn khung' : 'Mở rộng khung'}
                    </button>
                  </div>
                </div>
                {(embeddedCharLabels.length > 0 || plan.matchedLocation) && (
                  <p
                    data-testid={`cleanframe-embedded-summary-${slotKey}`}
                    className="text-[10px] font-medium text-indigo-700 dark:text-indigo-300 leading-snug"
                  >
                    {embeddedCharLabels.length > 0
                      ? `Đã nhúng NV: ${embeddedCharLabels.join(', ')}`
                      : 'Khung cảnh không nhân vật'}
                    {plan.matchedLocation
                      ? ` · Bối cảnh: ${plan.matchedLocation.id} (${plan.matchedLocation.nameVi})`
                      : ''}
                  </p>
                )}
                <div className="bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-md p-2">
                  <pre
                    data-testid={`cleanframe-full-prompt-${slotKey}`}
                    className={`text-[11px] font-mono leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap select-all overflow-y-auto ${
                      isExpanded ? 'max-h-[420px]' : 'max-h-[184px]'
                    }`}
                    title={activePrompt}
                  >
                    {activePrompt}
                  </pre>
                </div>
              </div>
            );
          })()}

          {/* Paired Video Motion Prompt + Inline Lip-Sync Controls (ONLY when Step 6b output exists) */}
          {allowVideoRender && frame.videoPrompt && (() => {
            const packShot = packShotByFrameId.get(frame.id);
            const speechOverride = clipSpeechOverrides[slotKey] || null;
            const matchedCodeSet = new Set(
              plan.matchedCharacterCodes.map((code) => code.toUpperCase())
            );
            const matchedCharObjs = storyboardCharacterPool.filter((ch) =>
              matchedCodeSet.has(ch.code.toUpperCase())
            );
            const speech =
              packShot?.speechSpec ||
              resolveEffectiveClipSpeech({
                frame,
                matchedCharacters: matchedCharObjs,
                allCharacters: storyboardCharacterPool,
                scriptDialogueLines,
                speechOverride,
                contentLanguage: channel.profile.contentLanguage,
                contentGenre: item.contentGenre || channel.profile.contentGenre
              });
            const liveMotionPrompt =
              packShot?.motionPromptEn ||
              buildSyncedMotionPromptEn({
                frame,
                matchedCharacters: matchedCharObjs,
                allCharacters: storyboardCharacterPool,
                scriptDialogueLines,
                matchedLocation: plan.matchedLocation,
                styleLock,
                continuityNote: frameContinuityNotes[slotKey] || '',
                audioMode: motionAudioMode,
                exportFormat: externalExportMode,
                museVoiceAccent,
                voiceoverSpeakingStylePrompt: videoOutputMeta.speakingStylePrompt,
                speechOverride,
                contentLanguage: channel.profile.contentLanguage,
                contentGenre: item.contentGenre || channel.profile.contentGenre
              });
            // Đưa các nhân vật có mặt trong cảnh lên đầu, kèm các nhân vật khác trong dàn diễn viên tập để luôn khớp chọn được đúng người nói
            const otherPoolChars = storyboardCharacterPool.filter(
              (ch) => !matchedCodeSet.has(ch.code.toUpperCase())
            );
            const speakerPool: ChannelCharacter[] = [...matchedCharObjs, ...otherPoolChars];
            const pacingColorClass =
              speech?.pacing.status === 'overflow'
                ? 'text-rose-700 dark:text-rose-400 font-semibold'
                : speech?.pacing.status === 'tight'
                  ? 'text-amber-700 dark:text-amber-400 font-semibold'
                  : speech?.pacing.status === 'ok'
                    ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                    : 'text-slate-500 dark:text-[#8B98AB]';
            const durationOptions = Array.from(
              new Set([4, 5, 6, 8, ...(speech?.durationSec ? [speech.durationSec] : [])])
            ).sort((a, b) => a - b);

            return (
              <div
                data-testid={`card-lipsync-section-${slotKey}`}
                className="space-y-2 pt-2 border-t border-slate-200 dark:border-[#2A3240]"
              >
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px]">
                  <span className="font-semibold text-violet-800 dark:text-violet-300 flex items-center gap-1">
                    <Film className="w-3 h-3 shrink-0" />
                    <span>Prompt Chuyển động Video (6b)</span>
                  </span>
                  {speech && (
                    <span
                      data-testid={`speech-pacing-${slotKey}`}
                      className={`font-mono text-[10px] tabular-nums ${pacingColorClass}`}
                    >
                      {speech.speechMode === 'silent'
                        ? `${speech.durationSec}s · Im lặng`
                        : speech.pacing.wordCount > 0
                          ? `${speech.durationSec}s · ${speech.pacing.wordCount} từ · ~${speech.pacing.estimatedSec}s · ${speech.pacing.messageVi}`
                          : `${speech.durationSec}s · Chưa có thoại`}
                    </span>
                  )}
                </div>

                {/* Inline Per-Scene Lip-Sync Controls */}
                {speech && (
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <div
                        role="group"
                        aria-label={`Chế độ thoại ${frame.label}`}
                        className="inline-flex rounded-md border border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] p-0.5"
                      >
                        {(
                          [
                            { id: 'on_camera_lipsync', label: 'Lip-Sync' },
                            { id: 'off_camera_voiceover', label: 'Voiceover' },
                            { id: 'silent', label: 'Im lặng' }
                          ] as { id: ClipSpeechMode; label: string }[]
                        ).map((opt) => {
                          const active = speech.speechMode === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              aria-pressed={active}
                              data-testid={`speech-mode-${slotKey}-${opt.id}`}
                              onClick={() =>
                                updateClipSpeechOverride(slotKey, { speechMode: opt.id })
                              }
                              className={`px-2 py-0.5 rounded text-[10px] font-semibold transition-colors whitespace-nowrap ${
                                active
                                  ? 'bg-violet-600 text-white'
                                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-[#252E3D]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>

                      <select
                        aria-label={`Nhân vật nói ${frame.label}`}
                        data-testid={`speech-speaker-${slotKey}`}
                        disabled={speech.speechMode !== 'on_camera_lipsync' || speakerPool.length === 0}
                        value={speech.speakerCode || ''}
                        onChange={(e) =>
                          updateClipSpeechOverride(slotKey, {
                            speakerCode: e.target.value || null
                          })
                        }
                        className="h-6 px-1.5 rounded border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] disabled:opacity-50 text-[10px] font-medium text-slate-800 dark:text-slate-200 max-w-[175px]"
                      >
                        {speakerPool.length === 0 ? (
                          <option value="">Không có NV</option>
                        ) : (
                          speakerPool.map((ch) => {
                            const isInScene = matchedCodeSet.has(ch.code.toUpperCase());
                            return (
                              <option key={`spk-${slotKey}-${ch.code}`} value={ch.code.toUpperCase()}>
                                {ch.code} · {ch.name}{isInScene ? '' : ' (+thêm vào cảnh)'}
                              </option>
                            );
                          })
                        )}
                      </select>

                      <select
                        aria-label={`Thời lượng clip ${frame.label}`}
                        data-testid={`speech-duration-${slotKey}`}
                        value={speech.durationSec}
                        onChange={(e) =>
                          updateClipSpeechOverride(slotKey, {
                            durationSec: Number(e.target.value)
                          })
                        }
                        className="h-6 px-1.5 rounded border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] text-[10px] font-mono tabular-nums text-slate-700 dark:text-slate-200"
                      >
                        {durationOptions.map((sec) => (
                          <option key={`dur-${slotKey}-${sec}`} value={sec}>
                            {sec}s
                          </option>
                        ))}
                      </select>
                    </div>

                    {speech.speechMode === 'on_camera_lipsync' &&
                      (speech.speakerAutoSyncedToScene ||
                        speech.speakerSource === 'script_dialogue' ||
                        speech.speakerSource === 'line_prefix') && (
                        <p
                          data-testid={`speech-sync-note-${slotKey}`}
                          className="text-[10px] text-emerald-700 dark:text-emerald-400 leading-snug"
                        >
                          {speech.speakerAutoSyncedToScene
                            ? `Đã tự khớp ${speech.speakerCode}${speech.speakerName ? ` (${speech.speakerName})` : ''} vào cảnh & thoại`
                            : speech.speakerSource === 'script_dialogue'
                              ? `Khớp người nói ${speech.speakerCode}${speech.speakerName ? ` (${speech.speakerName})` : ''} theo Kịch bản (Bước 4)`
                              : `Tự tách tên người nói ${speech.speakerCode}${speech.speakerName ? ` (${speech.speakerName})` : ''} từ câu thoại`}
                        </p>
                      )}

                    {speech.speechMode !== 'silent' && (
                      <input
                        type="text"
                        aria-label={`Lời thoại ${frame.label}`}
                        data-testid={`speech-line-${slotKey}`}
                        value={speech.spokenLineVi}
                        onChange={(e) =>
                          updateClipSpeechOverride(slotKey, { spokenLineVi: e.target.value })
                        }
                        placeholder={
                          speech.speechMode === 'on_camera_lipsync'
                            ? 'Nhập câu thoại nhân vật nói trên hình (khuyến nghị 10–16 từ cho 5s)...'
                            : 'Nhập lời dẫn Voiceover ngoài hình (nhân vật trên hình sẽ giữ miệng khép)...'
                        }
                        className="w-full px-2 py-1 rounded-md border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] text-[11px] text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:border-violet-500"
                      />
                    )}
                  </div>
                )}

                <div className="bg-violet-50/40 dark:bg-violet-500/10 border border-violet-200/80 dark:border-violet-500/35 rounded-md p-2">
                  <pre
                    data-testid={`card-motion-prompt-${slotKey}`}
                    className="text-[11px] font-mono leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap select-all max-h-[112px] overflow-y-auto"
                    title={liveMotionPrompt}
                  >
                    {liveMotionPrompt}
                  </pre>
                </div>
              </div>
            );
          })()}
        </div>

        {/* Card Actions */}
        {(() => {
          const renderTarget: PromptTargetProfile =
            provider === 'free-horde' ? 'in_app_horde' : 'in_app_gemini';
          const renderAudit = getFramePromptBundle(frame, renderTarget).report;
          const needsAutoFixBeforeRender =
            renderAudit.totalScore < 80 && renderAudit.autoFixableCount > 0;
          return (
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
                data-testid={`cleanframe-copy-prompt-${slotKey}`}
                onClick={async () => {
                  const promptToCopy = getFramePromptBundle(frame, auditTargetProfile).effectivePrompt;
                  if (await copyToClipboardSafe(promptToCopy)) {
                    markCopied(`img-${frame.id}`);
                  }
                }}
                className="inline-flex items-center justify-center gap-1 px-2 py-1.5 min-h-[32px] rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] text-[11px] font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap"
                title="Chép prompt đã kiểm định & tối ưu theo đích đang chọn"
              >
                {copiedId === `img-${frame.id}` ? (
                  <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{copiedId === `img-${frame.id}` ? 'Đã chép' : 'Chép Prompt'}</span>
              </button>

              {needsAutoFixBeforeRender && (
                <button
                  type="button"
                  disabled={isLoading}
                  data-testid={`cleanframe-fix-and-gen-btn-${slotKey}`}
                  onClick={() => void handleGenerateSingleFrame(frame, null, null, true)}
                  className="col-span-2 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 min-h-[32px] rounded-md border border-indigo-300 dark:border-indigo-500/45 bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 text-indigo-800 dark:text-indigo-200 text-[11px] font-semibold whitespace-nowrap transition-colors"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>
                    Tự sửa &amp; Tạo ảnh ngay ({renderAudit.totalScore}/100)
                  </span>
                </button>
              )}

          {allowVideoRender && frame.videoPrompt && (
            <button
              type="button"
              data-testid={`cleanframe-copy-motion-${slotKey}`}
              onClick={async () => {
                const liveMotion =
                  packShotByFrameId.get(frame.id)?.motionPromptEn ||
                  frame.videoPrompt!.cleanMotionPrompt;
                if (await copyToClipboardSafe(liveMotion)) {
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

          {displayImageUrl && onSaveStyleLock && (
            <button
              type="button"
              data-testid={`set-style-anchor-${slotKey}`}
              onClick={() => void handleSetFrameAsStyleAnchor(frame, displayImageUrl)}
              className="col-span-2 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 min-h-[32px] rounded-md border border-violet-300 dark:border-violet-500/45 bg-violet-50/70 dark:bg-violet-500/15 hover:bg-violet-100 dark:hover:bg-violet-500/25 text-violet-800 dark:text-violet-200 text-[11px] font-semibold whitespace-nowrap transition-colors"
            >
              <Palette className="w-3.5 h-3.5" />
              <span>Đặt làm Ảnh Neo Phong cách &amp; Tông màu</span>
            </button>
          )}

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
          );
        })()}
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
            {allowVideoRender && framesWithVideoCount > 0
              ? 'CleanFrame Studio — Ảnh đa góc quay đồng nhất & Motion Prompt'
              : 'CleanFrame Studio — Ảnh đa góc quay đồng nhất nhân vật & bối cảnh'}
          </h4>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-[#8B98AB] tabular-nums">
            <span>{allFrames.length} khung hình</span>
            <span aria-hidden="true">·</span>
            <span>{filledChannelSlotsCount}/{allFrames.length} đã nạp vào Kênh</span>
            {allowVideoRender && framesWithVideoCount > 0 && (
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
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors tabular-nums ${
                viewMode === 'audit'
                  ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {allFrames.length > 0
                ? `Kiểm duyệt & AI Vision (${batchAuditSummary.averageScore}/100)`
                : 'Kiểm duyệt & AI Vision'}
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

      {/* Compact Cast Bar (Channel Character Bible + Auto-Synced Cast + Scene Bible) */}
      <div
        data-testid="cleanframe-cast-bar"
        className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#1C222D]/70 px-3 py-2.5 space-y-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Users className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              Dàn nhân vật khóa đồng nhất ({displayedCastCharacters.length})
            </span>
            {autoSyncedCount > 0 && (
              <span
                data-testid="cleanframe-autosync-badge"
                className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300"
              >
                · Đã tự động đồng bộ +{autoSyncedCount} nhân vật từ kịch bản/6a
              </span>
            )}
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
          {displayedCastCharacters.length === 0 && newCastProposals.length === 0 ? (
            <span className="text-xs text-slate-500 dark:text-[#8B98AB]">
              {hasAuthoritativeCastSheet && castSheetFallback.length === 0
                ? 'Bản Agent 6a này không sử dụng nhân vật (cast_sheet rỗng) — CleanFrame đang khóa đúng bối cảnh & vật thể của Agent 6a.'
                : 'Chưa có nhân vật nào trong Thư viện Kênh. Khi chạy bước 4 (Script) hoặc 6a (Ảnh), nhân vật sẽ tự động đồng bộ vào đây, hoặc bấm "Quản lý Thư viện Nhân vật" để thêm thủ công.'}
            </span>
          ) : (
            <>
              {displayedCastCharacters.map((ch) => {
                const portraitThumb = charPortraitUrls[ch.id] || null;
                const bodyThumb = charSheetUrls[ch.id] || null;
                const bestThumb = portraitThumb || bodyThumb;
                const hasPortrait = Boolean(portraitThumb || ch.portraitSheetLocalKey);
                const hasBody = Boolean(bodyThumb || ch.referenceSheetLocalKey);
                const isVirtualFrom6a = ch.id.startsWith('virtual_cast_');
                const tooltipParts = [
                  `${ch.code} · ${ch.name}`,
                  ch.roleVi && ch.roleVi !== 'Nhân vật trong kịch bản' ? `Vai: ${ch.roleVi}` : '',
                  ch.visualDnaVi || ch.visualDnaEn,
                  ch.defaultOutfitEn ? `Trang phục: ${ch.defaultOutfitEn}` : ''
                ].filter(Boolean);
                return (
                  <div
                    key={`${ch.code}-${ch.id}`}
                    data-testid={`cast-bar-item-${ch.code}`}
                    className="inline-flex flex-wrap items-center gap-1.5 px-2 py-1 rounded-md border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] text-xs"
                    title={tooltipParts.join(' | ')}
                  >
                    {bestThumb ? (
                      <img
                        src={bestThumb}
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

                    {/* Dual sheet availability indicator (CD = Chân dung, CT = Cơ thể) */}
                    <span
                      className={`inline-flex items-center gap-0.5 text-[10px] font-mono font-semibold ${
                        hasPortrait
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                      title={hasPortrait ? 'Đã có Ảnh Chân dung' : 'Chưa có Ảnh Chân dung'}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          hasPortrait ? 'bg-emerald-500' : 'bg-amber-400'
                        }`}
                      />
                      <span>CD</span>
                    </span>
                    <span
                      className={`inline-flex items-center gap-0.5 text-[10px] font-mono font-semibold ${
                        hasBody
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                      title={hasBody ? 'Đã có Ảnh Cơ thể' : 'Chưa có Ảnh Cơ thể'}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          hasBody ? 'bg-emerald-500' : 'bg-amber-400'
                        }`}
                      />
                      <span>CT</span>
                    </span>

                    <button
                      type="button"
                      data-testid={`copy-char-portrait-prompt-${ch.code}`}
                      onClick={async () => {
                        const promptText = buildExternalCharacterPromptEn(ch, {
                          format: externalPromptFormat,
                          visualStyleGuide,
                          part: 'portrait'
                        });
                        if (await copyToClipboardSafe(promptText)) {
                          markCopied(`char-portrait-${ch.code}`);
                        }
                      }}
                      title={`Chép Prompt Ảnh Chân dung (3 góc cận mặt) của ${ch.code} (${ch.name})`}
                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 text-[10px] font-semibold text-indigo-800 dark:text-indigo-200"
                    >
                      {copiedId === `char-portrait-${ch.code}` ? (
                        <Check className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Copy className="w-2.5 h-2.5" />
                      )}
                      <span>{copiedId === `char-portrait-${ch.code}` ? 'Đã chép' : 'Prompt CD'}</span>
                    </button>

                    <button
                      type="button"
                      data-testid={`copy-char-body-prompt-${ch.code}`}
                      onClick={async () => {
                        const promptText = buildExternalCharacterPromptEn(ch, {
                          format: externalPromptFormat,
                          visualStyleGuide,
                          part: 'body'
                        });
                        if (await copyToClipboardSafe(promptText)) {
                          markCopied(`char-body-${ch.code}`);
                        }
                      }}
                      title={`Chép Prompt Ảnh Cơ thể / Toàn thân (3 góc) của ${ch.code} (${ch.name})`}
                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2A3240] text-[10px] font-semibold text-slate-700 dark:text-slate-200"
                    >
                      {copiedId === `char-body-${ch.code}` ? (
                        <Check className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Copy className="w-2.5 h-2.5" />
                      )}
                      <span>{copiedId === `char-body-${ch.code}` ? 'Đã chép' : 'Prompt CT'}</span>
                    </button>

                    {isVirtualFrom6a && onSaveCharacter ? (
                      <button
                        type="button"
                        onClick={() =>
                          void handleSaveCastProposalToBible({
                            code: ch.code,
                            name: ch.name,
                            roleVi: ch.roleVi || 'Nhân vật trong kịch bản',
                            visualDnaVi: ch.visualDnaVi || '',
                            visualDnaEn: ch.visualDnaEn || ch.name,
                            defaultOutfitEn: ch.defaultOutfitEn || '',
                            signaturePropsEn: ch.signaturePropsEn,
                            matchedCharacterId: null,
                            isNewProposal: true
                          })
                        }
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-semibold"
                        title="Lưu nhân vật này từ bản Agent 6a vào Thư viện Nhân vật của kênh"
                      >
                        <UserPlus className="w-2.5 h-2.5" />
                        <span>Lưu kênh</span>
                      </button>
                    ) : (
                      onSaveCharacter &&
                      onDeleteCharacter && (
                        <>
                          <button
                            type="button"
                            data-testid={`edit-cast-char-${ch.code}`}
                            onClick={() => {
                              setEditingBibleCharId(ch.id);
                              setShowBibleModal(true);
                            }}
                            aria-label={`Chỉnh sửa nhân vật ${ch.code} (${ch.name})`}
                            title={`Chỉnh sửa hồ sơ ${ch.code} (${ch.name})`}
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2A3240] text-[10px] font-semibold text-slate-700 dark:text-slate-200"
                          >
                            <Edit3 className="w-2.5 h-2.5" />
                            <span>Sửa</span>
                          </button>
                          {(!hasPortrait || !hasBody) && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingBibleCharId(ch.id);
                                setShowBibleModal(true);
                              }}
                              className="text-[10px] font-semibold text-indigo-700 dark:text-indigo-300 hover:underline"
                              title="Mở Thư viện Nhân vật để bổ sung Ảnh Chân dung & Ảnh Cơ thể"
                            >
                              + Ảnh
                            </button>
                          )}
                        </>
                      )
                    )}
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

        {/* Bối cảnh khóa ảnh (Location Bible) & Khóa Phong cách toàn tập */}
        <div
          data-testid="cleanframe-scene-bible-bar"
          className="pt-2 border-t border-slate-200/80 dark:border-[#2A3240] space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <MapPin className="w-3.5 h-3.5 text-teal-700 dark:text-teal-300" />
              <span className="font-semibold text-teal-900 dark:text-teal-200">
                Bối cảnh khóa ảnh ({displayedLocations.length})
              </span>
              <span className="text-slate-300 dark:text-[#394457]" aria-hidden="true">
                |
              </span>
              <span
                data-testid="cleanframe-style-lock-status"
                className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                  styleLock?.enabled
                    ? 'text-violet-700 dark:text-violet-300'
                    : 'text-slate-500 dark:text-[#8B98AB]'
                }`}
              >
                <Palette className="w-3 h-3" />
                <span>
                  {styleLock?.enabled
                    ? `Đang khóa phong cách: ${styleLock.styleNameVi}${styleAnchorUrl ? ' (+Ảnh Neo)' : ''}`
                    : 'Khóa phong cách toàn tập: Chưa bật'}
                </span>
              </span>
            </div>

            {onSaveLocation && onDeleteLocation && onSaveStyleLock && (
              <button
                type="button"
                data-testid="cleanframe-open-location-modal-btn"
                onClick={() => {
                  setEditingLocationId(null);
                  setShowLocationModal(true);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-teal-300 dark:border-teal-500/45 bg-white dark:bg-[#161B22] hover:bg-teal-50 dark:hover:bg-teal-500/15 text-[11px] font-semibold text-teal-800 dark:text-teal-200 whitespace-nowrap"
              >
                <Lock className="w-3 h-3" />
                <span>Quản lý Bối cảnh &amp; Phong cách</span>
              </button>
            )}
          </div>

          {displayedLocations.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {displayedLocations.map((loc) => {
                const plateThumb = locPlateUrls[loc.id] || null;
                const hasPlate = Boolean(plateThumb || loc.referencePlateLocalKey);
                const isVirtualLoc = loc.id.startsWith('virtual_loc_');
                return (
                  <div
                    key={`${loc.code}-${loc.id}`}
                    data-testid={`scene-bible-item-${loc.code}`}
                    title={`${loc.code} · ${loc.nameVi}: ${loc.settingDnaEn}${loc.lightingTimeEn ? ` | Lighting: ${loc.lightingTimeEn}` : ''}`}
                    className="inline-flex flex-wrap items-center gap-1.5 px-2 py-1 rounded-md border border-teal-200 dark:border-teal-500/35 bg-white dark:bg-[#161B22] text-[11px]"
                  >
                    {plateThumb ? (
                      <img
                        src={plateThumb}
                        alt={loc.nameVi}
                        className="w-5 h-5 rounded-xs object-cover border border-teal-200 dark:border-teal-500/35"
                      />
                    ) : (
                      <span
                        className={`w-2 h-2 rounded-full ${
                          hasPlate ? 'bg-emerald-500' : 'bg-amber-400'
                        }`}
                        title={hasPlate ? 'Đã có Ảnh Bối cảnh Trống' : 'Chưa có Ảnh Bối cảnh Trống'}
                      />
                    )}
                    <span className="font-mono font-bold text-teal-800 dark:text-teal-300">
                      {loc.code}
                    </span>
                    <span className="text-slate-700 dark:text-slate-300">{loc.nameVi}</span>

                    <button
                      type="button"
                      data-testid={`copy-loc-empty-prompt-${loc.code}`}
                      onClick={async () => {
                        const p = buildEmptyLocationPlatePromptEn(loc, {
                          styleLock: styleLock?.enabled ? styleLock : null,
                          visualStyleGuide,
                          aspectRatio: effectiveAspectRatio,
                          format: externalExportMode
                        });
                        if (await copyToClipboardSafe(p)) {
                          markCopied(`loc-empty-${loc.code}`);
                        }
                      }}
                      title={`Chép Prompt Ảnh Bối cảnh Trống (không nhân vật) cho ${loc.code}`}
                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-teal-50 dark:bg-teal-500/15 hover:bg-teal-100 dark:hover:bg-teal-500/25 text-[10px] font-semibold text-teal-800 dark:text-teal-200"
                    >
                      {copiedId === `loc-empty-${loc.code}` ? (
                        <Check className="w-2.5 h-2.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-2.5 h-2.5" />
                      )}
                      <span>
                        {copiedId === `loc-empty-${loc.code}` ? 'Đã chép' : 'Prompt Trống'}
                      </span>
                    </button>

                    {onSaveLocation && onDeleteLocation && onSaveStyleLock && (
                      <button
                        type="button"
                        data-testid={`edit-loc-${loc.code}`}
                        onClick={async () => {
                          if (isVirtualLoc) {
                            const persisted: ChannelLocation = {
                              ...loc,
                              id: `loc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
                              ownerId,
                              channelId: channel.id,
                              updatedAt: new Date().toISOString()
                            };
                            await onSaveLocation(persisted);
                            setEditingLocationId(persisted.id);
                          } else {
                            setEditingLocationId(loc.id);
                          }
                          setShowLocationModal(true);
                        }}
                        title={`Chỉnh sửa bối cảnh ${loc.code} (${loc.nameVi})`}
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-slate-200 dark:border-[#2A3240] hover:bg-slate-100 dark:hover:bg-[#1F2631] text-[10px] font-semibold text-slate-700 dark:text-slate-300"
                      >
                        <Edit3 className="w-2.5 h-2.5" />
                        <span>Sửa</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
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
                aria-pressed={provider === 'free-horde'}
                onClick={() => {
                  userPickedEngineRef.current = true;
                  setUserPickedEngine(true);
                  setProvider('free-horde');
                }}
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
                aria-pressed={provider === 'gemini'}
                onClick={() => {
                  userPickedEngineRef.current = true;
                  setUserPickedEngine(true);
                  setProvider('gemini');
                }}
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
                      data-testid={`cleanframe-size-${sz}`}
                      aria-pressed={imageSize === sz}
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

          <button
            type="button"
            data-testid="toggle-chain-prev-shot"
            aria-pressed={chainPreviousShot}
            onClick={() => setChainPreviousShot((v) => !v)}
            title="Khi bật, mọi cảnh (từ cảnh 2 trở đi) sẽ tự đính kèm ảnh cảnh liền trước (N-1) làm neo nối tiếp và chèn hướng dẫn Frames-to-Video vào bộ Prompt Google Flow."
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-semibold whitespace-nowrap transition-colors ${
              chainPreviousShot
                ? 'border-blue-500 bg-blue-600 text-white'
                : 'border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252E3D]'
            }`}
          >
            <Link2 className="w-3 h-3" />
            <span>
              {chainPreviousShot ? 'Đang bám sát cảnh liền trước' : 'Bám sát cảnh liền trước'}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={allFrames.length === 0 && externalRenderPack.characters.length === 0}
            data-testid="cleanframe-open-external-pack-btn"
            onClick={() => setShowExternalPackModal(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-lg border border-indigo-300 dark:border-indigo-500/45 bg-indigo-50/70 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 disabled:opacity-50 text-xs font-semibold text-indigo-900 dark:text-indigo-200 whitespace-nowrap shrink-0"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Gói Prompt AI ngoài</span>
          </button>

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
            <span>
              {copiedId === 'all-images' ? 'Đã chép trọn bộ' : 'Chép trọn bộ (NV + Cảnh)'}
            </span>
          </button>

          {allowVideoRender && framesWithVideoCount > 0 && (
            <>
              <div
                role="group"
                aria-label="Chế độ âm thanh & nhép miệng"
                className="inline-flex items-center rounded-lg border border-violet-200 dark:border-violet-500/40 bg-violet-50/50 dark:bg-violet-500/10 p-0.5 shrink-0"
              >
                <button
                  type="button"
                  aria-pressed={motionAudioMode === 'veo3_native_lipsync'}
                  data-testid="toolbar-audio-mode-veo3"
                  onClick={() => setMotionAudioMode('veo3_native_lipsync')}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    motionAudioMode === 'veo3_native_lipsync'
                      ? 'bg-violet-600 text-white'
                      : 'text-violet-900 dark:text-violet-200 hover:bg-violet-100/80 dark:hover:bg-violet-500/20'
                  }`}
                >
                  <Mic className="w-3 h-3" />
                  <span>Veo 3 Nói trực tiếp</span>
                </button>
                <button
                  type="button"
                  aria-pressed={motionAudioMode === 'external_dubbing'}
                  data-testid="toolbar-audio-mode-dubbing"
                  onClick={() => setMotionAudioMode('external_dubbing')}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors ${
                    motionAudioMode === 'external_dubbing'
                      ? 'bg-violet-600 text-white'
                      : 'text-violet-900 dark:text-violet-200 hover:bg-violet-100/80 dark:hover:bg-violet-500/20'
                  }`}
                >
                  Lồng tiếng ngoài
                </button>
              </div>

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
            </>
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

      {/* Prompt Quality Health Summary Bar */}
      {allFrames.length > 0 && (
        <PromptQualityHealthBar
          summary={batchAuditSummary}
          targetProfile={auditTargetProfile}
          onTargetProfileChange={handleTargetProfileChange}
          filter={promptFilter}
          onFilterChange={setPromptFilter}
          fixedCount={activeTargetFixedCount}
          onAutoFixAll={handleAutoFixAllFrames}
          onUndoAllFixes={handleUndoAllFixes}
        />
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
          {promptFilter !== 'all' &&
            allFrames.filter((f) => frameMatchesFilter(f)).length === 0 && (
              <div className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#1C222D]/70 px-4 py-5 text-center space-y-2">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {promptFilter === 'issues'
                    ? 'Không có khung hình nào đang bị lỗi cho đích kiểm định này.'
                    : 'Chưa có khung hình nào đạt mức Đạt chuẩn (≥ 85 điểm).'}
                </p>
                <button
                  type="button"
                  onClick={() => setPromptFilter('all')}
                  className="px-3 py-1 rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#252E3D]"
                >
                  Xem tất cả khung hình
                </button>
              </div>
            )}

          {groupedStoryboard.coverFrame && frameMatchesFilter(groupedStoryboard.coverFrame) && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Ảnh bìa (Cover)
              </div>
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                {renderShotCard(groupedStoryboard.coverFrame, null)}
              </div>
            </div>
          )}

          {groupedStoryboard.scenes.map((sceneGroup) => {
            const visibleFrames = sceneGroup.allFrames.filter((f) => frameMatchesFilter(f));
            if (visibleFrames.length === 0) return null;
            return (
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
                {visibleFrames.map((frame) => renderShotCard(frame, sceneGroup.anchorFrame))}
              </div>
            </div>
            );
          })}
        </div>
      ) : (
        /* AI Vision Continuity QA + Prompt Audit View */
        <div data-testid="cleanframe-audit-view" className="space-y-4">
          <VisionContinuityAuditPanel
            frames={allFrames}
            mapSlotKey={mapCleanFrameToChannelSlotKey}
            assetsBySlotKey={assetsBySlotKeyForVision}
            getPlanForFrame={(frame) => getContinuityPlanForFrame(frame).plan}
            visionAuditBySlotKey={visionAuditBySlotKey}
            auditingSlotKey={auditingSlotKey}
            auditingBatchProgress={auditingBatchProgress}
            onRunFullAudit={handleRunFullVisionAudit}
            onRunSingleAudit={handleRunSingleVisionAudit}
            onRegenerateWithFix={handleRegenerateWithVisionFix}
            onCopyPatchedPrompt={handleCopyPatchedPrompt}
            onUploadExternalFrame={handleManualFrameUpload}
            isAuthenticated={Boolean(auth.currentUser)}
            allowInAppRegenerate={allowGeminiImageApi || provider === 'free-horde'}
          />

          <div className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#1C222D]/70 px-3 py-2.5 flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300">
            <ShieldCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
            <p>
              Kiểm định Prompt 5 tiêu chí (Nhân vật &amp; Trang phục · Sạch tiếng Việt &amp; Không chữ · Bối cảnh &amp; Trục 180° · Chống trùng lặp · Độ dài mục tiêu) đồng thời đối chiếu các trường chữ TV đã tách bỏ (<code>overlay_text_vi</code>, <code>spoken_line_vi</code>).
            </p>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-[#2A3240] rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22]">
            {allFrames
              .filter((f) => frameMatchesFilter(f))
              .map((frame) => {
                const slotKey = mapCleanFrameToChannelSlotKey(frame);
                const bundle = getFramePromptBundle(frame, auditTargetProfile);
                const { plan } = bundle.continuity;
                const allExcluded = [
                  ...frame.excludedFields,
                  ...(frame.videoPrompt?.excludedFields ?? [])
                ];
                return (
                  <div key={frame.id} className="p-3 grid grid-cols-1 lg:grid-cols-12 gap-3">
                    <div className="lg:col-span-8 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-900 dark:text-slate-100">
                        <span className="inline-flex items-center gap-1.5">
                          <Layers className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                          <span>{frame.label}</span>
                          <span className="font-mono text-[11px] font-normal text-slate-500">
                            ({plan.activeReferences.length} ảnh neo)
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            if (await copyToClipboardSafe(bundle.effectivePrompt)) {
                              markCopied(`audit-${frame.id}`);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] text-[11px] font-semibold text-slate-700 dark:text-slate-300"
                        >
                          {copiedId === `audit-${frame.id}` ? (
                            <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{copiedId === `audit-${frame.id}` ? 'Đã chép' : 'Chép Prompt'}</span>
                        </button>
                      </div>

                      <PromptQualityCardSection
                        slotKey={`audit-${slotKey}`}
                        report={bundle.report}
                        currentPrompt={bundle.effectivePrompt}
                        originalPromptBeforeFix={bundle.fixMeta?.originalPrompt || null}
                        changesSummaryVi={bundle.fixMeta?.changesSummaryVi || []}
                        scoreBeforeFix={bundle.fixMeta?.scoreBefore ?? null}
                        onAutoFix={() => handleAutoFixFrame(frame)}
                        onUndoFix={() => handleUndoFixFrame(frame)}
                        onManualEditPrompt={(nextVal) => handleManualEditFramePrompt(frame, nextVal)}
                        defaultOpen
                      />

                      <pre className="whitespace-pre-wrap font-mono text-[11px] text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded-md p-2.5 max-h-[220px] overflow-y-auto">
                        {bundle.effectivePrompt}
                      </pre>
                    </div>
                    <div className="lg:col-span-4 space-y-1.5">
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                        Trường chữ TV đã tách bỏ ({allExcluded.length})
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
            characters={storyboardCharacterPool}
            characterSheetUrls={charSheetUrls}
            characterPortraitUrls={charPortraitUrls}
            onClose={() => setCompareFrameId(null)}
          />
        );
      })()}

      {/* External AI Render Prompt Pack Modal (3 Modes: Google Flow & Whisk / Multi-Platform / Midjourney & Video AI) */}
      {showExternalPackModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Gói Prompt chuẩn Google Flow & Đa nền tảng"
          data-testid="cleanframe-external-pack-modal"
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
          onClick={() => setShowExternalPackModal(false)}
        >
          <div
            className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl max-w-5xl w-full max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-[#2A3240] flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Xuất bộ Prompt đồng nhất cho Google Flow &amp; Công cụ AI bên ngoài
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-[#8B98AB] mt-0.5">
                  {effectiveExternalPack.hasMotionPrompts
                    ? 'Đóng gói 4 phần chuẩn sản xuất: (1) Nhân vật CD+CT · (2) Bối cảnh Trống (Empty Plates) · (3) Khóa Phong cách & Tông màu · (4) Khung hình kèm công thức đính kèm Ingredient & Motion Prompt (6b).'
                    : 'Đóng gói 4 phần chuẩn sản xuất ảnh (Bước 6a): (1) Nhân vật CD+CT · (2) Bối cảnh Trống (Empty Plates) · (3) Khóa Phong cách & Tông màu · (4) Prompt Keyframe từng khung hình kèm công thức đính kèm Ingredient.'}
                </p>
              </div>
              <button
                type="button"
                data-testid="close-external-pack-modal"
                onClick={() => setShowExternalPackModal(false)}
                aria-label="Đóng gói Prompt AI ngoài"
                className="shrink-0 p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-[#252E3D] hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 py-2.5 bg-slate-50 dark:bg-[#1C222D] border-b border-slate-200 dark:border-[#2A3240] space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  role="tablist"
                  aria-label="Chọn định dạng AI đích"
                  className="inline-flex flex-wrap rounded-lg bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] p-0.5 gap-0.5"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={externalExportMode === 'muse_ai'}
                    data-testid="export-mode-muse_ai"
                    onClick={() => {
                      setExternalExportMode('muse_ai');
                      setExternalPromptFormat('standard');
                      setMotionAudioMode('silent_render');
                    }}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors ${
                      externalExportMode === 'muse_ai'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                    }`}
                  >
                    Muse AI (Image + Video)
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={externalExportMode === 'google_flow'}
                    data-testid="export-mode-google_flow"
                    onClick={() => {
                      setExternalExportMode('google_flow');
                      setExternalPromptFormat('standard');
                    }}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors ${
                      externalExportMode === 'google_flow'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                    }`}
                  >
                    Google Flow &amp; Whisk
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={externalExportMode === 'standard'}
                    data-testid="export-mode-standard"
                    onClick={() => {
                      setExternalExportMode('standard');
                      setExternalPromptFormat('standard');
                    }}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors ${
                      externalExportMode === 'standard'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                    }`}
                  >
                    Đa nền tảng (Gemini / GPT / Flux)
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={externalExportMode === 'midjourney_video'}
                    data-testid="export-mode-midjourney_video"
                    onClick={() => {
                      setExternalExportMode('midjourney_video');
                      setExternalPromptFormat('midjourney');
                    }}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors ${
                      externalExportMode === 'midjourney_video'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                    }`}
                  >
                    Midjourney &amp; Video AI (Kling / Runway)
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <span
                    data-testid="external-pack-token-estimate"
                    title="Ước lượng dung lượng gói xuất (≈ số ký tự / 4)"
                    className="px-2 py-1 rounded-md border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] font-mono text-[11px] font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap"
                  >
                    ~{effectiveExternalPack.estimatedTokens.toLocaleString()} tokens
                  </span>

                  {effectiveExternalPack.hasMotionPrompts && (
                    <>
                      <button
                        type="button"
                        data-testid="external-pack-download-srt-btn"
                        disabled={subtitlesSrtResult.cueCount === 0}
                        title={
                          subtitlesSrtResult.cueCount > 0
                            ? `Tải file phụ đề .srt chuẩn CapCut (${subtitlesSrtResult.cueCount} câu thoại)`
                            : 'Chưa có câu thoại nào để xuất .srt'
                        }
                        onClick={handleDownloadSubtitlesSrt}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] disabled:opacity-45 disabled:cursor-not-allowed text-slate-800 dark:text-slate-200 text-xs font-semibold whitespace-nowrap shrink-0"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>Tải .srt</span>
                      </button>

                      <button
                        type="button"
                        data-testid="external-pack-copy-cut-sheet-btn"
                        onClick={async () => {
                          if (await copyToClipboardSafe(cinematicCutSheet.formattedText)) {
                            markCopied('modal-cut-sheet');
                          }
                        }}
                        title="Sao chép Phiếu cắt dựng điện ảnh CapCut (Cut-on-Action · J/L-Cut · SFX)"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-500/45 bg-amber-50/80 dark:bg-amber-500/15 hover:bg-amber-100 dark:hover:bg-amber-500/25 text-amber-900 dark:text-amber-200 text-xs font-semibold whitespace-nowrap shrink-0"
                      >
                        {copiedId === 'modal-cut-sheet' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Scissors className="w-3.5 h-3.5" />
                        )}
                        <span>{copiedId === 'modal-cut-sheet' ? 'Đã chép!' : 'Phiếu dựng'}</span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    data-testid="external-pack-download-txt-btn"
                    onClick={handleDownloadExternalPack}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] text-slate-800 dark:text-slate-200 text-xs font-semibold whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Tải .txt</span>
                  </button>

                  <button
                    type="button"
                    data-testid="external-pack-copy-all-btn"
                    onClick={async () => {
                      if (await copyToClipboardSafe(effectiveExternalPack.fullText)) {
                        markCopied('modal-all');
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                  >
                    {copiedId === 'modal-all' ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {copiedId === 'modal-all'
                        ? 'Đã chép trọn bộ!'
                        : `Chép toàn bộ (${effectiveExternalPack.characters.length} NV · ${effectiveExternalPack.locations.length} BC · ${effectiveExternalPack.shots.length} cảnh)`}
                    </span>
                  </button>
                </div>
              </div>

              {externalExportMode === 'muse_ai' && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80 dark:border-[#2A3240]">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      Chế độ xuất Muse AI:
                    </span>
                    <div
                      role="group"
                      aria-label="Chọn chế độ xuất Muse AI"
                      className="inline-flex flex-wrap items-center rounded-lg border border-emerald-200 dark:border-emerald-500/40 bg-white dark:bg-[#161B22] p-0.5 gap-0.5"
                    >
                      <button
                        type="button"
                        aria-pressed={museExportMode === 'agent_workflow'}
                        data-testid="muse-export-mode-agent_workflow"
                        onClick={() => setMuseExportMode('agent_workflow')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors ${
                          museExportMode === 'agent_workflow'
                            ? 'bg-emerald-600 text-white'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                        }`}
                      >
                        Agent Workflow (Dán 1 cục)
                      </button>
                      <button
                        type="button"
                        aria-pressed={museExportMode === 'single_shot'}
                        data-testid="muse-export-mode-single_shot"
                        onClick={() => setMuseExportMode('single_shot')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors ${
                          museExportMode === 'single_shot'
                            ? 'bg-emerald-600 text-white'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                        }`}
                      >
                        Thủ công từng cảnh (Đầy đủ)
                      </button>
                    </div>

                    <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      <span>Giọng vùng miền:</span>
                      <select
                        data-testid="muse-voice-accent-select"
                        aria-label="Chọn giọng vùng miền Muse AI"
                        value={museVoiceAccent}
                        onChange={(e) => setMuseVoiceAccent(e.target.value as MuseVoiceAccent)}
                        className="px-2 py-1 rounded-md border border-emerald-200 dark:border-emerald-500/40 bg-white dark:bg-[#161B22] text-[11px] font-semibold text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                      >
                        <option value="auto">Tự động</option>
                        <option value="northern">Giọng Bắc</option>
                        <option value="southern">Giọng Nam</option>
                        <option value="central">Giọng Trung</option>
                      </select>
                    </label>

                    {museExportMode === 'agent_workflow' && (
                      <label
                        title={
                          hasVideo6bForPhase5
                            ? 'Bật để gắn UNIVERSAL MUSE AI WORKFLOW v2.2 (PHASE 5) và nhúng PHẦN 5 hậu kỳ cuối gói'
                            : 'Cần dữ liệu Bước 6b để nhúng Phần 5 hậu kỳ'
                        }
                        className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] font-semibold transition-colors ${
                          !hasVideo6bForPhase5
                            ? 'border-slate-200 dark:border-[#2A3240] bg-slate-100/80 dark:bg-[#1E2430] text-slate-400 dark:text-slate-500 cursor-not-allowed'
                            : museIncludePhase5
                              ? 'border-emerald-300 dark:border-emerald-500/50 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 cursor-pointer'
                              : 'border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] text-slate-700 dark:text-slate-300 cursor-pointer'
                        }`}
                      >
                        <input
                          type="checkbox"
                          data-testid="muse-include-phase5-toggle"
                          aria-label="Tự dựng Phase 5"
                          disabled={!hasVideo6bForPhase5}
                          checked={hasVideo6bForPhase5 && museIncludePhase5}
                          onChange={(e) => setMuseIncludePhase5(e.target.checked)}
                          className="w-3.5 h-3.5 accent-emerald-600 rounded disabled:cursor-not-allowed"
                        />
                        <span>Tự dựng Phase 5</span>
                      </label>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-[#8B98AB]">
                    {museExportMode === 'agent_workflow'
                      ? effectiveExternalPack.part5PostProductionSpec
                        ? 'Gắn sẵn UNIVERSAL MUSE AI WORKFLOW v2.2 (PHASE 1 -> PHASE 5) + rút gọn INHERITED LOCKS + nhúng PHẦN 5 hậu kỳ tự động'
                        : 'Gắn sẵn UNIVERSAL MUSE AI WORKFLOW v2.1 (PHASE 1 -> PHASE 4) + rút gọn mỗi cảnh sang dòng INHERITED LOCKS (tiết kiệm ~55% token)'
                      : 'Giữ nguyên đầy đủ CHARACTERS IN FRAME, LOCKED ENVIRONMENT & VISUAL STYLE trên từng cảnh để dán lẻ'}
                  </span>
                </div>
              )}

              {effectiveExternalPack.hasMotionPrompts && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80 dark:border-[#2A3240]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      Chế độ Âm thanh &amp; Thoại (Bước 6b):
                    </span>
                    <div
                      role="group"
                      aria-label="Chế độ âm thanh & Lip-Sync xuất Video"
                      className="inline-flex flex-wrap items-center rounded-lg border border-violet-200 dark:border-violet-500/40 bg-white dark:bg-[#161B22] p-0.5 gap-0.5"
                    >
                      <button
                        type="button"
                        aria-pressed={motionAudioMode === 'silent_render'}
                        data-testid="modal-audio-mode-silent_render"
                        onClick={() => setMotionAudioMode('silent_render')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors ${
                          motionAudioMode === 'silent_render'
                            ? 'bg-emerald-600 text-white'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                        }`}
                      >
                        Silent Render (Tách voice ngoài)
                      </button>
                      <button
                        type="button"
                        aria-pressed={motionAudioMode === 'veo3_native_lipsync'}
                        data-testid="modal-audio-mode-veo3_native_lipsync"
                        onClick={() => setMotionAudioMode('veo3_native_lipsync')}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors ${
                          motionAudioMode === 'veo3_native_lipsync'
                            ? 'bg-violet-600 text-white'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                        }`}
                      >
                        <Mic className="w-3 h-3" />
                        <span>Native Audio (Nói trực tiếp)</span>
                      </button>
                      <button
                        type="button"
                        aria-pressed={motionAudioMode === 'external_dubbing'}
                        data-testid="modal-audio-mode-external_dubbing"
                        onClick={() => setMotionAudioMode('external_dubbing')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors ${
                          motionAudioMode === 'external_dubbing'
                            ? 'bg-violet-600 text-white'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#252E3D]'
                        }`}
                      >
                        External Lip-Sync
                      </button>
                    </div>
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-[#8B98AB]">
                    {motionAudioMode === 'silent_render'
                      ? 'Mặc định cho Muse AI: chỉ giữ âm thanh phòng nhẹ, khép miệng/phản ứng tự nhiên để ghép voice vùng miền ngoài (tránh nhảy giọng & thở lặp)'
                      : motionAudioMode === 'veo3_native_lipsync'
                        ? 'Nhúng 1 người nói duy nhất + khóa giọng vùng miền & miệng người nghe'
                        : 'Tách riêng Phiếu Thoại (TTS / Kling Lip Sync) + mở rõ khung miệng'}
                  </span>
                </div>
              )}
            </div>

            <div className="p-4 overflow-y-auto space-y-5">
              {/* Stale 6b / Pre-Export 6a<->6b Validation Banner */}
              {(effectiveStaleVideoWarningVi ||
                synced.videoStatus.mismatchWarningVi ||
                (effectiveExternalPack.hasMotionPrompts &&
                  !effectiveExternalPack.alignmentValidation.isAligned)) && (
                <div
                  data-testid="external-pack-alignment-warning"
                  className="rounded-lg border border-amber-300 dark:border-amber-500/45 bg-amber-50/90 dark:bg-amber-500/10 px-3 py-2.5 text-[11px] text-amber-900 dark:text-amber-200 space-y-1"
                >
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    <span>Cảnh báo đối soát 6a ↔ 6b trước khi xuất</span>
                  </div>
                  {effectiveStaleVideoWarningVi && <p>• {effectiveStaleVideoWarningVi}</p>}
                  {synced.videoStatus.mismatchWarningVi && (
                    <p>• {synced.videoStatus.mismatchWarningVi}</p>
                  )}
                  {effectiveExternalPack.alignmentValidation.issues.map((iss, i) => (
                    <p key={`align-iss-${iss.shotCode}-${i}`}>• {iss.messageVi}</p>
                  ))}
                </div>
              )}

              {/* Non-blocking Muse AI Sanitization & GATE 4 Accent/Dialect Notes */}
              {effectiveExternalPack.museSanitizationNotesVi &&
                effectiveExternalPack.museSanitizationNotesVi.length > 0 && (
                  <div
                    data-testid="muse-sanitization-notes-banner"
                    className="rounded-lg border border-amber-200 dark:border-amber-500/40 bg-amber-50/70 dark:bg-amber-500/10 px-3 py-2.5 text-[11px] text-amber-900 dark:text-amber-200 space-y-1"
                  >
                    <div className="font-bold flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                        <span>Lưu ý chuẩn hóa &amp; kiểm tra giọng tại GATE 4 ({effectiveExternalPack.museSanitizationNotesVi.length})</span>
                      </span>
                      <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-200">
                        Lệnh sửa nhanh: SỬA [ID]: lock regional accent &amp; voice timbre
                      </span>
                    </div>
                    {effectiveExternalPack.museSanitizationNotesVi.map((note, idx) => (
                      <p key={`muse-note-${idx}`}>• {note}</p>
                    ))}
                  </div>
                )}

              {/* Workflow Hint Banner for selected mode */}
              <div className="rounded-lg border border-blue-200 dark:border-blue-500/35 bg-blue-50/70 dark:bg-blue-500/10 px-3 py-2 text-[11px] text-blue-900 dark:text-blue-200 flex items-start gap-2">
                <Sparkles className="w-3.5 h-3.5 shrink-0 mt-0.5 text-blue-600 dark:text-blue-400" />
                <span>
                  {externalExportMode === 'muse_ai'
                    ? museExportMode === 'agent_workflow'
                      ? effectiveExternalPack.part5PostProductionSpec
                        ? 'Quy trình Muse AI Agent Workflow v2.2 (Dán 1 cục · Gồm Hậu kỳ): Bấm "Chép toàn bộ" hoặc "Tải .txt" rồi dán 1 lần duy nhất vào Muse AI. Gói đã gắn sẵn UNIVERSAL MUSE AI WORKFLOW v2.2 (PHASE 1 → PHASE 5) và nhúng PHẦN 5 hậu kỳ cuối INPUT DATA; bạn chỉ cần nhắn DUYỆT / TIẾP / SỬA [ID] / SỬA FINAL: [fix].'
                        : 'Quy trình Muse AI Agent Workflow v2.1 (Dán 1 cục): Bấm "Chép toàn bộ" hoặc "Tải .txt" rồi dán 1 lần duy nhất vào Muse AI. Gói đã gắn sẵn UNIVERSAL MUSE AI WORKFLOW v2.1 ở đầu, tự chạy theo từng Gate (PHASE 1 → PHASE 4) và bạn chỉ cần nhắn DUYỆT / TIẾP / SỬA [ID].'
                      : effectiveExternalPack.hasMotionPrompts
                        ? 'Quy trình Muse AI (Thủ công từng cảnh): (1) Render Phần 1 (Nhân vật nền studio trung tính) & Phần 2 (Bối cảnh trống) → (2) Ở Phần 4 nạp đúng ảnh theo dòng Reference Mapping (Ref 1, Ref 2, Ref 3...) không có cờ Midjourney → (3) Dùng Motion Prompt gọn ở chế độ Silent Render để tránh nhảy giọng, rồi ghép voice vùng miền ở Phonic/CapCut.'
                        : 'Quy trình Muse AI (Bước 6a · Thủ công từng cảnh): Render Phần 1 (Nhân vật nền studio trung tính) & Phần 2 (Bối cảnh trống) → nạp đúng ảnh theo dòng Reference Mapping (Ref 1, Ref 2...) ở Phần 4. Cảnh cận mặt/cận tay tự động rút gọn bối cảnh thành ánh sáng & bokeh để không loãng trọng số.'
                    : externalExportMode === 'google_flow'
                      ? effectiveExternalPack.hasMotionPrompts
                        ? 'Quy trình Google Flow & Whisk: Tạo trước ảnh Nhân vật (Phần 1) + Ảnh Bối cảnh Trống (Phần 2) + Ảnh Neo Phong cách (Phần 3) làm Ingredients → sang Phần 4 đính kèm đúng các Ingredient theo công thức từng cảnh rồi dán Keyframe & Motion Prompt.'
                        : 'Quy trình Google Flow & Whisk (Bước 6a Tạo ảnh): Tạo trước ảnh Nhân vật (Phần 1) + Ảnh Bối cảnh Trống (Phần 2) + Ảnh Neo Phong cách (Phần 3) làm Ingredients → sang Phần 4 đính kèm đúng các Ingredient rồi dán Keyframe Prompt. (Chưa chạy Bước 6b Video nên chưa sinh Motion Prompt.)'
                      : externalExportMode === 'midjourney_video'
                        ? effectiveExternalPack.hasMotionPrompts
                          ? 'Quy trình Midjourney & Video AI: Render nhân vật & style anchor trước để lấy URL cho --cref / --sref → dán Keyframe Prompt vào Midjourney → nạp ảnh vừa tạo vào Kling / Runway / Veo cùng Motion Prompt tách riêng.'
                          : 'Quy trình Midjourney (Bước 6a Tạo ảnh): Render nhân vật & style anchor trước để lấy URL cho --cref / --sref → dán Keyframe Prompt vào Midjourney để tạo ảnh đồng nhất. (Motion Prompt cho Kling / Runway sẽ tự xuất hiện sau khi chạy Bước 6b Video.)'
                        : 'Quy trình Đa nền tảng (Gemini Web / ChatGPT / Flux / ImageFX): Mỗi prompt cảnh đã tự nhúng trọn vẹn ngoại hình nhân vật, trang phục, bối cảnh khóa và phong cách toàn tập để dán trực tiếp không cần cài đặt thêm.'}
                </span>
              </div>

              {externalExportMode === 'muse_ai' &&
                museExportMode === 'agent_workflow' &&
                (() => {
                  const hasPhase5Header = Boolean(effectiveExternalPack.part5PostProductionSpec);
                  const activeMuseWorkflowHeader = getMuseWorkflowTemplate({
                    includePhase5: hasPhase5Header
                  });
                  return (
                    <div
                      data-testid="muse-agent-workflow-header-preview"
                      className="rounded-lg border border-emerald-200 dark:border-emerald-500/35 bg-emerald-50/50 dark:bg-emerald-500/10 p-3 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h5 className="text-xs font-bold uppercase tracking-wider text-emerald-900 dark:text-emerald-200">
                          {hasPhase5Header
                            ? 'Header · UNIVERSAL MUSE AI WORKFLOW v2.2 (PHASE 1 → PHASE 5 · Tự động gắn ở đầu gói dán 1 cục)'
                            : 'Header · UNIVERSAL MUSE AI WORKFLOW v2.1 (PHASE 1 → PHASE 4 · Tự động gắn ở đầu gói dán 1 cục)'}
                        </h5>
                        <button
                          type="button"
                          data-testid="copy-muse-workflow-header"
                          onClick={async () => {
                            if (await copyToClipboardSafe(activeMuseWorkflowHeader)) {
                              markCopied('muse-workflow-header');
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-300 dark:border-emerald-500/45 bg-white dark:bg-[#161B22] hover:bg-emerald-50 dark:hover:bg-emerald-500/20 text-[11px] font-semibold text-emerald-800 dark:text-emerald-200"
                        >
                          {copiedId === 'muse-workflow-header' ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>
                            {copiedId === 'muse-workflow-header' ? 'Đã chép Header' : 'Chép Header'}
                          </span>
                        </button>
                      </div>
                      <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-slate-700 dark:text-slate-300 bg-white/90 dark:bg-[#161B22] border border-emerald-200/80 dark:border-emerald-500/30 rounded p-2.5 max-h-40 overflow-y-auto select-all">
                        {activeMuseWorkflowHeader}
                      </pre>
                    </div>
                  );
                })()}

              {/* PART 1: Characters — 2-Part Split (CD + CT) */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h5 className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                    Phần 1 · Bộ Ảnh Chuẩn Nhân vật — Ingredients CD &amp; CT ({effectiveExternalPack.characters.length})
                  </h5>
                  {effectiveExternalPack.characters.length > 0 && (
                    <button
                      type="button"
                      data-testid="copy-pack-part-1"
                      onClick={async () => {
                        if (await copyToClipboardSafe(effectiveExternalPack.sectionTexts.part1Characters)) {
                          markCopied('part-1');
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] text-[11px] font-semibold text-slate-700 dark:text-slate-300"
                    >
                      {copiedId === 'part-1' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedId === 'part-1' ? 'Đã chép Phần 1' : 'Chép Phần 1'}</span>
                    </button>
                  )}
                </div>
                {effectiveExternalPack.characters.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-[#8B98AB]">
                    Chưa có nhân vật cố định trong tập này.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {effectiveExternalPack.characters.map((ch) => (
                      <div
                        key={`ext-char-${ch.id}`}
                        data-testid={`external-pack-char-${ch.code}`}
                        className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#1C222D]/70 p-3 space-y-2.5"
                      >
                        <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                          <span className="font-mono text-indigo-700 dark:text-indigo-300">
                            {ch.code}
                          </span>{' '}
                          · {ch.name}{' '}
                          <span className="font-normal text-slate-500 dark:text-[#8B98AB]">
                            ({ch.roleVi})
                          </span>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                          <div className="rounded-md border border-indigo-200/80 dark:border-indigo-500/30 bg-white dark:bg-[#161B22] p-2.5 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span className="text-[11px] font-bold text-indigo-800 dark:text-indigo-300">
                                1. Ảnh Chân dung (CD · 3 góc cận mặt)
                              </span>
                              <button
                                type="button"
                                data-testid={`external-pack-copy-char-portrait-${ch.code}`}
                                onClick={async () => {
                                  if (await copyToClipboardSafe(ch.portraitPromptEn)) {
                                    markCopied(`ext-char-portrait-${ch.code}`);
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-indigo-300 dark:border-indigo-500/45 bg-indigo-50/70 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 text-[10px] font-semibold text-indigo-900 dark:text-indigo-200"
                              >
                                {copiedId === `ext-char-portrait-${ch.code}` ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                                <span>
                                  {copiedId === `ext-char-portrait-${ch.code}` ? 'Đã chép' : 'Chép CD'}
                                </span>
                              </button>
                            </div>
                            <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-slate-700 dark:text-slate-300 bg-slate-50/80 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded p-2 select-all">
                              {ch.portraitPromptEn}
                            </pre>
                          </div>

                          <div className="rounded-md border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] p-2.5 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span className="text-[11px] font-bold text-slate-800 dark:text-slate-200">
                                2. Ảnh Toàn thân (CT · 3 góc cơ thể)
                              </span>
                              <button
                                type="button"
                                data-testid={`external-pack-copy-char-body-${ch.code}`}
                                onClick={async () => {
                                  if (await copyToClipboardSafe(ch.bodyPromptEn)) {
                                    markCopied(`ext-char-body-${ch.code}`);
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#1C222D] hover:bg-slate-100 dark:hover:bg-[#252E3D] text-[10px] font-semibold text-slate-800 dark:text-slate-200"
                              >
                                {copiedId === `ext-char-body-${ch.code}` ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                                <span>
                                  {copiedId === `ext-char-body-${ch.code}` ? 'Đã chép' : 'Chép CT'}
                                </span>
                              </button>
                            </div>
                            <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-slate-700 dark:text-slate-300 bg-slate-50/80 dark:bg-[#1C222D] border border-slate-200 dark:border-[#2A3240] rounded p-2 select-all">
                              {ch.bodyPromptEn}
                            </pre>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* PART 2: Empty Location Establishing Plates */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h5 className="text-xs font-bold uppercase tracking-wider text-teal-800 dark:text-teal-300">
                    Phần 2 · Ảnh Bối cảnh Trống — Empty Establishing Plates ({effectiveExternalPack.locations.length})
                  </h5>
                  {effectiveExternalPack.locations.length > 0 && (
                    <button
                      type="button"
                      data-testid="copy-pack-part-2"
                      onClick={async () => {
                        if (await copyToClipboardSafe(effectiveExternalPack.sectionTexts.part2Locations)) {
                          markCopied('part-2');
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-teal-300 dark:border-teal-500/45 bg-white dark:bg-[#161B22] hover:bg-teal-50 dark:hover:bg-teal-500/15 text-[11px] font-semibold text-teal-800 dark:text-teal-200"
                    >
                      {copiedId === 'part-2' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedId === 'part-2' ? 'Đã chép Phần 2' : 'Chép Phần 2'}</span>
                    </button>
                  )}
                </div>
                {effectiveExternalPack.locations.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-[#8B98AB]">
                    Chưa có bối cảnh nào. Mở &ldquo;Quản lý Bối cảnh &amp; Phong cách&rdquo; để khai báo LOC_01.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                    {effectiveExternalPack.locations.map((loc) => (
                      <div
                        key={`ext-loc-${loc.code}`}
                        data-testid={`external-pack-loc-${loc.code}`}
                        className="rounded-lg border border-teal-200 dark:border-teal-500/35 bg-teal-50/40 dark:bg-teal-500/10 p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-xs font-bold text-teal-900 dark:text-teal-200">
                            <span className="font-mono">{loc.code}</span> · {loc.nameVi}
                          </div>
                          <button
                            type="button"
                            data-testid={`external-pack-copy-loc-${loc.code}`}
                            onClick={async () => {
                              if (await copyToClipboardSafe(loc.emptyPlatePromptEn)) {
                                markCopied(`ext-loc-${loc.code}`);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-teal-300 dark:border-teal-500/45 bg-white dark:bg-[#161B22] hover:bg-teal-50 dark:hover:bg-teal-500/15 text-[10px] font-semibold text-teal-800 dark:text-teal-200"
                          >
                            {copiedId === `ext-loc-${loc.code}` ? (
                              <Check className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>
                              {copiedId === `ext-loc-${loc.code}` ? 'Đã chép' : 'Chép Prompt Trống'}
                            </span>
                          </button>
                        </div>
                        <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-teal-200/80 dark:border-teal-500/30 rounded p-2 select-all">
                          {loc.emptyPlatePromptEn}
                        </pre>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* PART 3: Master Style & Color Lock */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h5 className="text-xs font-bold uppercase tracking-wider text-violet-800 dark:text-violet-300">
                    Phần 3 · Khóa Phong cách &amp; Tông màu toàn tập (Style Anchor)
                  </h5>
                  <button
                    type="button"
                    data-testid="copy-pack-part-3"
                    onClick={async () => {
                      if (await copyToClipboardSafe(effectiveExternalPack.sectionTexts.part3StyleLock)) {
                        markCopied('part-3');
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-violet-300 dark:border-violet-500/45 bg-white dark:bg-[#161B22] hover:bg-violet-50 dark:hover:bg-violet-500/15 text-[11px] font-semibold text-violet-800 dark:text-violet-200"
                  >
                    {copiedId === 'part-3' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedId === 'part-3' ? 'Đã chép Phần 3' : 'Chép Phần 3'}</span>
                  </button>
                </div>
                <div className="rounded-lg border border-violet-200 dark:border-violet-500/35 bg-violet-50/40 dark:bg-violet-500/10 p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-violet-900 dark:text-violet-200">
                      {effectiveExternalPack.styleLockSummary.enabled
                        ? `Đang bật: ${effectiveExternalPack.styleLockSummary.styleNameVi}`
                        : `Dùng Visual Style mặc định (${effectiveExternalPack.styleLockSummary.styleNameVi})`}
                    </span>
                    <button
                      type="button"
                      data-testid="external-pack-copy-style-anchor"
                      onClick={async () => {
                        const stylePrompt =
                          effectiveExternalPack.styleLockSummary.styleAnchorPromptEn ||
                          effectiveExternalPack.sectionTexts.part3StyleLock;
                        if (await copyToClipboardSafe(stylePrompt)) {
                          markCopied('ext-style-anchor');
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-violet-300 dark:border-violet-500/45 bg-white dark:bg-[#161B22] hover:bg-violet-50 dark:hover:bg-violet-500/15 text-[10px] font-semibold text-violet-800 dark:text-violet-200"
                    >
                      {copiedId === 'ext-style-anchor' ? (
                        <Check className="w-3 h-3 text-emerald-600" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>
                        {copiedId === 'ext-style-anchor' ? 'Đã chép' : 'Chép Prompt Style Anchor'}
                      </span>
                    </button>
                  </div>
                  <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-violet-200/80 dark:border-violet-500/30 rounded p-2 select-all">
                    {effectiveExternalPack.styleLockSummary.styleAnchorPromptEn ||
                      effectiveExternalPack.styleLockSummary.styleLockBlockEn ||
                      effectiveExternalPack.sectionTexts.part3StyleLock}
                  </pre>
                </div>
              </div>

              {/* PART 4: Per-Shot Prompts + Google Flow Ingredient Recipe + Motion Prompt */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h5 className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                    {effectiveExternalPack.hasMotionPrompts
                      ? `Phần 4 · Prompt từng khung hình & Chuyển động (${effectiveExternalPack.shots.length})`
                      : `Phần 4 · Prompt tạo ảnh từng khung hình (${effectiveExternalPack.shots.length})`}
                  </h5>
                  <button
                    type="button"
                    data-testid="copy-pack-part-4"
                    onClick={async () => {
                      if (await copyToClipboardSafe(effectiveExternalPack.sectionTexts.part4Shots)) {
                        markCopied('part-4');
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] text-[11px] font-semibold text-slate-700 dark:text-slate-300"
                  >
                    {copiedId === 'part-4' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedId === 'part-4' ? 'Đã chép Phần 4' : 'Chép Phần 4'}</span>
                  </button>
                </div>

                <div className="space-y-2.5">
                  {effectiveExternalPack.shots.map((shot, idx) => (
                    <div
                      key={`ext-shot-${shot.frameId}`}
                      data-testid={`external-pack-shot-${shot.shotCode}`}
                      className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-50/70 dark:bg-[#1C222D]/70 p-3 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-slate-100">
                          <span>
                            {idx + 1}. {shot.label}
                          </span>
                          <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-[#2A3240] text-slate-700 dark:text-slate-300">
                            {effectiveExternalPack.aspectRatio}
                          </span>
                          {shot.matchedCharacterCodes.map((code) => (
                            <span
                              key={`${shot.frameId}-${code}`}
                              className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/20 text-indigo-800 dark:text-indigo-200"
                            >
                              {code}
                            </span>
                          ))}
                          {shot.matchedLocation && (
                            <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded bg-teal-50 dark:bg-teal-500/20 text-teal-800 dark:text-teal-200">
                              {shot.matchedLocation.id}
                            </span>
                          )}
                          {motionAudioMode === 'veo3_native_lipsync' &&
                            shot.speechSpec?.speechMode === 'on_camera_lipsync' && (
                              <span
                                data-testid={`external-pack-shot-accent-${shot.shotCode}`}
                                className={`font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                  shot.effectiveVoiceAccentEn
                                    ? 'bg-violet-50 dark:bg-violet-500/20 text-violet-800 dark:text-violet-200'
                                    : 'bg-amber-50 dark:bg-amber-500/20 text-amber-800 dark:text-amber-200'
                                }`}
                              >
                                {shot.effectiveVoiceAccentEn
                                  ? `Giọng khóa: ${shot.effectiveVoiceAccentEn}`
                                  : 'Giọng khóa: Auto (chưa khóa vùng)'}
                              </span>
                            )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            data-testid={`external-pack-copy-shot-${shot.shotCode}`}
                            onClick={async () => {
                              if (await copyToClipboardSafe(shot.imagePromptEn)) {
                                markCopied(`ext-shot-${shot.frameId}`);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] text-[11px] font-semibold text-slate-800 dark:text-slate-200"
                          >
                            {copiedId === `ext-shot-${shot.frameId}` ? (
                              <Check className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>
                              {copiedId === `ext-shot-${shot.frameId}`
                                ? 'Đã chép'
                                : 'Chép Keyframe'}
                            </span>
                          </button>

                          {shot.motionPromptEn && (
                            <button
                              type="button"
                              data-testid={`external-pack-copy-motion-${shot.shotCode}`}
                              onClick={async () => {
                                if (await copyToClipboardSafe(shot.motionPromptEn)) {
                                  markCopied(`ext-motion-${shot.frameId}`);
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-violet-300 dark:border-violet-500/45 bg-violet-50/70 dark:bg-violet-500/15 hover:bg-violet-100 dark:hover:bg-violet-500/25 text-[11px] font-semibold text-violet-800 dark:text-violet-200"
                            >
                              {copiedId === `ext-motion-${shot.frameId}` ? (
                                <Check className="w-3 h-3 text-emerald-600" />
                              ) : (
                                <Film className="w-3 h-3" />
                              )}
                              <span>
                                {copiedId === `ext-motion-${shot.frameId}`
                                  ? 'Đã chép Motion'
                                  : 'Chép Motion'}
                              </span>
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Google Flow Ingredient Attachment Recipe */}
                      {externalExportMode === 'google_flow' && (
                        <div
                          data-testid={`flow-recipe-${shot.shotCode}`}
                          className="rounded-md border border-blue-200/80 dark:border-blue-500/35 bg-blue-50/60 dark:bg-blue-500/10 px-2.5 py-1.5 text-[11px] text-blue-900 dark:text-blue-200 space-y-1"
                        >
                          <div className="font-semibold">
                            Công thức đính kèm Google Flow ({shot.flowRecipe.ingredients.length} Ingredients):
                          </div>
                          <p className="leading-snug">{shot.flowRecipe.instructionVi}</p>
                        </div>
                      )}

                      <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-slate-700 dark:text-slate-300 bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-md p-2.5 select-all">
                        {shot.imagePromptEn}
                      </pre>

                      {shot.motionPromptEn && (
                        <div className="rounded-md border border-violet-200/80 dark:border-violet-500/35 bg-violet-50/40 dark:bg-violet-500/10 p-2.5 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-violet-800 dark:text-violet-300">
                              {motionAudioMode === 'veo3_native_lipsync'
                                ? 'Motion + Lip-Sync Prompt (Google Flow / Veo 3 Native Audio)'
                                : 'Motion Prompt — Lồng tiếng ngoài (Kling / Runway / Voiceover)'}
                            </div>
                            {shot.speechSpec && (
                              <span
                                className={`font-mono text-[10px] tabular-nums ${
                                  shot.speechSpec.pacing.status === 'overflow'
                                    ? 'text-rose-700 dark:text-rose-400 font-semibold'
                                    : shot.speechSpec.pacing.status === 'tight'
                                      ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                      : 'text-slate-600 dark:text-slate-400'
                                }`}
                              >
                                {shot.speechSpec.speechMode === 'on_camera_lipsync'
                                  ? `${shot.speechSpec.speakerCode || 'NV'} nói trực tiếp · ${shot.speechSpec.durationSec}s · ${shot.speechSpec.pacing.wordCount} từ (~${shot.speechSpec.pacing.estimatedSec}s)`
                                  : shot.speechSpec.speechMode === 'off_camera_voiceover'
                                    ? `Voiceover (khóa miệng nhân vật) · ${shot.speechSpec.durationSec}s`
                                    : `Im lặng · ${shot.speechSpec.durationSec}s`}
                              </span>
                            )}
                          </div>
                          <pre
                            data-testid={`external-pack-motion-text-${shot.shotCode}`}
                            className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-slate-700 dark:text-slate-300 select-all"
                          >
                            {shot.motionPromptEn}
                          </pre>

                          {motionAudioMode === 'external_dubbing' && shot.dialogueCue && (
                            <div
                              data-testid={`external-pack-dialogue-cue-${shot.shotCode}`}
                              className="pt-2 border-t border-violet-200/80 dark:border-violet-500/30 flex flex-wrap items-start justify-between gap-2"
                            >
                              <div className="space-y-0.5 min-w-0 flex-1">
                                <div className="text-[10px] font-semibold text-slate-700 dark:text-slate-300">
                                  Phiếu Thoại &amp; Lip-Sync (TTS / Kling Lip Sync / HeyGen) ·{' '}
                                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                                    {shot.dialogueCue.speakerLabelVi} · {shot.dialogueCue.durationSec}s ·{' '}
                                    {shot.dialogueCue.pacing.wordCount} từ (~{shot.dialogueCue.pacing.estimatedSec}s)
                                  </span>
                                </div>
                                <p className="text-xs text-slate-900 dark:text-slate-100 leading-snug">
                                  &ldquo;{shot.dialogueCue.spokenLineVi}&rdquo;
                                </p>
                              </div>
                              <button
                                type="button"
                                data-testid={`external-pack-copy-dialogue-${shot.shotCode}`}
                                onClick={async () => {
                                  if (await copyToClipboardSafe(shot.dialogueCue!.cueTextVi)) {
                                    markCopied(`ext-cue-${shot.frameId}`);
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-violet-300 dark:border-violet-500/45 bg-white dark:bg-[#161B22] hover:bg-violet-50 dark:hover:bg-violet-500/15 text-[10px] font-semibold text-violet-800 dark:text-violet-200 whitespace-nowrap shrink-0"
                              >
                                {copiedId === `ext-cue-${shot.frameId}` ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                                <span>
                                  {copiedId === `ext-cue-${shot.frameId}` ? 'Đã chép thoại' : 'Chép thoại'}
                                </span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* PART 5 (Collapsible): Post-Production Sheet (CapCut Cut-on-Action & SFX | Muse AI Part 5 Spec) */}
              {effectiveExternalPack.hasMotionPrompts && cinematicCutSheet.rows.length > 0 && (
                <div
                  data-testid="external-pack-cut-sheet-card"
                  className="rounded-lg border border-amber-200 dark:border-amber-500/35 bg-amber-50/50 dark:bg-amber-500/10 overflow-hidden"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                    <button
                      type="button"
                      data-testid="external-pack-cut-sheet-toggle"
                      aria-expanded={showCutSheetPreview}
                      onClick={() => setShowCutSheetPreview((prev) => !prev)}
                      className="inline-flex items-center gap-2 text-left text-xs font-bold uppercase tracking-wider text-amber-900 dark:text-amber-200 hover:underline"
                    >
                      <Scissors className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        Phiếu Cắt Dựng Điện Ảnh (CapCut Cut-on-Action &amp; SFX ·{' '}
                        {cinematicCutSheet.rows.length} clip · {cinematicCutSheet.totalDurationSec}s
                        {effectiveExternalPack.part5PostProductionSpec ? ' · + Phần 5 Muse AI' : ''})
                      </span>
                      {showCutSheetPreview ? (
                        <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                      )}
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="cut-sheet-card-copy-btn"
                        onClick={async () => {
                          const content =
                            activePostProdTab === 'muse_part5' &&
                            effectiveExternalPack.part5PostProductionSpec
                              ? effectiveExternalPack.part5PostProductionSpec
                              : cinematicCutSheet.formattedText;
                          if (await copyToClipboardSafe(content)) {
                            markCopied('cut-sheet-card');
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-amber-300 dark:border-amber-500/45 bg-white dark:bg-[#161B22] hover:bg-amber-50 dark:hover:bg-amber-500/20 text-[11px] font-semibold text-amber-900 dark:text-amber-200"
                      >
                        {copiedId === 'cut-sheet-card' ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>
                          {copiedId === 'cut-sheet-card'
                            ? 'Đã chép'
                            : activePostProdTab === 'muse_part5'
                              ? 'Chép Phần 5'
                              : 'Chép phiếu'}
                        </span>
                      </button>
                      <button
                        type="button"
                        data-testid="cut-sheet-card-download-btn"
                        onClick={handleDownloadCutSheetTxt}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-amber-300 dark:border-amber-500/45 bg-white dark:bg-[#161B22] hover:bg-amber-50 dark:hover:bg-amber-500/20 text-[11px] font-semibold text-amber-900 dark:text-amber-200"
                      >
                        <Download className="w-3 h-3" />
                        <span>Tải .txt</span>
                      </button>
                    </div>
                  </div>

                  {showCutSheetPreview && (
                    <div className="px-3 pb-3 pt-2 space-y-2 border-t border-amber-200/80 dark:border-amber-500/30 bg-white/80 dark:bg-[#161B22]/90">
                      {effectiveExternalPack.part5PostProductionSpec && (
                        <div
                          role="tablist"
                          aria-label="Chọn định dạng xem trước hậu kỳ"
                          className="inline-flex items-center rounded-lg border border-amber-200 dark:border-amber-500/35 bg-amber-50/70 dark:bg-[#0D1117] p-0.5 gap-0.5"
                        >
                          <button
                            type="button"
                            role="tab"
                            aria-selected={activePostProdTab === 'capcut'}
                            data-testid="post-prod-tab-capcut"
                            onClick={() => setPostProdPreviewTab('capcut')}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                              activePostProdTab === 'capcut'
                                ? 'bg-amber-600 text-white'
                                : 'text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-500/20'
                            }`}
                          >
                            Phiếu dựng CapCut
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={activePostProdTab === 'muse_part5'}
                            data-testid="post-prod-tab-muse-part5"
                            onClick={() => setPostProdPreviewTab('muse_part5')}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                              activePostProdTab === 'muse_part5'
                                ? 'bg-emerald-600 text-white'
                                : 'text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-500/20'
                            }`}
                          >
                            Phần 5 Muse AI
                          </button>
                        </div>
                      )}

                      {activePostProdTab === 'muse_part5' &&
                      effectiveExternalPack.part5PostProductionSpec ? (
                        <pre
                          data-testid="post-prod-muse-part5-preview"
                          className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed rounded-md border border-emerald-200/80 dark:border-emerald-500/30 bg-emerald-50/40 dark:bg-[#0D1117] text-slate-800 dark:text-slate-200 p-2.5 max-h-72 overflow-y-auto"
                        >
                          {effectiveExternalPack.part5PostProductionSpec}
                        </pre>
                      ) : (
                        <>
                          <div className="overflow-x-auto">
                            <table className="w-full text-left text-[11px] border-collapse">
                              <thead>
                                <tr className="border-b border-slate-200 dark:border-[#2A3240] text-slate-600 dark:text-slate-400">
                                  <th className="py-1.5 pr-2 font-semibold whitespace-nowrap">Cảnh</th>
                                  <th className="py-1.5 pr-2 font-semibold whitespace-nowrap">Mốc</th>
                                  <th className="py-1.5 pr-2 font-semibold whitespace-nowrap">Thoại / Người nói</th>
                                  <th className="py-1.5 font-semibold">Gợi ý cắt nối &amp; SFX</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 dark:divide-[#2A3240]/70">
                                {cinematicCutSheet.rows.map((row) => (
                                  <tr key={`cut-row-${row.shotCode}`} className="align-top">
                                    <td className="py-1.5 pr-2 font-mono font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                      {row.shotCode}
                                      <span className="ml-1 font-normal text-slate-500">
                                        ({row.durationSec}s)
                                      </span>
                                    </td>
                                    <td className="py-1.5 pr-2 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                      {row.startSec}s–{row.endSec}s
                                    </td>
                                    <td className="py-1.5 pr-2 text-slate-800 dark:text-slate-200">
                                      <div className="font-semibold">{row.speakerLabelVi}</div>
                                      {row.spokenLineVi && (
                                        <div className="text-slate-600 dark:text-slate-400 line-clamp-2">
                                          &ldquo;{row.spokenLineVi}&rdquo;
                                        </div>
                                      )}
                                    </td>
                                    <td className="py-1.5 text-slate-700 dark:text-slate-300">
                                      <div>{row.transitionToNextVi || 'Kết thúc tập — giữ nhịp lắng 0.5s trước khi fade out.'}</div>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                          <div className="rounded-md bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200/70 dark:border-amber-500/25 px-2.5 py-2 text-[11px] text-amber-950 dark:text-amber-100 space-y-1">
                            <div>
                              <span className="font-semibold">BGM &amp; Auto-Ducking:</span>{' '}
                              {cinematicCutSheet.bgmGuidanceVi}
                            </div>
                            <div>
                              <span className="font-semibold">Ghi chú ghép nối:</span>{' '}
                              {cinematicCutSheet.assemblyNotesVi}
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Quick Character Bible Drawer Modal */}
      {showBibleModal && onSaveCharacter && onDeleteCharacter && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Quản lý Thư viện Nhân vật của Kênh"
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
          onClick={() => {
            setShowBibleModal(false);
            setEditingBibleCharId(null);
          }}
        >
          <div
            className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl max-w-4xl w-full max-h-[88vh] overflow-y-auto p-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-end px-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShowBibleModal(false);
                  setEditingBibleCharId(null);
                }}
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
              initialEditCharacterId={editingBibleCharId}
              onConsumedInitialEdit={() => setEditingBibleCharId(null)}
              compact
            />
          </div>
        </div>
      )}

      {/* Quick Location Bible & Master Style Lock Drawer Modal */}
      {showLocationModal && onSaveLocation && onDeleteLocation && onSaveStyleLock && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Quản lý Thư viện Bối cảnh & Khóa Phong cách"
          data-testid="cleanframe-location-bible-modal"
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
          onClick={() => {
            setShowLocationModal(false);
            setEditingLocationId(null);
          }}
        >
          <div
            className="bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-xl max-w-4xl w-full max-h-[88vh] overflow-y-auto p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-200 dark:border-[#2A3240]">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Thư viện Bối cảnh khóa ảnh &amp; Khóa Phong cách toàn tập
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-[#8B98AB]">
                  Mọi chỉnh sửa tại đây sẽ tự động cập nhật ngay vào toàn bộ Prompt từng cảnh và bộ xuất Google Flow.
                </p>
              </div>
              <button
                type="button"
                data-testid="close-location-bible-modal"
                onClick={() => {
                  setShowLocationModal(false);
                  setEditingLocationId(null);
                }}
                aria-label="Đóng Thư viện Bối cảnh"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-[#252E3D] hover:text-slate-900 dark:hover:text-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ChannelLocationBiblePanel
              channelId={channel.id}
              ownerId={ownerId}
              locations={displayedLocations.filter((l) => !l.id.startsWith('virtual_loc_'))}
              onSaveLocation={onSaveLocation}
              onDeleteLocation={onDeleteLocation}
              styleLock={styleLock}
              onSaveStyleLock={onSaveStyleLock}
              channelContext={{
                name: channel.name,
                platform: channel.platformId,
                niche: channel.profile?.niche,
                contentGenre: channel.profile?.contentGenre,
                contentGenreNotes: channel.profile?.contentGenreNotes,
                tone: channel.profile?.tone
              }}
              visualStyleGuideFallback={visualStyleGuide}
              aspectRatio={effectiveAspectRatio}
              allowGeminiImageApi={allowGeminiImageApi}
              getAuthHeaders={getFirebaseAuthHeaders}
              initialEditLocationId={editingLocationId}
              onConsumedInitialEdit={() => setEditingLocationId(null)}
              onToast={(msg, type) =>
                onStatusBanner({
                  type: type || 'info',
                  text: msg
                })
              }
            />
          </div>
        </div>
      )}
    </section>
  );
};
