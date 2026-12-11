import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  CloudUpload,
  Download,
  Film,
  Loader2,
  Play,
  Scissors,
  Sliders,
  Square,
  Volume2,
  Wand2
} from 'lucide-react';
import { AgentOutput, CalendarItem, Channel, DriveMediaAsset } from '../types/domain';
import { ProductionModeId } from '../config/productionModes.config';
import {
  SceneTimingSegment,
  SceneVideoPlaybackPlan,
  ShortClipHandlingMode,
  VideoEditCutConfig,
  VideoEditPlan,
  VideoEditorCameraEffect,
  VideoEditorCaptionPosition,
  VideoEditorTransitionKind,
  buildAssemblyManifestJson,
  buildFcpxmlFromEditPlan,
  buildSrtFromSceneTimings,
  computeKenBurnsTransform,
  computeSceneVideoPlaybackPlan,
  computeSceneVideoTargetTimeSec,
  extractVideoEditPlanFromOutputs,
  resolveSceneMediaAssetForTimeline,
  trimWavSilenceAndCompressPauses
} from '../utils/manifestAndSrtBuilder';
import {
  buildStudioItemKey,
  loadVideoEditorState,
  saveVideoEditorState
} from '../services/studioUiStateStore';

export interface VideoEditorStudioSectionProps {
  channel: Channel;
  item: CalendarItem;
  productionMode: ProductionModeId;
  aspectRatio: '9:16' | '16:9' | '1:1' | '4:5';
  allowVideoRender: boolean;
  videoEditOutput: AgentOutput | null;
  segments: SceneTimingSegment[];
  assets: DriveMediaAsset[];
  autoDuckingGain: number;
  onChangeAutoDuckingGain: (gain: number) => void;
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
  }) => Promise<DriveMediaAsset>;
  onSyncAllToDrive: () => Promise<void>;
  onDownloadAsset: (asset: DriveMediaAsset, preferredFileName?: string) => Promise<void>;
  onStatusBanner: (banner: { type: 'info' | 'success' | 'error'; text: string }) => void;
}

const CAMERA_EFFECT_LABELS: Record<VideoEditorCameraEffect, string> = {
  none: 'Tĩnh (None)',
  zoom_in: 'Zoom In',
  zoom_out: 'Zoom Out',
  pan_left: 'Pan Trái',
  pan_right: 'Pan Phải'
};

const TRANSITION_LABELS: Record<VideoEditorTransitionKind, string> = {
  cut: 'Cắt thẳng (Cut)',
  crossfade: 'Hòa tan (Crossfade)',
  dip_to_black: 'Chuyển đen (Dip Black)',
  whip_pan: 'Lướt nhanh (Whip Pan)'
};

const CAPTION_POS_LABELS: Record<VideoEditorCaptionPosition, string> = {
  top_safe: 'Trên (Safe)',
  center: 'Giữa',
  bottom_safe: 'Dưới (Safe)'
};

