import { ProductionModeId, PRODUCTION_MODES_CONFIG } from '../config/productionModes.config';
import {
  CleanFrameEngineProvider,
  CleanFrameImageSize,
  CleanSceneFrame,
  MotionAudioExportMode,
  SupportedAspectRatio
} from '../utils/cleanFrameStoryboard';
import { ExternalImagePromptFormat } from '../utils/characterContinuity';
import { PromptTargetProfile } from '../utils/imagePromptQuality';
import { ClipSpeechOverride, MultiPlatformExportFormat } from '../utils/sceneConsistencyEngine';
import { MediaStudioSubTabId } from '../utils/contextBuilder';
import { ShortClipHandlingMode, VideoEditCutConfig } from '../utils/manifestAndSrtBuilder';

export type CleanFrameViewMode = 'storyboard' | 'audit';
export type CleanFrameJsonTab = 'image' | 'video';
export type CleanFramePromptFilter = 'all' | 'issues' | 'pass';
export type MediaStudioAgentId = 'image_gen' | 'video_gen' | 'video_edit' | 'post_publisher';

export interface StudioKeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const CLEANFRAME_STORAGE_KEY = 'channel_studio_cleanframe_ui_state_v1';
const CLEANFRAME_CHANNEL_DEFAULTS_KEY = 'channel_studio_cleanframe_channel_defaults_v1';
const MEDIA_STUDIO_STORAGE_KEY = 'channel_studio_media_workspace_ui_state_v1';
const CHANNEL_PRODUCTION_PREFS_KEY = 'channel_studio_production_mode_prefs_v1';
const VIDEO_CONTINUITY_STORAGE_KEY = 'channel_studio_video_continuity_ui_state_v1';
const VIDEO_EDITOR_STORAGE_KEY = 'channel_studio_video_editor_ui_state_v1';
const MAX_STORED_ITEMS_PER_BUCKET = 60;

export interface CleanFramePromptFixMeta {
  originalPrompt: string;
  changesSummaryVi: string[];
  scoreBefore: number;
}

export interface PersistedCleanFrameState {
  provider: CleanFrameEngineProvider;
  userPickedEngine: boolean;
  selectedImageModel: string;
  imageSize: CleanFrameImageSize;
  aspectRatioOverride: 'auto' | SupportedAspectRatio;
  chainPreviousShot: boolean;
  motionAudioMode: MotionAudioExportMode;
  externalExportMode: MultiPlatformExportFormat;
  externalPromptFormat: ExternalImagePromptFormat;
  viewMode: CleanFrameViewMode;
  showJsonEditor: boolean;
  activeJsonTab: CleanFrameJsonTab;
  auditTargetProfile: PromptTargetProfile;
  promptFilter: CleanFramePromptFilter;
  disabledRefsByFrame: Record<string, string[]>;
  frameChainOverrides: Record<string, boolean>;
  frameContinuityNotes: Record<string, string>;
  clipSpeechOverrides: Record<string, ClipSpeechOverride>;
  customAngleFrames: CleanSceneFrame[];
  expandedPromptFrames: Record<string, boolean>;
  promptOverrides: Record<string, string>;
  promptFixHistory: Record<string, CleanFramePromptFixMeta>;
  visionFixPatchBySlotKey: Record<string, string>;
  hasManualEdit: boolean;
  rawImageJson?: string;
  rawVideoJson?: string;
  updatedAt: string;
}

export interface PersistedCleanFrameChannelDefaults {
  provider: CleanFrameEngineProvider;
  userPickedEngine: boolean;
  selectedImageModel: string;
  imageSize: CleanFrameImageSize;
  aspectRatioOverride: 'auto' | SupportedAspectRatio;
  chainPreviousShot: boolean;
  motionAudioMode: MotionAudioExportMode;
  externalExportMode: MultiPlatformExportFormat;
  externalPromptFormat: ExternalImagePromptFormat;
  auditTargetProfile: PromptTargetProfile;
  updatedAt: string;
}

