import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Film,
  FolderOpen,
  FolderSync,
  Image as ImageIcon,
  Layers,
  Loader2,
  Maximize2,
  Music,
  Play,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Type,
  Upload,
  Volume2,
  Wand2
} from 'lucide-react';
import {
  DEFAULT_PRODUCTION_MODE,
  MANUAL_TOOL_LINKS,
  PRODUCTION_MODES_CONFIG,
  ProductionModeId,
  SAFE_ZONES
} from '../config/productionModes.config';
import {
  AgentId,
  AgentOutput,
  CalendarItem,
  Channel,
  ChannelBudgetConfig,
  ChannelCharacter,
  ChannelLocation,
  ChannelStyleLock,
  DriveMediaAsset,
  ImageReferencePayload,
  PlatformProfile
} from '../types/domain';
import {
  MediaStudioSubTabId,
  ScenePromptPackItem,
  buildPreviewableImageVideoAssets,
  buildPromptPack,
  buildRenderedImageDownloadFileName,
  renderVietnameseCanvasComposition,
  resolveDownloadableCanvasAsset,
  resolveItemContentMediaKind,
  resolveLightboxNavigation,
  resolveMediaAdvancedPanelDefaultOpen,
  resolveMediaStudioSubTabVisibility
} from '../utils/contextBuilder';
import {
  SceneTimingSegment,
  buildAssemblyManifestJson,
  buildSrtFromSceneTimings,
  measureWavDurationFromBytes,
  resolveActiveTimelineSegment,
  resolveSceneMediaAssetForTimeline
} from '../utils/manifestAndSrtBuilder';
import {
  buildCleanFrameJsonFromChannelOutputs,
  evaluateVideoOutputStaleness,
  extractScriptDialogueLines,
  mapCleanFrameToChannelSlotKey,
  resolveLatestOrActiveAgentOutput,
  syncImageAndVideoStoryboards
} from '../utils/cleanFrameStoryboard';
import {
  resolveEffectiveClipSpeech,
  resolveScriptOnCameraSpeakerCodesForFrame
} from '../utils/sceneConsistencyEngine';
import {
  buildEffectiveCharacterPoolForStoryboard,
  buildExternalRenderPromptForFrame,
  buildFullExternalRenderPack,
  buildShotContinuityPlan,
  extractAutoSyncCharactersFromOutputs,
  findCrossSceneLocationAnchor,
  groupFramesBySceneWithAnchors,
  MAX_IMAGE_CONDITIONING_REFS,
  resolveEffectiveSceneBible
} from '../utils/characterContinuity';
import { auditImagePrompt } from '../utils/imagePromptQuality';
import {
  compressBlobToReferenceBase64,
  imageUrlOrDataUrlToCompressedBase64,
  loadCharacterSheetBlob
} from '../services/characterAssetStore';
import {
  GoogleSessionStatusSnapshot,
  buildDriveAssetHierarchyPreview,
  getGoogleSessionStatus,
  hasValidDriveToken,
  loadDriveFileAsBlobUrl,
  refreshGoogleDriveSession,
  requestGoogleDriveAccessToken,
  subscribeDriveConnectionState,
  subscribeGoogleSessionStatus
} from '../services/googleDriveService';
import {
  ChannelDriveSyncAuditReport,
  DriveAssetAuditRow,
  DriveDuplicateFolderGroup,
  auditChannelDriveSyncHealth,
  autoHealChannelDriveSync,
  buildChannelItemDriveSyncSummary,
  enqueueDriveMediaUpload,
  flushSingleDriveUpload,
  getItemMediaAssets,
  getItemPreviewUrlsMap,
  getLocalPreviewUrlForAsset,
  healSingleDriveAuditRow,
  hydrateItemMediaAssetsFromStorage,
  mergeAndTrashDuplicateDriveFolderGroup,
  mergeLoadedItemMediaAssets,
  reconcileChannelDriveAssets,
  removeItemMediaAsset,
  reportManualFileImportProgress,
  setExplicitPreviewUrlForAsset,
  subscribeItemMediaAssets,
  syncChannelItemAssetsToDrive,
  upsertItemMediaAsset
} from '../services/driveUploadQueue';
import { CleanFrameStudioPanel } from './CleanFrameStudioPanel';
import { DriveSyncAuditPanel } from './DriveSyncAuditPanel';
import { DriveUploadProgressBar } from './DriveUploadProgressBar';
import { MediaPreviewLightboxModal } from './MediaPreviewLightboxModal';
import { PhonicStudioPanel } from './PhonicStudioPanel';
import { VideoContinuityStudioSection } from './VideoContinuityStudioSection';
import { VideoEditorStudioSection } from './VideoEditorStudioSection';
import {
  buildStudioItemKey,
  loadChannelProductionPref,
  loadMediaWorkspaceState,
  MediaStudioAgentId,
  saveChannelProductionPref,
  saveMediaWorkspaceState
} from '../services/studioUiStateStore';
import {
  auth,
  fetchWithFirebaseAuth,
  loadChannelBudgetConfigDoc,
  loadOutputDriveMediaAssets,
  saveChannelBudgetConfigDoc
} from '../firebase';
import { readResponseJsonSafe } from '../utils/safeHttpJson';
import { computeItemScriptSyncStatus } from '../utils/pipelineConsistencyAuditor';
import { resolveMediaStudioSyncBannerState } from '../utils/agentSyncNoticeHelper';

export interface MediaStudioWorkspaceProps {
  uid: string;
  channel: Channel;
  item: CalendarItem;
  activeAgentId: 'image_gen' | 'video_gen' | 'video_edit' | 'post_publisher';
  activeOutput: AgentOutput | null;
  allItemOutputs: AgentOutput[];
  platformProfile?: PlatformProfile | null;
  channelCharacters?: ChannelCharacter[];
  onSaveCharacter?: (character: ChannelCharacter) => Promise<void>;
  onDeleteCharacter?: (characterId: string) => Promise<void>;
  channelLocations?: ChannelLocation[];
  onSaveLocation?: (location: ChannelLocation) => Promise<void>;
  onDeleteLocation?: (locationId: string) => Promise<void>;
  styleLock?: ChannelStyleLock | null;
  onSaveStyleLock?: (styleLock: ChannelStyleLock) => Promise<void>;
  onRequestResyncStep?: (stepId: AgentId, suggestedFixNoteVi: string) => void;
  /** True khi banner đồng bộ cấp bước ở Phase2Views đã hiển thị ngay phía trên để tránh chồng 2 banner */
  suppressStepSyncBanner?: boolean;
}