function formatTimecodeShort(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${secs.toFixed(1).padStart(4, '0')}`;
}

function getCanvasDimensionsForAspect(
  aspectRatio: '9:16' | '16:9' | '1:1' | '4:5',
  mode: 'preview' | 'export'
): { width: number; height: number } {
  if (mode === 'preview') {
    if (aspectRatio === '16:9') return { width: 480, height: 270 };
    if (aspectRatio === '1:1') return { width: 320, height: 320 };
    if (aspectRatio === '4:5') return { width: 320, height: 400 };
    return { width: 270, height: 480 };
  }
  if (aspectRatio === '16:9') return { width: 960, height: 540 };
  if (aspectRatio === '1:1') return { width: 720, height: 720 };
  if (aspectRatio === '4:5') return { width: 720, height: 900 };
  return { width: 540, height: 960 };
}

function wrapCanvasTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines.slice(0, 3);
}

function drawMediaLayerTransformed(params: {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  mediaSource: HTMLImageElement | HTMLVideoElement;
  scale: number;
  offsetXFraction: number;
  offsetYFraction: number;
  alpha: number;
}) {
  const { ctx, width, height, mediaSource, scale, offsetXFraction, offsetYFraction, alpha } = params;
  const srcW =
    mediaSource instanceof HTMLVideoElement
      ? mediaSource.videoWidth || width
      : mediaSource.naturalWidth || width;
  const srcH =
    mediaSource instanceof HTMLVideoElement
      ? mediaSource.videoHeight || height
      : mediaSource.naturalHeight || height;
  if (srcW <= 0 || srcH <= 0) return;

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.translate(width / 2 + offsetXFraction * width, height / 2 + offsetYFraction * height);
  ctx.scale(scale, scale);
  ctx.translate(-width / 2, -height / 2);

  const coverScale = Math.max(width / srcW, height / srcH);
  const drawW = srcW * coverScale;
  const drawH = srcH * coverScale;
  const dx = (width - drawW) / 2;
  const dy = (height - drawH) / 2;
  try {
    ctx.drawImage(mediaSource, dx, dy, drawW, drawH);
  } catch {
    // Fallback if video frame is not ready yet
  }
  ctx.restore();
}

function drawEditorFrame(params: {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  cut: VideoEditCutConfig;
  topic: string;
  progress: number;
  localSec: number;
  mediaSource: HTMLImageElement | HTMLVideoElement | null;
  previousCut?: VideoEditCutConfig | null;
  previousMediaSource?: HTMLImageElement | HTMLVideoElement | null;
  captionStyling: VideoEditPlan['captionStyling'];
  showSafeZone: boolean;
}) {
  const {
    ctx,
    width,
    height,
    cut,
    topic,
    progress,
    localSec,
    mediaSource,
    previousCut,
    previousMediaSource,
    captionStyling,
    showSafeZone
  } = params;

  ctx.save();
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, width, height);

  const transform = computeKenBurnsTransform({
    effect: cut.cameraEffect,
    zoomIntensity: cut.zoomIntensity,
    progress,
    localSec,
    transitionIn: cut.transitionIn,
    transitionDurationSec: cut.transitionDurationSec
  });

  // Khi đang trong vùng chuyển cảnh (crossfade / whip_pan), vẽ lớp nền là khung cuối của cảnh trước để nối mượt không chớp đen
  if (
    previousCut &&
    previousMediaSource &&
    cut.transitionDurationSec > 0 &&
    localSec >= 0 &&
    localSec < cut.transitionDurationSec &&
    (cut.transitionIn === 'crossfade' || cut.transitionIn === 'whip_pan')
  ) {
    const prevTransform = computeKenBurnsTransform({
      effect: previousCut.cameraEffect,
      zoomIntensity: previousCut.zoomIntensity,
      progress: 1,
      localSec: previousCut.durationSec,
      transitionIn: 'cut',
      transitionDurationSec: 0
    });
    const prevWhipExit =
      cut.transitionIn === 'whip_pan' ? -(0.35 - transform.whipShiftXFraction) : 0;
    drawMediaLayerTransformed({
      ctx,
      width,
      height,
      mediaSource: previousMediaSource,
      scale: prevTransform.scale,
      offsetXFraction: prevTransform.offsetXFraction + prevWhipExit,
      offsetYFraction: prevTransform.offsetYFraction,
      alpha: 1
    });
  }

  ctx.globalAlpha = Math.max(0.05, transform.opacity);
  ctx.translate(
    width / 2 + (transform.offsetXFraction + transform.whipShiftXFraction) * width,
    height / 2 + transform.offsetYFraction * height
  );
  ctx.scale(transform.scale, transform.scale);
  ctx.translate(-width / 2, -height / 2);

  if (mediaSource) {
    const srcW =
      mediaSource instanceof HTMLVideoElement
        ? mediaSource.videoWidth || width
        : mediaSource.naturalWidth || width;
    const srcH =
      mediaSource instanceof HTMLVideoElement
        ? mediaSource.videoHeight || height
        : mediaSource.naturalHeight || height;
    const coverScale = Math.max(width / srcW, height / srcH);
    const drawW = srcW * coverScale;
    const drawH = srcH * coverScale;
    const dx = (width - drawW) / 2;
    const dy = (height - drawH) / 2;
    try {
      ctx.drawImage(mediaSource, dx, dy, drawW, drawH);
    } catch {
      // Fallback backdrop if video frame is not ready yet
    }
  } else {
    // Editorial Animatic backdrop when scene asset hasn't been uploaded yet
    const grad = ctx.createLinearGradient(0, 0, width, height);
    const hueA = (210 + cut.scene * 22) % 360;
    const hueB = (245 + cut.scene * 22) % 360;
    grad.addColorStop(0, `hsl(${hueA}, 45%, 16%)`);
    grad.addColorStop(1, `hsl(${hueB}, 52%, 10%)`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1;
    const step = Math.max(28, Math.round(width / 10));
    for (let x = step; x < width; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
    ctx.font = `700 ${Math.round(width * 0.055)}px "Be Vietnam Pro", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(`CẢNH ${cut.scene} · ANIMATIC`, width / 2, height * 0.36);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.9)';
    ctx.font = `500 ${Math.round(width * 0.036)}px "Be Vietnam Pro", system-ui, sans-serif`;
    const topicLines = wrapCanvasTextLines(ctx, topic, width * 0.8);
    topicLines.forEach((line, idx) => {
      ctx.fillText(line, width / 2, height * 0.43 + idx * Math.round(width * 0.052));
    });
  }
  ctx.restore();

  if (transform.dipBlackAlpha > 0) {
    ctx.fillStyle = `rgba(2, 6, 23, ${transform.dipBlackAlpha})`;
    ctx.fillRect(0, 0, width, height);
  }

  // Safe zone guide overlay (preview only)
  if (showSafeZone) {
    ctx.save();
    ctx.strokeStyle = 'rgba(99, 102, 241, 0.45)';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.strokeRect(width * 0.08, height * 0.12, width * 0.84, height * 0.72);
    ctx.restore();
  }

  // Burnt-in Vietnamese subtitle inside Safe Zone
  const captionText = cut.overlayCaptionVi.trim();
  if (captionText) {
    ctx.save();
    const fontSize = Math.max(14, Math.round(width * 0.052));
    const fontFamily = `"${captionStyling.fontFamily || 'Be Vietnam Pro'}", "Inter", system-ui, sans-serif`;
    ctx.font = `${captionStyling.fontWeight || '700'} ${fontSize}px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const maxTextW = width * 0.82;
    const lines = wrapCanvasTextLines(ctx, captionText, maxTextW);
    const lineHeight = Math.round(fontSize * 1.32);
    const blockH = lines.length * lineHeight + Math.round(fontSize * 0.7);
    const blockW =
      Math.min(
        maxTextW + 24,
        Math.max(...lines.map((l) => ctx.measureText(l).width)) + Math.round(fontSize * 1.1)
      );

    let centerY = height * 0.76;
    if (cut.captionPosition === 'top_safe') {
      centerY = height * 0.2;
    } else if (cut.captionPosition === 'center') {
      centerY = height * 0.5;
    }

    const boxX = (width - blockW) / 2;
    const boxY = centerY - blockH / 2;
    const scrimOpacity = Math.max(0.2, Math.min(0.9, captionStyling.backgroundScrimOpacity ?? 0.65));

    ctx.fillStyle = `rgba(15, 23, 42, ${scrimOpacity})`;
    const r = Math.max(6, Math.round(fontSize * 0.35));
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, blockW, blockH, r);
    ctx.fill();

    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(2, Math.round(fontSize * 0.14));
    ctx.strokeStyle = captionStyling.strokeColor || '#0F172A';
    ctx.fillStyle = captionStyling.textColor || '#FFFFFF';

    const firstLineY = centerY - ((lines.length - 1) * lineHeight) / 2;
    lines.forEach((line, idx) => {
      const ly = firstLineY + idx * lineHeight;
      ctx.strokeText(line, width / 2, ly);
      ctx.fillText(line, width / 2, ly);
    });
    ctx.restore();
  }
}

export const VideoEditorStudioSection: React.FC<VideoEditorStudioSectionProps> = ({
  channel,
  item,
  productionMode,
  aspectRatio,
  allowVideoRender,
  videoEditOutput,
  segments,
  assets,
  autoDuckingGain,
  onChangeAutoDuckingGain,
  resolveAssetPreviewUrl,
  onRegisterAssetWithBlob,
  onSyncAllToDrive,
  onDownloadAsset,
  onStatusBanner
}) => {
  const basePlan = useMemo(
    () =>
      extractVideoEditPlanFromOutputs({
        videoEditResult: videoEditOutput?.result || null,
        segments,
        defaultAspectRatio: aspectRatio,
        topic: item.topic
      }),
    [videoEditOutput, segments, aspectRatio, item.topic]
  );

  const currentEditorItemKey = buildStudioItemKey(channel.id, item.id);
  const initialEditorUi = useMemo(
    () =>
      loadVideoEditorState({
        channelId: channel.id,
        itemId: item.id,
        defaultScene: segments[0]?.scene || 1,
        defaultSilenceMaxPauseMs: basePlan.silenceTrimMs || 220
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  // User overrides on top of AI EDL plan (per scene, persisted in localStorage)
  const [cutOverrides, setCutOverrides] = useState<
    Record<number, Partial<VideoEditCutConfig>>
  >(initialEditorUi.cutOverrides);
  const [selectedScene, setSelectedScene] = useState<number>(initialEditorUi.selectedScene);
  const [previewProgress, setPreviewProgress] = useState<number>(0.35);
  const [showSafeZone, setShowSafeZone] = useState<boolean>(initialEditorUi.showSafeZone);
  const [silenceMaxPauseMs, setSilenceMaxPauseMs] = useState<number>(
    initialEditorUi.silenceMaxPauseMs
  );
  const [silenceThresholdDb, setSilenceThresholdDb] = useState<number>(
    initialEditorUi.silenceThresholdDb
  );
  const [isTrimmingSilence, setIsTrimmingSilence] = useState<boolean>(false);
  const [lastTrimReport, setLastTrimReport] = useState<{
    originalDurationSec: number;
    trimmedDurationSec: number;
    removedSilenceSec: number;
    segmentsTrimmedCount: number;
  } | null>(null);

  // In-browser Master Video Render state
  const [shortClipMode, setShortClipMode] = useState<ShortClipHandlingMode>(
    initialEditorUi.shortClipMode
  );
  const [isRenderingMaster, setIsRenderingMaster] = useState<boolean>(false);
  const [renderProgressPct, setRenderProgressPct] = useState<number>(0);
  const [renderStatusLabel, setRenderStatusLabel] = useState<string>('');
  const [isExportingNle, setIsExportingNle] = useState<boolean>(false);
  const renderCancelRef = useRef<boolean>(false);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeEditorItemKeyRef = useRef<string>(currentEditorItemKey);

  useEffect(() => {
    return () => {
      renderCancelRef.current = true;
    };
  }, []);

  useEffect(() => {
    if (activeEditorItemKeyRef.current === currentEditorItemKey) return;
    activeEditorItemKeyRef.current = currentEditorItemKey;
    const restored = loadVideoEditorState({
      channelId: channel.id,
      itemId: item.id,
      defaultScene: segments[0]?.scene || 1,
      defaultSilenceMaxPauseMs: basePlan.silenceTrimMs || 220
    });
    setCutOverrides(restored.cutOverrides);
    setSelectedScene(restored.selectedScene);
    setShowSafeZone(restored.showSafeZone);
    setSilenceMaxPauseMs(restored.silenceMaxPauseMs);
    setSilenceThresholdDb(restored.silenceThresholdDb);
    setShortClipMode(restored.shortClipMode);
  }, [basePlan.silenceTrimMs, channel.id, currentEditorItemKey, item.id, segments]);

  useEffect(() => {
    if (activeEditorItemKeyRef.current !== currentEditorItemKey) return;
    saveVideoEditorState({
      channelId: channel.id,
      itemId: item.id,
      state: {
        cutOverrides,
        selectedScene,
        showSafeZone,
        silenceMaxPauseMs,
        silenceThresholdDb,
        shortClipMode
      }
    });
  }, [
    channel.id,
    currentEditorItemKey,
    cutOverrides,
    item.id,
    selectedScene,
    shortClipMode,
    showSafeZone,
    silenceMaxPauseMs,
    silenceThresholdDb
  ]);

  const effectivePlan = useMemo<VideoEditPlan>(() => {
    return {
      ...basePlan,
      silenceTrimMs: silenceMaxPauseMs,
      cuts: basePlan.cuts.map((cut) => ({
        ...cut,
        ...(cutOverrides[cut.scene] || {})
      }))
    };
  }, [basePlan, cutOverrides, silenceMaxPauseMs]);

  const activeCut = useMemo(
    () =>
      effectivePlan.cuts.find((c) => c.scene === selectedScene) ||
      effectivePlan.cuts[0] ||
      null,
    [effectivePlan.cuts, selectedScene]
  );

  const totalDurationSec = useMemo(
    () =>
      effectivePlan.cuts.length > 0
        ? effectivePlan.cuts[effectivePlan.cuts.length - 1].endSec
        : 0,
    [effectivePlan.cuts]
  );

  const voiceAsset = useMemo(
    () => assets.find((a) => a.slotKey === 'master_voiceover' && a.kind === 'audio') || null,
    [assets]
  );
  const musicAsset = useMemo(
    () => assets.find((a) => a.slotKey === 'background_music' && a.kind === 'audio') || null,
    [assets]
  );
  const finalMasterAsset = useMemo(
    () => assets.find((a) => a.slotKey === 'final_master_video' && a.kind === 'video') || null,
    [assets]
  );
  const fcpxmlAsset = useMemo(
    () => assets.find((a) => a.slotKey === 'project_edl_xml') || null,
    [assets]
  );

  const activeSceneAsset = useMemo(() => {
    if (!activeCut) return null;
    return resolveSceneMediaAssetForTimeline({
      assets,
      sceneNumber: activeCut.scene,
      fallbackCoverForScene1: true
    });
  }, [assets, activeCut]);

  const activeScenePreviewUrl = useMemo(
    () => resolveAssetPreviewUrl(activeSceneAsset),
    [activeSceneAsset, resolveAssetPreviewUrl]
  );

  // Render live monitor frame whenever scene, progress, or EDL override changes
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas || !activeCut) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dims = getCanvasDimensionsForAspect(effectivePlan.aspectRatio, 'preview');
    if (canvas.width !== dims.width || canvas.height !== dims.height) {
      canvas.width = dims.width;
      canvas.height = dims.height;
    }

    let cancelled = false;
    const localSec = Number((activeCut.durationSec * previewProgress).toFixed(2));

    const drawWithMedia = (media: HTMLImageElement | HTMLVideoElement | null) => {
      if (cancelled) return;
      drawEditorFrame({
        ctx,
        width: dims.width,
        height: dims.height,
        cut: activeCut,
        topic: item.topic,
        progress: previewProgress,
        localSec,
        mediaSource: media,
        captionStyling: effectivePlan.captionStyling,
        showSafeZone
      });
    };

    if (activeSceneAsset?.kind === 'image' && activeScenePreviewUrl) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => drawWithMedia(img);
      img.onerror = () => drawWithMedia(null);
      img.src = activeScenePreviewUrl;
    } else if (activeSceneAsset?.kind === 'video' && activeScenePreviewUrl) {
      const vid = document.createElement('video');
      vid.muted = true;
      vid.loop = false;
      vid.playsInline = true;
      vid.crossOrigin = 'anonymous';
      vid.onloadeddata = () => {
        try {
          const targetSec = computeSceneVideoTargetTimeSec({
            clipDurationSec: vid.duration || activeCut.durationSec,
            sceneDurationSec: activeCut.durationSec,
            localSec,
            mode: shortClipMode
          });
          vid.currentTime = targetSec;
        } catch {
          drawWithMedia(vid);
        }
      };
      vid.onseeked = () => drawWithMedia(vid);
      vid.onerror = () => drawWithMedia(null);
      vid.src = activeScenePreviewUrl;
      drawWithMedia(null);
    } else {
      drawWithMedia(null);
    }

    return () => {
      cancelled = true;
    };
  }, [
    activeCut,
    activeSceneAsset,
    activeScenePreviewUrl,
    effectivePlan.aspectRatio,
    effectivePlan.captionStyling,
    item.topic,
    previewProgress,
    shortClipMode,
    showSafeZone
  ]);

  const updateCutField = useCallback(
    <K extends keyof VideoEditCutConfig>(
      scene: number,
      field: K,
      value: VideoEditCutConfig[K]
    ) => {
      setCutOverrides((prev) => ({
        ...prev,
        [scene]: {
          ...(prev[scene] || {}),
          [field]: value
        }
      }));
      setSelectedScene(scene);
    },
    []
  );

  // 1-click PCM Silence Trimmer on master_voiceover WAV
  const handleAutoTrimVoiceSilence = async () => {
    if (!voiceAsset) {
      onStatusBanner({
        type: 'info',
        text: 'Chưa có file Giọng đọc (master_voiceover). Hãy tạo TTS hoặc nhập file .wav ở bước 6b/6c trước khi cắt khoảng lặng.'
      });
      return;
    }
    const url = resolveAssetPreviewUrl(voiceAsset);
    if (!url) {
      onStatusBanner({
        type: 'error',
        text: 'Không tìm thấy dữ liệu cục bộ của file giọng đọc để phân tích sóng âm. Vui lòng nhập lại file .wav.'
      });
      return;
    }

    setIsTrimmingSilence(true);
    try {
      const resp = await fetch(url);
      const rawBuf = new Uint8Array(await resp.arrayBuffer());
      const trimmed = trimWavSilenceAndCompressPauses(rawBuf, {
        silenceThresholdDb,
        maxPauseMs: silenceMaxPauseMs,
        targetPauseMs: Math.max(100, Math.round(silenceMaxPauseMs * 0.72)),
        edgePaddingMs: 60
      });

      setLastTrimReport({
        originalDurationSec: trimmed.originalDurationSec,
        trimmedDurationSec: trimmed.trimmedDurationSec,
        removedSilenceSec: trimmed.removedSilenceSec,
        segmentsTrimmedCount: trimmed.segmentsTrimmedCount
      });

      if (!trimmed.wasModified) {
        onStatusBanner({
          type: 'info',
          text: `Giọng đọc hiện tại (${trimmed.originalDurationSec.toFixed(2)}s) đã gọn, không có khoảng lặng thừa vượt quá ${silenceMaxPauseMs}ms ở ngưỡng ${silenceThresholdDb}dB.`
        });
        return;
      }

      const trimmedBlob = new Blob([new Uint8Array(trimmed.wavBytes)], { type: 'audio/wav' });
      const baseName = voiceAsset.fileName.replace(/\.wav$/i, '');
      await onRegisterAssetWithBlob({
        slotKey: 'master_voiceover',
        sceneNumber: null,
        kind: 'audio',
        source: 'timeline_export',
        fileName: `${baseName}_trimmed.wav`,
        mimeType: 'audio/wav',
        blob: trimmedBlob,
        durationSec: trimmed.trimmedDurationSec
      });

      onStatusBanner({
        type: 'success',
        text: `Đã cắt bỏ ${trimmed.removedSilenceSec.toFixed(2)}s khoảng lặng thừa (${trimmed.segmentsTrimmedCount} đoạn): ${trimmed.originalDurationSec.toFixed(2)}s → ${trimmed.trimmedDurationSec.toFixed(2)}s và tự động căn lại trục thời gian các cảnh.`
      });
    } catch (err) {
      onStatusBanner({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Không thể phân tích sóng âm WAV. Hãy đảm bảo tệp giọng đọc là định dạng WAV PCM 16-bit.'
      });
    } finally {
      setIsTrimmingSilence(false);
    }
  };

  // Export .SRT + EDL/JSON + FCPXML (.fcpxml)
  const handleExportNleProjectPackage = async (syncToDrive: boolean) => {
    setIsExportingNle(true);
    try {
      const updatedSegments = effectivePlan.cuts.map((c) => ({
        scene: c.scene,
        durationSec: c.durationSec,
        captionVi: c.overlayCaptionVi,
        spokenLineVi: c.overlayCaptionVi
      }));
      const srtBundle = buildSrtFromSceneTimings({
        scenes: updatedSegments,
        masterVoiceoverDurationSec: voiceAsset?.durationSec || totalDurationSec || null
      });
      const manifestObj = buildAssemblyManifestJson({
        channelId: channel.id,
        itemId: item.id,
        topic: item.topic,
        productionMode,
        aspectRatio: effectivePlan.aspectRatio,
        segments: srtBundle.segments,
        assets,
        autoDuckingMusicGain: autoDuckingGain,
        editPlan: effectivePlan
      });
      const fcpxmlString = buildFcpxmlFromEditPlan({
        projectName: `Ngay_${item.day}_${item.topic}`,
        plan: effectivePlan,
        assets,
        autoDuckingMusicGain: autoDuckingGain
      });

      const srtBlob = new Blob([srtBundle.srtContent], { type: 'text/plain;charset=utf-8' });
      const edlBlob = new Blob([JSON.stringify(manifestObj, null, 2)], {
        type: 'application/json;charset=utf-8'
      });
      const xmlBlob = new Blob([fcpxmlString], { type: 'application/xml;charset=utf-8' });

      await onRegisterAssetWithBlob({
        slotKey: 'subtitles_srt',
        sceneNumber: null,
        kind: 'subtitle',
        source: 'timeline_export',
        fileName: `day_${item.day}_subtitles.srt`,
        mimeType: 'text/plain',
        blob: srtBlob,
        durationSec: srtBundle.totalDurationSec
      });
      await onRegisterAssetWithBlob({
        slotKey: 'assembly_manifest',
        sceneNumber: null,
        kind: 'manifest',
        source: 'timeline_export',
        fileName: `day_${item.day}_assembly_manifest.json`,
        mimeType: 'application/json',
        blob: edlBlob,
        durationSec: srtBundle.totalDurationSec
      });
      await onRegisterAssetWithBlob({
        slotKey: 'project_edl_xml',
        sceneNumber: null,
        kind: 'manifest',
        source: 'timeline_export',
        fileName: `day_${item.day}_project_timeline.fcpxml`,
        mimeType: 'application/xml',
        blob: xmlBlob,
        durationSec: srtBundle.totalDurationSec
      });

      if (syncToDrive) {
        await onSyncAllToDrive();
      } else {
        const downloadBlob = (blob: Blob, name: string) => {
          const u = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = u;
          a.download = name;
          a.click();
          setTimeout(() => URL.revokeObjectURL(u), 1500);
        };
        downloadBlob(srtBlob, `day_${item.day}_subtitles.srt`);
        downloadBlob(edlBlob, `day_${item.day}_assembly_manifest.json`);
        downloadBlob(xmlBlob, `day_${item.day}_project_timeline.fcpxml`);

        onStatusBanner({
          type: 'success',
          text: 'Đã xuất trọn bộ dự án NLE (.SRT + assembly_manifest.json + project_timeline.fcpxml) và đăng ký vào thư mục 04_Phu_De_Va_Ban_Dung.'
        });
      }
    } catch (err) {
      onStatusBanner({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Lỗi xuất gói dự án NLE (.SRT / EDL / FCPXML).'
      });
    } finally {
      setIsExportingNle(false);
    }
  };

  // In-browser Master Video Renderer (Canvas + Web Audio Auto-Ducking + MediaRecorder)
  const handleRenderMasterVideo = async () => {
    if (!allowVideoRender) return;
    if (typeof MediaRecorder === 'undefined') {
      onStatusBanner({
        type: 'error',
        text: 'Trình duyệt hiện tại không hỗ trợ MediaRecorder để kết xuất video trực tiếp.'
      });
      return;
    }

    renderCancelRef.current = false;
    setIsRenderingMaster(true);
    setRenderProgressPct(2);
    setRenderStatusLabel('Đang nạp tài sản cảnh quay & âm thanh...');

    let audioCtx: AudioContext | null = null;
    const loadedVideos: HTMLVideoElement[] = [];

    try {
      const dims = getCanvasDimensionsForAspect(effectivePlan.aspectRatio, 'export');
      const offscreen = document.createElement('canvas');
      offscreen.width = dims.width;
      offscreen.height = dims.height;
      const ctx = offscreen.getContext('2d');
      if (!ctx) {
        throw new Error('Không khởi tạo được bộ vẽ HTML5 Canvas 2D.');
      }

      // Preload media elements per scene (TUYỆT ĐỐI không bật loop để tránh nhảy về đầu clip cuối cảnh)
      const sceneMediaMap = new Map<number, HTMLImageElement | HTMLVideoElement | null>();
      const scenePlaybackPlanMap = new Map<number, SceneVideoPlaybackPlan>();
      for (const cut of effectivePlan.cuts) {
        const asset = resolveSceneMediaAssetForTimeline({
          assets,
          sceneNumber: cut.scene,
          fallbackCoverForScene1: true
        });
        const url = resolveAssetPreviewUrl(asset);
        if (asset?.kind === 'image' && url) {
          const img = await new Promise<HTMLImageElement | null>((resolve) => {
            const el = new Image();
            el.crossOrigin = 'anonymous';
            el.onload = () => resolve(el);
            el.onerror = () => resolve(null);
            el.src = url;
          });
          sceneMediaMap.set(cut.scene, img);
        } else if (asset?.kind === 'video' && url) {
          const vid = await new Promise<HTMLVideoElement | null>((resolve) => {
            const el = document.createElement('video');
            el.muted = true;
            el.loop = false;
            el.preload = 'auto';
            el.playsInline = true;
            el.crossOrigin = 'anonymous';
            const timer = setTimeout(() => resolve(el.readyState >= 2 ? el : null), 4500);
            el.onloadeddata = () => {
              clearTimeout(timer);
              try {
                el.currentTime = 0;
              } catch {
                // ignore
              }
              resolve(el);
            };
            el.onerror = () => {
              clearTimeout(timer);
              resolve(null);
            };
            el.src = url;
          });
          if (vid) {
            const playbackPlan = computeSceneVideoPlaybackPlan({
              clipDurationSec: vid.duration || cut.durationSec,
              sceneDurationSec: cut.durationSec,
              mode: shortClipMode
            });
            vid.loop = false;
            vid.playbackRate = playbackPlan.playbackRate;
            scenePlaybackPlanMap.set(cut.scene, playbackPlan);
            loadedVideos.push(vid);
          }
          sceneMediaMap.set(cut.scene, vid);
        } else {
          sceneMediaMap.set(cut.scene, null);
        }
      }

      if (renderCancelRef.current) {
        throw new Error('Đã hủy kết xuất video.');
      }

      // Setup Web Audio API mixer (Master Voiceover + Auto-Ducked Music)
      const videoStream = offscreen.captureStream(24);
      const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];

      const voiceUrl = resolveAssetPreviewUrl(voiceAsset);
      const musicUrl = resolveAssetPreviewUrl(musicAsset);
      const audioSourcesToStart: Array<{ node: AudioBufferSourceNode; gain: number }> = [];

      if ((voiceUrl || musicUrl) && typeof AudioContext !== 'undefined') {
        try {
          audioCtx = new AudioContext();
          const dest = audioCtx.createMediaStreamDestination();

          if (voiceUrl) {
            const vRes = await fetch(voiceUrl);
            const vBuf = await audioCtx.decodeAudioData(await vRes.arrayBuffer());
            const vSrc = audioCtx.createBufferSource();
            vSrc.buffer = vBuf;
            const vGain = audioCtx.createGain();
            vGain.gain.value = 1.0;
            vSrc.connect(vGain);
            vGain.connect(dest);
            audioSourcesToStart.push({ node: vSrc, gain: 1.0 });
          }

          if (musicUrl) {
            const mRes = await fetch(musicUrl);
            const mBuf = await audioCtx.decodeAudioData(await mRes.arrayBuffer());
            const mSrc = audioCtx.createBufferSource();
            mSrc.buffer = mBuf;
            mSrc.loop = true;
            const mGain = audioCtx.createGain();
            mGain.gain.value = Math.max(0.05, Math.min(0.6, autoDuckingGain));
            mSrc.connect(mGain);
            mGain.connect(dest);
            audioSourcesToStart.push({ node: mSrc, gain: autoDuckingGain });
          }

          tracks.push(...dest.stream.getAudioTracks());
        } catch {
          // Proceed with video-only stream if browser audio decoding fails
        }
      }

      const combinedStream = new MediaStream(tracks);
      const mimeCandidates = [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/mp4',
        'video/webm'
      ];
      const chosenMime =
        mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';
      const fileExt = chosenMime.includes('mp4') ? 'mp4' : 'webm';

      const recorder = new MediaRecorder(combinedStream, {
        mimeType: chosenMime,
        videoBitsPerSecond: 2_800_000
      });

      const recordedChunks: Blob[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
      };

      const recordingDone = new Promise<Blob>((resolve, reject) => {
        recorder.onstop = () => {
          resolve(new Blob(recordedChunks, { type: chosenMime }));
        };
        recorder.onerror = () => {
          reject(new Error('MediaRecorder gặp lỗi trong quá trình ghi tệp video.'));
        };
      });

      // Cap client-side real-time render safely while faithfully covering all cuts
      const totalRenderSec = Math.max(
        1.5,
        Math.min(180, totalDurationSec || effectivePlan.cuts.length * 4)
      );

      recorder.start(250);
      for (const s of audioSourcesToStart) {
        try {
          s.node.start(0);
        } catch {
          // ignore
        }
      }

      const startTimeMs = performance.now();
      let activeVideoEl: HTMLVideoElement | null = null;
      let activeSceneNumber: number | null = null;
      let previousCutRef: VideoEditCutConfig | null = null;
      let previousMediaRef: HTMLImageElement | HTMLVideoElement | null = null;

      let lastUiProgressUpdateMs = 0;
      let lastReportedScene: number | null = null;
      await new Promise<void>((resolve) => {
        const tick = () => {
          if (renderCancelRef.current) {
            resolve();
            return;
          }
          const nowMs = performance.now();
          const elapsedSec = (nowMs - startTimeMs) / 1000;
          if (elapsedSec >= totalRenderSec) {
            resolve();
            return;
          }

          const currentCut =
            effectivePlan.cuts.find(
              (c, idx) =>
                elapsedSec >= c.startSec &&
                (idx === effectivePlan.cuts.length - 1 || elapsedSec < c.endSec)
            ) || effectivePlan.cuts[effectivePlan.cuts.length - 1];

          if (currentCut) {
            const mediaEl = sceneMediaMap.get(currentCut.scene) || null;
            const playbackPlan = scenePlaybackPlanMap.get(currentCut.scene) || null;

            if (activeSceneNumber !== currentCut.scene) {
              if (activeSceneNumber !== null) {
                previousCutRef =
                  effectivePlan.cuts.find((c) => c.scene === activeSceneNumber) || null;
                previousMediaRef = sceneMediaMap.get(activeSceneNumber) || null;
              }
              activeSceneNumber = currentCut.scene;

              if (activeVideoEl && activeVideoEl !== mediaEl) {
                activeVideoEl.pause();
              }

              if (mediaEl instanceof HTMLVideoElement) {
                activeVideoEl = mediaEl;
                try {
                  mediaEl.loop = false;
                  mediaEl.playbackRate = playbackPlan?.playbackRate ?? 1;
                  if (mediaEl.currentTime > 0.05) {
                    mediaEl.currentTime = 0;
                  }
                  void mediaEl.play().catch(() => undefined);
                } catch {
                  // ignore
                }
              } else {
                activeVideoEl = null;
              }
            } else if (mediaEl instanceof HTMLVideoElement && playbackPlan) {
              // Giữ chắc khung hình cuối tại maxSafeTimeSec để tuyệt đối không nhảy về đầu clip hoặc nháy đen EOF
              if (
                !mediaEl.paused &&
                (mediaEl.ended ||
                  (playbackPlan.maxSafeTimeSec > 0 &&
                    mediaEl.currentTime >= playbackPlan.maxSafeTimeSec))
              ) {
                mediaEl.pause();
              }
            }

            const localSec = Math.max(0, elapsedSec - currentCut.startSec);
            const prog =
              currentCut.durationSec > 0
                ? Math.max(0, Math.min(1, localSec / currentCut.durationSec))
                : 0;

            drawEditorFrame({
              ctx,
              width: dims.width,
              height: dims.height,
              cut: currentCut,
              topic: item.topic,
              progress: prog,
              localSec,
              mediaSource: mediaEl,
              previousCut: previousCutRef,
              previousMediaSource: previousMediaRef,
              captionStyling: effectivePlan.captionStyling,
              showSafeZone: false
            });

            if (
              nowMs - lastUiProgressUpdateMs >= 250 ||
              lastReportedScene !== currentCut.scene
            ) {
              lastUiProgressUpdateMs = nowMs;
              lastReportedScene = currentCut.scene;
              const pct = Math.min(99, Math.round((elapsedSec / totalRenderSec) * 100));
              setRenderProgressPct(pct);
              setRenderStatusLabel(
                `Đang kết xuất Cảnh ${currentCut.scene}/${effectivePlan.cuts.length} · ${formatTimecodeShort(elapsedSec)} / ${formatTimecodeShort(totalRenderSec)}`
              );
            }
          }

          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });

      for (const vid of loadedVideos) {
        vid.pause();
      }
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
      if (audioCtx) {
        await audioCtx.close().catch(() => undefined);
      }

      if (renderCancelRef.current) {
        onStatusBanner({
          type: 'info',
          text: 'Đã hủy quá trình kết xuất video hoàn chỉnh.'
        });
        return;
      }

      const finalBlob = await recordingDone;
      if (finalBlob.size < 256) {
        throw new Error('Tệp video kết xuất rỗng. Vui lòng thử lại.');
      }

      setRenderProgressPct(100);
      setRenderStatusLabel('Đang lưu tệp video thành phẩm...');

      await onRegisterAssetWithBlob({
        slotKey: 'final_master_video',
        sceneNumber: null,
        kind: 'video',
        source: 'timeline_export',
        fileName: `day_${item.day}_final_master_video.${fileExt}`,
        mimeType: chosenMime.split(';')[0] || `video/${fileExt}`,
        blob: finalBlob,
        durationSec: Number(totalRenderSec.toFixed(2))
      });

      onStatusBanner({
        type: 'success',
        text: `Đã kết xuất thành công Video Hoàn chỉnh (${(finalBlob.size / 1024).toFixed(0)} KB · ${totalRenderSec.toFixed(1)}s) và lưu vào ô thành phẩm (04_Phu_De_Va_Ban_Dung).`
      });
    } catch (err) {
      if (audioCtx) {
        await audioCtx.close().catch(() => undefined);
      }
      if (!renderCancelRef.current) {
        onStatusBanner({
          type: 'error',
          text:
            err instanceof Error
              ? err.message
              : 'Lỗi kết xuất video hoàn chỉnh trên trình duyệt.'
        });
      }
    } finally {
      setIsRenderingMaster(false);
      setRenderProgressPct(0);
      setRenderStatusLabel('');
    }
  };

  return (
    <section
      id="output-field-media_video_editor_studio"
      data-output-field="media_video_editor_studio"
      data-output-card="media_video_editor_studio"
      data-testid="video-editor-nle-studio"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 sm:p-4 space-y-3.5 transition-all duration-300"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h5 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <Film className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span>Bàn dựng & Kết xuất Video Hoàn chỉnh (6c NLE Studio)</span>
            </h5>
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-400 font-mono tabular-nums">
            {effectivePlan.aspectRatio} · {effectivePlan.resolutionPreset} · {effectivePlan.targetFps} FPS · Tổng {totalDurationSec.toFixed(1)}s ({effectivePlan.cuts.length} cảnh) · Auto-Ducking {Math.round(autoDuckingGain * 100)}%
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto">
          {!isRenderingMaster ? (
            <button
              type="button"
              disabled={!allowVideoRender || effectivePlan.cuts.length === 0}
              data-testid="nle-render-master-video-btn"
              onClick={() => void handleRenderMasterVideo()}
              className="flex-1 sm:flex-initial justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] sm:min-h-[34px] rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 dark:disabled:bg-[#232B39] disabled:text-slate-500 dark:disabled:text-slate-500 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Wand2 className="w-3.5 h-3.5 shrink-0" />
              <span>Kết xuất Video Hoàn chỉnh</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="nle-cancel-render-btn"
              onClick={() => {
                renderCancelRef.current = true;
              }}
              className="flex-1 sm:flex-initial justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] sm:min-h-[34px] rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Square className="w-3.5 h-3.5 shrink-0" />
              <span>Hủy kết xuất</span>
            </button>
          )}
        </div>
      </div>

      {/* Rendering Progress Banner */}
      {isRenderingMaster && (
        <div
          data-testid="nle-render-progress-panel"
          className="rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 p-2.5 space-y-1.5"
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-indigo-950 dark:text-indigo-200">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span>{renderStatusLabel || 'Đang kết xuất khung hình...'}</span>
            </span>
            <span className="font-mono tabular-nums font-bold text-indigo-700 dark:text-indigo-300">
              {renderProgressPct}%
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-indigo-200/70 dark:bg-indigo-900 overflow-hidden">
            <div
              className="h-full bg-indigo-600 transition-all duration-150"
              style={{ width: `${renderProgressPct}%` }}
            />
          </div>
        </div>
      )}

      {/* Main Split: Monitor Preview (left) + Silence Trimmer & Audio Mixing (right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
        {/* Live Video Monitor */}
        <div className="lg:col-span-5 rounded-lg bg-slate-950 text-slate-100 border border-slate-800 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
            <span className="font-semibold text-white">
              Màn hình Monitor · Cảnh {activeCut?.scene ?? 1}
            </span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showSafeZone}
                onChange={(e) => setShowSafeZone(e.target.checked)}
                className="rounded border-slate-600"
              />
              <span>Vùng an toàn</span>
            </label>
          </div>

          <div className="flex justify-center bg-slate-900/80 rounded-md p-1.5 border border-slate-800">
            <canvas
              ref={previewCanvasRef}
              data-testid="nle-monitor-canvas"
              className="max-h-72 w-auto rounded object-contain bg-slate-950"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500 font-mono tabular-nums">
              <span>
                {activeCut
                  ? `${formatTimecodeShort(activeCut.startSec)} -> ${formatTimecodeShort(activeCut.endSec)}`
                  : '00:00.0'}
              </span>
              <span>
                {activeCut ? CAMERA_EFFECT_LABELS[activeCut.cameraEffect] : 'None'} ·{' '}
                {activeCut ? TRANSITION_LABELS[activeCut.transitionIn] : 'Cut'}
              </span>
            </div>
            <input
              type="range"
              aria-label="Thanh tua xem trước hiệu ứng chuyển động cảnh"
              data-testid="nle-monitor-scrub-slider"
              min={0}
              max={1}
              step={0.05}
              value={previewProgress}
              onChange={(e) => setPreviewProgress(Number(e.target.value))}
              className="w-full accent-indigo-500"
            />
          </div>
        </div>

        {/* Audio Silence Trimmer & Auto-Ducking Panel */}
        <div className="lg:col-span-7 space-y-2.5">
          {/* Silence Trimmer Card */}
          <div
            data-testid="nle-silence-trimmer-card"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h6 className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <Scissors className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span>Tự động cắt khoảng lặng giọng đọc (PCM Silence Trim)</span>
              </h6>
              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {voiceAsset
                  ? `WAV: ${voiceAsset.durationSec ? `${voiceAsset.durationSec.toFixed(2)}s` : 'Đã nạp'}`
                  : 'Chưa nạp giọng đọc'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <label className="space-y-1 block">
                <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300 flex items-center justify-between">
                  <span>Khoảng nghỉ tối đa giữa câu</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                    {silenceMaxPauseMs} ms
                  </span>
                </span>
                <input
                  type="range"
                  data-testid="nle-silence-max-pause-slider"
                  min={120}
                  max={360}
                  step={20}
                  value={silenceMaxPauseMs}
                  onChange={(e) => setSilenceMaxPauseMs(Number(e.target.value))}
                  className="w-full accent-indigo-600"
                />
              </label>

              <label className="space-y-1 block">
                <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300 flex items-center justify-between">
                  <span>Ngưỡng phát hiện im lặng</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                    {silenceThresholdDb} dB
                  </span>
                </span>
                <select
                  value={silenceThresholdDb}
                  onChange={(e) => setSilenceThresholdDb(Number(e.target.value))}
                  className="w-full px-2 py-1.5 text-xs rounded-md bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                >
                  <option value={-34}>-34 dB (Cắt mạnh · Phòng hơi ồn)</option>
                  <option value={-38}>-38 dB (Cân bằng · Khuyên dùng)</option>
                  <option value={-42}>-42 dB (Mềm · Giữ hơi thở tự nhiên)</option>
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                disabled={!allowVideoRender || isTrimmingSilence}
                data-testid="nle-trim-silence-btn"
                onClick={() => void handleAutoTrimVoiceSilence()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-2xs transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/35"
              >
                {isTrimmingSilence ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <Scissors className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>Cắt khoảng lặng giọng đọc ngay</span>
              </button>

              {lastTrimReport && (
                <span
                  data-testid="nle-trim-silence-report"
                  className="text-[11px] font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-medium"
                >
                  {lastTrimReport.originalDurationSec.toFixed(2)}s →{' '}
                  {lastTrimReport.trimmedDurationSec.toFixed(2)}s (-
                  {lastTrimReport.removedSilenceSec.toFixed(2)}s ·{' '}
                  {lastTrimReport.segmentsTrimmedCount} đoạn)
                </span>
              )}
            </div>
          </div>

          {/* Audio Mixing & Ducking Control */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <Volume2 className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span>Cân bằng Âm thanh & Hạ nhạc nền Auto-Ducking</span>
              </span>
              <span className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-400">
                Nhạc nền khi có thoại: {Math.round(autoDuckingGain * 100)}%
              </span>
            </div>
            <input
              type="range"
              aria-label="Mức âm lượng nhạc nền Auto-Ducking"
              min={0.05}
              max={0.5}
              step={0.02}
              value={autoDuckingGain}
              onChange={(e) => onChangeAutoDuckingGain(Number(e.target.value))}
              className="w-full accent-indigo-600"
            />
            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
              {effectivePlan.audioMasteringPlanVi}
            </p>
            <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
              <label
                htmlFor="nle-short-clip-mode-select"
                className="text-[11px] font-semibold text-slate-700 dark:text-slate-300"
              >
                Khi clip ngắn hơn thời lượng cảnh (chống lặp đầu gây nhảy):
              </label>
              <select
                id="nle-short-clip-mode-select"
                data-testid="nle-short-clip-mode-select"
                aria-label="Cách xử lý khi clip video ngắn hơn thời lượng cảnh"
                value={shortClipMode}
                onChange={(e) => setShortClipMode(e.target.value as ShortClipHandlingMode)}
                className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-800 dark:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <option value="smart_slow_mo">
                  Tự giãn mượt theo cảnh (Slow-mo · Không lặp đầu)
                </option>
                <option value="freeze_last_frame">
                  Phát đúng 1x · Giữ khung cuối + Ken Burns
                </option>
              </select>
            </div>
          </div>

          {/* Rendered Master Video Preview Card */}
          {finalMasterAsset && (
            <div
              data-testid="nle-final-master-video-card"
              className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/30 p-3 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-bold text-emerald-950 dark:text-emerald-200">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>Video Hoàn chỉnh: {finalMasterAsset.fileName}</span>
                </span>
                <span className="text-[11px] font-mono tabular-nums text-emerald-800 dark:text-emerald-300">
                  {(finalMasterAsset.sizeBytes / 1024).toFixed(0)} KB · 04_Phu_De_Va_Ban_Dung
                </span>
              </div>

              {resolveAssetPreviewUrl(finalMasterAsset) && (
                <video
                  src={resolveAssetPreviewUrl(finalMasterAsset)!}
                  controls
                  playsInline
                  data-testid="nle-final-master-video-player"
                  className="w-full max-h-56 rounded-md bg-slate-950 object-contain"
                />
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="nle-download-master-video-btn"
                  onClick={() => void onDownloadAsset(finalMasterAsset, finalMasterAsset.fileName)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span>Tải Video Hoàn chỉnh</span>
                </button>
                <button
                  type="button"
                  onClick={() => void onSyncAllToDrive()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200 text-xs font-semibold"
                >
                  <CloudUpload className="w-3.5 h-3.5 shrink-0" />
                  <span>Đồng bộ lên 04_Phu_De_Va_Ban_Dung</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Interactive Scene Cut & Motion Matrix (EDL Table) */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h6 className="text-xs font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
            <Sliders className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <span>Ma trận Điểm cắt & Hiệu ứng từng Cảnh (AI EDL)</span>
          </h6>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Bấm vào cảnh bất kỳ để xem trước trên Monitor · Tinh chỉnh trực tiếp trước khi kết xuất
          </span>
        </div>

        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300">
                <th className="py-2 px-2.5 font-semibold whitespace-nowrap">Cảnh & Thời gian</th>
                <th className="py-2 px-2.5 font-semibold whitespace-nowrap">Hiệu ứng Ken Burns</th>
                <th className="py-2 px-2.5 font-semibold whitespace-nowrap">Chuyển cảnh vào</th>
                <th className="py-2 px-2.5 font-semibold whitespace-nowrap">Vị trí chữ</th>
                <th className="py-2 px-2.5 font-semibold min-w-[200px]">Phụ đề tiếng Việt (Safe Zone)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {effectivePlan.cuts.map((cut) => {
                const isSelected = activeCut?.scene === cut.scene;
                const matchedAsset = resolveSceneMediaAssetForTimeline({
                  assets,
                  sceneNumber: cut.scene,
                  fallbackCoverForScene1: true
                });
                return (
                  <tr
                    key={cut.scene}
                    data-testid={`nle-cut-row-${cut.scene}`}
                    onClick={() => setSelectedScene(cut.scene)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-indigo-50/70 dark:bg-indigo-950/40'
                        : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <td className="py-2 px-2.5 align-middle whitespace-nowrap">
                      <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                        <Play
                          className={`w-3 h-3 shrink-0 ${
                            isSelected ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400 dark:text-slate-500'
                          }`}
                        />
                        <span>Cảnh {cut.scene}</span>
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {formatTimecodeShort(cut.startSec)} → {formatTimecodeShort(cut.endSec)} ·{' '}
                        {matchedAsset ? (matchedAsset.kind === 'video' ? 'Video' : 'Ảnh') : 'Animatic'}
                      </div>
                    </td>

                    <td className="py-2 px-2.5 align-middle whitespace-nowrap">
                      <select
                        aria-label={`Hiệu ứng máy quay Cảnh ${cut.scene}`}
                        data-testid={`nle-camera-effect-select-${cut.scene}`}
                        value={cut.cameraEffect}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          updateCutField(
                            cut.scene,
                            'cameraEffect',
                            e.target.value as VideoEditorCameraEffect
                          )
                        }
                        className="px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                      >
                        {(Object.keys(CAMERA_EFFECT_LABELS) as VideoEditorCameraEffect[]).map(
                          (eff) => (
                            <option key={eff} value={eff}>
                              {CAMERA_EFFECT_LABELS[eff]}
                            </option>
                          )
                        )}
                      </select>
                    </td>

                    <td className="py-2 px-2.5 align-middle whitespace-nowrap">
                      <select
                        aria-label={`Chuyển cảnh vào Cảnh ${cut.scene}`}
                        data-testid={`nle-transition-select-${cut.scene}`}
                        value={cut.transitionIn}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          updateCutField(
                            cut.scene,
                            'transitionIn',
                            e.target.value as VideoEditorTransitionKind
                          )
                        }
                        className="px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                      >
                        {(Object.keys(TRANSITION_LABELS) as VideoEditorTransitionKind[]).map(
                          (tr) => (
                            <option key={tr} value={tr}>
                              {TRANSITION_LABELS[tr]}
                            </option>
                          )
                        )}
                      </select>
                    </td>

                    <td className="py-2 px-2.5 align-middle whitespace-nowrap">
                      <select
                        aria-label={`Vị trí phụ đề Cảnh ${cut.scene}`}
                        value={cut.captionPosition}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          updateCutField(
                            cut.scene,
                            'captionPosition',
                            e.target.value as VideoEditorCaptionPosition
                          )
                        }
                        className="px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                      >
                        {(Object.keys(CAPTION_POS_LABELS) as VideoEditorCaptionPosition[]).map(
                          (pos) => (
                            <option key={pos} value={pos}>
                              {CAPTION_POS_LABELS[pos]}
                            </option>
                          )
                        )}
                      </select>
                    </td>

                    <td className="py-2 px-2.5 align-middle">
                      <input
                        type="text"
                        aria-label={`Phụ đề tiếng Việt Cảnh ${cut.scene}`}
                        data-testid={`nle-caption-input-${cut.scene}`}
                        value={cut.overlayCaptionVi}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) =>
                          updateCutField(cut.scene, 'overlayCaptionVi', e.target.value)
                        }
                        className="w-full px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* NLE Project Export Footer (.SRT + EDL/JSON + FCPXML) */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
        <div className="text-[11px] text-slate-600 dark:text-slate-400 min-w-0">
          <span>Gói dựng chuyên nghiệp: </span>
          <span className="font-mono text-slate-800 dark:text-slate-200">
            .SRT + EDL/JSON + FCPXML
          </span>
          {fcpxmlAsset && (
            <span className="ml-1.5 text-emerald-700 dark:text-emerald-400 font-semibold">
              · Đã lưu {fcpxmlAsset.fileName}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            disabled={!allowVideoRender || isExportingNle}
            data-testid="nle-export-project-package-btn"
            onClick={() => void handleExportNleProjectPackage(false)}
            className="flex-1 sm:flex-initial justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] sm:min-h-[34px] rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
          >
            {isExportingNle ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <Download className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>Xuất gói .SRT + EDL + FCPXML</span>
          </button>

          <button
            type="button"
            disabled={!allowVideoRender || isExportingNle}
            data-testid="nle-sync-project-drive-btn"
            onClick={() => void handleExportNleProjectPackage(true)}
            className="flex-1 sm:flex-initial justify-center inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] sm:min-h-[34px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
          >
            <CloudUpload className="w-3.5 h-3.5 shrink-0" />
            <span>Lưu 04_Phu_De_Va_Ban_Dung (Drive)</span>
          </button>
        </div>
      </div>
    </section>
  );
};