export interface PersistedMediaWorkspaceState {
  activeSubTabByAgent: Partial<Record<MediaStudioAgentId, MediaStudioSubTabId>>;
  showDriveDetails: boolean;
  isAdvancedSettingsOpen: boolean | null;
  selectedSlotKey: string;
  fitMode: 'blurred_pad' | 'center_crop';
  textPosition: 'top_safe' | 'center' | 'bottom_safe';
  showSafeZoneGuide: boolean;
  overlayTextBySlot: Record<string, string>;
  autoDuckingGain: number;
  selectedTimelineScene: number | null;
  updatedAt: string;
}

export interface PersistedChannelProductionPref {
  productionMode: ProductionModeId;
  monthlyCapUsd: number;
  updatedAt: string;
}

export interface PersistedVideoContinuityState {
  startFrameDisabledMap: Record<string, boolean>;
  endFrameSlotMap: Record<string, string>;
  selectedCharIdsByShot: Record<string, string[]>;
  chainEnabledMap: Record<string, boolean>;
  expandedPromptShotId: string | null;
  updatedAt: string;
}

export interface PersistedVideoEditorState {
  cutOverrides: Record<number, Partial<VideoEditCutConfig>>;
  selectedScene: number;
  showSafeZone: boolean;
  silenceMaxPauseMs: number;
  silenceThresholdDb: number;
  shortClipMode: ShortClipHandlingMode;
  updatedAt: string;
}

const VALID_PROVIDERS = new Set<CleanFrameEngineProvider>(['gemini', 'free-horde']);
const VALID_IMAGE_SIZES = new Set<CleanFrameImageSize>(['1K', '2K', '4K']);
const VALID_ASPECT_RATIOS = new Set<'auto' | SupportedAspectRatio>([
  'auto',
  '9:16',
  '16:9',
  '3:4',
  '4:3',
  '1:1'
]);
const VALID_MOTION_AUDIO_MODES = new Set<MotionAudioExportMode>([
  'veo3_native_lipsync',
  'external_dubbing',
  'silent_render'
]);
const VALID_EXPORT_MODES = new Set<MultiPlatformExportFormat>([
  'google_flow',
  'standard',
  'midjourney_video',
  'muse_ai'
]);
const VALID_PROMPT_FORMATS = new Set<ExternalImagePromptFormat>(['standard', 'midjourney']);
const VALID_VIEW_MODES = new Set<CleanFrameViewMode>(['storyboard', 'audit']);
const VALID_JSON_TABS = new Set<CleanFrameJsonTab>(['image', 'video']);
const VALID_TARGET_PROFILES = new Set<PromptTargetProfile>([
  'external_standard',
  'external_midjourney',
  'in_app_gemini',
  'in_app_horde'
]);
const VALID_PROMPT_FILTERS = new Set<CleanFramePromptFilter>(['all', 'issues', 'pass']);
const VALID_SUBTABS = new Set<MediaStudioSubTabId>([
  'compact_all',
  'slots_prompts',
  'studio_canvas_timeline',
  'cleanframe_studio',
  'phonic_studio',
  'drive_storage'
]);
const VALID_FIT_MODES = new Set<'blurred_pad' | 'center_crop'>(['blurred_pad', 'center_crop']);
const VALID_TEXT_POSITIONS = new Set<'top_safe' | 'center' | 'bottom_safe'>([
  'top_safe',
  'center',
  'bottom_safe'
]);
const VALID_SHORT_CLIP_MODES = new Set<ShortClipHandlingMode>([
  'smart_slow_mo',
  'freeze_last_frame'
]);

function getDefaultStorage(): StudioKeyValueStorage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore storage access errors in restricted iframes
  }
  return null;
}

export function buildStudioItemKey(channelId: string, itemId: string): string {
  return `${(channelId || 'default').trim()}::${(itemId || 'default').trim()}`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeBooleanRecord(raw: unknown): Record<string, boolean> {
  if (!isPlainRecord(raw)) return {};
  const out: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'boolean') out[k] = v;
  }
  return out;
}

