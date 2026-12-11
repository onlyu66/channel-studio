import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Film,
  Image as ImageIcon,
  Link2,
  Loader2,
  Play,
  Sparkles,
  UserCheck,
  Users
} from 'lucide-react';
import {
  AgentOutput,
  CalendarItem,
  Channel,
  ChannelCharacter,
  DriveMediaAsset,
  MediaGenerationJob,
  VideoReferencePayload
} from '../types/domain';
import {
  CleanSceneFrame,
  buildCleanFrameJsonFromChannelOutputs,
  mapCleanFrameToChannelSlotKey,
  syncImageAndVideoStoryboards
} from '../utils/cleanFrameStoryboard';
import {
  CAMERA_ANGLE_PRESETS,
  MAX_VIDEO_CONDITIONING_REFS,
  buildVideoContinuityPlan
} from '../utils/characterContinuity';
import {
  buildCharacterPortraitLocalKey,
  buildCharacterSheetLocalKey,
  compressBlobToReferenceBase64,
  dataUrlToBlob,
  imageUrlOrDataUrlToCompressedBase64,
  loadCharacterSheetBlob,
  loadCharacterSheetObjectUrl
} from '../services/characterAssetStore';
import {
  buildStudioItemKey,
  loadVideoContinuityState,
  saveVideoContinuityState
} from '../services/studioUiStateStore';
import { fetchWithFirebaseAuth } from '../firebase';
import { readResponseJsonSafe } from '../utils/safeHttpJson';

export interface VideoContinuityStudioSectionProps {
  channel: Channel;
  item: CalendarItem;
  imageOutput: AgentOutput | null;
  videoOutput: AgentOutput | null;
  staleVideoWarningVi?: string | null;
  assets: DriveMediaAsset[];
  channelCharacters: ChannelCharacter[];
  allowVideoApi: boolean;
  resolveAssetPreviewUrl: (asset: DriveMediaAsset | null | undefined) => string | null;
  onRegisterAssetWithBlob: (params: {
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
  }) => Promise<DriveMediaAsset>;
  onLedgerSpendUpdate?: (spentUsd: number) => void;
  onStatusBanner?: (
    banner: { type: 'info' | 'success' | 'error'; text: string } | null
  ) => void;
}

interface VideoShotItem {
  id: string;
  sceneNumber: number;
  shotCode: string;
  label: string;
  cameraAngle?: CleanSceneFrame['cameraAngle'];
  imageSlotKey: string;
  videoSlotKey: string;
  aspectRatio: string;
  durationSec: number;
  motionPromptEn: string;
  cameraMovement: string;
  charactersPresent: string[];
}

function buildVideoSlotKeyForShot(frame: CleanSceneFrame): string {
  const sceneNum = frame.sceneNumber || 1;
  const code = (frame.shotCode || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!code || frame.isSceneAnchor || code === `${sceneNum}a`) {
    return `scene_${sceneNum}_video`;
  }
  return `scene_${sceneNum}_shot_${code}_video`;
}