export const MediaStudioWorkspace: React.FC<MediaStudioWorkspaceProps> = ({
  uid,
  channel,
  item,
  activeAgentId,
  activeOutput,
  allItemOutputs,
  platformProfile,
  channelCharacters = [],
  onSaveCharacter,
  onDeleteCharacter,
  channelLocations = [],
  onSaveLocation,
  onDeleteLocation,
  styleLock = null,
  onSaveStyleLock,
  onRequestResyncStep,
  suppressStepSyncBanner = false
}) => {
  const currentWorkspaceItemKey = buildStudioItemKey(channel.id, item.id);
  const initialChannelProdPref = useMemo(
    () => loadChannelProductionPref(channel.id),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const initialWorkspaceUi = useMemo(
    () => loadMediaWorkspaceState({ channelId: channel.id, itemId: item.id }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [productionMode, setProductionMode] = useState<ProductionModeId>(
    initialChannelProdPref?.productionMode ?? DEFAULT_PRODUCTION_MODE
  );
  const [monthlyCapUsd, setMonthlyCapUsd] = useState<number>(
    initialChannelProdPref?.monthlyCapUsd ?? 15
  );
  const [spentThisMonthUsd, setSpentThisMonthUsd] = useState<number>(0);
  const [assets, setAssets] = useState<DriveMediaAsset[]>(() =>
    getItemMediaAssets(channel.id, item.id)
  );
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>(() =>
    getItemPreviewUrlsMap(channel.id, item.id)
  );
  const [driveConnected, setDriveConnected] = useState<boolean>(() => hasValidDriveToken());
  const [driveSessionStatus, setDriveSessionStatus] = useState<GoogleSessionStatusSnapshot>(() =>
    getGoogleSessionStatus()
  );
  const [isRefreshingDriveSession, setIsRefreshingDriveSession] = useState<boolean>(false);
  const [isSyncingAllToDrive, setIsSyncingAllToDrive] = useState<boolean>(false);
  const [isVerifyingDriveRemote, setIsVerifyingDriveRemote] = useState<boolean>(false);
  const [showItemAuditPanel, setShowItemAuditPanel] = useState<boolean>(false);
  const [itemAuditReport, setItemAuditReport] = useState<ChannelDriveSyncAuditReport | null>(null);
  const [isAuditingItemDrive, setIsAuditingItemDrive] = useState<boolean>(false);
  const [isAutoHealingItemDrive, setIsAutoHealingItemDrive] = useState<boolean>(false);
  const [healingItemAssetId, setHealingItemAssetId] = useState<string | null>(null);
  const [mergingItemFolderKey, setMergingItemFolderKey] = useState<string | null>(null);
  const [itemAuditFeedback, setItemAuditFeedback] = useState<{
    type: 'info' | 'success' | 'error';
    text: string;
  } | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    type: 'info' | 'success' | 'error';
    text: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [expandedPackPromptKeys, setExpandedPackPromptKeys] = useState<Record<string, boolean>>({});
  const [busySlotKey, setBusySlotKey] = useState<string | null>(null);
  const [lightboxAssetId, setLightboxAssetId] = useState<string | null>(null);
  const [isLoadingLightboxPreview, setIsLoadingLightboxPreview] = useState<boolean>(false);
  const [lightboxPreviewError, setLightboxPreviewError] = useState<string | null>(null);

  // Canvas Vietnamese Text Overlay & Fit Mode state
  const [selectedSlotKey, setSelectedSlotKey] = useState<string>(initialWorkspaceUi.selectedSlotKey);
  const [overlayTextBySlot, setOverlayTextBySlot] = useState<Record<string, string>>(
    initialWorkspaceUi.overlayTextBySlot
  );
  const [overlayTextVi, setOverlayTextVi] = useState<string>(
    initialWorkspaceUi.overlayTextBySlot[initialWorkspaceUi.selectedSlotKey] ?? ''
  );
  const [textPosition, setTextPosition] = useState<'top_safe' | 'center' | 'bottom_safe'>(
    initialWorkspaceUi.textPosition
  );
  const [fitMode, setFitMode] = useState<'blurred_pad' | 'center_crop'>(initialWorkspaceUi.fitMode);
  const [showSafeZoneGuide, setShowSafeZoneGuide] = useState<boolean>(
    initialWorkspaceUi.showSafeZoneGuide
  );
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Multi-Track Timeline Previewer state
  const [isPlayingTimeline, setIsPlayingTimeline] = useState<boolean>(false);
  const [timelineCursorSec, setTimelineCursorSec] = useState<number>(0);
  const [selectedTimelineScene, setSelectedTimelineScene] = useState<number | null>(
    initialWorkspaceUi.selectedTimelineScene
  );
  const [autoDuckingGain, setAutoDuckingGain] = useState<number>(
    initialWorkspaceUi.autoDuckingGain
  );
  const [hasHydratedAssets, setHasHydratedAssets] = useState<boolean>(false);
  const voiceAudioRef = useRef<HTMLAudioElement | null>(null);
  const musicAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeWorkspaceItemKeyRef = useRef<string>(currentWorkspaceItemKey);
  const prevSelectedSlotKeyRef = useRef<string>(initialWorkspaceUi.selectedSlotKey);
  const hasSavedTextPositionRef = useRef<boolean>(Boolean(initialWorkspaceUi.updatedAt));

  const imageOutput = useMemo(
    () =>
      resolveLatestOrActiveAgentOutput({
        allItemOutputs,
        agentId: 'image_gen',
        activeAgentId,
        activeOutput
      }),
    [allItemOutputs, activeAgentId, activeOutput]
  );

  const videoOutput = useMemo(
    () =>
      resolveLatestOrActiveAgentOutput({
        allItemOutputs,
        agentId: 'video_gen',
        activeAgentId,
        activeOutput
      }),
    [allItemOutputs, activeAgentId, activeOutput]
  );

  const videoEditOutput = useMemo(
    () =>
      resolveLatestOrActiveAgentOutput({
        allItemOutputs,
        agentId: 'video_edit',
        activeAgentId,
        activeOutput
      }),
    [allItemOutputs, activeAgentId, activeOutput]
  );

  const scriptOutput = useMemo(
    () =>
      resolveLatestOrActiveAgentOutput({
        allItemOutputs,
        agentId: 'script',
        activeAgentId,
        activeOutput
      }),
    [allItemOutputs, activeAgentId, activeOutput]
  );

  const imageOutputUpdatedAt = imageOutput?.createdAt || null;

  // Synchronously merge Channel Character Bible + Agent 6a (cast_sheet / notes) + Agent 4 (dialogue_lines)
  // so Prompt Pack 1-Click and 1-Click API render ALWAYS embed complete Character DNA immediately.
  const effectiveCharacters = useMemo(
    () =>
      extractAutoSyncCharactersFromOutputs({
        imageResult: (imageOutput?.result as unknown as Record<string, unknown>) || null,
        scriptResult: (scriptOutput?.result as unknown as Record<string, unknown>) || null,
        existingCharacters: channelCharacters,
        channelId: channel.id,
        ownerId: uid,
        imageOutputUpdatedAt
      }).mergedCharacters,
    [
      channel.id,
      channelCharacters,
      imageOutput?.result,
      imageOutputUpdatedAt,
      scriptOutput?.result,
      uid
    ]
  );

  const videoStaleness = useMemo(
    () =>
      evaluateVideoOutputStaleness({
        imageOutput,
        videoOutput,
        scriptOutput
      }),
    [imageOutput, scriptOutput, videoOutput]
  );

  // Chặn triệt để việc trộn kết quả Bước 6b cũ (từ kịch bản / 6a trước) vào Storyboard 6a mới
  const effectiveVideoOutput = videoStaleness.isStale ? null : videoOutput;

  const promptPack = useMemo(
    () =>
      buildPromptPack({
        imageGenResult: imageOutput?.result || null,
        videoGenResult: effectiveVideoOutput?.result || null,
        defaultAspectRatio: '9:16'
      }),
    [imageOutput, effectiveVideoOutput]
  );

  const mediaKind = useMemo(
    () =>
      resolveItemContentMediaKind({
        item,
        itemOutputs: allItemOutputs,
        platformProfile
      }),
    [item, allItemOutputs, platformProfile]
  );

  const allowVideoRender = mediaKind.needsVideoGen;

  const modeRules = PRODUCTION_MODES_CONFIG[productionMode] || PRODUCTION_MODES_CONFIG.manual_all;

  // Đồng bộ trạng thái kết nối Google Drive & thời hạn phiên khi khởi tạo / reload trang hoặc khi tab khác cập nhật
  useEffect(() => {
    setDriveConnected(hasValidDriveToken());
    setDriveSessionStatus(getGoogleSessionStatus());
    const unsubDrive = subscribeDriveConnectionState((connected) => {
      setDriveConnected(connected);
    });
    const unsubStatus = subscribeGoogleSessionStatus((status) => {
      setDriveSessionStatus(status);
      setDriveConnected(status.connected);
    });
    return () => {
      unsubDrive();
      unsubStatus();
    };
  }, []);

  // Đồng bộ thời gian thực danh sách tài sản (Ảnh, Âm thanh, Video), khôi phục từ IndexedDB/LocalStorage
  // và tự động đối soát với Google Drive (nếu đang kết nối) để phát hiện tệp/thư mục đã bị xóa trên Drive.
  useEffect(() => {
    const runItemReconcile = () => {
      if (!hasValidDriveToken()) return;
      if (getItemMediaAssets(channel.id, item.id).length === 0) return;
      void reconcileChannelDriveAssets({
        channelId: channel.id,
        itemId: item.id,
        contextHint: {
          channelName: channel.name,
          day: item.day,
          topic: item.topic,
          date: item.publishedAt || item.createdAt,
          contentStatus: item.status
        }
      }).then((res) => {
        if (res.deletedCount > 0 || (res.restoredCount && res.restoredCount > 0)) {
          setAssets(getItemMediaAssets(channel.id, item.id));
        }
        if (res.deletedCount > 0) {
          setStatusBanner({
            type: 'info',
            text: `Phát hiện ${res.deletedCount} tệp/thư mục đã bị xóa trên Google Drive. Trạng thái đã được cập nhật về Chờ đồng bộ — bấm "Đồng bộ Drive" để tạo lại thư mục và tải lên lại.`
          });
        } else if (res.restoredCount && res.restoredCount > 0) {
          setStatusBanner({
            type: 'success',
            text: `Đã nhận diện ${res.restoredCount} tệp đã có sẵn trên Google Drive và cập nhật trạng thái thành Đã đồng bộ.`
          });
        }
      });
    };

    let isCancelled = false;
    setHasHydratedAssets(false);
    const unsub = subscribeItemMediaAssets(
      channel.id,
      item.id,
      (sharedAssets, sharedPreviewUrls) => {
        setAssets(sharedAssets);
        setPreviewUrls(sharedPreviewUrls);
      }
    );
    void hydrateItemMediaAssetsFromStorage(channel.id, item.id)
      .then(() => {
        if (!isCancelled) {
          runItemReconcile();
        }
      })
      .finally(() => {
        if (!isCancelled) {
          setHasHydratedAssets(true);
        }
      });

    const handleWindowFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      runItemReconcile();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleWindowFocus);
      document.addEventListener('visibilitychange', handleWindowFocus);
    }

    return () => {
      isCancelled = true;
      unsub();
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleWindowFocus);
        document.removeEventListener('visibilitychange', handleWindowFocus);
      }
    };
  }, [channel.id, item.id]);

  const resolveAssetPreviewUrl = useCallback(
    (asset: DriveMediaAsset | null | undefined): string | null => {
      if (!asset) return null;
      return (
        previewUrls[asset.id] ||
        previewUrls[asset.slotKey] ||
        getLocalPreviewUrlForAsset(asset.id, {
          channelId: channel.id,
          itemId: item.id,
          slotKey: asset.slotKey
        }) ||
        null
      );
    },
    [previewUrls, channel.id, item.id]
  );

  const itemOutputIdsKey = useMemo(
    () =>
      allItemOutputs
        .filter(
          (o) =>
            o.agentId === 'image_gen' ||
            o.agentId === 'video_gen' ||
            o.agentId === 'video_edit' ||
            o.agentId === 'post_publisher'
        )
        .map((o) => `${o.id}:${o.version}`)
        .join('|'),
    [allItemOutputs]
  );

  // Load budgetConfig & existing assets across all outputs of this item
  useEffect(() => {
    let cancelled = false;
    async function loadInitial() {
      const isCloudUid = Boolean(uid && uid !== 'local' && auth.currentUser);
      if (isCloudUid) {
        try {
          const cfg = await loadChannelBudgetConfigDoc({ uid, channelId: channel.id });
          if (!cancelled && cfg) {
            if (cfg.productionMode && PRODUCTION_MODES_CONFIG[cfg.productionMode]) {
              setProductionMode(cfg.productionMode);
            }
            if (typeof cfg.monthlyBudgetCapUsd === 'number') {
              setMonthlyCapUsd(cfg.monthlyBudgetCapUsd);
            }
          }
        } catch {
          // ignore
        }

        const parsedItemOutIds = itemOutputIdsKey
          ? itemOutputIdsKey
              .split('|')
              .map((entry) => entry.split(':')[0])
              .filter(Boolean)
          : [];

        const outputIdsToLoad = Array.from(
          new Set(
            [
              activeOutput?.id,
              `local_image_gen_${item.id}`,
              `local_video_gen_${item.id}`,
              `local_video_edit_${item.id}`,
              `local_post_publisher_${item.id}`,
              ...parsedItemOutIds
            ].filter(Boolean) as string[]
          )
        );

        if (outputIdsToLoad.length > 0) {
          try {
            const loadedArrays = await Promise.all(
              outputIdsToLoad.map((outId) =>
                loadOutputDriveMediaAssets({
                  uid,
                  channelId: channel.id,
                  outputId: outId
                }).catch(() => [] as DriveMediaAsset[])
              )
            );
            const allLoaded = loadedArrays.flat();
            if (!cancelled && allLoaded.length > 0) {
              mergeLoadedItemMediaAssets(channel.id, item.id, allLoaded);
              if (hasValidDriveToken()) {
                void reconcileChannelDriveAssets({
                  channelId: channel.id,
                  itemId: item.id,
                  contextHint: {
                    channelName: channel.name,
                    day: item.day,
                    topic: item.topic,
                    date: item.publishedAt || item.createdAt,
                    contentStatus: item.status
                  }
                }).then(() => {
                  if (!cancelled) {
                    setAssets(getItemMediaAssets(channel.id, item.id));
                  }
                });
              }
            }
          } catch {
            // ignore
          }
        }
      }
    }
    void loadInitial();
    return () => {
      cancelled = true;
    };
  }, [uid, channel.id, item.id, activeOutput?.id, itemOutputIdsKey]);

  // Chỉ tải trạng thái ngân sách Media theo kênh khi đổi kênh (không gọi lặp lại mỗi khi đổi ngày/item trong cùng kênh)
  useEffect(() => {
    let cancelled = false;
    const isCloudUid = Boolean(uid && uid !== 'local' && auth.currentUser);
    async function loadChannelBudgetFromServer() {
      try {
        const res = await fetchWithFirebaseAuth(
          `/api/media/budget/${encodeURIComponent(channel.id)}`
        );
        if (res.ok) {
          const parsed = await readResponseJsonSafe<{
            config?: ChannelBudgetConfig;
            channelLedger?: { spentUsd?: number };
          }>(res, 'Ngân sách Media');
          if (parsed.ok) {
            const data = parsed.data;
            const localPref = loadChannelProductionPref(channel.id);
            if (!cancelled && data.config?.productionMode && (!localPref || isCloudUid)) {
              setProductionMode(data.config.productionMode);
            }
            if (!cancelled && typeof data.channelLedger?.spentUsd === 'number') {
              setSpentThisMonthUsd(data.channelLedger.spentUsd);
            }
          }
        }
      } catch {
        // ignore
      }
    }
    void loadChannelBudgetFromServer();
    return () => {
      cancelled = true;
    };
  }, [uid, channel.id]);

  // Sync overlayTextVi when selectedSlotKey changes (giữ nguyên giá trị người dùng đã tùy chỉnh khi reload)
  useEffect(() => {
    const slotChanged = prevSelectedSlotKeyRef.current !== selectedSlotKey;
    prevSelectedSlotKeyRef.current = selectedSlotKey;
    const found = promptPack.items.find((it) => it.slotKey === selectedSlotKey);
    const savedText = overlayTextBySlot[selectedSlotKey];
    if (savedText !== undefined) {
      setOverlayTextVi(savedText);
    } else if (found && (slotChanged || !overlayTextVi.trim())) {
      setOverlayTextVi(found.overlayTextVi || item.topic);
    }
    if (found && (slotChanged || !hasSavedTextPositionRef.current)) {
      setTextPosition(found.textPosition || 'top_safe');
    }
  }, [selectedSlotKey, promptPack.items, item.topic, overlayTextBySlot, overlayTextVi]);

  const handleModeChange = async (newMode: ProductionModeId) => {
    setProductionMode(newMode);
    saveChannelProductionPref({
      channelId: channel.id,
      productionMode: newMode,
      monthlyCapUsd
    });
    const nowIso = new Date().toISOString();
    const docData: ChannelBudgetConfig = {
      id: 'current',
      ownerId: uid,
      channelId: channel.id,
      productionMode: newMode,
      allowHighRes: newMode === 'full_auto',
      allowPremiumTts: newMode === 'full_auto',
      monthlyBudgetCapUsd: monthlyCapUsd,
      singleVideoCapUsd: 2.5,
      dailyBudgetCapUsd: 5,
      effectiveFrom: nowIso,
      updatedAt: nowIso
    };
    try {
      if (uid && uid !== 'local' && auth.currentUser) {
        await saveChannelBudgetConfigDoc({
          uid,
          channelId: channel.id,
          config: docData
        });
      }
      await fetchWithFirebaseAuth(`/api/media/budget/${encodeURIComponent(channel.id)}`, {
        method: 'POST',
        body: JSON.stringify({
          productionMode: newMode,
          monthlyBudgetCapUsd: monthlyCapUsd
        })
      });
      setStatusBanner({
        type: 'success',
        text: `Đã chuyển sang chế độ "${PRODUCTION_MODES_CONFIG[newMode].nameVi}". Mọi tài sản đã tạo trước đó được giữ nguyên.`
      });
    } catch {
      setStatusBanner({
        type: 'info',
        text: `Đã áp dụng chế độ "${PRODUCTION_MODES_CONFIG[newMode].nameVi}" cho phiên hiện tại.`
      });
    }
  };

  const handleCopyPrompt = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2000);
    } catch {
      // ignore
    }
  };

  const handleConnectGoogleDrive = async () => {
    try {
      await requestGoogleDriveAccessToken({ promptConsent: false });
      setDriveConnected(true);
      setDriveSessionStatus(getGoogleSessionStatus());
      const recon = await reconcileChannelDriveAssets({
        channelId: channel.id,
        itemId: item.id,
        force: true,
        contextHint: {
          channelName: channel.name,
          day: item.day,
          topic: item.topic,
          date: item.publishedAt || item.createdAt,
          contentStatus: item.status
        }
      });
      setAssets(getItemMediaAssets(channel.id, item.id));
      if (recon.deletedCount > 0) {
        setStatusBanner({
          type: 'info',
          text: `Đã kết nối Google Drive và phát hiện ${recon.deletedCount} tệp/thư mục cũ đã bị xóa trên Drive. Trạng thái đã được đặt về Chờ đồng bộ.`
        });
      } else if (recon.restoredCount && recon.restoredCount > 0) {
        setStatusBanner({
          type: 'success',
          text: `Đã kết nối Google Drive và nhận diện ${recon.restoredCount} tệp đã có sẵn trên Drive (đã chuyển sang Đã đồng bộ).`
        });
      } else {
        setStatusBanner({
          type: 'success',
          text: 'Đã kết nối Google Drive (phạm vi hẹp drive.file · 2 TB Google AI Pro).'
        });
      }
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không thể kết nối Google Drive.'
      });
    }
  };

  const handleRefreshGoogleDriveSession = async () => {
    setIsRefreshingDriveSession(true);
    try {
      if (auth.currentUser) {
        await auth.currentUser.getIdToken(true).catch(() => undefined);
      }
      await refreshGoogleDriveSession();
      setDriveConnected(true);
      setDriveSessionStatus(getGoogleSessionStatus());
      setStatusBanner({
        type: 'success',
        text: 'Đã gia hạn phiên Google thành công (60 phút) — Toàn bộ tài sản Media, Canvas & Timeline đang làm việc được giữ nguyên.'
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không thể làm mới phiên Google Drive.'
      });
    } finally {
      setIsRefreshingDriveSession(false);
    }
  };

  const registerLocalAssetWithBlob = useCallback(
    async (params: {
      slotKey: string;
      sceneNumber: number | null;
      kind: DriveMediaAsset['kind'];
      source: DriveMediaAsset['source'];
      fileName: string;
      mimeType: string;
      blob: Blob;
      durationSec?: number;
      promptUsed?: string;
      modelUsed?: string;
      estimatedCostUsd?: number;
    }) => {
      const outputId = activeOutput?.id || `local_${activeAgentId}_${item.id}`;
      const assetId = `asset_${params.slotKey}_${Date.now().toString(36)}`;
      const nowIso = new Date().toISOString();

      let measuredDur = params.durationSec;
      if (params.kind === 'audio' && !measuredDur && params.mimeType.includes('wav')) {
        const buf = new Uint8Array(await params.blob.arrayBuffer());
        const m = measureWavDurationFromBytes(buf);
        if (m.durationSec > 0) measuredDur = m.durationSec;
      }

      const itemDateRef = item.publishedAt || item.createdAt || nowIso;

      const hierarchyPreview = buildDriveAssetHierarchyPreview({
        channelId: channel.id,
        channelName: channel.name,
        date: itemDateRef,
        day: item.day,
        topic: item.topic,
        kind: params.kind,
        slotKey: params.slotKey,
        originalFileName: params.fileName,
        contentStatus: item.status
      });

      const newAsset: DriveMediaAsset = {
        id: assetId,
        ownerId: uid,
        channelId: channel.id,
        itemId: item.id,
        outputId,
        agentId: activeAgentId,
        sceneNumber: params.sceneNumber,
        slotKey: params.slotKey,
        kind: params.kind,
        source: params.source,
        productionModeAtCreation: productionMode,
        fileName: params.fileName,
        driveFileName: hierarchyPreview.driveFileName,
        driveTypeFolderName: hierarchyPreview.typeFolderKey,
        driveRelativePath: hierarchyPreview.relativePath,
        mimeType: params.mimeType,
        sizeBytes: params.blob.size,
        durationSec: measuredDur,
        aspectRatio: promptPack.aspectRatio,
        fitMode,
        overlayTextVi: params.kind === 'image' ? overlayTextVi : undefined,
        driveFileId: null,
        driveFolderId: null,
        driveChannelFolderId: null,
        driveDayFolderId: null,
        driveFolderWebViewLink: null,
        driveWebViewLink: null,
        driveSyncStatus: 'local_only',
        promptUsed: params.promptUsed,
        modelUsed: params.modelUsed,
        estimatedCostUsd: params.estimatedCostUsd,
        createdAt: nowIso,
        updatedAt: nowIso
      };

      const { previewUrl } = upsertItemMediaAsset(newAsset, params.blob);
      if (previewUrl) {
        setPreviewUrls((prev) => ({
          ...prev,
          [assetId]: previewUrl,
          [params.slotKey]: previewUrl
        }));
      }

      await enqueueDriveMediaUpload({
        asset: newAsset,
        blob: params.blob,
        channelName: channel.name,
        date: itemDateRef,
        day: item.day,
        topic: item.topic,
        contentStatus: item.status,
        syncImmediately: false
      });

      return newAsset;
    },
    [
      activeOutput?.id,
      activeAgentId,
      item.id,
      item.day,
      item.topic,
      item.status,
      item.publishedAt,
      item.createdAt,
      uid,
      channel.id,
      channel.name,
      productionMode,
      promptPack.aspectRatio,
      fitMode,
      overlayTextVi
    ]
  );

  // Manual file import handler (Drag & drop or file picker from Google AI Pro: Gemini Web / Google Flow / Google Whisk)
  const handleManualFileSelect = async (
    slotItem: {
      slotKey: string;
      sceneNumber: number | null;
      kind: 'image' | 'video' | 'audio';
      labelVi: string;
    },
    file: File
  ) => {
    setBusySlotKey(slotItem.slotKey);
    const kind: DriveMediaAsset['kind'] = file.type.startsWith('video/')
      ? 'video'
      : file.type.startsWith('audio/')
        ? 'audio'
        : slotItem.kind;
    try {
      reportManualFileImportProgress({
        channelId: channel.id,
        itemId: item.id,
        slotKey: slotItem.slotKey,
        fileName: file.name,
        kind,
        sizeBytes: file.size || 1024,
        phase: 'uploading',
        percent: 45
      });

      const createdAsset = await registerLocalAssetWithBlob({
        slotKey: slotItem.slotKey,
        sceneNumber: slotItem.sceneNumber,
        kind,
        source: 'manual_imported',
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        blob: file
      });

      reportManualFileImportProgress({
        channelId: channel.id,
        itemId: item.id,
        slotKey: slotItem.slotKey,
        fileName: file.name,
        driveFileName: createdAsset.driveFileName || file.name,
        targetFolderPath: createdAsset.driveTypeFolderName || kind,
        kind,
        sizeBytes: file.size || 1024,
        phase: 'completed',
        percent: 100
      });

      if (kind === 'image') {
        setSelectedSlotKey(slotItem.slotKey);
      } else if (kind === 'video') {
        setSelectedSlotKey(slotItem.slotKey);
      }

      if (typeof slotItem.sceneNumber === 'number' && slotItem.sceneNumber >= 1) {
        setSelectedTimelineScene(slotItem.sceneNumber);
      }

      setStatusBanner({
        type: 'success',
        text: `Đã nhập "${file.name}" vào ô "${slotItem.labelVi}" ($0 phí API) và lưu bền vững trên trình duyệt (IndexedDB — không mất khi tải lại trang).`
      });
    } catch (err) {
      reportManualFileImportProgress({
        channelId: channel.id,
        itemId: item.id,
        slotKey: slotItem.slotKey,
        fileName: file.name,
        kind,
        sizeBytes: file.size || 1024,
        phase: 'failed',
        percent: 0,
        error: err instanceof Error ? err.message : 'Lỗi nhập tệp thủ công.'
      });
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Lỗi nhập tệp thủ công.'
      });
    } finally {
      setBusySlotKey(null);
    }
  };

  // Optional API generation for Image / TTS / Music when mode allows it
  const handleGenerateImageViaApi = async (packItem: ScenePromptPackItem) => {
    setBusySlotKey(packItem.slotKey);
    try {
      // Tự động khóa đồng nhất Nhân vật (Character Bible / cast_sheet) + Bối cảnh (scene_bible / Neo 1A / LOC_XX) cho cả tab Prompt Pack
      let finalPromptEn = packItem.basePromptEn;
      const referenceImages: ImageReferencePayload[] = [];
      try {
        const autoJson = buildCleanFrameJsonFromChannelOutputs(imageOutput, allowVideoRender ? videoOutput : null);
        const syncedBoard = syncImageAndVideoStoryboards(autoJson.rawImageJson, autoJson.rawVideoJson);
        const matchedFrame = syncedBoard.frames.find(
          (f) => mapCleanFrameToChannelSlotKey(f) === packItem.slotKey
        );
        if (matchedFrame) {
          const grouped = groupFramesBySceneWithAnchors(syncedBoard.frames);
          const sceneGroup =
            matchedFrame.sceneNumber !== null
              ? grouped.scenes.find((s) => s.sceneNumber === matchedFrame.sceneNumber) || null
              : null;
          const anchorFrame = sceneGroup?.anchorFrame || null;
          const anchorSlotKey = anchorFrame ? mapCleanFrameToChannelSlotKey(anchorFrame) : null;
          const anchorAsset = anchorSlotKey
            ? assets.find((a) => a.slotKey === anchorSlotKey && a.kind === 'image') || null
            : null;
          const anchorPreviewUrl = resolveAssetPreviewUrl(anchorAsset);

          const locationAnchorFrame = findCrossSceneLocationAnchor(matchedFrame, syncedBoard.frames);
          const locationAnchorSlotKey = locationAnchorFrame
            ? mapCleanFrameToChannelSlotKey(locationAnchorFrame)
            : null;
          const locationAnchorAsset = locationAnchorSlotKey
            ? assets.find((a) => a.slotKey === locationAnchorSlotKey && a.kind === 'image') || null
            : null;
          const locationAnchorPreviewUrl = resolveAssetPreviewUrl(locationAnchorAsset);

          const availableSheetIds = new Set(
            channelCharacters.filter((c) => Boolean(c.referenceSheetLocalKey)).map((c) => c.id)
          );
          const availablePortraitIds = new Set(
            channelCharacters.filter((c) => Boolean(c.portraitSheetLocalKey)).map((c) => c.id)
          );
          const effectiveBibleForApi = resolveEffectiveSceneBible({
            sceneBible: syncedBoard.imageStatus.ok ? syncedBoard.imageStatus.sceneBible ?? [] : [],
            frames: syncedBoard.frames,
            visualStyleGuide: syncedBoard.imageStatus.ok
              ? syncedBoard.imageStatus.visualStyleGuide
              : undefined,
            characterConsistencyNotes: syncedBoard.imageStatus.ok
              ? syncedBoard.imageStatus.characterConsistencyNotes
              : undefined
          });
          const scriptDialogueLinesForApi = extractScriptDialogueLines(
            scriptOutput?.result as unknown as Record<string, unknown> | undefined
          );
          const apiPool = buildEffectiveCharacterPoolForStoryboard({
            characters: effectiveCharacters,
            castSheetFallback: syncedBoard.imageStatus.ok ? syncedBoard.imageStatus.castSheet : [],
            hasAuthoritativeCastSheet: syncedBoard.imageStatus.ok
              ? Boolean(syncedBoard.imageStatus.hasAuthoritativeCastSheet)
              : false,
            imageOutputUpdatedAt
          }).pool;
          const sceneFramesBeforeCurrentApi = syncedBoard.frames.filter(
            (f) => f.kind === 'scene' && f.sceneNumber === matchedFrame.sceneNumber
          );
          const shotIdxInSceneApi = Math.max(
            0,
            sceneFramesBeforeCurrentApi.findIndex((f) => f.id === matchedFrame.id)
          );
          const apiSpeech = resolveEffectiveClipSpeech({
            frame: matchedFrame,
            matchedCharacters: apiPool.filter((ch) =>
              (matchedFrame.charactersPresent || []).some(
                (tok) => tok.trim().toUpperCase() === ch.code.trim().toUpperCase()
              )
            ),
            allCharacters: apiPool,
            scriptDialogueLines: scriptDialogueLinesForApi,
            shotIndexInScene: shotIdxInSceneApi
          });
          const apiExtraSpeakerCodes =
            apiSpeech && apiSpeech.speechMode === 'on_camera_lipsync' && apiSpeech.speakerCode
              ? [apiSpeech.speakerCode]
              : !apiSpeech
                ? resolveScriptOnCameraSpeakerCodesForFrame({
                    frame: matchedFrame,
                    allCharacters: apiPool,
                    scriptDialogueLines: scriptDialogueLinesForApi,
                    shotIndexInScene: shotIdxInSceneApi
                  })
                : undefined;
          const continuityPlan = buildShotContinuityPlan({
            frame: matchedFrame,
            anchorFrame,
            anchorSlotKey,
            anchorAssetAvailable: Boolean(anchorPreviewUrl),
            locationAnchorFrame,
            locationAnchorSlotKey,
            locationAnchorAssetAvailable: Boolean(locationAnchorPreviewUrl),
            characters: effectiveCharacters,
            castSheetFallback: syncedBoard.imageStatus.ok ? syncedBoard.imageStatus.castSheet : [],
            hasAuthoritativeCastSheet: syncedBoard.imageStatus.ok
              ? Boolean(syncedBoard.imageStatus.hasAuthoritativeCastSheet)
              : false,
            imageOutputUpdatedAt,
            sceneBible: effectiveBibleForApi,
            availableCharacterSheetIds: availableSheetIds,
            availablePortraitSheetIds: availablePortraitIds,
            provider: 'gemini',
            visualStyleGuide: syncedBoard.imageStatus.ok
              ? syncedBoard.imageStatus.visualStyleGuide
              : undefined,
            extraRequiredCharacterCodes: apiExtraSpeakerCodes
          });
          finalPromptEn = continuityPlan.finalPromptEn;

          for (const ref of continuityPlan.activeReferences.slice(0, MAX_IMAGE_CONDITIONING_REFS)) {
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
      } catch {
        // Fallback an toàn về prompt gốc nếu dữ liệu JSON chưa hoàn chỉnh
      }

      const res = await fetchWithFirebaseAuth('/api/media/image', {
        method: 'POST',
        body: JSON.stringify({
          channelId: channel.id,
          itemId: item.id,
          slotKey: packItem.slotKey,
          sceneNumber: packItem.sceneNumber,
          aspectRatio: packItem.aspectRatio,
          promptEn: finalPromptEn,
          ...(referenceImages.length > 0 ? { referenceImages } : {})
        })
      });
      const parsed = await readResponseJsonSafe<{
        error?: string;
        dataUrl?: string;
        mimeType?: string;
        modelUsed?: string;
        promptUsed?: string;
        estimatedCostUsd?: number;
        channelLedger?: { spentUsd?: number };
      }>(res, 'Gemini Image API');
      if (!parsed.ok) {
        throw new Error(parsed.error);
      }
      const data = parsed.data;
      if (!res.ok || !data.dataUrl) {
        throw new Error(data.error || 'Không thể gọi Gemini Image API.');
      }
      const blob = await (await fetch(data.dataUrl)).blob();
      await registerLocalAssetWithBlob({
        slotKey: packItem.slotKey,
        sceneNumber: packItem.sceneNumber,
        kind: 'image',
        source: 'api_generated',
        fileName: `${packItem.slotKey}.png`,
        mimeType: data.mimeType || 'image/png',
        blob,
        promptUsed: data.promptUsed || finalPromptEn,
        modelUsed: data.modelUsed,
        estimatedCostUsd: data.estimatedCostUsd
      });
      if (typeof data.channelLedger?.spentUsd === 'number') {
        setSpentThisMonthUsd(data.channelLedger.spentUsd);
      }
      setSelectedSlotKey(packItem.slotKey);
      const refSuffix =
        referenceImages.length > 0 ? ` · đã khóa ${referenceImages.length} ảnh neo đồng nhất` : '';
      setStatusBanner({
        type: 'success',
        text: `Đã tạo ảnh nền "${packItem.labelVi}" qua API ($${(
          data.estimatedCostUsd || 0.0336
        ).toFixed(4)}${refSuffix}).`
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Lỗi gọi Image API.'
      });
    } finally {
      setBusySlotKey(null);
    }
  };

  const handleGenerateVoiceViaApi = async () => {
    if (!promptPack.voiceoverCleanVi) {
      setStatusBanner({
        type: 'error',
        text: 'Chưa có văn bản lời thoại sạch trong kết quả Agent 6b. Hãy chạy Agent 6b trước hoặc nhập file âm thanh.'
      });
      return;
    }
    setBusySlotKey('master_voiceover');
    try {
      const res = await fetchWithFirebaseAuth('/api/media/tts', {
        method: 'POST',
        body: JSON.stringify({
          channelId: channel.id,
          itemId: item.id,
          textVi: promptPack.voiceoverCleanVi,
          voicePreset: promptPack.voicePreset,
          speakingStylePrompt: promptPack.speakingStylePrompt
        })
      });
      const parsed = await readResponseJsonSafe<{
        error?: string;
        dataUrl?: string;
        durationSec?: number;
        modelUsed?: string;
        estimatedCostUsd?: number;
        channelLedger?: { spentUsd?: number };
      }>(res, 'Gemini TTS API');
      if (!parsed.ok) {
        throw new Error(parsed.error);
      }
      const data = parsed.data;
      if (!res.ok || !data.dataUrl) {
        throw new Error(data.error || 'Không thể gọi Gemini TTS API.');
      }
      const blob = await (await fetch(data.dataUrl)).blob();
      await registerLocalAssetWithBlob({
        slotKey: 'master_voiceover',
        sceneNumber: null,
        kind: 'audio',
        source: 'api_generated',
        fileName: `voiceover_day_${item.day}.wav`,
        mimeType: 'audio/wav',
        blob,
        durationSec: data.durationSec,
        modelUsed: data.modelUsed,
        estimatedCostUsd: data.estimatedCostUsd
      });
      if (typeof data.channelLedger?.spentUsd === 'number') {
        setSpentThisMonthUsd(data.channelLedger.spentUsd);
      }
      setStatusBanner({
        type: 'success',
        text: `Đã tạo giọng đọc tiếng Việt (${data.durationSec}s · $${(
          data.estimatedCostUsd || 0.003
        ).toFixed(4)}).`
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Lỗi gọi TTS API.'
      });
    } finally {
      setBusySlotKey(null);
    }
  };

  // Render HTML5 Canvas with cross-browser blurred_pad / center_crop + Vietnamese Be Vietnam Pro typography
  const selectedImageAsset = useMemo(
    () => assets.find((a) => a.slotKey === selectedSlotKey && a.kind === 'image') || null,
    [assets, selectedSlotKey]
  );

  const loadCanvasImageElement = useCallback(
    (srcUrl: string): Promise<HTMLImageElement | null> =>
      new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = srcUrl;
      }),
    []
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let cancelled = false;
    const spec = SAFE_ZONES[promptPack.aspectRatio] || SAFE_ZONES['9:16'];
    const previewScale = 0.35;
    const targetW = Math.round(spec.width * previewScale);
    const targetH = Math.round(spec.height * previewScale);
    canvas.width = targetW;
    canvas.height = targetH;

    const drawPreview = (imgEl: HTMLImageElement | null) => {
      if (cancelled) return;
      renderVietnameseCanvasComposition({
        ctx,
        spec,
        scale: previewScale,
        imgEl,
        fitMode,
        overlayTextVi,
        textPosition,
        includeSafeZoneGuide: showSafeZoneGuide
      });
    };

    const assetUrl = resolveAssetPreviewUrl(selectedImageAsset);
    if (assetUrl) {
      void loadCanvasImageElement(assetUrl).then((imgEl) => {
        drawPreview(imgEl);
      });
    } else {
      drawPreview(null);
    }

    return () => {
      cancelled = true;
    };
  }, [
    selectedImageAsset,
    resolveAssetPreviewUrl,
    loadCanvasImageElement,
    promptPack.aspectRatio,
    fitMode,
    overlayTextVi,
    textPosition,
    showSafeZoneGuide
  ]);

  const handleBakeVietnameseOverlayToAsset = async () => {
    if (typeof document === 'undefined') return;
    setBusySlotKey(selectedSlotKey);
    try {
      if (document.fonts?.ready) {
        await document.fonts.ready.catch(() => undefined);
      }

      const spec = SAFE_ZONES[promptPack.aspectRatio] || SAFE_ZONES['9:16'];
      const exportScale = 1;
      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = Math.round(spec.width * exportScale);
      exportCanvas.height = Math.round(spec.height * exportScale);
      const exportCtx = exportCanvas.getContext('2d');
      if (!exportCtx) {
        throw new Error('Không thể khởi tạo Canvas kết xuất ảnh.');
      }

      const assetUrl = resolveAssetPreviewUrl(selectedImageAsset);
      const loadedImg = assetUrl ? await loadCanvasImageElement(assetUrl) : null;

      // Luôn tắt khung đứt nét Safe Zone (includeSafeZoneGuide: false) khi kết xuất ảnh đầu ra
      renderVietnameseCanvasComposition({
        ctx: exportCtx,
        spec,
        scale: exportScale,
        imgEl: loadedImg,
        fitMode,
        overlayTextVi,
        textPosition,
        includeSafeZoneGuide: false
      });

      const blob = await new Promise<Blob>((resolve, reject) => {
        exportCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Không thể xuất ảnh từ Canvas.'))),
          'image/png',
          0.95
        );
      });
      const matchedPackItem = promptPack.items.find((it) => it.slotKey === selectedSlotKey);
      const parsedSceneMatch = /^scene_(\d+)_/i.exec(selectedSlotKey);
      const resolvedSceneNumber =
        matchedPackItem?.sceneNumber ??
        (selectedSlotKey === 'cover_image'
          ? 0
          : parsedSceneMatch
            ? Number(parsedSceneMatch[1])
            : 1);

      await registerLocalAssetWithBlob({
        slotKey: selectedSlotKey,
        sceneNumber: resolvedSceneNumber,
        kind: 'image',
        source: 'canvas_composite',
        fileName: `${selectedSlotKey}_vi_overlay.png`,
        mimeType: 'image/png',
        blob
      });
      setStatusBanner({
        type: 'success',
        text: `Đã kết xuất ảnh "${selectedSlotKey}" (${exportCanvas.width}×${exportCanvas.height}, không dính đường viền Safe Zone) kèm chữ tiếng Việt Be Vietnam Pro sắc nét.`
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Lỗi kết xuất Canvas.'
      });
    } finally {
      setBusySlotKey(null);
    }
  };

  const downloadableCanvasAsset = useMemo(
    () =>
      resolveDownloadableCanvasAsset({
        assets,
        selectedSlotKey,
        day: item.day,
        resolvePreviewUrl: resolveAssetPreviewUrl
      }),
    [assets, selectedSlotKey, item.day, resolveAssetPreviewUrl]
  );

  const handleDownloadMediaAsset = async (
    asset: DriveMediaAsset,
    explicitFileName?: string
  ) => {
    try {
      let downloadUrl = resolveAssetPreviewUrl(asset);
      if (!downloadUrl && asset.driveFileId && hasValidDriveToken()) {
        downloadUrl = await loadDriveFileAsBlobUrl(asset.driveFileId);
        setExplicitPreviewUrlForAsset(asset, downloadUrl);
        setPreviewUrls((prev) => ({
          ...prev,
          [asset.id]: downloadUrl!,
          [asset.slotKey]: downloadUrl!
        }));
      }
      if (!downloadUrl) {
        throw new Error('Chưa tìm thấy dữ liệu tệp cục bộ hoặc trên Drive để tải về.');
      }

      const fileName =
        explicitFileName ||
        buildRenderedImageDownloadFileName({
          day: item.day,
          slotKey: asset.slotKey,
          fileName: asset.fileName,
          driveFileName: asset.driveFileName
        });

      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = fileName;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      setStatusBanner({
        type: 'success',
        text: `Đã tải xuống "${fileName}" về máy.`
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không thể tải ảnh về máy.'
      });
    }
  };

  // Multi-Track Timeline & .SRT + Assembly Manifest Builder
  const voiceAsset = useMemo(
    () => assets.find((a) => a.slotKey === 'master_voiceover' && a.kind === 'audio') || null,
    [assets]
  );
  const musicAsset = useMemo(
    () => assets.find((a) => a.slotKey === 'background_music' && a.kind === 'audio') || null,
    [assets]
  );

  const srtAndTimings = useMemo(() => {
    const rawScenes = promptPack.items
      .filter((it) => it.kind === 'video' && it.sceneNumber && it.sceneNumber >= 1)
      .map((it) => {
        const scNum = it.sceneNumber || 1;
        const distinctCaption =
          it.overlayTextVi && it.overlayTextVi.trim()
            ? it.overlayTextVi.trim()
            : `Cảnh ${scNum}: ${item.topic}`;
        return {
          scene: scNum,
          durationSec: it.durationSec || 6,
          captionVi: distinctCaption,
          spokenLineVi: it.overlayTextVi || distinctCaption
        };
      });

    return buildSrtFromSceneTimings({
      scenes: rawScenes,
      masterVoiceoverDurationSec: voiceAsset?.durationSec || null
    });
  }, [promptPack.items, item.topic, voiceAsset?.durationSec]);

  const activeTimelineSegment = useMemo(() => {
    return (
      resolveActiveTimelineSegment({
        segments: srtAndTimings.segments,
        cursorSec: timelineCursorSec,
        selectedScene: selectedTimelineScene
      }) || srtAndTimings.segments[0]
    );
  }, [srtAndTimings.segments, timelineCursorSec, selectedTimelineScene]);

  const handleSelectTimelineScene = useCallback(
    (seg: SceneTimingSegment) => {
      setIsPlayingTimeline(false);
      setSelectedTimelineScene(seg.scene);
      setTimelineCursorSec(seg.startSec);
      setSelectedSlotKey(
        activeAgentId === 'image_gen' ? `scene_${seg.scene}_image` : `scene_${seg.scene}_video`
      );
      if (voiceAudioRef.current) {
        voiceAudioRef.current.pause();
        try {
          voiceAudioRef.current.currentTime = seg.startSec;
        } catch {
          // ignore if metadata not loaded
        }
      }
      if (musicAudioRef.current) {
        musicAudioRef.current.pause();
        try {
          musicAudioRef.current.currentTime = seg.startSec;
        } catch {
          // ignore if metadata not loaded
        }
      }
    },
    [activeAgentId]
  );

  const timelineCursorSecRef = useRef<number>(timelineCursorSec);
  timelineCursorSecRef.current = timelineCursorSec;

  useEffect(() => {
    if (!isPlayingTimeline) return;
    const totalDur = Math.max(0.25, srtAndTimings.totalDurationSec || 0);
    const interval = setInterval(() => {
      const next = Number((timelineCursorSecRef.current + 0.25).toFixed(2));
      if (next >= totalDur) {
        timelineCursorSecRef.current = 0;
        setTimelineCursorSec(0);
        setIsPlayingTimeline(false);
        setSelectedTimelineScene(1);
        return;
      }
      timelineCursorSecRef.current = next;
      setTimelineCursorSec(next);
    }, 250);
    return () => clearInterval(interval);
  }, [isPlayingTimeline, srtAndTimings.totalDurationSec]);

  const handleToggleTimelinePlay = () => {
    if (isPlayingTimeline) {
      setIsPlayingTimeline(false);
      voiceAudioRef.current?.pause();
      musicAudioRef.current?.pause();
      return;
    }
    const startFromSec =
      timelineCursorSec >= srtAndTimings.totalDurationSec ? 0 : timelineCursorSec;
    setSelectedTimelineScene(null);
    setTimelineCursorSec(startFromSec);
    setIsPlayingTimeline(true);
    if (voiceAudioRef.current) {
      try {
        voiceAudioRef.current.currentTime = startFromSec;
      } catch {
        // ignore
      }
      void voiceAudioRef.current.play().catch(() => undefined);
    }
    if (musicAudioRef.current) {
      musicAudioRef.current.volume = autoDuckingGain;
      try {
        musicAudioRef.current.currentTime = startFromSec;
      } catch {
        // ignore
      }
      void musicAudioRef.current.play().catch(() => undefined);
    }
  };

  const handleDownloadSrtAndManifest = async (syncToDrive: boolean) => {
    if (syncToDrive) {
      setIsSyncingAllToDrive(true);
    }
    try {
      const srtBlob = new Blob([srtAndTimings.srtContent], { type: 'text/plain;charset=utf-8' });
      const manifestObj = buildAssemblyManifestJson({
        channelId: channel.id,
        itemId: item.id,
        topic: item.topic,
        productionMode,
        aspectRatio: promptPack.aspectRatio,
        segments: srtAndTimings.segments,
        assets,
        autoDuckingMusicGain: autoDuckingGain
      });
      const manifestBlob = new Blob([JSON.stringify(manifestObj, null, 2)], {
        type: 'application/json;charset=utf-8'
      });

      await registerLocalAssetWithBlob({
        slotKey: 'subtitles_srt',
        sceneNumber: null,
        kind: 'subtitle',
        source: 'timeline_export',
        fileName: `day_${item.day}_subtitles.srt`,
        mimeType: 'text/plain',
        blob: srtBlob,
        durationSec: srtAndTimings.totalDurationSec
      });

      await registerLocalAssetWithBlob({
        slotKey: 'assembly_manifest',
        sceneNumber: null,
        kind: 'manifest',
        source: 'timeline_export',
        fileName: `day_${item.day}_assembly_manifest.json`,
        mimeType: 'application/json',
        blob: manifestBlob,
        durationSec: srtAndTimings.totalDurationSec
      });

      if (syncToDrive) {
        await requestGoogleDriveAccessToken({ promptConsent: false });
        setDriveConnected(true);
        const res = await syncChannelItemAssetsToDrive({
          channelId: channel.id,
          itemId: item.id,
          channelName: channel.name,
          date: item.publishedAt || item.createdAt,
          day: item.day,
          topic: item.topic,
          contentStatus: item.status
        });
        setStatusBanner({
          type: res.failedCount > 0 ? 'error' : 'success',
          text:
            res.failedCount > 0
              ? `Đã đồng bộ ${res.syncedCount} tệp, lỗi ${res.failedCount} tệp (${res.lastError || 'Vui lòng thử lại'}).`
              : `Đã đóng gói & đồng bộ ${res.syncedCount + res.alreadySyncedCount} tệp (Ảnh, Video, Audio, .srt & assembly_manifest.json) vào cây thư mục chuẩn trên Google Drive!`
        });
      } else {
        const srtUrl = URL.createObjectURL(srtBlob);
        const a1 = document.createElement('a');
        a1.href = srtUrl;
        a1.download = `day_${item.day}_subtitles.srt`;
        a1.click();
        URL.revokeObjectURL(srtUrl);

        const manUrl = URL.createObjectURL(manifestBlob);
        const a2 = document.createElement('a');
        a2.href = manUrl;
        a2.download = `day_${item.day}_assembly_manifest.json`;
        a2.click();
        URL.revokeObjectURL(manUrl);

        setStatusBanner({
          type: 'success',
          text: 'Đã tải xuống phụ đề .srt chuẩn UTF-8 và tệp assembly_manifest.json.'
        });
      }
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Lỗi xử lý tệp .SRT/Manifest hoặc đồng bộ Google Drive.'
      });
    } finally {
      setAssets(getItemMediaAssets(channel.id, item.id));
      if (syncToDrive) {
        setIsSyncingAllToDrive(false);
      }
    }
  };

  const handleSyncSingleAssetToDrive = async (asset: DriveMediaAsset) => {
    setBusySlotKey(asset.slotKey);
    try {
      await requestGoogleDriveAccessToken({ promptConsent: false });
      setDriveConnected(true);
      const synced = await flushSingleDriveUpload(asset.id, {
        channelName: channel.name,
        date: item.publishedAt || item.createdAt || asset.createdAt,
        day: item.day,
        topic: item.topic,
        contentStatus: item.status
      });
      setAssets((prev) => prev.map((a) => (a.id === synced.id ? synced : a)));
      setStatusBanner({
        type: 'success',
        text: `Đã lưu "${synced.driveFileName || synced.fileName}" vào thư mục Google Drive: ${synced.driveRelativePath || synced.driveTypeFolderName || 'Chuẩn 4 tầng'}.`
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không thể tải tệp lên Google Drive.'
      });
    } finally {
      setAssets(getItemMediaAssets(channel.id, item.id));
      setBusySlotKey(null);
    }
  };

  const handleSyncAllItemAssetsToDrive = async () => {
    if (assets.length === 0) {
      setStatusBanner({
        type: 'info',
        text: 'Chưa có tệp Media nào trong ngày lịch này. Hãy nhập Ảnh, Video, Âm thanh hoặc xuất .SRT/Manifest trước khi đồng bộ lên Google Drive.'
      });
      return;
    }
    setIsSyncingAllToDrive(true);
    try {
      await requestGoogleDriveAccessToken({ promptConsent: false });
      setDriveConnected(true);
      const res = await syncChannelItemAssetsToDrive({
        channelId: channel.id,
        itemId: item.id,
        channelName: channel.name,
        date: item.publishedAt || item.createdAt,
        day: item.day,
        topic: item.topic,
        contentStatus: item.status
      });
      if (res.failedCount > 0) {
        setStatusBanner({
          type: 'error',
          text: `Đồng bộ hoàn tất một phần: ${res.syncedCount} tệp thành công, ${res.failedCount} tệp lỗi (${res.lastError || 'Bấm "Thử lại" trên từng tệp'}).`
        });
      } else if (res.syncedCount === 0 && res.alreadySyncedCount > 0) {
        setStatusBanner({
          type: 'success',
          text: `Toàn bộ ${res.alreadySyncedCount} tệp của Ngày ${item.day} đã được đồng bộ đầy đủ trên Google Drive.`
        });
      } else {
        setStatusBanner({
          type: 'success',
          text: `Đã đồng bộ thành công ${res.syncedCount} tệp mới (tổng ${res.syncedCount + res.alreadySyncedCount} tệp) vào cấu trúc chuẩn trên Google Drive!`
        });
      }
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không thể đồng bộ lên Google Drive.'
      });
    } finally {
      setAssets(getItemMediaAssets(channel.id, item.id));
      setIsSyncingAllToDrive(false);
    }
  };

  const handleVerifyItemDriveFiles = async () => {
    setIsVerifyingDriveRemote(true);
    try {
      const recon = await reconcileChannelDriveAssets({
        channelId: channel.id,
        itemId: item.id,
        force: true,
        promptConsent: true,
        contextHint: {
          channelName: channel.name,
          day: item.day,
          topic: item.topic,
          date: item.publishedAt || item.createdAt,
          contentStatus: item.status
        }
      });
      setDriveConnected(hasValidDriveToken());
      setDriveSessionStatus(getGoogleSessionStatus());
      setAssets(getItemMediaAssets(channel.id, item.id));
      if (recon.deletedCount > 0) {
        setStatusBanner({
          type: 'info',
          text: `Phát hiện ${recon.deletedCount} tệp đã bị xóa trên Google Drive. App đã tự động cập nhật về trạng thái Chờ đồng bộ — bấm "Đồng bộ Drive" để tạo lại thư mục và tải lên lại.`
        });
      } else if (recon.restoredCount && recon.restoredCount > 0) {
        setStatusBanner({
          type: 'success',
          text: `Đã tìm thấy ${recon.restoredCount} tệp đã có sẵn trên Google Drive và cập nhật trạng thái thành Đã đồng bộ (${recon.stillSyncedCount}/${recon.checkedCount} tệp đã đồng bộ).`
        });
      } else if (recon.invalidatedFoldersCount > 0) {
        setStatusBanner({
          type: 'info',
          text: 'Thư mục cache cũ đã bị xóa trên Google Drive và vừa được làm mới tự động.'
        });
      } else if (recon.checkedCount === 0) {
        setStatusBanner({
          type: 'info',
          text: 'Chưa có tệp nào trong ngày lịch này để kiểm tra trên Google Drive.'
        });
      } else {
        setStatusBanner({
          type: 'success',
          text: `Đã đối soát Google Drive: ${recon.stillSyncedCount}/${recon.checkedCount} tệp & thư mục của Ngày ${item.day} vẫn tồn tại đầy đủ.`
        });
      }
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không thể kiểm tra trạng thái tệp trên Google Drive.'
      });
    } finally {
      setIsVerifyingDriveRemote(false);
    }
  };

  const handleRunItemDriveAudit = async (promptConsent = false) => {
    setShowItemAuditPanel(true);
    setIsAuditingItemDrive(true);
    setItemAuditFeedback(null);
    try {
      const report = await auditChannelDriveSyncHealth({
        channelId: channel.id,
        channelName: channel.name,
        itemId: item.id,
        promptConsent,
        calendarItems: [item]
      });
      setItemAuditReport(report);
      setDriveConnected(hasValidDriveToken());
      setDriveSessionStatus(getGoogleSessionStatus());
      setAssets(getItemMediaAssets(channel.id, item.id));
    } catch (err) {
      setItemAuditFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không thể kiểm toán đồng bộ Google Drive cho ngày lịch này.'
      });
    } finally {
      setIsAuditingItemDrive(false);
    }
  };

  const handleAutoHealItemAudit = async () => {
    if (!itemAuditReport) return;
    setIsAutoHealingItemDrive(true);
    setItemAuditFeedback(null);
    try {
      const healRes = await autoHealChannelDriveSync(itemAuditReport);
      const refreshed = await auditChannelDriveSyncHealth({
        channelId: channel.id,
        channelName: channel.name,
        itemId: item.id,
        promptConsent: false,
        calendarItems: [item]
      });
      setItemAuditReport(refreshed);
      setDriveConnected(hasValidDriveToken());
      setDriveSessionStatus(getGoogleSessionStatus());
      setAssets(getItemMediaAssets(channel.id, item.id));
      setItemAuditFeedback({
        type: healRes.failedCount > 0 ? 'error' : 'success',
        text:
          healRes.failedCount > 0
            ? `Đã sửa tự động ${healRes.healedCount} tệp · Còn ${healRes.failedCount} tệp gặp lỗi.`
            : `Đã sửa tự động thành công ${healRes.healedCount} tệp của Ngày ${item.day}!`
      });
    } catch (err) {
      setItemAuditFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không thể sửa tự động lệch đồng bộ.'
      });
    } finally {
      setIsAutoHealingItemDrive(false);
    }
  };

  const handleHealSingleItemAuditRow = async (row: DriveAssetAuditRow) => {
    setHealingItemAssetId(row.assetId);
    setItemAuditFeedback(null);
    try {
      const res = await healSingleDriveAuditRow(row, channel.name);
      const refreshed = await auditChannelDriveSyncHealth({
        channelId: channel.id,
        channelName: channel.name,
        itemId: item.id,
        promptConsent: false,
        calendarItems: [item]
      });
      setItemAuditReport(refreshed);
      setAssets(getItemMediaAssets(channel.id, item.id));
      setItemAuditFeedback({
        type: res.healed ? 'success' : 'error',
        text: res.messageVi
      });
    } catch (err) {
      setItemAuditFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không thể sửa đồng bộ cho tệp này.'
      });
    } finally {
      setHealingItemAssetId(null);
    }
  };

  const handleConfirmMergeItemDuplicateGroup = async (group: DriveDuplicateFolderGroup) => {
    const gKey = `${group.parentFolderId}::${group.normalizedKey}`;
    setMergingItemFolderKey(gKey);
    setItemAuditFeedback(null);
    try {
      const mergeRes = await mergeAndTrashDuplicateDriveFolderGroup(group);
      const refreshed = await auditChannelDriveSyncHealth({
        channelId: channel.id,
        channelName: channel.name,
        itemId: item.id,
        promptConsent: false,
        calendarItems: [item]
      });
      setItemAuditReport(refreshed);
      setItemAuditFeedback({
        type: 'success',
        text: `Đã gộp ${mergeRes.movedFilesCount} tệp vào "${group.canonicalFolderName}" và chuyển ${mergeRes.trashedFoldersCount} thư mục trùng vào Thùng rác.`
      });
    } catch (err) {
      setItemAuditFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không thể gộp thư mục trùng.'
      });
    } finally {
      setMergingItemFolderKey(null);
    }
  };

  const handlePreviewFromDrive = async (asset: DriveMediaAsset) => {
    if (!asset.driveFileId) return;
    setBusySlotKey(asset.slotKey);
    try {
      const blobUrl = await loadDriveFileAsBlobUrl(asset.driveFileId);
      setExplicitPreviewUrlForAsset(asset, blobUrl);
      setPreviewUrls((prev) => ({
        ...prev,
        [asset.id]: blobUrl,
        [asset.slotKey]: blobUrl
      }));
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 404) {
        await reconcileChannelDriveAssets({
          channelId: channel.id,
          itemId: item.id,
          force: true
        });
        setAssets(getItemMediaAssets(channel.id, item.id));
      }
      setStatusBanner({
        type: 'error',
        text:
          status === 404
            ? 'Tệp này đã bị xóa trên Google Drive (404). Trạng thái đã được đặt về Chờ đồng bộ.'
            : err instanceof Error
              ? err.message
              : 'Không thể tải luồng phát từ Google Drive.'
      });
    } finally {
      setBusySlotKey(null);
    }
  };

  const handleRemoveMediaAsset = async (asset: DriveMediaAsset) => {
    if (asset.slotKey === 'master_voiceover' || asset.slotKey === 'background_music') {
      setIsPlayingTimeline(false);
      if (voiceAudioRef.current) {
        voiceAudioRef.current.pause();
        try {
          voiceAudioRef.current.currentTime = 0;
        } catch {
          // ignore
        }
      }
      if (musicAudioRef.current) {
        musicAudioRef.current.pause();
        try {
          musicAudioRef.current.currentTime = 0;
        } catch {
          // ignore
        }
      }
    }
    if (busySlotKey === asset.slotKey) {
      setBusySlotKey(null);
    }
    if (lightboxAssetId === asset.id) {
      setLightboxAssetId(null);
      setLightboxPreviewError(null);
    }
    await removeItemMediaAsset(channel.id, item.id, asset.slotKey);
    setStatusBanner({
      type: 'info',
      text: `Đã xóa tệp "${asset.fileName}" khỏi ô "${asset.slotKey}" và đồng bộ lại toàn bộ trạng thái.`
    });
  };

  const lightboxItems = useMemo(() => buildPreviewableImageVideoAssets(assets), [assets]);

  const lightboxNav = useMemo(
    () =>
      resolveLightboxNavigation({
        items: lightboxItems,
        activeAssetId: lightboxAssetId
      }),
    [lightboxItems, lightboxAssetId]
  );

  const handleOpenMediaPreviewLightbox = async (asset: DriveMediaAsset) => {
    if (asset.kind !== 'image' && asset.kind !== 'video') return;
    setLightboxPreviewError(null);
    setLightboxAssetId(asset.id);

    const existingUrl = resolveAssetPreviewUrl(asset);
    if (!existingUrl && asset.driveFileId && hasValidDriveToken()) {
      setIsLoadingLightboxPreview(true);
      try {
        const blobUrl = await loadDriveFileAsBlobUrl(asset.driveFileId);
        setExplicitPreviewUrlForAsset(asset, blobUrl);
        setPreviewUrls((prev) => ({
          ...prev,
          [asset.id]: blobUrl,
          [asset.slotKey]: blobUrl
        }));
      } catch (err) {
        setLightboxPreviewError(
          err instanceof Error
            ? err.message
            : 'Không thể tải luồng xem trước từ Google Drive.'
        );
      } finally {
        setIsLoadingLightboxPreview(false);
      }
    }
  };

  const driveSyncSummary = useMemo(
    () =>
      buildChannelItemDriveSyncSummary({
        assets,
        channelId: channel.id,
        channelName: channel.name,
        date: item.publishedAt || item.createdAt,
        day: item.day,
        topic: item.topic,
        contentStatus: item.status
      }),
    [assets, channel.id, channel.name, item.publishedAt, item.createdAt, item.day, item.topic, item.status]
  );

  const previewableMediaAssets = useMemo(
    () =>
      assets.filter((a) =>
        allowVideoRender
          ? a.kind === 'image' || a.kind === 'video' || a.kind === 'audio'
          : a.kind === 'image'
      ),
    [assets, allowVideoRender]
  );

  const activeTimelineMediaAsset = useMemo(() => {
    const sc = activeTimelineSegment?.scene || 1;
    return resolveSceneMediaAssetForTimeline({
      assets,
      sceneNumber: sc,
      fallbackCoverForScene1: true
    });
  }, [assets, activeTimelineSegment?.scene]);

  const defaultSubTabForAgent = (agentId: MediaStudioAgentId): MediaStudioSubTabId =>
    agentId === 'video_edit' ? 'studio_canvas_timeline' : 'compact_all';

  const [activeSubTabByAgent, setActiveSubTabByAgent] = useState<
    Partial<Record<MediaStudioAgentId, MediaStudioSubTabId>>
  >(initialWorkspaceUi.activeSubTabByAgent);
  const [activeSubTab, setActiveSubTabState] = useState<MediaStudioSubTabId>(
    () => initialWorkspaceUi.activeSubTabByAgent[activeAgentId] ?? defaultSubTabForAgent(activeAgentId)
  );
  const setActiveSubTab = useCallback(
    (next: MediaStudioSubTabId) => {
      setActiveSubTabState(next);
      setActiveSubTabByAgent((prev) => ({
        ...prev,
        [activeAgentId]: next
      }));
    },
    [activeAgentId]
  );

  const [showDriveDetails, setShowDriveDetails] = useState<boolean>(
    initialWorkspaceUi.showDriveDetails
  );
  const [userAdvancedSettingsPref, setUserAdvancedSettingsPref] = useState<boolean | null>(
    initialWorkspaceUi.isAdvancedSettingsOpen
  );
  const [isAdvancedSettingsOpen, setIsAdvancedSettingsOpen] = useState<boolean>(() => {
    if (initialWorkspaceUi.isAdvancedSettingsOpen !== null) {
      return initialWorkspaceUi.isAdvancedSettingsOpen;
    }
    return resolveMediaAdvancedPanelDefaultOpen({
      activeSubTab:
        initialWorkspaceUi.activeSubTabByAgent[activeAgentId] ??
        defaultSubTabForAgent(activeAgentId),
      failedSyncCount: driveSyncSummary.failedCount,
      isSessionExpiringOrExpired: Boolean(
        driveSessionStatus.expiringSoon || driveSessionStatus.expiredAfterConnect
      )
    });
  });

  const prevAgentIdRef = useRef<MediaStudioAgentId>(activeAgentId);
  useEffect(() => {
    if (prevAgentIdRef.current === activeAgentId) return;
    prevAgentIdRef.current = activeAgentId;
    setActiveSubTabState(
      activeSubTabByAgent[activeAgentId] ?? defaultSubTabForAgent(activeAgentId)
    );
  }, [activeAgentId, activeSubTabByAgent]);

  // Nạp lại trạng thái UI khi đổi sang mục lịch khác
  useEffect(() => {
    if (activeWorkspaceItemKeyRef.current === currentWorkspaceItemKey) return;
    activeWorkspaceItemKeyRef.current = currentWorkspaceItemKey;
    const restored = loadMediaWorkspaceState({ channelId: channel.id, itemId: item.id });
    const prodPref = loadChannelProductionPref(channel.id);
    if (prodPref) {
      setProductionMode(prodPref.productionMode);
      setMonthlyCapUsd(prodPref.monthlyCapUsd);
    }
    setActiveSubTabByAgent(restored.activeSubTabByAgent);
    setActiveSubTabState(
      restored.activeSubTabByAgent[activeAgentId] ?? defaultSubTabForAgent(activeAgentId)
    );
    setShowDriveDetails(restored.showDriveDetails);
    setUserAdvancedSettingsPref(restored.isAdvancedSettingsOpen);
    if (restored.isAdvancedSettingsOpen !== null) {
      setIsAdvancedSettingsOpen(restored.isAdvancedSettingsOpen);
    }
    prevSelectedSlotKeyRef.current = restored.selectedSlotKey;
    hasSavedTextPositionRef.current = Boolean(restored.updatedAt);
    setSelectedSlotKey(restored.selectedSlotKey);
    setOverlayTextBySlot(restored.overlayTextBySlot);
    setOverlayTextVi(restored.overlayTextBySlot[restored.selectedSlotKey] ?? '');
    setFitMode(restored.fitMode);
    setTextPosition(restored.textPosition);
    setShowSafeZoneGuide(restored.showSafeZoneGuide);
    setAutoDuckingGain(restored.autoDuckingGain);
    setSelectedTimelineScene(restored.selectedTimelineScene);
  }, [activeAgentId, channel.id, currentWorkspaceItemKey, item.id]);

  // Tự động lưu các nút/checkbox/tab của Media Studio vào localStorage
  useEffect(() => {
    if (activeWorkspaceItemKeyRef.current !== currentWorkspaceItemKey) return;
    saveMediaWorkspaceState({
      channelId: channel.id,
      itemId: item.id,
      state: {
        activeSubTabByAgent,
        showDriveDetails,
        isAdvancedSettingsOpen: userAdvancedSettingsPref,
        selectedSlotKey,
        fitMode,
        textPosition,
        showSafeZoneGuide,
        overlayTextBySlot,
        autoDuckingGain,
        selectedTimelineScene
      }
    });
  }, [
    activeSubTabByAgent,
    autoDuckingGain,
    channel.id,
    currentWorkspaceItemKey,
    fitMode,
    item.id,
    overlayTextBySlot,
    selectedSlotKey,
    selectedTimelineScene,
    showDriveDetails,
    showSafeZoneGuide,
    textPosition,
    userAdvancedSettingsPref
  ]);

  useEffect(() => {
    const shouldAutoOpen = resolveMediaAdvancedPanelDefaultOpen({
      activeSubTab,
      failedSyncCount: driveSyncSummary.failedCount,
      isSessionExpiringOrExpired: Boolean(
        driveSessionStatus.expiringSoon || driveSessionStatus.expiredAfterConnect
      )
    });
    if (shouldAutoOpen) {
      setIsAdvancedSettingsOpen(true);
    } else if (userAdvancedSettingsPref === null && activeSubTab !== 'drive_storage') {
      setIsAdvancedSettingsOpen(false);
    }
  }, [
    activeSubTab,
    driveSyncSummary.failedCount,
    driveSessionStatus.expiringSoon,
    driveSessionStatus.expiredAfterConnect,
    userAdvancedSettingsPref
  ]);

  const subTabStripRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const strip = subTabStripRef.current;
    if (!strip) return;
    if (typeof window !== 'undefined' && window.innerWidth >= 1024) return;
    const activeBtn = strip.querySelector<HTMLElement>('[data-subtab-active="true"]');
    if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [activeSubTab]);

  useEffect(() => {
    if (!allowVideoRender) {
      if (
        activeSubTab === 'phonic_studio' ||
        (activeSubTab === 'studio_canvas_timeline' && activeAgentId !== 'image_gen')
      ) {
        setActiveSubTab('compact_all');
      }
    }
  }, [allowVideoRender, activeSubTab, activeAgentId]);

  const subTabVis = useMemo(
    () =>
      resolveMediaStudioSubTabVisibility({
        subTab: activeSubTab,
        activeAgentId,
        allowVideoRender
      }),
    [activeSubTab, activeAgentId, allowVideoRender]
  );

  const showAdvancedSettingsBody =
    activeSubTab === 'drive_storage' || isAdvancedSettingsOpen;

  const studioScriptSyncStatus = useMemo(
    () =>
      computeItemScriptSyncStatus({
        item,
        outputs: allItemOutputs,
        mediaAssets: assets
      }),
    [item, allItemOutputs, assets]
  );

  const studioSyncBanner = useMemo(
    () =>
      resolveMediaStudioSyncBannerState({
        activeAgentId,
        activeOutput,
        allItemOutputs,
        scriptSyncStatus: studioScriptSyncStatus,
        suppressStepResyncBanner: suppressStepSyncBanner
      }),
    [
      activeAgentId,
      activeOutput,
      allItemOutputs,
      studioScriptSyncStatus,
      suppressStepSyncBanner
    ]
  );

  return (
    <div
      data-testid={`media-studio-workspace-${activeAgentId}`}
      className="mt-4 border-t border-slate-200/90 dark:border-[#2A3240]/90 pt-4 space-y-4 min-w-0 @container"
    >
      {hasHydratedAssets && studioSyncBanner.show && (
        <div
          data-testid={`media-studio-script-sync-banner-${activeAgentId}`}
          data-sync-mode={studioSyncBanner.mode}
          className="rounded-xl border border-amber-200/90 dark:border-amber-500/35 bg-amber-50/85 dark:bg-amber-950/25 px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-amber-950 dark:text-amber-200">
                {studioSyncBanner.headlineVi}
              </div>
              <p className="text-[11px] text-amber-900/90 dark:text-amber-300/85 mt-0.5 leading-relaxed">
                {studioSyncBanner.detailVi}
              </p>
            </div>
          </div>

          {studioSyncBanner.showResyncAgentButton && onRequestResyncStep && (
            <button
              type="button"
              data-testid={`media-studio-resync-btn-${activeAgentId}`}
              onClick={() =>
                onRequestResyncStep(
                  activeAgentId,
                  studioSyncBanner.suggestedSyncNoteVi
                )
              }
              className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-xs font-medium text-white transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{studioSyncBanner.resyncButtonLabelVi}</span>
            </button>
          )}
        </div>
      )}

      {/* THANH PHÂN ĐOẠN MEDIA STUDIO CHUẨN LINEAR (1 TẦNG DUY NHẤT, CHẠM THOẢI MÁI 42PX TRÊN MOBILE) */}
      <div
        ref={subTabStripRef}
        data-testid="media-studio-subtabs"
        className="flex items-center gap-1 p-1 rounded-lg bg-slate-100/90 dark:bg-[#1F2631]/90 border border-slate-200/80 dark:border-[#2A3240]/80 overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden min-w-0"
      >
        <button
          type="button"
          data-subtab-active={activeSubTab === 'compact_all' ? 'true' : 'false'}
          data-testid="media-studio-subtab-compact_all"
          onClick={() => setActiveSubTab('compact_all')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[42px] sm:min-h-[34px] rounded-md text-xs whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30 ${
            activeSubTab === 'compact_all'
              ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 font-semibold shadow-2xs ring-1 ring-slate-200/90 dark:ring-[#394457]'
              : 'text-slate-600 dark:text-slate-400 font-medium hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          <Layers
            className={`w-3.5 h-3.5 shrink-0 ${
              activeSubTab === 'compact_all' ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'
            }`}
          />
          <span>Tổng quan</span>
        </button>

        {(activeAgentId === 'image_gen' || activeAgentId === 'video_gen') && (
          <button
            type="button"
            data-subtab-active={activeSubTab === 'slots_prompts' ? 'true' : 'false'}
            data-testid="media-studio-subtab-slots_prompts"
            onClick={() => setActiveSubTab('slots_prompts')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[42px] sm:min-h-[34px] rounded-md text-xs whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30 ${
              activeSubTab === 'slots_prompts'
                ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 font-semibold shadow-2xs ring-1 ring-slate-200/90 dark:ring-[#394457]'
                : 'text-slate-600 dark:text-slate-400 font-medium hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <Sparkles
              className={`w-3.5 h-3.5 shrink-0 ${
                activeSubTab === 'slots_prompts' ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'
              }`}
            />
            <span className="sm:hidden tabular-nums">Prompt ({assets.length})</span>
            <span className="hidden sm:inline tabular-nums">Prompt & Tài sản ({assets.length})</span>
          </button>
        )}

        {subTabVis.showCanvasOrTimelineSubTab && (
          <button
            type="button"
            data-subtab-active={activeSubTab === 'studio_canvas_timeline' ? 'true' : 'false'}
            data-testid="media-studio-subtab-studio_canvas_timeline"
            onClick={() => setActiveSubTab('studio_canvas_timeline')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[42px] sm:min-h-[34px] rounded-md text-xs whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30 ${
              activeSubTab === 'studio_canvas_timeline'
                ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 font-semibold shadow-2xs ring-1 ring-slate-200/90 dark:ring-[#394457]'
                : 'text-slate-600 dark:text-slate-400 font-medium hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {activeAgentId === 'image_gen' ? (
              <>
                <Type
                  className={`w-3.5 h-3.5 shrink-0 ${
                    activeSubTab === 'studio_canvas_timeline' ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'
                  }`}
                />
                <span>Canvas Tiếng Việt</span>
              </>
            ) : activeAgentId === 'video_edit' ? (
              <>
                <Film
                  className={`w-3.5 h-3.5 shrink-0 ${
                    activeSubTab === 'studio_canvas_timeline' ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'
                  }`}
                />
                <span>Bàn dựng Video</span>
              </>
            ) : (
              <>
                <Film
                  className={`w-3.5 h-3.5 shrink-0 ${
                    activeSubTab === 'studio_canvas_timeline' ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'
                  }`}
                />
                <span>Timeline & .SRT</span>
              </>
            )}
          </button>
        )}

        <button
          type="button"
          data-subtab-active={activeSubTab === 'cleanframe_studio' ? 'true' : 'false'}
          data-testid="media-studio-subtab-cleanframe_studio"
          onClick={() => setActiveSubTab('cleanframe_studio')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[42px] sm:min-h-[34px] rounded-md text-xs whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30 ${
            activeSubTab === 'cleanframe_studio'
              ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 font-semibold shadow-2xs ring-1 ring-slate-200/90 dark:ring-[#394457]'
              : 'text-slate-600 dark:text-slate-400 font-medium hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          <ImageIcon
            className={`w-3.5 h-3.5 shrink-0 ${
              activeSubTab === 'cleanframe_studio' ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'
            }`}
          />
          <span>CleanFrame</span>
        </button>

        {subTabVis.showPhonicSubTab && (
          <button
            type="button"
            data-subtab-active={activeSubTab === 'phonic_studio' ? 'true' : 'false'}
            data-testid="media-studio-subtab-phonic_studio"
            onClick={() => setActiveSubTab('phonic_studio')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[42px] sm:min-h-[34px] rounded-md text-xs whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30 ${
              activeSubTab === 'phonic_studio'
                ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 font-semibold shadow-2xs ring-1 ring-slate-200/90 dark:ring-[#394457]'
                : 'text-slate-600 dark:text-slate-400 font-medium hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <Volume2
              className={`w-3.5 h-3.5 shrink-0 ${
                activeSubTab === 'phonic_studio' ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'
              }`}
            />
            <span>Phonic Studio</span>
          </button>
        )}

        <button
          type="button"
          data-subtab-active={activeSubTab === 'drive_storage' ? 'true' : 'false'}
          data-testid="media-studio-subtab-drive_storage"
          onClick={() => setActiveSubTab('drive_storage')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[42px] sm:min-h-[34px] rounded-md text-xs whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30 ${
            activeSubTab === 'drive_storage'
              ? 'bg-white dark:bg-[#262F3F] text-slate-900 dark:text-slate-100 font-semibold shadow-2xs ring-1 ring-slate-200/90 dark:ring-[#394457]'
              : 'text-slate-600 dark:text-slate-400 font-medium hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          <FolderOpen
            className={`w-3.5 h-3.5 shrink-0 ${
              activeSubTab === 'drive_storage' ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'
            }`}
          />
          <span className="sm:hidden tabular-nums">
            Drive ({driveSyncSummary.syncedCount}/{driveSyncSummary.totalCount})
          </span>
          <span className="hidden sm:inline tabular-nums">
            Google Drive ({driveSyncSummary.syncedCount}/{driveSyncSummary.totalCount})
          </span>
        </button>
      </div>

      {/* STUDIO TÍCH HỢP 1: CLEANFRAME STUDIO (TẠO ẢNH & MOTION PROMPT SẠCH KHÔNG CHỮ) */}
      {subTabVis.showCleanFrameSection && (
        <CleanFrameStudioPanel
          ownerId={uid}
          channel={channel}
          item={item}
          imageOutput={imageOutput}
          videoOutput={allowVideoRender ? effectiveVideoOutput : null}
          staleVideoWarningVi={allowVideoRender ? videoStaleness.reasonVi : null}
          scriptOutput={scriptOutput}
          assets={assets}
          channelCharacters={channelCharacters}
          onSaveCharacter={onSaveCharacter}
          onDeleteCharacter={onDeleteCharacter}
          channelLocations={channelLocations}
          onSaveLocation={onSaveLocation}
          onDeleteLocation={onDeleteLocation}
          styleLock={styleLock}
          onSaveStyleLock={onSaveStyleLock}
          allowVideoRender={allowVideoRender}
          allowGeminiImageApi={modeRules.paths.image === 'api'}
          resolveAssetPreviewUrl={resolveAssetPreviewUrl}
          onRegisterAssetWithBlob={registerLocalAssetWithBlob}
          onOpenCanvasForSlot={(slotKey) => {
            setSelectedSlotKey(slotKey);
            setActiveSubTab('studio_canvas_timeline');
          }}
          onOpenLightbox={(asset) => void handleOpenMediaPreviewLightbox(asset)}
          onLedgerSpendUpdate={setSpentThisMonthUsd}
          onStatusBanner={setStatusBanner}
        />
      )}

      {/* STUDIO TÍCH HỢP 1B: VIDEO CONTINUITY STUDIO (OMNI FLASH <= 6 ẢNH THAM CHIẾU & GOOGLE FLOW PACK) */}
      {allowVideoRender &&
        activeAgentId === 'video_gen' &&
        (subTabVis.showPromptPackSection || activeSubTab === 'compact_all') && (
          <VideoContinuityStudioSection
            channel={channel}
            item={item}
            imageOutput={imageOutput}
            videoOutput={effectiveVideoOutput}
            staleVideoWarningVi={videoStaleness.reasonVi}
            assets={assets}
            channelCharacters={channelCharacters}
            allowVideoApi={modeRules.paths.video === 'api'}
            resolveAssetPreviewUrl={resolveAssetPreviewUrl}
            onRegisterAssetWithBlob={registerLocalAssetWithBlob}
            onLedgerSpendUpdate={setSpentThisMonthUsd}
            onStatusBanner={setStatusBanner}
          />
        )}

      {/* STUDIO TÍCH HỢP 2: PHONIC STUDIO (CHỈ HIỆN VỚI NỘI DUNG VIDEO — TẠO GIỌNG ĐỌC TTS & NHẠC NỀN BGM) */}
      {allowVideoRender && subTabVis.showPhonicSection && (
        <PhonicStudioPanel
          channel={channel}
          item={item}
          videoOutput={videoOutput}
          scriptOutput={scriptOutput}
          imageOutput={imageOutput}
          channelCharacters={channelCharacters}
          onSaveCharacter={onSaveCharacter}
          assets={assets}
          allowVideoRender={allowVideoRender}
          allowGeminiVoiceApi={modeRules.paths.voice === 'api'}
          allowLyriaMusicApi={modeRules.paths.music === 'api'}
          onRegisterAssetWithBlob={registerLocalAssetWithBlob}
          onLedgerSpendUpdate={setSpentThisMonthUsd}
          onStatusBanner={setStatusBanner}
        />
      )}

      {/* THANH THU GỌN CÀI ĐẶT NÂNG CAO & GOOGLE DRIVE (GIỮ KHÔNG GIAN LÀM VIỆC SẠCH THOÁNG) */}
      {(subTabVis.showModeAndToolsSection || subTabVis.showDriveHierarchySection) &&
        activeSubTab !== 'drive_storage' && (
          <div className="rounded-lg border border-slate-200/90 dark:border-[#2A3240]/90 bg-slate-50/70 dark:bg-[#1C222D]/70 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <button
              type="button"
              data-testid="media-advanced-settings-toggle"
              aria-expanded={isAdvancedSettingsOpen}
              onClick={() =>
                setIsAdvancedSettingsOpen((prev) => {
                  const next = !prev;
                  setUserAdvancedSettingsPref(next);
                  return next;
                })
              }
              className="flex items-center gap-2 text-left min-w-0 flex-1 group"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 group-hover:text-blue-600 shrink-0 transition-colors" />
              <span className="font-medium text-slate-800 dark:text-slate-200 group-hover:text-slate-900 whitespace-nowrap">
                Cài đặt nâng cao & Google Drive
              </span>
              <span className="hidden sm:inline text-slate-300" aria-hidden="true">
                ·
              </span>
              <span className="hidden sm:inline text-[11px] text-slate-500 dark:text-[#8B98AB] truncate tabular-nums">
                {modeRules.nameVi} · ${spentThisMonthUsd.toFixed(3)}/${monthlyCapUsd.toFixed(2)} · Drive{' '}
                {driveSyncSummary.syncedCount}/{driveSyncSummary.totalCount}
              </span>
            </button>

            <div className="flex items-center gap-2 shrink-0">
              {driveSyncSummary.totalCount > 0 &&
                driveSyncSummary.pendingCount + driveSyncSummary.failedCount > 0 && (
                  <button
                    type="button"
                    disabled={isSyncingAllToDrive}
                    onClick={() => void handleSyncAllItemAssetsToDrive()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    <FolderSync className="w-3 h-3 shrink-0" />
                    <span>
                      Đồng bộ ({driveSyncSummary.pendingCount + driveSyncSummary.failedCount})
                    </span>
                  </button>
                )}
              <button
                type="button"
                onClick={() =>
                  setIsAdvancedSettingsOpen((prev) => {
                    const next = !prev;
                    setUserAdvancedSettingsPref(next);
                    return next;
                  })
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-white dark:hover:bg-[#1F2631] border border-transparent hover:border-slate-200 transition-colors whitespace-nowrap"
              >
                <span>{isAdvancedSettingsOpen ? 'Thu gọn' : 'Mở rộng'}</span>
                {isAdvancedSettingsOpen ? (
                  <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                )}
              </button>
            </div>
          </div>
        )}

      {/* 1. BỘ CHỌN 5 CHẾ ĐỘ SẢN XUẤT & CHI PHÍ (CHỈ HIỆN KHI MỞ CÀI ĐẶT NÂNG CAO HOẶC TAB GOOGLE DRIVE) */}
      {subTabVis.showModeAndToolsSection && showAdvancedSettingsBody && (
      <div className="rounded-xl border border-slate-200 dark:border-[#2A3240] bg-slate-50/50 dark:bg-[#1C222D]/50 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Chế độ sản xuất & Ngân sách Media
            </h4>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono tabular-nums text-[11px] font-medium text-slate-600 dark:text-slate-400">
              Chi tháng này: <strong className="text-slate-900 dark:text-slate-100">${spentThisMonthUsd.toFixed(3)}</strong> / ${monthlyCapUsd.toFixed(2)}
            </span>
            {driveSessionStatus.phase !== 'disconnected' && (
              <span
                data-testid="media-studio-drive-session-badge"
                className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${
                  driveSessionStatus.phase === 'expiring_soon'
                    ? 'text-amber-700 dark:text-amber-300'
                    : driveSessionStatus.phase === 'expired'
                      ? 'text-rose-700 dark:text-rose-300'
                      : 'text-emerald-700 dark:text-emerald-300'
                }`}
              >
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span>
                  {driveSessionStatus.phase === 'expiring_soon'
                    ? `Phiên sắp hết hạn (${driveSessionStatus.formattedRemainingVi})`
                    : driveSessionStatus.phase === 'expired'
                      ? 'Phiên đã hết hạn'
                      : `Drive ${driveSessionStatus.formattedRemainingVi}`}
                </span>
              </span>
            )}
            {(driveSessionStatus.expiringSoon || driveSessionStatus.expiredAfterConnect) && (
              <button
                type="button"
                data-testid="media-studio-refresh-drive-btn"
                disabled={isRefreshingDriveSession}
                onClick={() => void handleRefreshGoogleDriveSession()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-amber-600 hover:bg-amber-700 text-white transition-colors disabled:opacity-60"
              >
                <RefreshCw className={`w-3 h-3 ${isRefreshingDriveSession ? 'animate-spin' : ''}`} />
                <span>{isRefreshingDriveSession ? 'Đang gia hạn...' : 'Làm mới phiên'}</span>
              </button>
            )}
            <button
              type="button"
              data-testid="connect-google-drive-btn"
              onClick={() => void handleConnectGoogleDrive()}
              className={`w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                driveConnected
                  ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/35 hover:bg-emerald-100 dark:hover:bg-emerald-500/25'
                  : 'bg-blue-600 text-white hover:bg-blue-700'
              }`}
            >
              <CloudUpload className="w-3.5 h-3.5 shrink-0" />
              <span>
                {driveConnected
                  ? 'Đã kết nối Google Drive (2TB)'
                  : 'Kết nối Google Drive (drive.file)'}
              </span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
          <div className="md:col-span-6 min-w-0">
            <label
              htmlFor={`prod-mode-select-${activeAgentId}`}
              className="sr-only"
            >
              Chế độ sản xuất của kênh "{channel.name}":
            </label>
            <select
              id={`prod-mode-select-${activeAgentId}`}
              data-testid="production-mode-select"
              value={productionMode}
              onChange={(e) => void handleModeChange(e.target.value as ProductionModeId)}
              className="w-full min-h-[42px] sm:min-h-[36px] min-w-0 max-w-full px-2.5 py-1.5 text-xs font-semibold bg-white dark:bg-[#161B22] border border-indigo-300 dark:border-indigo-500/45 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 truncate"
            >
              {Object.values(PRODUCTION_MODES_CONFIG).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.nameVi} (~${m.estimatedSingleVideoUsd.toFixed(3)}/video · ~$
                  {m.estimatedMonthlyUsd30Videos.toFixed(2)}/30 video)
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-6 text-[11px] text-slate-700 dark:text-slate-300 bg-white/90 dark:bg-[#161B22]/90 rounded-lg px-2.5 py-1.5 border border-indigo-100 dark:border-indigo-500/35 flex flex-wrap items-center justify-between gap-1.5 min-w-0" title={modeRules.taglineVi}>
            <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1 shrink-0">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Đường đi:</span>
            </div>
            <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#1F2631] text-[10px] font-mono min-w-0 max-w-full [overflow-wrap:anywhere] whitespace-normal sm:truncate">
              {allowVideoRender ? (
                <>
                  Ảnh: {modeRules.paths.image === 'manual' ? 'AI Pro' : 'API'} · TTS:{' '}
                  {modeRules.paths.voice === 'manual' ? 'Thủ công' : 'API'} · Nhạc:{' '}
                  {modeRules.paths.music === 'manual' ? 'AI Pro' : 'API'} · Video:{' '}
                  {modeRules.paths.video === 'manual' ? 'Google Flow' : 'API'}
                </>
              ) : (
                <>
                  Ảnh: {modeRules.paths.image === 'manual' ? 'Google AI Pro' : 'API'} · Nội dung{' '}
                  {mediaKind.category === 'text' ? 'Văn bản' : 'Ảnh tĩnh'}
                </>
              )}
            </span>
          </div>
        </div>

        {/* Nút mở nhanh bộ công cụ trong gói Google AI Pro (ẩn Google Flow với nội dung ảnh/văn bản) */}
        {(() => {
          const visibleTools = allowVideoRender
            ? MANUAL_TOOL_LINKS
            : MANUAL_TOOL_LINKS.filter((t) => t.id !== 'google_flow');
          return (
            <div
              className={`grid gap-1.5 ${
                visibleTools.length <= 3 ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-2 sm:grid-cols-4'
              }`}
            >
              {visibleTools.map((tool) => (
                <a
                  key={tool.id}
                  href={tool.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={tool.badgeVi}
                  className="group flex items-center justify-between gap-1 px-2 py-1 rounded-lg bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] hover:border-indigo-400 transition-colors"
                >
                  <span className="text-[11px] font-bold text-slate-900 dark:text-slate-100 group-hover:text-indigo-600 truncate">
                    {tool.name}
                  </span>
                  <ExternalLink className="w-3 h-3 text-slate-400 dark:text-slate-500 group-hover:text-indigo-600 shrink-0" />
                </a>
              ))}
            </div>
          );
        })()}
      </div>
      )}

      {statusBanner && (
        <div
          className={`p-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
            statusBanner.type === 'error'
              ? 'bg-rose-50 dark:bg-rose-500/15 border-rose-200 dark:border-rose-500/35 text-rose-800 dark:text-rose-300'
              : statusBanner.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/35 text-emerald-900 dark:text-emerald-200'
                : 'bg-sky-50 dark:bg-sky-500/15 border-sky-200 dark:border-sky-500/35 text-sky-900 dark:text-sky-200'
          }`}
        >
          <span>{statusBanner.text}</span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-[11px] font-semibold underline shrink-0"
          >
            Đóng
          </button>
        </div>
      )}

      {/* 1A. BẢNG ĐỒNG BỘ & CÂY THƯ MỤC 4 TẦNG GOOGLE DRIVE (CHỈ HIỆN KHI MỞ CÀI ĐẶT NÂNG CAO HOẶC TAB GOOGLE DRIVE) */}
      {subTabVis.showDriveHierarchySection && showAdvancedSettingsBody && (
      <div
        data-testid="drive-sync-hierarchy-panel"
        className="rounded-xl border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] p-3.5 space-y-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <FolderOpen className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <h5 className="font-semibold text-slate-900 dark:text-slate-100">
              Google Drive (4 tầng)
            </h5>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span
              data-testid="drive-sync-overall-badge"
              className={`font-medium ${
                driveSyncSummary.totalCount === 0
                  ? 'text-slate-500 dark:text-[#8B98AB]'
                  : driveSyncSummary.allSynced
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : driveSyncSummary.failedCount > 0
                      ? 'text-rose-700 dark:text-rose-300'
                      : 'text-amber-700 dark:text-amber-300'
              }`}
            >
              {driveSyncSummary.totalCount === 0
                ? 'Chưa có tệp'
                : driveSyncSummary.allSynced
                  ? `Đã đồng bộ (${driveSyncSummary.syncedCount}/${driveSyncSummary.totalCount})`
                  : `Đã lưu ${driveSyncSummary.syncedCount}/${driveSyncSummary.totalCount} · Chờ ${driveSyncSummary.pendingCount + driveSyncSummary.failedCount}`}
            </span>
            <span aria-hidden="true" className="text-slate-300 hidden sm:inline">·</span>
            <span
              data-testid="drive-sync-status-prefix-badge"
              title={driveSyncSummary.statusLabelVi}
              className="hidden sm:inline font-mono text-[11px] text-slate-600 dark:text-slate-400"
            >
              {driveSyncSummary.statusShortLabelVi}
            </span>
            <span aria-hidden="true" className="text-slate-300 hidden md:inline">·</span>
            <span
              data-testid="drive-sync-storage-quota-badge"
              title={`Tổng dung lượng ngày này: ${driveSyncSummary.formattedTotalSizeVi} / Hạn mức dự án ${driveSyncSummary.formattedStorageQuotaVi}`}
              className="hidden md:inline font-mono tabular-nums text-[11px] text-slate-500 dark:text-[#8B98AB]"
            >
              {driveSyncSummary.formattedTotalSizeVi} / {driveSyncSummary.formattedStorageQuotaVi} ({driveSyncSummary.formattedQuotaUsagePercentVi})
            </span>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 w-full sm:w-auto">
            <button
              type="button"
              data-testid="toggle-drive-details-btn"
              onClick={() => setShowDriveDetails((prev) => !prev)}
              className="justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[38px] sm:min-h-[30px] rounded-lg bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-[#2A3240] text-[11px] font-semibold transition-colors"
            >
              <span>{showDriveDetails ? 'Thu gọn đường dẫn' : 'Chi tiết đường dẫn'}</span>
              {showDriveDetails ? (
                <ChevronUp className="w-3 h-3 shrink-0" />
              ) : (
                <ChevronDown className="w-3 h-3 shrink-0" />
              )}
            </button>
            {driveSyncSummary.channelFolderWebViewLink && (
              <a
                href={driveSyncSummary.channelFolderWebViewLink}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="open-drive-channel-folder-link"
                className="justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[38px] sm:min-h-[30px] rounded-lg bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-[#394457] text-[11px] font-semibold transition-colors"
              >
                <FolderOpen className="w-3 h-3 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span>Folder Kênh</span>
                <ExternalLink className="w-2.5 h-2.5 text-slate-400 dark:text-slate-500 shrink-0" />
              </a>
            )}
            {driveSyncSummary.dayFolderWebViewLink && (
              <a
                href={driveSyncSummary.dayFolderWebViewLink}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="open-drive-day-folder-link"
                className="justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[38px] sm:min-h-[30px] rounded-lg bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 text-indigo-900 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-500/35 text-[11px] font-semibold transition-colors"
              >
                <FolderOpen className="w-3 h-3 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span>Folder Ngày ({driveSyncSummary.dateFolderName})</span>
                <ExternalLink className="w-2.5 h-2.5 text-indigo-500 shrink-0" />
              </a>
            )}
            {driveSyncSummary.syncedCount > 0 && (
              <button
                type="button"
                data-testid="verify-item-drive-btn"
                disabled={isVerifyingDriveRemote || isSyncingAllToDrive}
                onClick={() => void handleVerifyItemDriveFiles()}
                title="Kiểm tra xem các tệp & thư mục của ngày này còn tồn tại trên Google Drive hay đã bị xóa"
                className="justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[38px] sm:min-h-[30px] rounded-lg bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] disabled:opacity-60 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-[#2A3240] text-[11px] font-semibold transition-colors"
              >
                <RefreshCw className={`w-3 h-3 text-indigo-600 dark:text-indigo-400 shrink-0 ${isVerifyingDriveRemote ? 'animate-spin' : ''}`} />
                <span>{isVerifyingDriveRemote ? 'Đang kiểm tra...' : 'Kiểm tra Drive'}</span>
              </button>
            )}
            <button
              type="button"
              data-testid="open-item-drive-audit-btn"
              disabled={isAuditingItemDrive || isSyncingAllToDrive}
              aria-expanded={showItemAuditPanel}
              onClick={() => {
                if (showItemAuditPanel) {
                  setShowItemAuditPanel(false);
                } else {
                  void handleRunItemDriveAudit(false);
                }
              }}
              title="Mở bảng chẩn đoán đối soát 3 tầng (Google Drive, Firestore, IndexedDB) cho từng tệp của ngày lịch này"
              className={`justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[38px] sm:min-h-[30px] rounded-lg border text-[11px] font-semibold transition-colors ${
                showItemAuditPanel
                  ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                  : 'bg-white dark:bg-[#161B22] hover:bg-slate-100 dark:hover:bg-[#252E3D] text-slate-800 dark:text-slate-200 border-slate-300 dark:border-[#394457]'
              }`}
            >
              {isAuditingItemDrive ? (
                <Loader2 className="w-3 h-3 animate-spin shrink-0" />
              ) : (
                <ShieldCheck className={`w-3 h-3 shrink-0 ${showItemAuditPanel ? 'text-white' : 'text-indigo-600 dark:text-indigo-400'}`} />
              )}
              <span>{showItemAuditPanel ? 'Ẩn đối soát' : 'Chẩn đoán & Đối soát'}</span>
            </button>
            <button
              type="button"
              data-testid="sync-all-drive-btn"
              disabled={isSyncingAllToDrive || driveSyncSummary.totalCount === 0}
              onClick={() => void handleSyncAllItemAssetsToDrive()}
              className="col-span-2 sm:col-span-1 w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 dark:disabled:bg-[#232B39] disabled:text-slate-500 dark:disabled:text-slate-500 disabled:cursor-not-allowed text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              {isSyncingAllToDrive ? (
                <Loader2 className="w-3 h-3 animate-spin shrink-0" />
              ) : (
                <FolderSync className="w-3 h-3 shrink-0" />
              )}
              <span>
                {isSyncingAllToDrive
                  ? 'Đang đồng bộ...'
                  : driveSyncSummary.pendingCount + driveSyncSummary.failedCount > 0
                    ? `Đồng bộ Drive (${driveSyncSummary.pendingCount + driveSyncSummary.failedCount} chờ)`
                    : `Đồng bộ tất cả (${driveSyncSummary.totalCount})`}
              </span>
            </button>
          </div>
        </div>

        {/* Bảng Chẩn đoán Đối soát Từng Tệp & Sửa tự động 1 chạm trong Media Studio */}
        {showItemAuditPanel && (
          <DriveSyncAuditPanel
            viewContext="media_studio"
            channelName={`${channel.name} · Ngày ${item.day}`}
            report={itemAuditReport}
            isAuditing={isAuditingItemDrive}
            isAutoHealing={isAutoHealingItemDrive}
            healingAssetId={healingItemAssetId}
            mergingFolderKey={mergingItemFolderKey}
            feedbackMessage={itemAuditFeedback}
            onRunAudit={(promptConsent) => void handleRunItemDriveAudit(Boolean(promptConsent))}
            onAutoHealAll={() => void handleAutoHealItemAudit()}
            onHealRow={(row) => void handleHealSingleItemAuditRow(row)}
            onConfirmMergeDuplicateGroup={handleConfirmMergeItemDuplicateGroup}
            onClose={() => setShowItemAuditPanel(false)}
          />
        )}

        {/* Thanh tiến trình tải tệp lên (Progress Bar) & Thời gian hoàn tất dự kiến (ETA) */}
        <DriveUploadProgressBar
          channelId={channel.id}
          channelName={channel.name}
          itemId={item.id}
          context="media_studio"
          assets={assets}
          onTriggerRealSync={() => void handleSyncAllItemAssetsToDrive()}
          isExternalSyncing={isSyncingAllToDrive || Boolean(busySlotKey)}
        />

        {/* Sơ đồ Đường dẫn Chuẩn hóa: Tên_Dự_Án_Kênh / YYYY-MM-DD / Loại_Tệp (1 dòng gọn, không lồng pill) */}
        <div
          data-testid="drive-hierarchy-breadcrumb"
          className="rounded-lg bg-slate-50/80 dark:bg-[#1C222D]/80 border border-slate-200 dark:border-[#2A3240] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-[11px] text-slate-600 dark:text-slate-400 min-w-0 tabular-nums">
            <FolderOpen className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
            <span className="text-slate-500 dark:text-[#8B98AB]">
              {driveSyncSummary.rootFolderName}
            </span>
            <span aria-hidden="true" className="text-slate-300">
              /
            </span>
            <span
              data-testid="drive-hierarchy-channel-folder"
              className="font-semibold text-slate-900 dark:text-slate-100"
              title={`Dung lượng kênh: ${driveSyncSummary.formattedTotalSizeVi} / ${driveSyncSummary.formattedStorageQuotaVi}`}
            >
              {driveSyncSummary.channelFolderName}
            </span>
            <span aria-hidden="true" className="text-slate-300">
              /
            </span>
            <span
              data-testid="drive-hierarchy-day-folder"
              className="font-semibold text-indigo-700 dark:text-indigo-300"
            >
              {driveSyncSummary.dateFolderName}
            </span>
            {showDriveDetails && (
              <>
                <span aria-hidden="true" className="text-slate-300">
                  /
                </span>
                <span className="text-slate-700 dark:text-slate-300 font-medium">
                  {driveSyncSummary.statusPrefix}_Loại_Tệp
                </span>
                <span aria-hidden="true" className="text-slate-300">
                  /
                </span>
                <span className="text-slate-500 dark:text-[#8B98AB]">
                  Ngay{String(item.day).padStart(2, '0')}_...
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[10px] font-semibold">
            <span className="text-slate-700 dark:text-slate-300">
              Tổng: <strong>{driveSyncSummary.totalCount}</strong> ({driveSyncSummary.formattedTotalSizeVi})
            </span>
            <span className="text-emerald-700 dark:text-emerald-300">
              Đã lưu: <strong>{driveSyncSummary.syncedCount}</strong> ({driveSyncSummary.formattedSyncedSizeVi})
            </span>
            <span className="text-amber-700 dark:text-amber-300">
              Chờ tải: <strong>{driveSyncSummary.pendingCount}</strong> ({driveSyncSummary.formattedPendingSizeVi})
            </span>
            {driveSyncSummary.uploadingCount > 0 && (
              <span className="text-indigo-700 dark:text-indigo-300">
                Đang tải: <strong>{driveSyncSummary.uploadingCount}</strong>
              </span>
            )}
            {driveSyncSummary.failedCount > 0 && (
              <span className="text-rose-700 dark:text-rose-300">
                Lỗi: <strong>{driveSyncSummary.failedCount}</strong>
              </span>
            )}
          </div>
        </div>

        {/* Lưới Thư mục Loại tệp (Tầng 3 & Tầng 4) — ẩn các thư mục Video/Âm thanh/Phụ đề trống với nội dung Ảnh */}
        {(() => {
          const visibleDriveFolders = allowVideoRender
            ? driveSyncSummary.folders
            : driveSyncSummary.folders.filter(
                (fg) => fg.meta.key === '01_Hinh_Anh' || fg.totalCount > 0
              );
          return (
        <div
          className={`grid gap-2 ${
            visibleDriveFolders.length <= 1
              ? 'grid-cols-1'
              : 'grid-cols-1 sm:grid-cols-2 @5xl:grid-cols-4 2xl:grid-cols-4'
          }`}
        >
          {visibleDriveFolders.map((folderGroup) => (
            <div
              key={folderGroup.meta.key}
              data-testid={`drive-type-folder-card-${folderGroup.meta.key}`}
              className={`rounded-lg border p-2 flex flex-col justify-between space-y-1.5 ${
                folderGroup.totalCount > 0
                  ? 'border-indigo-200 dark:border-indigo-500/35 bg-indigo-50/25 dark:bg-indigo-500/15'
                  : 'border-slate-200 dark:border-[#2A3240] bg-slate-50/60 dark:bg-[#1C222D]/60'
              }`}
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-900 dark:text-slate-100 min-w-0">
                    <FolderOpen className="w-3 h-3 text-indigo-600 dark:text-indigo-400 shrink-0" />
                    <span className="truncate" title={folderGroup.meta.labelVi}>
                      {folderGroup.meta.shortLabelVi}
                    </span>
                  </span>
                  <span
                    className={`px-1.5 py-0.2 rounded text-[9px] font-semibold shrink-0 border ${
                      folderGroup.totalCount === 0
                        ? 'bg-slate-100 dark:bg-[#1F2631] text-slate-600 dark:text-slate-400 border-slate-200 dark:border-[#2A3240]'
                        : folderGroup.syncedCount === folderGroup.totalCount
                          ? 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-900 dark:text-emerald-200 border-emerald-300 dark:border-emerald-500/45'
                          : 'bg-amber-100 dark:bg-amber-500/20 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-500/45'
                    }`}
                  >
                    {folderGroup.syncedCount}/{folderGroup.totalCount} Drive
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <code
                    data-testid={`drive-type-folder-prefixed-${folderGroup.meta.key}`}
                    title={`statusPrefix=${folderGroup.statusPrefix}`}
                    className="px-1 py-0.2 rounded bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/35 font-mono text-[9px] font-bold text-indigo-900 dark:text-indigo-200 truncate max-w-full"
                  >
                    📁 {folderGroup.prefixedTypeFolderName}
                  </code>
                  <span
                    data-testid={`drive-type-folder-storage-${folderGroup.meta.key}`}
                    className="px-1 py-0.2 rounded bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] font-mono text-[9px] font-bold text-indigo-950 dark:text-indigo-200"
                    title={`Dung lượng thư mục ${folderGroup.prefixedTypeFolderName}: ${folderGroup.formattedTotalSizeVi} / Hạn mức ${folderGroup.formattedFolderQuotaVi} (${folderGroup.formattedQuotaUsagePercentVi})`}
                  >
                    💾 {folderGroup.formattedTotalSizeVi} / {folderGroup.formattedFolderQuotaVi} (
                    {folderGroup.formattedQuotaUsagePercentVi})
                  </span>
                </div>

                {/* Thanh hạn mức lưu trữ của từng thư mục con */}
                <div className="space-y-0.5">
                  <div className="w-full h-1 rounded-full bg-slate-200/80 dark:bg-[#2A3240]/80 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        folderGroup.totalSizeBytes === 0
                          ? 'bg-slate-300'
                          : folderGroup.quotaHealth === 'critical'
                            ? 'bg-rose-600'
                            : folderGroup.quotaHealth === 'warning'
                              ? 'bg-amber-500'
                              : 'bg-indigo-600'
                      }`}
                      style={{
                        width: `${
                          folderGroup.totalSizeBytes > 0
                            ? Math.max(6, Math.min(100, folderGroup.quotaUsagePercent || 6))
                            : 0
                        }%`
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-1 text-[9px] font-mono text-slate-500 dark:text-[#8B98AB]">
                    <span>
                      Drive: {folderGroup.formattedSyncedSizeVi} · Chờ: {folderGroup.formattedPendingSizeVi}
                    </span>
                    <span>
                      {folderGroup.totalSizeBytes > 0
                        ? `${folderGroup.shareOfChannelPercent}%`
                        : `Trống ${folderGroup.formattedRemainingQuotaVi}`}
                    </span>
                  </div>
                </div>

                {showDriveDetails && (
                  <p className="text-[10px] text-slate-500 dark:text-[#8B98AB] leading-snug">
                    {folderGroup.meta.descriptionVi}
                  </p>
                )}

                {folderGroup.assets.length > 0 ? (
                  <div className="space-y-1 pt-0.5">
                    {folderGroup.assets.map((asset) => {
                      const isUploadingThis =
                        busySlotKey === asset.slotKey || asset.driveSyncStatus === 'uploading';
                      return (
                        <div
                          key={asset.id}
                          data-testid={`drive-folder-file-row-${asset.slotKey}`}
                          className="rounded border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] p-1 text-[10px] space-y-0.5 min-w-0"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1 min-w-0">
                            <span
                              className="font-mono font-semibold text-slate-900 dark:text-slate-100 min-w-0 max-w-full [overflow-wrap:anywhere] leading-tight"
                              title={asset.driveFileName || asset.fileName}
                            >
                              📄 {asset.driveFileName || asset.fileName}
                            </span>
                            <span
                              data-testid={`drive-file-status-${asset.slotKey}`}
                              className={`px-1 py-0.2 rounded text-[9px] font-semibold shrink-0 border ${
                                asset.driveSyncStatus === 'synced'
                                  ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/35'
                                  : isUploadingThis
                                    ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 border-indigo-200 dark:border-indigo-500/35'
                                    : asset.driveSyncStatus === 'failed'
                                      ? 'bg-rose-50 dark:bg-rose-500/15 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-500/35'
                                      : 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/35'
                              }`}
                            >
                              {asset.driveSyncStatus === 'synced'
                                ? 'Đã lưu Drive'
                                : isUploadingThis
                                  ? 'Đang tải...'
                                  : asset.driveSyncStatus === 'failed'
                                    ? 'Lỗi đồng bộ'
                                    : 'Chờ đồng bộ'}
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-1 text-[9px] text-slate-500 dark:text-[#8B98AB]">
                            <span className="truncate" title={`Ô: ${asset.slotKey} · Gốc: ${asset.fileName}`}>
                              {asset.slotKey} ({(asset.sizeBytes / 1024).toFixed(1)} KB)
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {(asset.kind === 'image' || asset.kind === 'video') && (
                                <button
                                  type="button"
                                  data-testid={`drive-preview-file-btn-${asset.slotKey}`}
                                  aria-label={`Xem trước ${asset.fileName}`}
                                  onClick={() => void handleOpenMediaPreviewLightbox(asset)}
                                  className="text-sky-700 dark:text-sky-300 font-semibold hover:underline shrink-0"
                                >
                                  Xem trước
                                </button>
                              )}
                              {asset.driveSyncStatus === 'synced' && asset.driveWebViewLink ? (
                                <a
                                  href={asset.driveWebViewLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  data-testid={`drive-open-file-link-${asset.slotKey}`}
                                  className="inline-flex items-center gap-0.5 text-indigo-600 dark:text-indigo-400 font-semibold hover:underline shrink-0"
                                >
                                  <span>Mở file</span>
                                  <ExternalLink className="w-2.5 h-2.5" />
                                </a>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isUploadingThis}
                                  data-testid={`drive-sync-single-btn-${asset.slotKey}`}
                                  onClick={() => void handleSyncSingleAssetToDrive(asset)}
                                  className="text-indigo-700 dark:text-indigo-300 font-semibold hover:underline disabled:opacity-50 shrink-0"
                                >
                                  {asset.driveSyncStatus === 'failed' ? 'Thử lại' : 'Lưu lên Drive'}
                                </button>
                              )}
                            </div>
                          </div>

                          {asset.driveError && (
                            <div className="text-[9px] text-rose-700 dark:text-rose-300 flex items-center gap-1">
                              <AlertCircle className="w-2.5 h-2.5 shrink-0" />
                              <span className="truncate" title={asset.driveError}>
                                {asset.driveError}
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  showDriveDetails && (
                    <div className="rounded border border-dashed border-slate-200 dark:border-[#2A3240] bg-white/70 dark:bg-[#161B22]/70 p-1 text-center text-[9px] text-slate-400 dark:text-slate-500">
                      Trống ({folderGroup.meta.shortLabelVi})
                    </div>
                  )
                )}
              </div>

              {folderGroup.folderWebViewLink && (
                <div className="pt-1 border-t border-slate-200/80 dark:border-[#2A3240]/80 flex justify-end">
                  <a
                    href={folderGroup.folderWebViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[9px] font-semibold text-indigo-700 dark:text-indigo-300 hover:underline"
                  >
                    <span>Mở thư mục {folderGroup.meta.shortLabelVi}</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                </div>
              )}
            </div>
          ))}
        </div>
          );
        })()}
      </div>
      )}

      {/* 1B. THANH PREVIEW ĐỒNG NHẤT TÀI SẢN MEDIA ĐÃ NHẬP (ẢNH · ÂM THANH · VIDEO) HIỂN THỊ TỨC THÌ TẠI MỌI NƠI (6a, 6b, 7b) & BỀN VỮNG QUA RELOAD */}
      {subTabVis.showUnifiedPreviewSection && previewableMediaAssets.length > 0 && (
        <div
          data-testid={`unified-media-preview-strip-${activeAgentId}`}
          className="rounded-xl border border-emerald-200 dark:border-emerald-500/35 bg-emerald-50/40 dark:bg-emerald-500/15 p-2.5 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <h5 className="text-[11px] font-bold uppercase tracking-wider text-emerald-950 dark:text-emerald-200">
                Preview Tài sản Media đã nhập ({previewableMediaAssets.length} tệp)
              </h5>
              <span
                data-testid="media-persistence-badge"
                className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-100 dark:bg-emerald-500/20 text-emerald-900 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-500/45"
              >
                Đã lưu bền vững (IndexedDB)
              </span>
            </div>
            <span className="text-[10px] text-emerald-800 dark:text-emerald-300 font-medium hidden sm:inline">
              {allowVideoRender ? 'Đồng bộ tức thì giữa 6a · 6b · 7b' : 'Đồng bộ tức thì giữa 6a · 7b'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 @3xl:grid-cols-3 xl:grid-cols-3 gap-2">
            {previewableMediaAssets.map((asset) => {
              const pUrl = resolveAssetPreviewUrl(asset);
              const hierarchyPreview = buildDriveAssetHierarchyPreview({
                channelName: channel.name,
                day: item.day,
                topic: item.topic,
                kind: asset.kind,
                slotKey: asset.slotKey,
                originalFileName: asset.fileName
              });
              const targetFolderKey = asset.driveTypeFolderName || hierarchyPreview.typeFolderKey;
              const targetDriveFileName = asset.driveFileName || hierarchyPreview.driveFileName;
              const isUploadingCard =
                busySlotKey === asset.slotKey || asset.driveSyncStatus === 'uploading';

              return (
                <div
                  key={asset.id}
                  data-testid={`unified-preview-card-${asset.slotKey}`}
                  className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#262F3F] p-2 space-y-1.5 shadow-2xs"
                >
                  <div className="flex items-center justify-between gap-1 text-xs">
                    <span className="inline-flex items-center gap-1 font-bold text-slate-900 dark:text-slate-100 truncate">
                      {asset.kind === 'image' ? (
                        <ImageIcon className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400 shrink-0" />
                      ) : asset.kind === 'video' ? (
                        <Film className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      )}
                      <span className="truncate">{asset.slotKey}</span>
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <span
                        data-testid={`unified-preview-drive-badge-${asset.slotKey}`}
                        className={`px-1.5 py-0.2 rounded text-[9px] font-semibold border ${
                          asset.driveSyncStatus === 'synced'
                            ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/35'
                            : isUploadingCard
                              ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 border-indigo-200 dark:border-indigo-500/35'
                              : asset.driveSyncStatus === 'failed'
                                ? 'bg-rose-50 dark:bg-rose-500/15 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-500/35'
                                : 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/35'
                        }`}
                      >
                        {asset.driveSyncStatus === 'synced'
                          ? 'Đã lưu Drive'
                          : isUploadingCard
                            ? 'Đang tải...'
                            : asset.driveSyncStatus === 'failed'
                              ? 'Lỗi Drive'
                              : 'Chờ lưu Drive'}
                      </span>
                      <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-slate-100 dark:bg-[#1F2631] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-[#2A3240]">
                        {asset.kind === 'image'
                          ? 'Ảnh'
                          : asset.kind === 'video'
                            ? 'Video'
                            : 'Âm thanh'}
                      </span>
                      <button
                        type="button"
                        data-testid={`remove-media-asset-${asset.slotKey}`}
                        aria-label={`Xóa tệp ${asset.fileName} khỏi ô ${asset.slotKey}`}
                        title="Xóa tệp media khỏi ô này"
                        onClick={() => void handleRemoveMediaAsset(asset)}
                        className="p-0.5 rounded text-slate-400 dark:text-slate-500 hover:text-rose-600 dark:hover:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/15 transition-colors"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {pUrl ? (
                    asset.kind === 'image' ? (
                      <div className="relative rounded-md overflow-hidden bg-slate-900 flex items-center justify-center h-24 group">
                        <button
                          type="button"
                          aria-label={`Phóng to xem trước ảnh ${asset.fileName}`}
                          onClick={() => void handleOpenMediaPreviewLightbox(asset)}
                          className="w-full h-full flex items-center justify-center focus:outline-none focus:ring-2 focus:ring-indigo-400"
                        >
                          <img
                            src={pUrl}
                            alt={asset.fileName}
                            data-testid={`unified-preview-img-${asset.slotKey}`}
                            className="max-h-24 w-auto object-contain"
                          />
                        </button>
                        <button
                          type="button"
                          data-testid={`open-media-preview-btn-${asset.slotKey}`}
                          aria-label={`Xem lớn ảnh ${asset.fileName}`}
                          onClick={() => void handleOpenMediaPreviewLightbox(asset)}
                          className="absolute bottom-1 right-1 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-950/80 hover:bg-indigo-600 text-white text-[9px] font-semibold border border-slate-700 transition-colors"
                        >
                          <Maximize2 className="w-2.5 h-2.5" />
                          <span>Xem lớn</span>
                        </button>
                      </div>
                    ) : asset.kind === 'video' ? (
                      <div className="relative rounded-md overflow-hidden bg-slate-900">
                        <video
                          src={pUrl}
                          controls
                          playsInline
                          preload="metadata"
                          data-testid={`unified-preview-video-${asset.slotKey}`}
                          className="w-full max-h-28 object-contain"
                        />
                        <button
                          type="button"
                          data-testid={`open-media-preview-btn-${asset.slotKey}`}
                          aria-label={`Xem lớn video ${asset.fileName}`}
                          onClick={() => void handleOpenMediaPreviewLightbox(asset)}
                          className="absolute top-1 right-1 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-950/80 hover:bg-indigo-600 text-white text-[9px] font-semibold border border-slate-700 transition-colors"
                        >
                          <Maximize2 className="w-2.5 h-2.5" />
                          <span>Xem lớn</span>
                        </button>
                      </div>
                    ) : (
                      <div className="pt-0.5">
                        <audio
                          src={pUrl}
                          controls
                          preload="metadata"
                          data-testid={`unified-preview-audio-${asset.slotKey}`}
                          className="w-full h-7"
                        />
                      </div>
                    )
                  ) : (
                    <div className="text-[10px] text-slate-500 dark:text-[#8B98AB] italic py-1">
                      Đang khôi phục luồng phát...
                    </div>
                  )}

                  <div className="text-[9px] font-mono text-slate-500 dark:text-[#8B98AB] bg-slate-50 dark:bg-[#1C222D] px-1.5 py-0.5 rounded border border-slate-100 dark:border-[#212836] min-w-0 max-w-full [overflow-wrap:anywhere]" title={hierarchyPreview.relativePath}>
                    📁 {targetFolderKey} / {targetDriveFileName}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-600 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-[#212836] min-w-0">
                    <span className="min-w-0 max-w-full [overflow-wrap:anywhere]" title={asset.fileName}>
                      {asset.fileName} ({(asset.sizeBytes / 1024).toFixed(1)} KB)
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {asset.driveSyncStatus === 'synced' && asset.driveWebViewLink ? (
                        <a
                          href={asset.driveWebViewLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-emerald-700 dark:text-emerald-300 font-semibold hover:underline"
                        >
                          Mở trên Drive
                        </a>
                      ) : (
                        <button
                          type="button"
                          disabled={isUploadingCard}
                          onClick={() => void handleSyncSingleAssetToDrive(asset)}
                          className="text-indigo-700 dark:text-indigo-300 font-semibold hover:underline disabled:opacity-50"
                        >
                          {asset.driveSyncStatus === 'failed' ? 'Thử lại Drive' : 'Lưu lên Drive'}
                        </button>
                      )}
                      {(pUrl || (asset.driveFileId && driveConnected)) && (
                        <button
                          type="button"
                          data-testid={`download-media-asset-${asset.slotKey}`}
                          aria-label={`Tải tệp ${asset.fileName} về máy`}
                          onClick={() => void handleDownloadMediaAsset(asset)}
                          className="inline-flex items-center gap-0.5 text-emerald-700 dark:text-emerald-300 font-semibold hover:underline shrink-0"
                        >
                          <Download className="w-2.5 h-2.5" />
                          <span>Tải về</span>
                        </button>
                      )}
                      {asset.kind === 'image' && activeAgentId === 'image_gen' && (
                        <button
                          type="button"
                          onClick={() => setSelectedSlotKey(asset.slotKey)}
                          className="text-slate-700 dark:text-slate-300 font-semibold hover:underline shrink-0"
                        >
                          Mở trên Canvas
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 2. BẢNG PROMPT PACK 1-CLICK & Ô KÉO THẢ TÀI SẢN TỪ GOOGLE AI PRO (GEMINI WEB / FLOW / WHISK) */}
      {subTabVis.showPromptPackSection &&
        (activeAgentId === 'image_gen' || activeAgentId === 'video_gen') &&
        (() => {
          const autoJson = buildCleanFrameJsonFromChannelOutputs(
            imageOutput,
            allowVideoRender ? videoOutput : null
          );
          const syncedBoard = syncImageAndVideoStoryboards(
            autoJson.rawImageJson,
            autoJson.rawVideoJson
          );
          const visualStyleGuideForPack = syncedBoard.imageStatus.ok
            ? syncedBoard.imageStatus.visualStyleGuide
            : undefined;
          const consistencyNotesForPack = syncedBoard.imageStatus.ok
            ? syncedBoard.imageStatus.characterConsistencyNotes
            : undefined;
          const castSheetForPack = syncedBoard.imageStatus.ok
            ? syncedBoard.imageStatus.castSheet ?? []
            : [];
          const hasAuthoritativeCastSheetForPack = syncedBoard.imageStatus.ok
            ? Boolean(syncedBoard.imageStatus.hasAuthoritativeCastSheet)
            : false;
          const packCharPool = buildEffectiveCharacterPoolForStoryboard({
            characters: effectiveCharacters,
            castSheetFallback: castSheetForPack,
            hasAuthoritativeCastSheet: hasAuthoritativeCastSheetForPack,
            imageOutputUpdatedAt
          }).pool;
          const effectiveSceneBibleForPack = resolveEffectiveSceneBible({
            sceneBible: syncedBoard.imageStatus.ok ? syncedBoard.imageStatus.sceneBible ?? [] : [],
            frames: syncedBoard.frames,
            visualStyleGuide: visualStyleGuideForPack,
            characterConsistencyNotes: consistencyNotesForPack
          });
          const scriptDialogueLinesForPack = extractScriptDialogueLines(
            scriptOutput?.result as unknown as Record<string, unknown> | undefined
          );
          const extraRequiredCharacterCodesByFrameId: Record<string, string[]> = {};
          const packSceneShotCounter = new Map<number, number>();
          for (const fr of syncedBoard.frames) {
            const shotIdx =
              fr.kind === 'scene' && fr.sceneNumber !== null
                ? packSceneShotCounter.get(fr.sceneNumber) ?? 0
                : 0;
            if (fr.kind === 'scene' && fr.sceneNumber !== null) {
              packSceneShotCounter.set(fr.sceneNumber, shotIdx + 1);
            }
            const resolvedSpeech = resolveEffectiveClipSpeech({
              frame: fr,
              matchedCharacters: packCharPool.filter((ch) =>
                (fr.charactersPresent || []).some(
                  (tok) => tok.trim().toUpperCase() === ch.code.trim().toUpperCase()
                )
              ),
              allCharacters: packCharPool,
              scriptDialogueLines: scriptDialogueLinesForPack,
              shotIndexInScene: shotIdx
            });
            if (
              resolvedSpeech &&
              resolvedSpeech.speechMode === 'on_camera_lipsync' &&
              resolvedSpeech.speakerCode
            ) {
              extraRequiredCharacterCodesByFrameId[fr.id] = [resolvedSpeech.speakerCode];
            } else if (!resolvedSpeech) {
              const fromScript = resolveScriptOnCameraSpeakerCodesForFrame({
                frame: fr,
                allCharacters: packCharPool,
                scriptDialogueLines: scriptDialogueLinesForPack,
                shotIndexInScene: shotIdx
              });
              if (fromScript.length > 0) {
                extraRequiredCharacterCodesByFrameId[fr.id] = fromScript;
              }
            }
          }
          const externalPack = buildFullExternalRenderPack({
            topicTitle: item.topic,
            frames: syncedBoard.frames,
            characters: effectiveCharacters,
            castSheetFallback: castSheetForPack,
            hasAuthoritativeCastSheet: hasAuthoritativeCastSheetForPack,
            imageOutputUpdatedAt,
            sceneBible: effectiveSceneBibleForPack,
            aspectRatio: syncedBoard.aspectRatio,
            visualStyleGuide: visualStyleGuideForPack,
            format: 'standard',
            extraRequiredCharacterCodesByFrameId
          });
          const externalShotBySlotKey = new Map<
            string,
            {
              promptEn: string;
              matchedCharacterCodes: string[];
              locationId?: string;
              locationNameVi?: string;
              score: number;
            }
          >();
          syncedBoard.frames.forEach((frame) => {
            const slotKey = mapCleanFrameToChannelSlotKey(frame);
            const matchedShot = externalPack.shots.find((s) => s.frameId === frame.id);
            if (matchedShot) {
              const matchedCharsForAudit = matchedShot.matchedCharacterCodes
                .map((code) =>
                  packCharPool.find((c) => c.code.toUpperCase() === code.toUpperCase())
                )
                .filter((c): c is NonNullable<typeof c> => Boolean(c));
              const report = auditImagePrompt(matchedShot.promptEn, {
                target: 'external_standard',
                kind: frame.kind === 'cover' ? 'cover' : 'shot',
                aspectRatio: syncedBoard.aspectRatio,
                cameraAngle: frame.cameraAngle,
                isChildShot: frame.isSceneAnchor === false,
                shotCode: matchedShot.shotCode,
                spatialBlocking: frame.spatialBlocking,
                characters: matchedCharsForAudit,
                matchedLocation: matchedShot.matchedLocation,
                visualStyleGuide: visualStyleGuideForPack
              });
              externalShotBySlotKey.set(slotKey, {
                promptEn: matchedShot.promptEn,
                matchedCharacterCodes: matchedShot.matchedCharacterCodes,
                locationId: matchedShot.matchedLocation?.id,
                locationNameVi: matchedShot.matchedLocation?.nameVi,
                score: report.totalScore
              });
            }
          });

          return (
            <div
              id="output-field-media_prompt_pack"
              data-output-field="media_prompt_pack"
              data-output-card="media_prompt_pack"
              className="rounded-xl border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] p-2.5 space-y-2 transition-all duration-300"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h5 className="text-[11px] font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                    Prompt Pack 1-Click & Nhập File từ Gói Google AI Pro
                  </h5>
                  <p className="text-[10px] text-slate-500 dark:text-[#8B98AB]">
                    Mỗi prompt ảnh tự nhúng đầy đủ <strong>Visual DNA nhân vật</strong>, <strong>bối cảnh khóa (LOC_XX)</strong> &amp; luật <code className="text-indigo-700 dark:text-indigo-300">no text, no typography</code> để dán thẳng sang Gemini Web / Whisk / Midjourney / ChatGPT.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {externalPack.shots.length > 0 && (
                    <button
                      type="button"
                      data-testid="prompt-pack-copy-full-btn"
                      onClick={() =>
                        void handleCopyPrompt('__full_external_pack__', externalPack.fullText)
                      }
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[32px] rounded-lg border border-indigo-300 dark:border-indigo-500/45 bg-indigo-50/70 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 text-indigo-900 dark:text-indigo-200 text-xs font-semibold transition-colors"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>
                        {copiedKey === '__full_external_pack__'
                          ? 'Đã chép trọn bộ!'
                          : `Chép trọn bộ (${externalPack.characters.length} NV + ${externalPack.shots.length} cảnh)`}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isSyncingAllToDrive || driveSyncSummary.totalCount === 0}
                    onClick={() => void handleSyncAllItemAssetsToDrive()}
                    className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[40px] sm:min-h-[32px] rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 dark:disabled:bg-[#232B39] disabled:text-slate-500 dark:disabled:text-slate-500 text-white text-xs font-semibold transition-colors"
                  >
                    {isSyncingAllToDrive ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FolderSync className="w-3.5 h-3.5" />
                    )}
                    <span>Đồng bộ tất cả lên Google Drive</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
                {promptPack.items
                  .filter((it) =>
                    activeAgentId === 'image_gen' || !allowVideoRender
                      ? it.kind === 'image'
                      : true
                  )
                  .map((packItem) => {
                    const matchedAsset = assets.find((a) => a.slotKey === packItem.slotKey);
                    const slotPreviewUrl = resolveAssetPreviewUrl(matchedAsset);
                    let enrichedExternal =
                      packItem.kind === 'image'
                        ? externalShotBySlotKey.get(packItem.slotKey)
                        : undefined;
                    // Fallback enrichment for slots without a parsed 6a frame so NO image card lacks Character + Scene DNA
                    if (packItem.kind === 'image' && !enrichedExternal) {
                      const ratioFallback =
                        packItem.aspectRatio === '4:5' ? '3:4' : packItem.aspectRatio;
                      const syntheticShot = buildExternalRenderPromptForFrame({
                        frame: {
                          id: packItem.slotKey,
                          kind: packItem.slotKey === 'cover_image' ? 'cover' : 'scene',
                          label: packItem.labelVi,
                          sceneNumber:
                            packItem.sceneNumber !== null && packItem.sceneNumber > 0
                              ? packItem.sceneNumber
                              : null,
                          ...(packItem.shotCode ? { shotCode: packItem.shotCode } : {}),
                          ...(typeof packItem.isSceneAnchor === 'boolean'
                            ? { isSceneAnchor: packItem.isSceneAnchor }
                            : {}),
                          aspectRatio: ratioFallback,
                          basePromptEn: packItem.basePromptEn,
                          cleanPrompt: packItem.basePromptEn,
                          overlayTextVi: packItem.overlayTextVi || undefined,
                          excludedFields: [],
                          videoPrompt: null
                        },
                        characters: effectiveCharacters,
                        castSheetFallback: castSheetForPack,
                        hasAuthoritativeCastSheet: hasAuthoritativeCastSheetForPack,
                        imageOutputUpdatedAt,
                        sceneBible: effectiveSceneBibleForPack,
                        aspectRatio: ratioFallback,
                        visualStyleGuide: visualStyleGuideForPack,
                        format: 'standard'
                      });
                      const matchedCharsForAudit = syntheticShot.matchedCharacterCodes
                        .map((code) =>
                          packCharPool.find(
                            (c) => c.code.toUpperCase() === code.toUpperCase()
                          )
                        )
                        .filter((c): c is NonNullable<typeof c> => Boolean(c));
                      const synthReport = auditImagePrompt(syntheticShot.promptEn, {
                        target: 'external_standard',
                        kind: packItem.slotKey === 'cover_image' ? 'cover' : 'shot',
                        aspectRatio: ratioFallback,
                        characters: matchedCharsForAudit,
                        matchedLocation: syntheticShot.matchedLocation,
                        visualStyleGuide: visualStyleGuideForPack
                      });
                      enrichedExternal = {
                        promptEn: syntheticShot.promptEn,
                        matchedCharacterCodes: syntheticShot.matchedCharacterCodes,
                        locationId: syntheticShot.matchedLocation?.id,
                        locationNameVi: syntheticShot.matchedLocation?.nameVi,
                        score: synthReport.totalScore
                      };
                    }
                    const promptToCopy =
                      packItem.kind === 'video' && packItem.motionPromptEn
                        ? `${packItem.basePromptEn} | Motion: ${packItem.motionPromptEn}`
                        : enrichedExternal?.promptEn || packItem.basePromptEn;
                    const canCallApi =
                      packItem.kind === 'image' && modeRules.paths.image === 'api';

                    return (
                      <div
                        key={packItem.slotKey}
                        data-output-field={packItem.slotKey}
                        data-output-card={packItem.slotKey}
                        className={`rounded-lg border p-2 space-y-1.5 transition-colors ${
                          selectedSlotKey === packItem.slotKey
                            ? 'border-indigo-500 bg-indigo-50/20 dark:bg-indigo-500/15'
                            : 'border-slate-200 dark:border-[#2A3240] bg-slate-50/60 dark:bg-[#1C222D]/60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            {packItem.kind === 'image' ? (
                              <ImageIcon className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                            ) : (
                              <Film className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
                            )}
                            <span className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                              {packItem.labelVi}
                            </span>
                            {enrichedExternal &&
                              enrichedExternal.matchedCharacterCodes.length > 0 && (
                                <span className="font-mono text-[10px] font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 px-1.5 py-0.5 rounded">
                                  {enrichedExternal.matchedCharacterCodes.join(', ')}
                                </span>
                              )}
                            {enrichedExternal?.locationId && (
                              <span
                                className="font-mono text-[10px] font-semibold text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-500/15 px-1.5 py-0.5 rounded"
                                title={enrichedExternal.locationNameVi}
                              >
                                {enrichedExternal.locationId}
                              </span>
                            )}
                            {enrichedExternal && (
                              <span
                                className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded tabular-nums ${
                                  enrichedExternal.score >= 85
                                    ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                    : enrichedExternal.score >= 65
                                      ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300'
                                      : 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                }`}
                              >
                                {enrichedExternal.score}/100
                              </span>
                            )}
                          </div>
                          <span className="text-[10px] font-mono text-slate-500 dark:text-[#8B98AB] shrink-0">
                            {packItem.aspectRatio}
                          </span>
                        </div>

                        <div className="space-y-1">
                          <pre
                            data-testid={`prompt-pack-text-${packItem.slotKey}`}
                            className={`text-[11px] text-slate-700 dark:text-slate-300 font-mono bg-slate-50/70 dark:bg-[#1C222D]/70 px-2.5 py-1.5 rounded-md border border-slate-200/80 dark:border-[#2A3240]/80 whitespace-pre-wrap select-all overflow-y-auto ${
                              expandedPackPromptKeys[packItem.slotKey]
                                ? 'max-h-[380px]'
                                : 'max-h-[168px]'
                            }`}
                            title={promptToCopy}
                          >
                            {promptToCopy}
                          </pre>
                          <div className="flex justify-end">
                            <button
                              type="button"
                              data-testid={`prompt-pack-toggle-${packItem.slotKey}`}
                              onClick={() =>
                                setExpandedPackPromptKeys((prev) => ({
                                  ...prev,
                                  [packItem.slotKey]: !prev[packItem.slotKey]
                                }))
                              }
                              className="text-[10px] font-semibold text-indigo-700 dark:text-indigo-300 hover:underline"
                            >
                              {expandedPackPromptKeys[packItem.slotKey]
                                ? 'Thu gọn khung'
                                : 'Mở rộng toàn bộ prompt'}
                            </button>
                          </div>
                        </div>

                        {packItem.overlayTextVi && (
                          <div className="text-[10px] text-slate-600 dark:text-slate-400 flex items-center gap-1 truncate">
                            <Type className="w-3 h-3 text-slate-400 dark:text-slate-500 shrink-0" />
                            <span>Chữ phủ:</span>
                            <strong className="text-slate-900 dark:text-slate-100 truncate">
                              {packItem.overlayTextVi}
                            </strong>
                          </div>
                        )}

                        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            data-copy-btn="true"
                            data-testid={`copy-prompt-${packItem.slotKey}`}
                            onClick={() => void handleCopyPrompt(packItem.slotKey, promptToCopy)}
                            className="justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[40px] sm:min-h-[30px] rounded-md bg-white dark:bg-[#161B22] border border-slate-300 dark:border-[#394457] hover:bg-slate-100 dark:hover:bg-[#252E3D] text-[11px] font-semibold text-slate-800 dark:text-slate-200 transition-all"
                          >
                            <Copy className="w-3 h-3 shrink-0" />
                            <span>
                              {copiedKey === packItem.slotKey
                                ? 'Đã chép!'
                                : enrichedExternal &&
                                    enrichedExternal.matchedCharacterCodes.length > 0
                                  ? 'Chép Prompt (+NV)'
                                  : 'Chép Prompt'}
                            </span>
                          </button>

                      <label className="justify-center inline-flex items-center gap-1 px-2.5 py-1 min-h-[40px] sm:min-h-[30px] rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer">
                        <Upload className="w-3 h-3 shrink-0" />
                        <span>Nhập file từ AI Pro</span>
                        <input
                          type="file"
                          data-testid={`file-input-${packItem.slotKey}`}
                          accept={
                            packItem.kind === 'image'
                              ? 'image/png,image/jpeg,image/webp'
                              : 'video/mp4,video/webm,image/png,image/jpeg'
                          }
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleManualFileSelect(packItem, f);
                            e.target.value = '';
                          }}
                        />
                      </label>

                      {packItem.kind === 'image' && (
                        <button
                          type="button"
                          onClick={() => setSelectedSlotKey(packItem.slotKey)}
                          className="justify-center inline-flex items-center gap-1 px-2 py-1 min-h-[38px] sm:min-h-[28px] rounded bg-blue-50 dark:bg-blue-500/15 hover:bg-blue-100 dark:hover:bg-blue-500/25 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-500/35 text-[10px] font-semibold transition-colors"
                        >
                          <Type className="w-2.5 h-2.5 shrink-0" />
                          <span>Chèn chữ TV</span>
                        </button>
                      )}

                      {canCallApi && (
                        <button
                          type="button"
                          disabled={busySlotKey === packItem.slotKey}
                          onClick={() => void handleGenerateImageViaApi(packItem)}
                          className="justify-center inline-flex items-center gap-1 px-2 py-1 min-h-[38px] sm:min-h-[28px] rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-semibold disabled:opacity-50"
                        >
                          {busySlotKey === packItem.slotKey ? (
                            <Loader2 className="w-2.5 h-2.5 animate-spin shrink-0" />
                          ) : (
                            <Wand2 className="w-2.5 h-2.5 shrink-0" />
                          )}
                          <span>Gọi API ($0.034)</span>
                        </button>
                      )}
                    </div>

                    {matchedAsset && (
                      <div className="pt-1.5 border-t border-slate-200 dark:border-[#2A3240] space-y-1.5">
                        {/* Preview trực quan ngay tại ô vừa nhập (Ảnh / Video / Âm thanh) */}
                        {slotPreviewUrl && (
                          <div className="relative rounded-md overflow-hidden bg-slate-900 flex items-center justify-center p-1">
                            {matchedAsset.kind === 'image' ? (
                              <>
                                <button
                                  type="button"
                                  aria-label={`Phóng to ảnh ${matchedAsset.fileName}`}
                                  onClick={() => void handleOpenMediaPreviewLightbox(matchedAsset)}
                                  className="w-full flex items-center justify-center"
                                >
                                  <img
                                    src={slotPreviewUrl}
                                    alt={matchedAsset.fileName}
                                    data-testid={`slot-preview-image-${packItem.slotKey}`}
                                    className="max-h-24 w-auto rounded object-contain"
                                  />
                                </button>
                                <button
                                  type="button"
                                  data-testid={`slot-expand-preview-${packItem.slotKey}`}
                                  aria-label={`Xem lớn ảnh ${matchedAsset.fileName}`}
                                  onClick={() => void handleOpenMediaPreviewLightbox(matchedAsset)}
                                  className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-950/80 hover:bg-indigo-600 text-white text-[9px] font-semibold border border-slate-700"
                                >
                                  <Maximize2 className="w-2.5 h-2.5" />
                                  <span>Xem lớn</span>
                                </button>
                              </>
                            ) : matchedAsset.kind === 'video' ? (
                              <>
                                <video
                                  src={slotPreviewUrl}
                                  controls
                                  playsInline
                                  preload="metadata"
                                  data-testid={`slot-preview-video-${packItem.slotKey}`}
                                  className="w-full max-h-28 rounded object-contain"
                                />
                                <button
                                  type="button"
                                  data-testid={`slot-expand-preview-${packItem.slotKey}`}
                                  aria-label={`Xem lớn video ${matchedAsset.fileName}`}
                                  onClick={() => void handleOpenMediaPreviewLightbox(matchedAsset)}
                                  className="absolute top-1.5 right-1.5 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-950/80 hover:bg-indigo-600 text-white text-[9px] font-semibold border border-slate-700"
                                >
                                  <Maximize2 className="w-2.5 h-2.5" />
                                  <span>Xem lớn</span>
                                </button>
                              </>
                            ) : (
                              <audio
                                src={slotPreviewUrl}
                                controls
                                preload="metadata"
                                data-testid={`slot-preview-audio-${packItem.slotKey}`}
                                className="w-full h-7"
                              />
                            )}
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-2 text-[10px]">
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-semibold truncate">
                            <CheckCircle2 className="w-3 h-3 shrink-0" />
                            {matchedAsset.fileName} (
                            {(matchedAsset.sizeBytes / 1024).toFixed(1)} KB)
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {matchedAsset.driveSyncStatus === 'synced' &&
                            matchedAsset.driveWebViewLink ? (
                              <a
                                href={matchedAsset.driveWebViewLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-indigo-600 dark:text-indigo-400 font-semibold underline"
                              >
                                Mở trên Drive
                              </a>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleSyncSingleAssetToDrive(matchedAsset)}
                                className="text-indigo-700 dark:text-indigo-300 font-semibold underline"
                              >
                                Lưu lên Drive
                              </button>
                            )}
                            {matchedAsset.driveFileId && !slotPreviewUrl && (
                              <button
                                type="button"
                                onClick={() => void handlePreviewFromDrive(matchedAsset)}
                                className="text-slate-600 dark:text-slate-400 underline"
                              >
                                Tải luồng phát
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
              </div>
            </div>
          );
        })()}

      {/* 3. STUDIO CANVAS CHÈN CHỮ TIẾNG VIỆT (BE VIETNAM PRO) + SAFE ZONE & BLURRED PAD */}
      {subTabVis.showCanvasOrTimelineSection && activeAgentId === 'image_gen' && (
        <div
          id="output-field-media_canvas_overlay"
          data-output-field="media_canvas_overlay"
          data-output-card="media_canvas_overlay"
          className="rounded-xl border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] p-3 grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start transition-all duration-300"
        >
          <div className="lg:col-span-5 flex flex-col items-center bg-slate-900 rounded-xl p-2.5 space-y-1.5">
            <canvas
              ref={canvasRef}
              data-testid="vietnamese-overlay-canvas"
              className="max-w-full max-h-[38vh] sm:max-h-[48vh] w-auto h-auto rounded-lg shadow-lg border border-slate-700"
            />
            <span className="text-[10px] text-slate-300">
              {SAFE_ZONES[promptPack.aspectRatio]?.labelVi}
            </span>
            {selectedImageAsset && resolveAssetPreviewUrl(selectedImageAsset) && (
              <div className="w-full pt-1.5 border-t border-slate-800 flex items-center justify-between gap-2 text-[10px] text-emerald-300">
                <span className="truncate">
                  Đang nạp ảnh gốc: <strong>{selectedImageAsset.fileName}</strong>
                </span>
                <img
                  src={resolveAssetPreviewUrl(selectedImageAsset)!}
                  alt={selectedImageAsset.fileName}
                  data-testid="canvas-source-image-thumb"
                  className="w-7 h-7 rounded object-cover border border-slate-600 shrink-0"
                />
              </div>
            )}
          </div>

          <div className="lg:col-span-7 space-y-2.5">
            <h5 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <Type className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              Trình kết xuất Chữ Tiếng Việt Chuẩn Dấu (Be Vietnam Pro Canvas)
            </h5>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">
              Tách lớp chữ ra khỏi prompt ảnh và kết xuất trực tiếp bằng phông{' '}
              <strong>Be Vietnam Pro</strong> ngay trên trình duyệt.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="min-w-0">
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Đang chỉnh ô ảnh:
                </label>
                <select
                  value={selectedSlotKey}
                  onChange={(e) => setSelectedSlotKey(e.target.value)}
                  className="w-full min-h-[42px] sm:min-h-[36px] min-w-0 max-w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-[#1C222D] border border-slate-300 dark:border-[#394457] rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 truncate"
                >
                  {promptPack.items
                    .filter((i) => i.kind === 'image')
                    .map((i) => (
                      <option key={i.slotKey} value={i.slotKey}>
                        {i.labelVi}
                      </option>
                    ))}
                </select>
              </div>

              <div className="min-w-0">
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Chế độ khớp khung hình (Fit Mode):
                </label>
                <select
                  value={fitMode}
                  onChange={(e) =>
                    setFitMode(e.target.value as 'blurred_pad' | 'center_crop')
                  }
                  className="w-full min-h-[42px] sm:min-h-[36px] min-w-0 max-w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-[#1C222D] border border-slate-300 dark:border-[#394457] rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 truncate"
                >
                  <option value="blurred_pad">
                    Nền mờ 3-Pass Box Blur (Giữ trọn ảnh gốc · tương thích Safari iOS)
                  </option>
                  <option value="center_crop">Cắt lấp đầy tâm (Center Crop)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Nội dung chữ tiếng Việt trên ảnh:
              </label>
              <textarea
                rows={2}
                value={overlayTextVi}
                onChange={(e) => {
                  const val = e.target.value;
                  setOverlayTextVi(val);
                  setOverlayTextBySlot((prev) => ({
                    ...prev,
                    [selectedSlotKey]: val
                  }));
                }}
                placeholder="Nhập tiêu đề / hook tiếng Việt có dấu..."
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 dark:border-[#394457] rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2 min-w-0 w-full sm:w-auto">
                <select
                  value={textPosition}
                  onChange={(e) => {
                    hasSavedTextPositionRef.current = true;
                    setTextPosition(
                      e.target.value as 'top_safe' | 'center' | 'bottom_safe'
                    );
                  }}
                  className="w-full sm:w-auto min-h-[42px] sm:min-h-[36px] min-w-0 max-w-full px-2.5 py-1 text-xs bg-slate-50 dark:bg-[#1C222D] border border-slate-300 dark:border-[#394457] rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 truncate"
                >
                  <option value="top_safe">Vùng an toàn trên (Top Safe)</option>
                  <option value="center">Chính giữa khung hình</option>
                  <option value="bottom_safe">Vùng an toàn dưới (né caption TikTok)</option>
                </select>

                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer min-w-0">
                  <input
                    type="checkbox"
                    data-testid="safe-zone-guide-checkbox"
                    checked={showSafeZoneGuide}
                    onChange={(e) => setShowSafeZoneGuide(e.target.checked)}
                    className="shrink-0"
                  />
                  <span>Hiện đường viền Safe Zone (chỉ xem trước)</span>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  data-testid="bake-canvas-overlay-btn"
                  disabled={busySlotKey === selectedSlotKey}
                  onClick={() => void handleBakeVietnameseOverlayToAsset()}
                  className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] sm:min-h-[36px] rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold whitespace-normal sm:whitespace-nowrap text-left sm:text-center leading-snug focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  {busySlotKey === selectedSlotKey ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>Kết xuất PNG Tiếng Việt & Đưa vào Hàng đợi Drive</span>
                </button>

                {downloadableCanvasAsset.canDownload && downloadableCanvasAsset.asset && (
                  <button
                    type="button"
                    data-testid="download-baked-canvas-btn"
                    title={`Tải ảnh PNG đã kết xuất: ${downloadableCanvasAsset.downloadFileName}`}
                    onClick={() =>
                      void handleDownloadMediaAsset(
                        downloadableCanvasAsset.asset!,
                        downloadableCanvasAsset.downloadFileName
                      )
                    }
                    className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] sm:min-h-[36px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors whitespace-normal sm:whitespace-nowrap text-left sm:text-center leading-snug focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>Tải ảnh về máy (.png)</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 3b. BÀN DỰNG & KẾT XUẤT VIDEO HOÀN CHỈNH (CHỈ HIỆN VỚI NỘI DUNG VIDEO — 6c. VIDEO EDITOR NLE STUDIO) */}
      {allowVideoRender && subTabVis.showCanvasOrTimelineSection && activeAgentId === 'video_edit' && (
        <VideoEditorStudioSection
          channel={channel}
          item={item}
          productionMode={productionMode}
          aspectRatio={promptPack.aspectRatio}
          allowVideoRender={allowVideoRender}
          videoEditOutput={videoEditOutput}
          segments={srtAndTimings.segments}
          assets={assets}
          autoDuckingGain={autoDuckingGain}
          onChangeAutoDuckingGain={setAutoDuckingGain}
          resolveAssetPreviewUrl={resolveAssetPreviewUrl}
          onRegisterAssetWithBlob={registerLocalAssetWithBlob}
          onSyncAllToDrive={handleSyncAllItemAssetsToDrive}
          onDownloadAsset={handleDownloadMediaAsset}
          onStatusBanner={setStatusBanner}
        />
      )}

      {/* 4. BỘ DỰNG TIMELINE ĐA KÊNH + VOICEOVER MASTER CLOCK + XUẤT .SRT & ASSEMBLY_MANIFEST.JSON (CHỈ HIỆN VỚI NỘI DUNG VIDEO) */}
      {allowVideoRender &&
        subTabVis.showCanvasOrTimelineSection &&
        (activeAgentId === 'video_gen' || activeAgentId === 'post_publisher') && (
        <div
          id="output-field-media_timeline_previewer"
          data-output-field="media_timeline_previewer"
          data-output-card="media_timeline_previewer"
          className="rounded-xl border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] p-3 space-y-2.5 transition-all duration-300"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h5 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Volume2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  Multi-Track Timeline Previewer (Voiceover-as-Master-Clock · Auto-Ducking -14dB)
                </h5>
                {!allowVideoRender && (
                  <span
                    data-testid="media-studio-no-video-badge"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-500/45"
                  >
                    Không hỗ trợ video
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                {allowVideoRender ? (
                  <>
                    Tổng thời lượng chuẩn: <strong>{srtAndTimings.totalDurationSec}s</strong> (
                    {srtAndTimings.segments.length} phân cảnh). Tự động căn khớp phụ đề{' '}
                    <code>.srt</code> và <code>assembly_manifest.json</code> để dựng hoàn chỉnh trong
                    CapCut / Premiere hoặc đăng bài.
                  </>
                ) : (
                  <>
                    Mục lịch này thuộc định dạng <strong>{mediaKind.formatDisplayName}</strong> (Ảnh / Văn bản) nên các nút render video, TTS và xuất phụ đề video bên dưới được vô hiệu hóa (<code>disabled</code>).
                  </>
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              {modeRules.paths.voice === 'api' && (
                <button
                  type="button"
                  disabled={!allowVideoRender || busySlotKey === 'master_voiceover'}
                  onClick={() => void handleGenerateVoiceViaApi()}
                  className="w-full sm:w-auto justify-center inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[44px] sm:min-h-[34px] rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {busySlotKey === 'master_voiceover' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>Tạo Giọng đọc TTS API</span>
                </button>
              )}

              <label className="flex-1 sm:flex-initial justify-center inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[44px] sm:min-h-[34px] rounded-lg bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] text-slate-800 dark:text-slate-200 text-xs font-semibold cursor-pointer border border-slate-300 dark:border-[#394457]">
                <Upload className="w-3.5 h-3.5 shrink-0" />
                <span>Nhập Voiceover (.wav/.mp3)</span>
                <input
                  type="file"
                  data-testid="file-input-master_voiceover"
                  accept="audio/wav,audio/mpeg,audio/mp4,audio/ogg"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      void handleManualFileSelect(
                        {
                          slotKey: 'master_voiceover',
                          sceneNumber: null,
                          kind: 'audio',
                          labelVi: 'Giọng đọc chính (Master Voiceover)'
                        },
                        f
                      );
                    }
                    e.target.value = '';
                  }}
                />
              </label>

              <label className="flex-1 sm:flex-initial justify-center inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[44px] sm:min-h-[34px] rounded-lg bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] text-slate-800 dark:text-slate-200 text-xs font-semibold cursor-pointer border border-slate-300 dark:border-[#394457]">
                <Music className="w-3.5 h-3.5 shrink-0" />
                <span>Nhập Nhạc nền</span>
                <input
                  type="file"
                  data-testid="file-input-background_music"
                  accept="audio/wav,audio/mpeg,audio/mp4,audio/ogg"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      void handleManualFileSelect(
                        {
                          slotKey: 'background_music',
                          sceneNumber: null,
                          kind: 'audio',
                          labelVi: 'Nhạc nền (Background Music)'
                        },
                        f
                      );
                    }
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          </div>

          {/* Khu vực Preview trực tiếp Âm thanh vừa nhập (Voiceover & Nhạc nền) với trình phát hiển thị ngay */}
          {(voiceAsset || musicAsset) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {voiceAsset && (
                <div
                  data-testid="preview-audio-card-master_voiceover"
                  className="p-2.5 rounded-lg border border-emerald-200 dark:border-emerald-500/35 bg-emerald-50/40 dark:bg-emerald-500/15 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-950 dark:text-emerald-200 truncate">
                      <Volume2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span className="truncate">Giọng đọc: {voiceAsset.fileName}</span>
                    </span>
                    <span className="text-[11px] font-mono text-emerald-800 dark:text-emerald-300 shrink-0">
                      {voiceAsset.durationSec ? `${voiceAsset.durationSec}s · ` : ''}
                      {(voiceAsset.sizeBytes / 1024).toFixed(1)} KB
                    </span>
                  </div>
                  {resolveAssetPreviewUrl(voiceAsset) && (
                    <audio
                      ref={voiceAudioRef}
                      src={resolveAssetPreviewUrl(voiceAsset)!}
                      controls
                      preload="metadata"
                      data-testid="preview-audio-master_voiceover"
                      className="w-full h-8"
                    />
                  )}
                </div>
              )}

              {musicAsset && (
                <div
                  data-testid="preview-audio-card-background_music"
                  className="p-2.5 rounded-lg border border-indigo-200 dark:border-indigo-500/35 bg-indigo-50/40 dark:bg-indigo-500/15 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-indigo-950 dark:text-indigo-200 truncate">
                      <Music className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                      <span className="truncate">Nhạc nền: {musicAsset.fileName}</span>
                    </span>
                    <span className="text-[11px] font-mono text-indigo-800 dark:text-indigo-300 shrink-0">
                      {(musicAsset.sizeBytes / 1024).toFixed(1)} KB
                    </span>
                  </div>
                  {resolveAssetPreviewUrl(musicAsset) && (
                    <audio
                      ref={musicAudioRef}
                      src={resolveAssetPreviewUrl(musicAsset)!}
                      controls
                      preload="metadata"
                      data-testid="preview-audio-background_music"
                      className="w-full h-8"
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {/* Thanh điều khiển phát thử đồng bộ kèm Màn hình Preview Cảnh hiện tại (Video / Ảnh) */}
          <div className="rounded-lg bg-slate-900 text-white p-2.5 sm:p-3 space-y-2.5 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <button
                  type="button"
                  disabled={!allowVideoRender}
                  data-testid="timeline-play-toggle-btn"
                  onClick={handleToggleTimelinePlay}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] sm:min-h-[32px] rounded-lg bg-indigo-500 hover:bg-indigo-600 disabled:bg-slate-700 disabled:text-slate-400 disabled:cursor-not-allowed text-white text-xs font-bold shrink-0"
                >
                  {isPlayingTimeline ? (
                    <>
                      <Square className="w-3.5 h-3.5 shrink-0" />
                      <span>Dừng ({timelineCursorSec.toFixed(1)}s)</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5 shrink-0" />
                      <span>Phát thử Timeline</span>
                    </>
                  )}
                </button>
                <span className="text-xs text-slate-300 min-w-0">
                  Cảnh hiện tại:{' '}
                  <strong
                    data-testid="timeline-active-scene-label"
                    className="text-white"
                  >
                    Cảnh {activeTimelineSegment?.scene} ({activeTimelineSegment?.startSec}s →{' '}
                    {activeTimelineSegment?.endSec}s)
                  </strong>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300 w-full sm:w-auto">
                <span>Auto-Ducking Nhạc nền:</span>
                <input
                  type="range"
                  disabled={!allowVideoRender}
                  min={0.05}
                  max={0.5}
                  step={0.02}
                  value={autoDuckingGain}
                  onChange={(e) => setAutoDuckingGain(Number(e.target.value))}
                  className="w-24 max-w-full disabled:opacity-50"
                />
                <span className="font-mono tabular-nums">{Math.round(autoDuckingGain * 100)}%</span>
              </div>
            </div>

            {/* Màn hình Preview trực quan của đúng Cảnh đang chọn trên Timeline (Video hoặc Ảnh đã nhập của cảnh đó) */}
            {activeTimelineMediaAsset && resolveAssetPreviewUrl(activeTimelineMediaAsset) ? (
              <div
                data-testid="timeline-active-media-preview"
                className="rounded-lg bg-slate-950 border border-slate-800 p-2 flex flex-col items-center gap-1.5"
              >
                {activeTimelineMediaAsset.kind === 'video' ? (
                  <video
                    key={`scene_${activeTimelineSegment?.scene}_${activeTimelineMediaAsset.id}`}
                    src={resolveAssetPreviewUrl(activeTimelineMediaAsset)!}
                    controls
                    playsInline
                    preload="metadata"
                    data-testid="timeline-stage-video"
                    className="max-h-48 w-auto rounded object-contain"
                  />
                ) : (
                  <img
                    key={`scene_${activeTimelineSegment?.scene}_${activeTimelineMediaAsset.id}`}
                    src={resolveAssetPreviewUrl(activeTimelineMediaAsset)!}
                    alt={activeTimelineMediaAsset.fileName}
                    data-testid="timeline-stage-image"
                    className="max-h-48 w-auto rounded object-contain"
                  />
                )}
                <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] text-slate-400 dark:text-slate-500">
                  <span data-testid="timeline-stage-asset-meta">
                    Cảnh {activeTimelineSegment?.scene} · Đang hiển thị tài sản:{' '}
                    <strong className="text-slate-200">{activeTimelineMediaAsset.fileName}</strong> (
                    {activeTimelineMediaAsset.slotKey})
                  </span>
                  <button
                    type="button"
                    data-testid="timeline-expand-preview-btn"
                    onClick={() => void handleOpenMediaPreviewLightbox(activeTimelineMediaAsset)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-indigo-600 text-slate-100 text-[10px] font-semibold border border-slate-700"
                  >
                    <Maximize2 className="w-3 h-3" />
                    <span>Phóng to</span>
                  </button>
                </div>
              </div>
            ) : (
              <div
                data-testid="timeline-stage-empty-scene"
                className="rounded-lg bg-slate-950/90 border border-dashed border-slate-700 p-2.5 sm:p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300"
              >
                <span>
                  <strong>Cảnh {activeTimelineSegment?.scene}</strong> (
                  {activeTimelineSegment?.startSec}s → {activeTimelineSegment?.endSec}s) chưa có
                  Video hoặc Ảnh riêng được nhập.
                </span>
                {allowVideoRender && activeTimelineSegment && (
                  <label className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[38px] sm:min-h-[30px] rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold cursor-pointer shrink-0">
                    <Upload className="w-3 h-3 shrink-0" />
                    <span>Nhập Video/Ảnh cho Cảnh {activeTimelineSegment.scene}</span>
                    <input
                      type="file"
                      data-testid={`timeline-quick-file-input-scene_${activeTimelineSegment.scene}`}
                      accept="video/mp4,video/webm,image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) {
                          const scNum = activeTimelineSegment.scene;
                          const isImg = f.type.startsWith('image/');
                          void handleManualFileSelect(
                            {
                              slotKey: isImg
                                ? `scene_${scNum}_image`
                                : `scene_${scNum}_video`,
                              sceneNumber: scNum,
                              kind: isImg ? 'image' : 'video',
                              labelVi: isImg
                                ? `Cảnh ${scNum} · Ảnh tĩnh (Keyframe)`
                                : `Cảnh ${scNum} · Video Clip`
                            },
                            f
                          );
                        }
                        e.target.value = '';
                      }}
                    />
                  </label>
                )}
              </div>
            )}

            <div
              data-testid="timeline-active-caption"
              className="p-2 rounded bg-slate-800/90 border border-slate-700 text-center text-xs font-semibold text-amber-300"
            >
              {activeTimelineSegment?.captionVi || item.topic}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {srtAndTimings.segments.map((seg) => {
                const isActive = activeTimelineSegment?.scene === seg.scene;
                const sceneAsset = resolveSceneMediaAssetForTimeline({
                  assets,
                  sceneNumber: seg.scene,
                  fallbackCoverForScene1: false
                });
                return (
                  <button
                    key={seg.scene}
                    type="button"
                    data-testid={`timeline-scene-btn-${seg.scene}`}
                    aria-pressed={isActive}
                    disabled={!allowVideoRender}
                    onClick={() => handleSelectTimelineScene(seg)}
                    className={`p-2 rounded text-left text-[11px] border transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                      isActive
                        ? 'bg-indigo-600/40 border-indigo-400 text-white ring-1 ring-indigo-400'
                        : 'bg-slate-800/60 border-slate-700 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <div className="font-bold flex items-center justify-between gap-1">
                      <span className="inline-flex items-center gap-1">
                        <span>Cảnh {seg.scene}</span>
                        {sceneAsset && (
                          <span className="px-1 py-0.2 rounded text-[9px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                            {sceneAsset.kind === 'video' ? 'Video' : 'Ảnh'}
                          </span>
                        )}
                      </span>
                      <span className="font-mono text-[10px]">
                        {seg.startSec}s - {seg.endSec}s
                      </span>
                    </div>
                    <div className="truncate opacity-90 mt-0.5">{seg.captionVi}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div
            id="output-field-media_srt_export"
            data-output-field="media_srt_export"
            data-output-card="media_srt_export"
            className="flex flex-wrap items-center justify-between gap-2 pt-1 rounded-lg transition-all duration-300"
          >
            <button
              type="button"
              data-copy-btn="true"
              disabled={!allowVideoRender}
              data-testid="download-srt-manifest-btn"
              onClick={() => void handleDownloadSrtAndManifest(false)}
              className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[36px] rounded-lg bg-slate-100 dark:bg-[#1F2631] hover:bg-slate-200 dark:hover:bg-[#2E384A] disabled:opacity-50 disabled:cursor-not-allowed border border-slate-300 dark:border-[#394457] text-slate-900 dark:text-slate-100 text-xs font-semibold transition-all whitespace-normal sm:whitespace-nowrap text-left sm:text-center leading-snug"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>Tải .SRT (UTF-8) + assembly_manifest.json</span>
            </button>

            <button
              type="button"
              disabled={!allowVideoRender}
              data-testid="sync-package-drive-btn"
              onClick={() => void handleDownloadSrtAndManifest(true)}
              className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[44px] sm:min-h-[36px] rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold whitespace-normal sm:whitespace-nowrap text-left sm:text-center leading-snug"
            >
              <CloudUpload className="w-3.5 h-3.5 shrink-0" />
              <span>Đóng gói & Lưu Trọn Bộ lên Google Drive (2TB)</span>
            </button>
          </div>
        </div>
      )}
      <MediaPreviewLightboxModal
        isOpen={Boolean(lightboxNav.activeAsset)}
        items={lightboxItems}
        activeAsset={lightboxNav.activeAsset}
        activeIndex={lightboxNav.activeIndex}
        prevAsset={lightboxNav.prevAsset}
        nextAsset={lightboxNav.nextAsset}
        resolvePreviewUrl={resolveAssetPreviewUrl}
        isLoadingPreview={isLoadingLightboxPreview}
        previewError={lightboxPreviewError}
        onSelectAsset={(target) => void handleOpenMediaPreviewLightbox(target)}
        onClose={() => {
          setLightboxAssetId(null);
          setLightboxPreviewError(null);
        }}
        onDownloadAsset={(target) => void handleDownloadMediaAsset(target)}
      />
    </div>
  );
};