function sanitizeStringRecord(raw: unknown): Record<string, string> {
  if (!isPlainRecord(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}

function sanitizeStringArrayRecord(raw: unknown): Record<string, string[]> {
  if (!isPlainRecord(raw)) return {};
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (Array.isArray(v)) {
      out[k] = v.filter((item): item is string => typeof item === 'string');
    }
  }
  return out;
}

function sanitizeClipSpeechOverrides(raw: unknown): Record<string, ClipSpeechOverride> {
  if (!isPlainRecord(raw)) return {};
  const out: Record<string, ClipSpeechOverride> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!isPlainRecord(v)) continue;
    const next: ClipSpeechOverride = {};
    if (
      v.speechMode === 'on_camera_lipsync' ||
      v.speechMode === 'off_camera_voiceover' ||
      v.speechMode === 'silent'
    ) {
      next.speechMode = v.speechMode;
    }
    if (typeof v.speakerCode === 'string' || v.speakerCode === null) {
      next.speakerCode = v.speakerCode;
    }
    if (typeof v.spokenLineVi === 'string') {
      next.spokenLineVi = v.spokenLineVi;
    }
    if (typeof v.durationSec === 'number' && Number.isFinite(v.durationSec) && v.durationSec > 0) {
      next.durationSec = v.durationSec;
    }
    if (Object.keys(next).length > 0) {
      out[k] = next;
    }
  }
  return out;
}

function sanitizePromptFixHistory(raw: unknown): Record<string, CleanFramePromptFixMeta> {
  if (!isPlainRecord(raw)) return {};
  const out: Record<string, CleanFramePromptFixMeta> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!isPlainRecord(v)) continue;
    if (typeof v.originalPrompt !== 'string') continue;
    out[k] = {
      originalPrompt: v.originalPrompt,
      changesSummaryVi: Array.isArray(v.changesSummaryVi)
        ? v.changesSummaryVi.filter((s): s is string => typeof s === 'string')
        : [],
      scoreBefore: typeof v.scoreBefore === 'number' && Number.isFinite(v.scoreBefore) ? v.scoreBefore : 0
    };
  }
  return out;
}

function readBucket<T extends { updatedAt?: string }>(
  storageKey: string,
  storage?: StudioKeyValueStorage | null
): Record<string, T> {
  const store = storage ?? getDefaultStorage();
  if (!store) return {};
  try {
    const raw = store.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!isPlainRecord(parsed)) return {};
    return parsed as Record<string, T>;
  } catch {
    return {};
  }
}

function writeBucket<T extends { updatedAt?: string }>(
  storageKey: string,
  bucket: Record<string, T>,
  storage?: StudioKeyValueStorage | null
): void {
  const store = storage ?? getDefaultStorage();
  if (!store) return;

  const entries = Object.entries(bucket);
  let trimmed = bucket;
  if (entries.length > MAX_STORED_ITEMS_PER_BUCKET) {
    entries.sort((a, b) =>
      String(b[1]?.updatedAt || '').localeCompare(String(a[1]?.updatedAt || ''))
    );
    trimmed = Object.fromEntries(entries.slice(0, MAX_STORED_ITEMS_PER_BUCKET));
  }

  try {
    store.setItem(storageKey, JSON.stringify(trimmed));
  } catch {
    // Quota exceeded: aggressively prune to newest 15 entries and retry once
    try {
      const sorted = Object.entries(trimmed).sort((a, b) =>
        String(b[1]?.updatedAt || '').localeCompare(String(a[1]?.updatedAt || ''))
      );
      store.setItem(storageKey, JSON.stringify(Object.fromEntries(sorted.slice(0, 15))));
    } catch {
      // ignore if storage is completely unavailable
    }
  }
}

/**
 * Distinguishes initial async output arrival after reload (`none:0:` -> `out_1:1:...`)
 * from an actual new Agent 6a/6b output version generated or switched by the user.
 */
export function isCleanFrameRealOutputUpgrade(prevSyncKey: string, nextSyncKey: string): boolean {
  if (!prevSyncKey || !nextSyncKey || prevSyncKey === nextSyncKey) return false;
  const prevId = prevSyncKey.split(':')[0] || 'none';
  const nextId = nextSyncKey.split(':')[0] || 'none';
  if (prevId === 'none' || nextId === 'none') {
    return false;
  }
  return prevSyncKey !== nextSyncKey;
}