export const VideoContinuityStudioSection: React.FC<VideoContinuityStudioSectionProps> = ({
  channel,
  item,
  imageOutput,
  videoOutput,
  staleVideoWarningVi = null,
  assets,
  channelCharacters,
  allowVideoApi,
  resolveAssetPreviewUrl,
  onRegisterAssetWithBlob,
  onStatusBanner
}) => {
  const currentContinuityItemKey = buildStudioItemKey(channel.id, item.id);
  const initialContinuityUi = useMemo(
    () => loadVideoContinuityState({ channelId: channel.id, itemId: item.id }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const [charThumbUrls, setCharThumbUrls] = useState<Record<string, string>>({});
  const [availableSheetIds, setAvailableSheetIds] = useState<Set<string>>(() => new Set());

  // Per-shot interactive controls (persisted in localStorage)
  const [startFrameDisabledMap, setStartFrameDisabledMap] = useState<Record<string, boolean>>(
    initialContinuityUi.startFrameDisabledMap
  );
  const [endFrameSlotMap, setEndFrameSlotMap] = useState<Record<string, string>>(
    initialContinuityUi.endFrameSlotMap
  );
  const [selectedCharIdsByShot, setSelectedCharIdsByShot] = useState<Record<string, string[]>>(
    initialContinuityUi.selectedCharIdsByShot
  );
  const [chainEnabledMap, setChainEnabledMap] = useState<Record<string, boolean>>(
    initialContinuityUi.chainEnabledMap
  );
  const [completedInteractionByShot, setCompletedInteractionByShot] = useState<
    Record<string, { interactionId: string; sceneNumber: number; shotCode: string }>
  >({});

  // Runtime job states
  const [renderingShotId, setRenderingShotId] = useState<string | null>(null);
  const [jobProgressMap, setJobProgressMap] = useState<Record<string, string>>({});
  const [jobErrorMap, setJobErrorMap] = useState<Record<string, string>>({});
  const [copiedShotId, setCopiedShotId] = useState<string | null>(null);
  const [expandedPromptShotId, setExpandedPromptShotId] = useState<string | null>(
    initialContinuityUi.expandedPromptShotId
  );
  const activeContinuityItemKeyRef = React.useRef<string>(currentContinuityItemKey);

  useEffect(() => {
    if (activeContinuityItemKeyRef.current === currentContinuityItemKey) return;
    activeContinuityItemKeyRef.current = currentContinuityItemKey;
    const restored = loadVideoContinuityState({ channelId: channel.id, itemId: item.id });
    setStartFrameDisabledMap(restored.startFrameDisabledMap);
    setEndFrameSlotMap(restored.endFrameSlotMap);
    setSelectedCharIdsByShot(restored.selectedCharIdsByShot);
    setChainEnabledMap(restored.chainEnabledMap);
    setExpandedPromptShotId(restored.expandedPromptShotId);
  }, [channel.id, currentContinuityItemKey, item.id]);

  useEffect(() => {
    if (activeContinuityItemKeyRef.current !== currentContinuityItemKey) return;
    saveVideoContinuityState({
      channelId: channel.id,
      itemId: item.id,
      state: {
        startFrameDisabledMap,
        endFrameSlotMap,
        selectedCharIdsByShot,
        chainEnabledMap,
        expandedPromptShotId
      }
    });
  }, [
    chainEnabledMap,
    channel.id,
    currentContinuityItemKey,
    endFrameSlotMap,
    expandedPromptShotId,
    item.id,
    selectedCharIdsByShot,
    startFrameDisabledMap
  ]);

  const isMountedRef = useRef<boolean>(true);
  const activePollAbortControllersRef = useRef<Set<AbortController>>(new Set());

  useEffect(() => {
    isMountedRef.current = true;
    const controllers = activePollAbortControllersRef.current;
    return () => {
      isMountedRef.current = false;
      for (const ctrl of controllers) {
        try {
          ctrl.abort();
        } catch {
          // ignore
        }
      }
      controllers.clear();
    };
  }, []);

  // Hydrate character thumbnails (Portrait prioritized, fallback Full-Body) from IndexedDB
  useEffect(() => {
    let active = true;

    const hydrate = async () => {
      const nextUrls: Record<string, string> = {};
      const nextIds = new Set<string>();
      for (const ch of channelCharacters) {
        try {
          const portraitKey =
            ch.portraitSheetLocalKey || buildCharacterPortraitLocalKey(channel.id, ch.id);
          const bodyKey =
            ch.referenceSheetLocalKey || buildCharacterSheetLocalKey(channel.id, ch.id);
          const [portraitUrl, bodyUrl] = await Promise.all([
            loadCharacterSheetObjectUrl(portraitKey),
            loadCharacterSheetObjectUrl(bodyKey)
          ]);
          const bestUrl = portraitUrl || bodyUrl;
          if (bestUrl) {
            nextUrls[ch.id] = bestUrl;
            nextIds.add(ch.id);
          }
        } catch {
          // ignore
        }
      }
      if (!active) return;
      setCharThumbUrls(nextUrls);
      setAvailableSheetIds(nextIds);
    };

    void hydrate();

    return () => {
      active = false;
    };
  }, [channel.id, channelCharacters]);

  // Build unified shot list from synced 6a + 6b storyboards (or 6b alone if 6a missing)
  const videoShots = useMemo<VideoShotItem[]>(() => {
    const built = buildCleanFrameJsonFromChannelOutputs(imageOutput, videoOutput);

    if (built.rawImageJson || built.rawVideoJson) {
      const synced = syncImageAndVideoStoryboards(built.rawImageJson, built.rawVideoJson);
      const sceneFrames = synced.frames.filter((f) => f.kind === 'scene');
      if (sceneFrames.length > 0) {
        return sceneFrames.map((frame) => {
          const sceneNum = frame.sceneNumber || 1;
          const shotCode = (frame.shotCode || `${sceneNum}A`).toUpperCase();
          const imageSlotKey = mapCleanFrameToChannelSlotKey(frame);
          const videoSlotKey = buildVideoSlotKeyForShot(frame);
          return {
            id: frame.id,
            sceneNumber: sceneNum,
            shotCode,
            label: frame.label,
            cameraAngle: frame.cameraAngle,
            imageSlotKey,
            videoSlotKey,
            aspectRatio: frame.aspectRatio || '9:16',
            durationSec: frame.videoPrompt?.durationSec || 5,
            motionPromptEn:
              frame.videoPrompt?.motionPromptEn ||
              `Smooth cinematic motion continuing from shot ${shotCode}: ${frame.basePromptEn}`,
            cameraMovement:
              frame.videoPrompt?.cameraMovement ||
              (frame.cameraAngle ? CAMERA_ANGLE_PRESETS[frame.cameraAngle]?.labelVi || '' : ''),
            charactersPresent: frame.charactersPresent || []
          };
        });
      }
    }

    // Fallback: direct from Agent 6b scene_clips
    const rawClips =
      (videoOutput?.result?.platform as Record<string, unknown> | undefined)?.scene_clips;
    if (Array.isArray(rawClips) && rawClips.length > 0) {
      return rawClips.map((clip, idx) => {
        const obj = (clip && typeof clip === 'object' ? clip : {}) as Record<string, unknown>;
        const sceneNum = Number(obj.scene) || idx + 1;
        const shotCode = String(obj.shot_code || `${sceneNum}A`)
          .trim()
          .toUpperCase();
        const isAnchor = shotCode === `${sceneNum}A`;
        const normCode = shotCode.toLowerCase().replace(/[^a-z0-9]/g, '');
        const imageSlotKey = isAnchor
          ? `scene_${sceneNum}_image`
          : `scene_${sceneNum}_shot_${normCode}_image`;
        const videoSlotKey = isAnchor
          ? `scene_${sceneNum}_video`
          : `scene_${sceneNum}_shot_${normCode}_video`;
        const charsRaw = Array.isArray(obj.characters_present) ? obj.characters_present : [];
        return {
          id: `video-clip-${sceneNum}-${shotCode}`,
          sceneNumber: sceneNum,
          shotCode,
          label: `Cảnh ${sceneNum} · Góc ${shotCode}`,
          imageSlotKey,
          videoSlotKey,
          aspectRatio: String(obj.aspect_ratio || '9:16'),
          durationSec: Number(obj.duration_sec) || 5,
          motionPromptEn: String(
            obj.video_prompt_en || obj.motion_prompt_en || obj.prompt_en || ''
          ).trim(),
          cameraMovement: String(obj.camera_movement || '').trim(),
          charactersPresent: charsRaw.map((c) => String(c).trim().toUpperCase()).filter(Boolean)
        };
      });
    }

    return [];
  }, [imageOutput, videoOutput]);

  // All available image assets for Start Frame / End Frame selection
  const imageAssets = useMemo(
    () =>
      assets.filter(
        (a) => a.kind === 'image' && Boolean(resolveAssetPreviewUrl(a))
      ),
    [assets, resolveAssetPreviewUrl]
  );

  // Resolve default selected character IDs for a shot
  const getSelectedCharIdsForShot = useCallback(
    (shot: VideoShotItem): string[] => {
      if (selectedCharIdsByShot[shot.id]) {
        return selectedCharIdsByShot[shot.id];
      }
      if (shot.charactersPresent.length > 0) {
        const codes = new Set(shot.charactersPresent.map((c) => c.toUpperCase()));
        const matched = channelCharacters
          .filter((ch) => codes.has(ch.code.toUpperCase()))
          .map((ch) => ch.id);
        if (matched.length > 0) return matched;
      }
      // Fallback: locked characters with available reference sheets
      return channelCharacters
        .filter((ch) => ch.isLocked && availableSheetIds.has(ch.id))
        .slice(0, 3)
        .map((ch) => ch.id);
    },
    [selectedCharIdsByShot, channelCharacters, availableSheetIds]
  );

  const toggleCharacterForShot = (shot: VideoShotItem, charId: string) => {
    const current = getSelectedCharIdsForShot(shot);
    const exists = current.includes(charId);
    const next = exists ? current.filter((id) => id !== charId) : [...current, charId];
    setSelectedCharIdsByShot((prev) => ({
      ...prev,
      [shot.id]: next
    }));
  };

  const findPreviousCompletedInteraction = useCallback(
    (shot: VideoShotItem, shotIdx: number): { interactionId: string; shotCode: string } | null => {
      for (let i = shotIdx - 1; i >= 0; i--) {
        const prevShot = videoShots[i];
        const done = completedInteractionByShot[prevShot.id];
        if (done?.interactionId && prevShot.sceneNumber === shot.sceneNumber) {
          return { interactionId: done.interactionId, shotCode: prevShot.shotCode };
        }
      }
      return null;
    },
    [videoShots, completedInteractionByShot]
  );

  const handleCopyFlowPackage = async (shotId: string, text: string) => {
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied && typeof document !== 'undefined') {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        ta.style.top = '0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setCopiedShotId(shotId);
      setTimeout(() => {
        setCopiedShotId((prev) => (prev === shotId ? null : prev));
      }, 2000);
      onStatusBanner?.({
        type: 'success',
        text: 'Đã sao chép gói Continuity Video (Start Frame + Visual DNA + Prompt) sẵn sàng dán vào Google Flow.'
      });
    } else {
      setExpandedPromptShotId(shotId);
      onStatusBanner?.({
        type: 'info',
        text: 'Đã mở sẵn gói Prompt Continuity bên dưới để bạn sao chép trực tiếp.'
      });
    }
  };

  const handleRenderOmniFlashVideo = async (
    shot: VideoShotItem,
    shotIdx: number,
    startFrameAsset: DriveMediaAsset | null,
    endFrameAsset: DriveMediaAsset | null,
    includedCharacters: ChannelCharacter[],
    plan: ReturnType<typeof buildVideoContinuityPlan>
  ) => {
    if (!allowVideoApi) {
      onStatusBanner?.({
        type: 'info',
        text: 'Chế độ sản xuất hiện tại đang dùng Google Flow thủ công ($0). Hãy mở Cài đặt nâng cao và chọn chế độ hỗ trợ Video API nếu muốn gọi Omni Flash trực tiếp.'
      });
      return;
    }

    setRenderingShotId(shot.id);
    setJobErrorMap((prev) => ({ ...prev, [shot.id]: '' }));
    setJobProgressMap((prev) => ({
      ...prev,
      [shot.id]: 'Đang nén ảnh tham chiếu (Start Frame + Character Sheets)...'
    }));

    try {
      let startFramePayload: VideoReferencePayload | undefined;
      if (startFrameAsset && !startFrameDisabledMap[shot.id]) {
        const url = resolveAssetPreviewUrl(startFrameAsset);
        if (url) {
          const compressed = await imageUrlOrDataUrlToCompressedBase64(url, 1024);
          if (compressed) {
            startFramePayload = {
              role: 'start_frame',
              label: `Start Frame ${shot.shotCode}`,
              mimeType: compressed.mimeType,
              base64Data: compressed.base64Data
            };
          }
        }
      }

      let endFramePayload: VideoReferencePayload | undefined;
      if (endFrameAsset) {
        const url = resolveAssetPreviewUrl(endFrameAsset);
        if (url) {
          const compressed = await imageUrlOrDataUrlToCompressedBase64(url, 1024);
          if (compressed) {
            endFramePayload = {
              role: 'end_frame',
              label: `End Frame ${endFrameAsset.slotKey}`,
              mimeType: compressed.mimeType,
              base64Data: compressed.base64Data
            };
          }
        }
      }

      const maxCharRefSlots = Math.max(
        0,
        MAX_VIDEO_CONDITIONING_REFS - (startFramePayload ? 1 : 0) - (endFramePayload ? 1 : 0)
      );
      const characterRefs: VideoReferencePayload[] = [];
      const secondaryBodyCandidates: Array<{ ch: ChannelCharacter; bodyKey: string }> = [];

      // Pass 1: Prioritize Portrait (facial lock) for each character, fallback to Body
      for (const ch of includedCharacters) {
        if (characterRefs.length >= maxCharRefSlots) break;
        const portraitKey =
          ch.portraitSheetLocalKey || buildCharacterPortraitLocalKey(channel.id, ch.id);
        const bodyKey =
          ch.referenceSheetLocalKey || buildCharacterSheetLocalKey(channel.id, ch.id);
        const portraitBlob = await loadCharacterSheetBlob(portraitKey);
        if (portraitBlob) {
          const compressed = await compressBlobToReferenceBase64(portraitBlob, 1024, 0.86);
          characterRefs.push({
            role: 'character_sheet',
            label: `${ch.code} - ${ch.name} (Close-Up Portrait)`,
            mimeType: compressed.mimeType,
            base64Data: compressed.base64Data
          });
          secondaryBodyCandidates.push({ ch, bodyKey });
          continue;
        }
        const bodyBlob = await loadCharacterSheetBlob(bodyKey);
        if (bodyBlob) {
          const compressed = await compressBlobToReferenceBase64(bodyBlob, 1024, 0.86);
          characterRefs.push({
            role: 'character_sheet',
            label: `${ch.code} - ${ch.name} (Full-Body Turnaround)`,
            mimeType: compressed.mimeType,
            base64Data: compressed.base64Data
          });
        }
      }

      // Pass 2: If spare Omni Flash slots remain, also attach Full-Body sheet for outfit/posture lock
      for (const { ch, bodyKey } of secondaryBodyCandidates) {
        if (characterRefs.length >= maxCharRefSlots) break;
        const bodyBlob = await loadCharacterSheetBlob(bodyKey);
        if (!bodyBlob) continue;
        const compressed = await compressBlobToReferenceBase64(bodyBlob, 1024, 0.86);
        characterRefs.push({
          role: 'character_sheet',
          label: `${ch.code} - ${ch.name} (Full-Body Turnaround)`,
          mimeType: compressed.mimeType,
          base64Data: compressed.base64Data
        });
      }

      const prevInteraction = findPreviousCompletedInteraction(shot, shotIdx);
      const shouldChain = Boolean(prevInteraction && chainEnabledMap[shot.id]);

      setJobProgressMap((prev) => ({
        ...prev,
        [shot.id]: `Đang khởi tạo Job Omni Flash (${plan.totalReferenceImages}/${MAX_VIDEO_CONDITIONING_REFS} ảnh tham chiếu)...`
      }));

      const createRes = await fetchWithFirebaseAuth('/api/media/video/jobs', {
        method: 'POST',
        body: JSON.stringify({
          channelId: channel.id,
          itemId: item.id,
          outputId: videoOutput?.id || `local_video_gen_${item.id}`,
          slotKey: shot.videoSlotKey,
          sceneNumber: shot.sceneNumber,
          aspectRatio: shot.aspectRatio === '16:9' ? '16:9' : '9:16',
          durationSec: Math.max(4, Math.min(8, Math.round(shot.durationSec || 5))),
          promptEn: plan.omniPromptEn,
          ...(startFramePayload ? { startFrame: startFramePayload } : {}),
          ...(endFramePayload ? { endFrame: endFramePayload } : {}),
          ...(characterRefs.length > 0 ? { characterRefs } : {}),
          ...(shouldChain && prevInteraction
            ? { previousInteractionId: prevInteraction.interactionId }
            : {})
        })
      });

      const createParsed = await readResponseJsonSafe<{
        job?: MediaGenerationJob;
        error?: string;
      }>(createRes, 'Video Omni Flash API');

      if (!createRes.ok || !createParsed.ok || !createParsed.data?.job) {
        const errMsg = !createParsed.ok
          ? createParsed.error
          : createParsed.data?.error ||
            `Không thể khởi tạo Job Video Omni Flash (HTTP ${createRes.status}).`;
        throw new Error(errMsg);
      }

      let currentJob = createParsed.data.job;
      let pollAttempts = 0;
      const pollController = new AbortController();
      activePollAbortControllersRef.current.add(pollController);

      try {
        while (
          currentJob.status !== 'completed' &&
          currentJob.status !== 'failed' &&
          currentJob.status !== 'canceled' &&
          pollAttempts < 45
        ) {
          if (!isMountedRef.current || pollController.signal.aborted) {
            return;
          }
          pollAttempts += 1;
          setJobProgressMap((prev) => ({
            ...prev,
            [shot.id]: `Omni Flash đang dựng video góc ${shot.shotCode} (${pollAttempts * 4}s)...`
          }));
          await new Promise<void>((resolve) => {
            if (pollController.signal.aborted) {
              resolve();
              return;
            }
            const onAbort = () => {
              clearTimeout(timer);
              resolve();
            };
            const timer = setTimeout(() => {
              pollController.signal.removeEventListener('abort', onAbort);
              resolve();
            }, 4000);
            pollController.signal.addEventListener('abort', onAbort, { once: true });
          });

          if (!isMountedRef.current || pollController.signal.aborted) {
            return;
          }

          const pollRes = await fetchWithFirebaseAuth(
            `/api/media/video/jobs/${encodeURIComponent(currentJob.id)}?channelId=${encodeURIComponent(
              channel.id
            )}`,
            { method: 'GET', signal: pollController.signal }
          );
          if (!isMountedRef.current || pollController.signal.aborted) {
            return;
          }
          const pollParsed = await readResponseJsonSafe<{
            job?: MediaGenerationJob;
            error?: string;
          }>(pollRes, 'Video Omni Flash Poll API');
          if (!pollRes.ok || !pollParsed.ok || !pollParsed.data?.job) {
            const pollErr = !pollParsed.ok
              ? pollParsed.error
              : pollParsed.data?.error || `Lỗi kiểm tra Job Video (HTTP ${pollRes.status}).`;
            throw new Error(pollErr);
          }
          currentJob = pollParsed.data.job;
        }
      } finally {
        activePollAbortControllersRef.current.delete(pollController);
      }

      if (!isMountedRef.current || pollController.signal.aborted) {
        return;
      }

      if (currentJob.status !== 'completed') {
        throw new Error(
          currentJob.errorMessage ||
            'Job Video chưa hoàn tất hoặc bị máy chủ từ chối. Hãy thử lại hoặc dùng Google Flow.'
        );
      }

      if (currentJob.interactionId) {
        setCompletedInteractionByShot((prev) => ({
          ...prev,
          [shot.id]: {
            interactionId: currentJob.interactionId!,
            sceneNumber: shot.sceneNumber,
            shotCode: shot.shotCode
          }
        }));
      }

      if (currentJob.inlineBase64DataUrl) {
        const videoBlob = dataUrlToBlob(currentJob.inlineBase64DataUrl);
        await onRegisterAssetWithBlob({
          slotKey: shot.videoSlotKey,
          sceneNumber: shot.sceneNumber,
          kind: 'video',
          source: 'api_generated',
          fileName: `${shot.videoSlotKey}.mp4`,
          mimeType: videoBlob.type || 'video/mp4',
          blob: videoBlob,
          durationSec: currentJob.durationSec,
          promptUsed: plan.omniPromptEn,
          modelUsed: currentJob.model,
          estimatedCostUsd: currentJob.actualUsd
        });
      }

      if (!isMountedRef.current) return;
      setJobProgressMap((prev) => ({ ...prev, [shot.id]: '' }));
      onStatusBanner?.({
        type: 'success',
        text: `Đã dựng xong video góc ${shot.shotCode} (${plan.totalReferenceImages} ảnh đồng nhất${
          currentJob.interactionId ? ' · sẵn sàng nối mạch clip kế tiếp' : ''
        }).`
      });
    } catch (err) {
      if (!isMountedRef.current || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      const msg = err instanceof Error ? err.message : 'Lỗi tạo video Omni Flash.';
      setJobErrorMap((prev) => ({ ...prev, [shot.id]: msg }));
      setJobProgressMap((prev) => ({ ...prev, [shot.id]: '' }));
      onStatusBanner?.({ type: 'error', text: msg });
    } finally {
      if (isMountedRef.current) {
        setRenderingShotId(null);
      }
    }
  };

  return (
    <section
      data-testid="video-continuity-studio-section"
      className="rounded-xl border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] p-3.5 space-y-3"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2.5 pb-2.5 border-b border-slate-200 dark:border-[#2A3240]">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2">
            <Film className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Xưởng Video Đồng nhất (Omni Flash & Google Flow)
            </h4>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Tự động ghép Khung đầu CleanFrame + Ảnh chuẩn Nhân vật (tối đa{' '}
            <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
              {MAX_VIDEO_CONDITIONING_REFS}
            </span>{' '}
            ảnh) và hỗ trợ nối mạch clip kế tiếp trong cùng cảnh.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
          <span className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D]">
            <Film className="w-3 h-3 text-slate-500" />
            {videoShots.length} góc quay
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D]">
            <Users className="w-3 h-3 text-slate-500" />
            {availableSheetIds.size}/{channelCharacters.length} ảnh nhân vật
          </span>
        </div>
      </div>

      {/* Stale 6b warning banner */}
      {staleVideoWarningVi && (
        <div
          data-testid="video-continuity-stale-banner"
          className="rounded-lg border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <span>{staleVideoWarningVi}</span>
        </div>
      )}

      {/* Empty state if neither 6a nor 6b has shots */}
      {videoShots.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 dark:border-[#394457] bg-slate-50/70 dark:bg-[#1C222D]/60 p-4 text-center space-y-1.5">
          <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Chưa có danh sách cảnh/góc quay từ bước 6a hoặc 6b.
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Hãy chạy Agent 6a (Ảnh) hoặc Agent 6b (Video) cho mục nội dung này để mở trình dựng
            Video Đồng nhất đa góc quay.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {videoShots.map((shot, shotIdx) => {
            const matchedStartAsset =
              assets.find((a) => a.kind === 'image' && a.slotKey === shot.imageSlotKey) ||
              assets.find(
                (a) => a.kind === 'image' && a.slotKey === `scene_${shot.sceneNumber}_image`
              ) ||
              null;
            const startPreviewUrl = resolveAssetPreviewUrl(matchedStartAsset);
            const useStartFrame = Boolean(
              matchedStartAsset && startPreviewUrl && !startFrameDisabledMap[shot.id]
            );

            const selectedEndSlot = endFrameSlotMap[shot.id] || '';
            const matchedEndAsset = selectedEndSlot
              ? imageAssets.find((a) => a.slotKey === selectedEndSlot) || null
              : null;
            const endPreviewUrl = resolveAssetPreviewUrl(matchedEndAsset);

            const selectedCharIds = getSelectedCharIdsForShot(shot);
            const selectedChars = channelCharacters.filter((c) =>
              selectedCharIds.includes(c.id)
            );

            const prevInteraction = findPreviousCompletedInteraction(shot, shotIdx);
            const isChainEnabled = Boolean(prevInteraction && chainEnabledMap[shot.id]);

            const plan = buildVideoContinuityPlan({
              shotCode: shot.shotCode,
              sceneNumber: shot.sceneNumber,
              motionPromptEn: shot.motionPromptEn || 'Natural subtle cinematic movement.',
              cameraMovement: shot.cameraMovement,
              durationSec: shot.durationSec,
              aspectRatio: shot.aspectRatio,
              hasStartFrame: useStartFrame,
              hasEndFrame: Boolean(matchedEndAsset && endPreviewUrl),
              charactersInShot: selectedChars,
              availableCharacterSheetIds: availableSheetIds,
              previousInteractionId: isChainEnabled ? prevInteraction?.interactionId : null
            });

            const includedCharsForApi = selectedChars.filter((c) =>
              plan.includedCharacterCodes.includes(c.code)
            );

            const existingVideoAsset = assets.find(
              (a) => a.kind === 'video' && a.slotKey === shot.videoSlotKey
            );
            const existingVideoUrl = resolveAssetPreviewUrl(existingVideoAsset);
            const isBusy = renderingShotId === shot.id;
            const progressText = jobProgressMap[shot.id];
            const errorText = jobErrorMap[shot.id];
            const isPromptOpen = expandedPromptShotId === shot.id;

            return (
              <div
                key={shot.id}
                data-testid={`video-continuity-shot-${shot.shotCode}`}
                className="rounded-lg border border-slate-200 dark:border-[#2A3240] bg-slate-50/50 dark:bg-[#1C222D]/40 p-3 space-y-2.5"
              >
                {/* Shot Header Row */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono tabular-nums text-xs font-semibold px-1.5 py-0.5 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shrink-0">
                      {shot.shotCode}
                    </span>
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {shot.label}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                      {shot.durationSec}s · {shot.aspectRatio}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <span
                      data-testid={`video-continuity-ref-count-${shot.shotCode}`}
                      className={`font-mono tabular-nums text-[11px] font-medium px-2 py-0.5 rounded border ${
                        plan.totalReferenceImages > 0
                          ? 'border-blue-200 dark:border-blue-500/35 bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {plan.totalReferenceImages}/{MAX_VIDEO_CONDITIONING_REFS} ảnh tham chiếu
                    </span>
                    {existingVideoAsset && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Đã có video
                      </span>
                    )}
                  </div>
                </div>

                {/* Main 2-column Grid: Frames & Controls */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
                  {/* Left: Start Frame + Optional End Frame Preview */}
                  <div className="lg:col-span-5 space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      {/* Start Frame */}
                      <div className="rounded-md border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] p-2 space-y-1.5 flex flex-col">
                        <div className="flex items-center justify-between gap-1 h-4">
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            Khung đầu
                          </span>
                          {startPreviewUrl && (
                            <label className="inline-flex items-center gap-1 text-[10px] text-slate-600 dark:text-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={useStartFrame}
                                onChange={(e) =>
                                  setStartFrameDisabledMap((prev) => ({
                                    ...prev,
                                    [shot.id]: !e.target.checked
                                  }))
                                }
                                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                              />
                              <span>Khóa</span>
                            </label>
                          )}
                        </div>
                        {startPreviewUrl ? (
                          <img
                            src={startPreviewUrl}
                            alt={`Khung đầu ${shot.shotCode}`}
                            className={`w-full h-24 object-cover rounded border border-slate-200 dark:border-[#2A3240] ${
                              useStartFrame ? '' : 'opacity-40 grayscale'
                            }`}
                          />
                        ) : (
                          <div className="w-full h-24 rounded border border-dashed border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] flex flex-col items-center justify-center text-center px-2 gap-1">
                            <ImageIcon className="w-4 h-4 text-slate-400" />
                            <span className="text-[10px] text-slate-500 dark:text-slate-400 leading-tight">
                              Chưa có ảnh 6a góc {shot.shotCode}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* End Frame */}
                      <div className="rounded-md border border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] p-2 space-y-1.5 flex flex-col">
                        <div className="flex items-center justify-between gap-1 h-4">
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            Khung cuối
                          </span>
                          <span className="text-[10px] text-slate-400 dark:text-slate-500 whitespace-nowrap">
                            Tuỳ chọn
                          </span>
                        </div>
                        {endPreviewUrl ? (
                          <img
                            src={endPreviewUrl}
                            alt={`Khung cuối ${shot.shotCode}`}
                            className="w-full h-16 object-cover rounded border border-slate-200 dark:border-[#2A3240]"
                          />
                        ) : (
                          <div className="w-full h-16 rounded border border-dashed border-slate-200 dark:border-[#2A3240] bg-slate-50 dark:bg-[#1C222D] flex items-center justify-center text-[10px] text-slate-400 px-1.5 text-center leading-tight">
                            Không nội suy
                          </div>
                        )}
                        <select
                          aria-label={`Chọn khung cuối cho góc ${shot.shotCode}`}
                          value={selectedEndSlot}
                          onChange={(e) =>
                            setEndFrameSlotMap((prev) => ({
                              ...prev,
                              [shot.id]: e.target.value
                            }))
                          }
                          className="w-full px-1.5 py-1 text-[10px] rounded border border-slate-200 dark:border-[#394457] bg-slate-50 dark:bg-[#1C222D] text-slate-800 dark:text-slate-200"
                        >
                          <option value="">Không dùng</option>
                          {imageAssets.map((imgAsset) => (
                            <option key={imgAsset.id} value={imgAsset.slotKey}>
                              {imgAsset.slotKey}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {existingVideoUrl && (
                      <div className="rounded-md overflow-hidden border border-slate-200 dark:border-[#2A3240] bg-black">
                        <video
                          src={existingVideoUrl}
                          controls
                          className="w-full max-h-40 object-contain"
                        />
                      </div>
                    )}
                  </div>

                  {/* Right: Character Ref Chips + Chaining + Actions */}
                  <div className="lg:col-span-7 flex flex-col justify-between gap-2.5">
                    <div className="space-y-2">
                      {/* Character Reference Sheet Selector */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1">
                            <UserCheck className="w-3.5 h-3.5 text-slate-400" />
                            Ảnh chuẩn Nhân vật gắn kèm (Character Bible):
                          </span>
                          {plan.omittedCharacterCodes.length > 0 && (
                            <span className="text-[10px] text-amber-700 dark:text-amber-300">
                              Vượt giới hạn 6 ảnh, tạm ẩn: {plan.omittedCharacterCodes.join(', ')}
                            </span>
                          )}
                        </div>

                        {channelCharacters.length === 0 ? (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Kênh chưa có nhân vật nào trong Hồ sơ Kênh → Thư viện Nhân vật.
                          </p>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {channelCharacters.map((ch) => {
                              const isSelected = selectedCharIds.includes(ch.id);
                              const hasSheet = availableSheetIds.has(ch.id);
                              const thumb = charThumbUrls[ch.id];
                              return (
                                <button
                                  key={ch.id}
                                  type="button"
                                  onClick={() => toggleCharacterForShot(shot, ch.id)}
                                  className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] transition-colors ${
                                    isSelected
                                      ? 'border-blue-500 bg-blue-50 dark:bg-blue-500/15 text-blue-900 dark:text-blue-200 font-medium'
                                      : 'border-slate-200 dark:border-[#2A3240] bg-white dark:bg-[#161B22] text-slate-600 dark:text-slate-400 hover:border-slate-300'
                                  }`}
                                >
                                  {thumb ? (
                                    <img
                                      src={thumb}
                                      alt={ch.name}
                                      className="w-4 h-4 rounded-sm object-cover shrink-0"
                                    />
                                  ) : (
                                    <span className="w-4 h-4 rounded-sm bg-slate-200 dark:bg-slate-700 text-[9px] flex items-center justify-center shrink-0">
                                      ?
                                    </span>
                                  )}
                                  <span className="font-mono text-[10px]">{ch.code}</span>
                                  <span className="truncate max-w-[100px]">{ch.name}</span>
                                  {!hasSheet && (
                                    <span
                                      title="Nhân vật chưa có ảnh mẫu — chỉ bơm Visual DNA chữ"
                                      className="text-[10px] text-amber-600 dark:text-amber-400"
                                    >
                                      (chỉ DNA)
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* Motion Summary + Chaining Toggle */}
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-white dark:bg-[#161B22] border border-slate-200 dark:border-[#2A3240] rounded-md px-2.5 py-1.5">
                        <p className="text-slate-700 dark:text-slate-300 line-clamp-2 flex-1 min-w-[200px]">
                          {shot.motionPromptEn || 'Chưa có mô tả chuyển động từ Agent 6b.'}
                        </p>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedPromptShotId((prev) => (prev === shot.id ? null : shot.id))
                          }
                          className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                        >
                          {isPromptOpen ? 'Ẩn gói Prompt' : 'Xem gói Prompt'}
                        </button>
                      </div>

                      {isPromptOpen && (
                        <pre className="p-2.5 rounded-md border border-slate-200 dark:border-[#2A3240] bg-slate-900 text-slate-100 text-[11px] font-mono whitespace-pre-wrap overflow-x-auto max-h-48">
                          {plan.googleFlowCopyPackage}
                        </pre>
                      )}

                      {/* Optional Chaining from previous clip in same scene */}
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <label
                          className={`inline-flex items-center gap-1.5 ${
                            prevInteraction
                              ? 'text-slate-700 dark:text-slate-300 cursor-pointer'
                              : 'text-slate-400 dark:text-slate-500 cursor-not-allowed'
                          }`}
                        >
                          <input
                            type="checkbox"
                            disabled={!prevInteraction}
                            checked={isChainEnabled}
                            onChange={(e) =>
                              setChainEnabledMap((prev) => ({
                                ...prev,
                                [shot.id]: e.target.checked
                              }))
                            }
                            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 disabled:opacity-50"
                          />
                          <Link2 className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {prevInteraction
                              ? `Nối mạch từ clip ${prevInteraction.shotCode} (previous_interaction_id)`
                              : 'Nối mạch clip trước (khả dụng sau khi tạo xong góc trước trong cùng cảnh)'}
                          </span>
                        </label>
                      </div>

                      {/* Progress / Error Feedback */}
                      {progressText && (
                        <div className="flex items-center gap-2 text-xs text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/35 rounded-md px-2.5 py-1.5">
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                          <span>{progressText}</span>
                        </div>
                      )}
                      {errorText && (
                        <div className="flex items-start gap-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/35 rounded-md px-2.5 py-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{errorText}</span>
                        </div>
                      )}
                    </div>

                    {/* Action Row */}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        data-testid={`video-continuity-copy-flow-${shot.shotCode}`}
                        onClick={() =>
                          void handleCopyFlowPackage(shot.id, plan.googleFlowCopyPackage)
                        }
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                          allowVideoApi
                            ? 'border border-slate-300 dark:border-[#394457] bg-white dark:bg-[#161B22] text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1F2631]'
                            : 'bg-blue-600 hover:bg-blue-700 text-white'
                        }`}
                      >
                        {copiedShotId === shot.id ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {copiedShotId === shot.id
                            ? 'Đã sao chép gói Continuity'
                            : 'Sao chép gói Continuity (Google Flow)'}
                        </span>
                      </button>

                      <button
                        type="button"
                        data-testid={`video-continuity-render-omni-${shot.shotCode}`}
                        disabled={isBusy || !allowVideoApi}
                        title={
                          allowVideoApi
                            ? 'Tạo video đa ảnh tham chiếu qua Gemini Omni Flash Interactions API'
                            : 'Bật chế độ có Video API trong Cài đặt nâng cao để dựng trực tiếp qua Omni Flash'
                        }
                        onClick={() =>
                          void handleRenderOmniFlashVideo(
                            shot,
                            shotIdx,
                            matchedStartAsset,
                            matchedEndAsset,
                            includedCharsForApi,
                            plan
                          )
                        }
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                          allowVideoApi
                            ? 'bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white'
                            : 'border border-slate-200 dark:border-[#2A3240] bg-slate-100 dark:bg-[#1C222D] text-slate-400 dark:text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : allowVideoApi ? (
                          <Play className="w-3.5 h-3.5" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {isBusy
                            ? 'Đang dựng Video Omni Flash...'
                            : allowVideoApi
                              ? 'Tạo Video Omni Flash'
                              : 'Tạo Video Omni Flash (cần bật Video API)'}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