export function buildDefaultCleanFrameState(
  allowGeminiImageApi: boolean
): PersistedCleanFrameState {
  return {
    provider: allowGeminiImageApi ? 'gemini' : 'free-horde',
    userPickedEngine: false,
    selectedImageModel: '',
    imageSize: '1K',
    aspectRatioOverride: 'auto',
    chainPreviousShot: false,
    motionAudioMode: 'veo3_native_lipsync',
    externalExportMode: 'google_flow',
    externalPromptFormat: 'standard',
    viewMode: 'storyboard',
    showJsonEditor: false,
    activeJsonTab: 'image',
    auditTargetProfile: 'external_standard',
    promptFilter: 'all',
    disabledRefsByFrame: {},
    frameChainOverrides: {},
    frameContinuityNotes: {},
    clipSpeechOverrides: {},
    customAngleFrames: [],
    expandedPromptFrames: {},
    promptOverrides: {},
    promptFixHistory: {},
    visionFixPatchBySlotKey: {},
    hasManualEdit: false,
    updatedAt: ''
  };
}

export function loadCleanFrameStudioState(params: {
  channelId: string;
  itemId: string;
  allowGeminiImageApi: boolean;
  storage?: StudioKeyValueStorage | null;
}): PersistedCleanFrameState {
  const { channelId, itemId, allowGeminiImageApi, storage } = params;
  const fallback = buildDefaultCleanFrameState(allowGeminiImageApi);
  const itemKey = buildStudioItemKey(channelId, itemId);
  const itemBucket = readBucket<Partial<PersistedCleanFrameState>>(CLEANFRAME_STORAGE_KEY, storage);
  const channelDefaultsBucket = readBucket<Partial<PersistedCleanFrameChannelDefaults>>(
    CLEANFRAME_CHANNEL_DEFAULTS_KEY,
    storage
  );

  const rawItem = itemBucket[itemKey];
  const rawChannel = channelDefaultsBucket[channelId];
  const sourceToolbar = rawItem || rawChannel;

  const provider =
    sourceToolbar &&
    typeof sourceToolbar.provider === 'string' &&
    VALID_PROVIDERS.has(sourceToolbar.provider as CleanFrameEngineProvider)
      ? (sourceToolbar.provider as CleanFrameEngineProvider)
      : fallback.provider;

  const userPickedEngine =
    sourceToolbar && typeof sourceToolbar.userPickedEngine === 'boolean'
      ? sourceToolbar.userPickedEngine
      : false;

  const effectiveProvider = userPickedEngine
    ? provider
    : allowGeminiImageApi
      ? 'gemini'
      : 'free-horde';

  const selectedImageModel =
    sourceToolbar && typeof sourceToolbar.selectedImageModel === 'string'
      ? sourceToolbar.selectedImageModel
      : fallback.selectedImageModel;

  const imageSize =
    sourceToolbar &&
    typeof sourceToolbar.imageSize === 'string' &&
    VALID_IMAGE_SIZES.has(sourceToolbar.imageSize as CleanFrameImageSize)
      ? (sourceToolbar.imageSize as CleanFrameImageSize)
      : fallback.imageSize;

  const aspectRatioOverride =
    sourceToolbar &&
    typeof sourceToolbar.aspectRatioOverride === 'string' &&
    VALID_ASPECT_RATIOS.has(sourceToolbar.aspectRatioOverride as 'auto' | SupportedAspectRatio)
      ? (sourceToolbar.aspectRatioOverride as 'auto' | SupportedAspectRatio)
      : fallback.aspectRatioOverride;

  const chainPreviousShot =
    sourceToolbar && typeof sourceToolbar.chainPreviousShot === 'boolean'
      ? sourceToolbar.chainPreviousShot
      : fallback.chainPreviousShot;

  const motionAudioMode =
    sourceToolbar &&
    typeof sourceToolbar.motionAudioMode === 'string' &&
    VALID_MOTION_AUDIO_MODES.has(sourceToolbar.motionAudioMode as MotionAudioExportMode)
      ? (sourceToolbar.motionAudioMode as MotionAudioExportMode)
      : fallback.motionAudioMode;

  const externalExportMode =
    sourceToolbar &&
    typeof sourceToolbar.externalExportMode === 'string' &&
    VALID_EXPORT_MODES.has(sourceToolbar.externalExportMode as MultiPlatformExportFormat)
      ? (sourceToolbar.externalExportMode as MultiPlatformExportFormat)
      : fallback.externalExportMode;

  const externalPromptFormat =
    sourceToolbar &&
    typeof sourceToolbar.externalPromptFormat === 'string' &&
    VALID_PROMPT_FORMATS.has(sourceToolbar.externalPromptFormat as ExternalImagePromptFormat)
      ? (sourceToolbar.externalPromptFormat as ExternalImagePromptFormat)
      : fallback.externalPromptFormat;

  const auditTargetProfile =
    sourceToolbar &&
    typeof sourceToolbar.auditTargetProfile === 'string' &&
    VALID_TARGET_PROFILES.has(sourceToolbar.auditTargetProfile as PromptTargetProfile)
      ? (sourceToolbar.auditTargetProfile as PromptTargetProfile)
      : fallback.auditTargetProfile;

  if (!rawItem) {
    return {
      ...fallback,
      provider: effectiveProvider,
      userPickedEngine,
      selectedImageModel,
      imageSize,
      aspectRatioOverride,
      chainPreviousShot,
      motionAudioMode,
      externalExportMode,
      externalPromptFormat,
      auditTargetProfile
    };
  }

  const hasManualEdit = Boolean(rawItem.hasManualEdit);

  return {
    provider: effectiveProvider,
    userPickedEngine,
    selectedImageModel,
    imageSize,
    aspectRatioOverride,
    chainPreviousShot,
    motionAudioMode,
    externalExportMode,
    externalPromptFormat,
    viewMode:
      typeof rawItem.viewMode === 'string' &&
      VALID_VIEW_MODES.has(rawItem.viewMode as CleanFrameViewMode)
        ? (rawItem.viewMode as CleanFrameViewMode)
        : fallback.viewMode,
    showJsonEditor:
      typeof rawItem.showJsonEditor === 'boolean'
        ? rawItem.showJsonEditor
        : fallback.showJsonEditor,
    activeJsonTab:
      typeof rawItem.activeJsonTab === 'string' &&
      VALID_JSON_TABS.has(rawItem.activeJsonTab as CleanFrameJsonTab)
        ? (rawItem.activeJsonTab as CleanFrameJsonTab)
        : fallback.activeJsonTab,
    auditTargetProfile,
    promptFilter:
      typeof rawItem.promptFilter === 'string' &&
      VALID_PROMPT_FILTERS.has(rawItem.promptFilter as CleanFramePromptFilter)
        ? (rawItem.promptFilter as CleanFramePromptFilter)
        : fallback.promptFilter,
    disabledRefsByFrame: sanitizeStringArrayRecord(rawItem.disabledRefsByFrame),
    frameChainOverrides: sanitizeBooleanRecord(rawItem.frameChainOverrides),
    frameContinuityNotes: sanitizeStringRecord(rawItem.frameContinuityNotes),
    clipSpeechOverrides: sanitizeClipSpeechOverrides(rawItem.clipSpeechOverrides),
    customAngleFrames: Array.isArray(rawItem.customAngleFrames)
      ? (rawItem.customAngleFrames as CleanSceneFrame[])
      : [],
    expandedPromptFrames: sanitizeBooleanRecord(rawItem.expandedPromptFrames),
    promptOverrides: sanitizeStringRecord(rawItem.promptOverrides),
    promptFixHistory: sanitizePromptFixHistory(rawItem.promptFixHistory),
    visionFixPatchBySlotKey: sanitizeStringRecord(rawItem.visionFixPatchBySlotKey),
    hasManualEdit,
    ...(hasManualEdit && typeof rawItem.rawImageJson === 'string'
      ? { rawImageJson: rawItem.rawImageJson }
      : {}),
    ...(hasManualEdit && typeof rawItem.rawVideoJson === 'string'
      ? { rawVideoJson: rawItem.rawVideoJson }
      : {}),
    updatedAt: typeof rawItem.updatedAt === 'string' ? rawItem.updatedAt : ''
  };
}

export function saveCleanFrameStudioState(params: {
  channelId: string;
  itemId: string;
  state: Omit<PersistedCleanFrameState, 'updatedAt'>;
  storage?: StudioKeyValueStorage | null;
}): void {
  const { channelId, itemId, state, storage } = params;
  const nowIso = new Date().toISOString();
  const itemKey = buildStudioItemKey(channelId, itemId);

  const itemBucket = readBucket<PersistedCleanFrameState>(CLEANFRAME_STORAGE_KEY, storage);
  itemBucket[itemKey] = {
    ...state,
    ...(state.hasManualEdit
      ? {
          rawImageJson: state.rawImageJson,
          rawVideoJson: state.rawVideoJson
        }
      : {
          rawImageJson: undefined,
          rawVideoJson: undefined
        }),
    updatedAt: nowIso
  };
  writeBucket(CLEANFRAME_STORAGE_KEY, itemBucket, storage);

  const channelBucket = readBucket<PersistedCleanFrameChannelDefaults>(
    CLEANFRAME_CHANNEL_DEFAULTS_KEY,
    storage
  );
  channelBucket[channelId] = {
    provider: state.provider,
    userPickedEngine: state.userPickedEngine,
    selectedImageModel: state.selectedImageModel,
    imageSize: state.imageSize,
    aspectRatioOverride: state.aspectRatioOverride,
    chainPreviousShot: state.chainPreviousShot,
    motionAudioMode: state.motionAudioMode,
    externalExportMode: state.externalExportMode,
    externalPromptFormat: state.externalPromptFormat,
    auditTargetProfile: state.auditTargetProfile,
    updatedAt: nowIso
  };
  writeBucket(CLEANFRAME_CHANNEL_DEFAULTS_KEY, channelBucket, storage);
}

export function loadMediaWorkspaceState(params: {
  channelId: string;
  itemId: string;
  storage?: StudioKeyValueStorage | null;
}): PersistedMediaWorkspaceState {
  const { channelId, itemId, storage } = params;
  const defaults: PersistedMediaWorkspaceState = {
    activeSubTabByAgent: {},
    showDriveDetails: false,
    isAdvancedSettingsOpen: null,
    selectedSlotKey: 'cover_image',
    fitMode: 'blurred_pad',
    textPosition: 'top_safe',
    showSafeZoneGuide: true,
    overlayTextBySlot: {},
    autoDuckingGain: 0.18,
    selectedTimelineScene: 1,
    updatedAt: ''
  };
  const bucket = readBucket<Partial<PersistedMediaWorkspaceState>>(
    MEDIA_STUDIO_STORAGE_KEY,
    storage
  );
  const raw = bucket[buildStudioItemKey(channelId, itemId)];
  if (!raw) return defaults;

  const activeSubTabByAgent: Partial<Record<MediaStudioAgentId, MediaStudioSubTabId>> = {};
  if (isPlainRecord(raw.activeSubTabByAgent)) {
    for (const agentId of ['image_gen', 'video_gen', 'video_edit', 'post_publisher'] as const) {
      const candidate = raw.activeSubTabByAgent[agentId];
      if (typeof candidate === 'string' && VALID_SUBTABS.has(candidate as MediaStudioSubTabId)) {
        activeSubTabByAgent[agentId] = candidate as MediaStudioSubTabId;
      }
    }
  }

  return {
    activeSubTabByAgent,
    showDriveDetails:
      typeof raw.showDriveDetails === 'boolean' ? raw.showDriveDetails : defaults.showDriveDetails,
    isAdvancedSettingsOpen:
      typeof raw.isAdvancedSettingsOpen === 'boolean' ? raw.isAdvancedSettingsOpen : null,
    selectedSlotKey:
      typeof raw.selectedSlotKey === 'string' && raw.selectedSlotKey.trim()
        ? raw.selectedSlotKey
        : defaults.selectedSlotKey,
    fitMode:
      typeof raw.fitMode === 'string' && VALID_FIT_MODES.has(raw.fitMode as 'blurred_pad' | 'center_crop')
        ? (raw.fitMode as 'blurred_pad' | 'center_crop')
        : defaults.fitMode,
    textPosition:
      typeof raw.textPosition === 'string' &&
      VALID_TEXT_POSITIONS.has(raw.textPosition as 'top_safe' | 'center' | 'bottom_safe')
        ? (raw.textPosition as 'top_safe' | 'center' | 'bottom_safe')
        : defaults.textPosition,
    showSafeZoneGuide:
      typeof raw.showSafeZoneGuide === 'boolean'
        ? raw.showSafeZoneGuide
        : defaults.showSafeZoneGuide,
    overlayTextBySlot: sanitizeStringRecord(raw.overlayTextBySlot),
    autoDuckingGain:
      typeof raw.autoDuckingGain === 'number' &&
      Number.isFinite(raw.autoDuckingGain) &&
      raw.autoDuckingGain >= 0.05 &&
      raw.autoDuckingGain <= 0.8
        ? raw.autoDuckingGain
        : defaults.autoDuckingGain,
    selectedTimelineScene:
      raw.selectedTimelineScene === null ||
      (typeof raw.selectedTimelineScene === 'number' && Number.isFinite(raw.selectedTimelineScene))
        ? raw.selectedTimelineScene
        : defaults.selectedTimelineScene,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : ''
  };
}

export function saveMediaWorkspaceState(params: {
  channelId: string;
  itemId: string;
  state: Omit<PersistedMediaWorkspaceState, 'updatedAt'>;
  storage?: StudioKeyValueStorage | null;
}): void {
  const { channelId, itemId, state, storage } = params;
  const bucket = readBucket<PersistedMediaWorkspaceState>(MEDIA_STUDIO_STORAGE_KEY, storage);
  bucket[buildStudioItemKey(channelId, itemId)] = {
    ...state,
    updatedAt: new Date().toISOString()
  };
  writeBucket(MEDIA_STUDIO_STORAGE_KEY, bucket, storage);
}

export function loadChannelProductionPref(
  channelId: string,
  storage?: StudioKeyValueStorage | null
): PersistedChannelProductionPref | null {
  const bucket = readBucket<Partial<PersistedChannelProductionPref>>(
    CHANNEL_PRODUCTION_PREFS_KEY,
    storage
  );
  const raw = bucket[channelId];
  if (!raw || typeof raw.productionMode !== 'string') return null;
  if (!(raw.productionMode in PRODUCTION_MODES_CONFIG)) return null;
  return {
    productionMode: raw.productionMode as ProductionModeId,
    monthlyCapUsd:
      typeof raw.monthlyCapUsd === 'number' && Number.isFinite(raw.monthlyCapUsd) && raw.monthlyCapUsd > 0
        ? raw.monthlyCapUsd
        : 15,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : ''
  };
}

export function saveChannelProductionPref(params: {
  channelId: string;
  productionMode: ProductionModeId;
  monthlyCapUsd: number;
  storage?: StudioKeyValueStorage | null;
}): void {
  const { channelId, productionMode, monthlyCapUsd, storage } = params;
  const bucket = readBucket<PersistedChannelProductionPref>(CHANNEL_PRODUCTION_PREFS_KEY, storage);
  bucket[channelId] = {
    productionMode,
    monthlyCapUsd,
    updatedAt: new Date().toISOString()
  };
  writeBucket(CHANNEL_PRODUCTION_PREFS_KEY, bucket, storage);
}

export function loadVideoContinuityState(params: {
  channelId: string;
  itemId: string;
  storage?: StudioKeyValueStorage | null;
}): PersistedVideoContinuityState {
  const { channelId, itemId, storage } = params;
  const defaults: PersistedVideoContinuityState = {
    startFrameDisabledMap: {},
    endFrameSlotMap: {},
    selectedCharIdsByShot: {},
    chainEnabledMap: {},
    expandedPromptShotId: null,
    updatedAt: ''
  };
  const bucket = readBucket<Partial<PersistedVideoContinuityState>>(
    VIDEO_CONTINUITY_STORAGE_KEY,
    storage
  );
  const raw = bucket[buildStudioItemKey(channelId, itemId)];
  if (!raw) return defaults;

  return {
    startFrameDisabledMap: sanitizeBooleanRecord(raw.startFrameDisabledMap),
    endFrameSlotMap: sanitizeStringRecord(raw.endFrameSlotMap),
    selectedCharIdsByShot: sanitizeStringArrayRecord(raw.selectedCharIdsByShot),
    chainEnabledMap: sanitizeBooleanRecord(raw.chainEnabledMap),
    expandedPromptShotId:
      typeof raw.expandedPromptShotId === 'string' ? raw.expandedPromptShotId : null,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : ''
  };
}

export function saveVideoContinuityState(params: {
  channelId: string;
  itemId: string;
  state: Omit<PersistedVideoContinuityState, 'updatedAt'>;
  storage?: StudioKeyValueStorage | null;
}): void {
  const { channelId, itemId, state, storage } = params;
  const bucket = readBucket<PersistedVideoContinuityState>(VIDEO_CONTINUITY_STORAGE_KEY, storage);
  bucket[buildStudioItemKey(channelId, itemId)] = {
    ...state,
    updatedAt: new Date().toISOString()
  };
  writeBucket(VIDEO_CONTINUITY_STORAGE_KEY, bucket, storage);
}

export function loadVideoEditorState(params: {
  channelId: string;
  itemId: string;
  defaultScene: number;
  defaultSilenceMaxPauseMs: number;
  storage?: StudioKeyValueStorage | null;
}): PersistedVideoEditorState {
  const { channelId, itemId, defaultScene, defaultSilenceMaxPauseMs, storage } = params;
  const defaults: PersistedVideoEditorState = {
    cutOverrides: {},
    selectedScene: defaultScene,
    showSafeZone: true,
    silenceMaxPauseMs: defaultSilenceMaxPauseMs,
    silenceThresholdDb: -38,
    shortClipMode: 'smart_slow_mo',
    updatedAt: ''
  };
  const bucket = readBucket<Partial<PersistedVideoEditorState>>(VIDEO_EDITOR_STORAGE_KEY, storage);
  const raw = bucket[buildStudioItemKey(channelId, itemId)];
  if (!raw) return defaults;

  const cutOverrides: Record<number, Partial<VideoEditCutConfig>> = {};
  if (isPlainRecord(raw.cutOverrides)) {
    for (const [k, v] of Object.entries(raw.cutOverrides)) {
      const sceneNum = Number(k);
      if (Number.isFinite(sceneNum) && isPlainRecord(v)) {
        cutOverrides[sceneNum] = v as Partial<VideoEditCutConfig>;
      }
    }
  }

  return {
    cutOverrides,
    selectedScene:
      typeof raw.selectedScene === 'number' && Number.isFinite(raw.selectedScene)
        ? raw.selectedScene
        : defaults.selectedScene,
    showSafeZone:
      typeof raw.showSafeZone === 'boolean' ? raw.showSafeZone : defaults.showSafeZone,
    silenceMaxPauseMs:
      typeof raw.silenceMaxPauseMs === 'number' &&
      Number.isFinite(raw.silenceMaxPauseMs) &&
      raw.silenceMaxPauseMs >= 50
        ? raw.silenceMaxPauseMs
        : defaults.silenceMaxPauseMs,
    silenceThresholdDb:
      typeof raw.silenceThresholdDb === 'number' && Number.isFinite(raw.silenceThresholdDb)
        ? raw.silenceThresholdDb
        : defaults.silenceThresholdDb,
    shortClipMode:
      typeof raw.shortClipMode === 'string' &&
      VALID_SHORT_CLIP_MODES.has(raw.shortClipMode as ShortClipHandlingMode)
        ? (raw.shortClipMode as ShortClipHandlingMode)
        : defaults.shortClipMode,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : ''
  };
}

export function saveVideoEditorState(params: {
  channelId: string;
  itemId: string;
  state: Omit<PersistedVideoEditorState, 'updatedAt'>;
  storage?: StudioKeyValueStorage | null;
}): void {
  const { channelId, itemId, state, storage } = params;
  const bucket = readBucket<PersistedVideoEditorState>(VIDEO_EDITOR_STORAGE_KEY, storage);
  bucket[buildStudioItemKey(channelId, itemId)] = {
    ...state,
    updatedAt: new Date().toISOString()
  };
  writeBucket(VIDEO_EDITOR_STORAGE_KEY, bucket, storage);
}
