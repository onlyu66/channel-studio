import { ProductionModeId } from '../config/productionModes.config';
import type { VideoDurationPreset } from '../config/durationPresets';

export const APP_VERSION = '2.3.0-gd3';
export const SCHEMA_VERSION = 3;

export type AgentId =
  | 'research'
  | 'strategy'
  | 'planner'
  | 'script'
  | 'packaging'
  | 'production'
  | 'image_gen'
  | 'video_gen'
  | 'video_edit'
  | 'qa'
  | 'post_publisher'
  | 'analytics'
  | 'adapter';

export type OutputStatus = 'draft' | 'awaiting_approval' | 'approved' | 'stale';

export type ChannelStatus = 'active' | 'archived';

export type CalendarItemStatus = 'idea' | 'in_progress' | 'ready' | 'published';

export type MediaAssetKind = 'image' | 'video' | 'audio' | 'subtitle' | 'manifest';
export type MediaAssetSource =
  | 'api_generated'
  | 'manual_imported'
  | 'canvas_composite'
  | 'timeline_export';

export type DriveFileTypeFolderKey =
  | '01_Hinh_Anh'
  | '02_Video_Canh_Quay'
  | '03_Am_Thanh'
  | '04_Phu_De_Va_Ban_Dung';

export interface DriveMediaAsset {
  id: string;
  ownerId: string;
  channelId: string;
  itemId: string;
  outputId: string;
  agentId: 'image_gen' | 'video_gen' | 'video_edit' | 'post_publisher';
  sceneNumber: number | null;
  slotKey: string;
  kind: MediaAssetKind;
  source: MediaAssetSource;
  productionModeAtCreation: ProductionModeId;
  fileName: string;
  driveFileName?: string;
  driveTypeFolderName?: DriveFileTypeFolderKey;
  driveRelativePath?: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  durationSec?: number;
  aspectRatio?: '9:16' | '16:9' | '1:1' | '4:5';
  fitMode?: 'center_crop' | 'blurred_pad';
  overlayTextVi?: string;
  driveFileId: string | null;
  driveFolderId: string | null;
  driveChannelFolderId?: string | null;
  driveDayFolderId?: string | null;
  driveFolderWebViewLink?: string | null;
  driveWebViewLink: string | null;
  driveSyncStatus: 'local_only' | 'queued' | 'uploading' | 'synced' | 'failed';
  driveError?: string | null;
  promptUsed?: string;
  modelUsed?: string;
  estimatedCostUsd?: number;
  createdAt: string;
  updatedAt: string;
}

export interface MediaSlot {
  slotKey: string;
  sceneNumber: number | null;
  kind: MediaAssetKind;
  labelVi: string;
  required: boolean;
  recommendedAspectRatio: '9:16' | '16:9' | '1:1' | '4:5';
  targetDurationSec?: number;
  overlayTextVi?: string;
  basePromptEn: string;
  motionPromptEn?: string;
  negativePromptEn?: string;
  activeAssetId?: string | null;
}

export type CameraAngleId =
  | 'establishing_wide'
  | 'medium_wide'
  | 'medium_two_shot'
  | 'over_the_shoulder'
  | 'closeup_reaction'
  | 'reverse_shot'
  | 'low_angle'
  | 'high_angle'
  | 'insert_detail';

export interface ChannelCharacter {
  id: string;
  ownerId: string;
  channelId: string;
  code: string; // e.g. CHAR_01, CHAR_02
  name: string;
  roleVi: string;
  visualDnaVi: string;
  visualDnaEn: string;
  defaultOutfitEn: string;
  signaturePropsEn?: string;
  negativeTraitsEn?: string;
  referenceSheetLocalKey?: string | null;
  referenceSheetDriveFileId?: string | null;
  referenceSheetDriveUrl?: string | null;
  referenceSheetMimeType?: string | null;
  referenceSheetSource?: 'ai_turnaround' | 'uploaded' | null;
  portraitSheetLocalKey?: string | null;
  portraitSheetDriveFileId?: string | null;
  portraitSheetDriveUrl?: string | null;
  portraitSheetMimeType?: string | null;
  portraitSheetSource?: 'ai_portrait' | 'uploaded' | null;
  /** Khóa giọng đọc cố định theo kênh cho Phonic Studio */
  voicePreset?: 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr' | null;
  voiceStyleVi?: string;
  /** Khóa vùng miền giọng nói (VD: "Giọng miền Bắc" / "Northern Vietnamese accent") để tránh trôi giọng Bắc -> Nam */
  voiceAccentVi?: string;
  voiceAccentEn?: string;
  voiceRateDelta?: number;
  voicePitchHz?: number;
  /** Hạt giống giọng cố định (1..2147483646) giúp cùng 1 nhân vật giữ nguyên chất giọng qua nhiều lần render */
  voiceSeed?: number;
  isLocked: boolean;
  schemaVersion?: number;
  createdAt: string;
  updatedAt: string;
}

export interface CastSheetProposal {
  code: string;
  name: string;
  roleVi: string;
  visualDnaVi: string;
  visualDnaEn: string;
  defaultOutfitEn: string;
  signaturePropsEn?: string;
  matchedCharacterId: string | null;
  isNewProposal: boolean;
}

export interface ChannelLocation {
  id: string;
  ownerId: string;
  channelId: string;
  code: string; // e.g. LOC_01, LOC_02
  nameVi: string;
  settingDnaVi: string;
  settingDnaEn: string;
  lightingTimeEn?: string;
  keyPropsEn?: string;
  colorPaletteEn?: string;
  negativeTraitsEn?: string;
  referencePlateLocalKey?: string | null;
  referencePlateDriveFileId?: string | null;
  referencePlateDriveUrl?: string | null;
  referencePlateMimeType?: string | null;
  referencePlateSource?: 'ai_plate' | 'uploaded' | null;
  isLocked: boolean;
  schemaVersion?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChannelStyleLock {
  enabled: boolean;
  styleNameVi: string;
  visualStyleEn: string;
  cameraLensEn?: string;
  lightingColorGradeEn?: string;
  negativeStyleEn?: string;
  styleAnchorLocalKey?: string | null;
  styleAnchorDriveFileId?: string | null;
  styleAnchorDriveUrl?: string | null;
  styleAnchorMimeType?: string | null;
  styleAnchorLabel?: string | null;
  updatedAt: string;
}

export interface VisionContinuityAuditResult {
  slotKey: string;
  sceneNumber: number | null;
  shotCode?: string;
  overallScore: number;
  scores: {
    character: number;
    outfit: number;
    location: number;
    styleColor: number;
  };
  status: 'pass' | 'warn' | 'fail';
  driftIssuesVi: string[];
  fixPromptPatchEn: string;
  auditedAt: string;
}

export interface ImageReferencePayload {
  role: 'character_sheet' | 'scene_anchor' | 'style_ref' | 'location_plate' | 'prev_shot';
  label: string;
  mimeType: string;
  base64Data: string;
}

export interface VideoReferencePayload {
  role: 'start_frame' | 'end_frame' | 'character_sheet';
  label: string;
  mimeType: string;
  base64Data: string;
}

export interface ChannelBudgetConfig {
  id: 'current';
  ownerId: string;
  channelId: string;
  productionMode: ProductionModeId;
  allowHighRes: boolean;
  allowPremiumTts: boolean;
  monthlyBudgetCapUsd: number;
  singleVideoCapUsd: number;
  dailyBudgetCapUsd: number;
  effectiveFrom: string;
  updatedAt: string;
}

export type MediaJobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'canceled';

export interface MediaGenerationJob {
  id: string;
  ownerId: string;
  channelId: string;
  itemId: string;
  outputId: string;
  sceneNumber: number | null;
  slotKey: string;
  mediaKind: 'image' | 'voice' | 'music' | 'video';
  model: string;
  status: MediaJobStatus;
  interactionId?: string | null;
  resolution?: '360p' | '720p' | '1080p';
  durationSec?: number;
  reservedUsd: number;
  actualUsd: number;
  errorMessage?: string | null;
  resultAssetId?: string | null;
  inlineBase64DataUrl?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChannelUsageBudgetLedger {
  id: string;
  ownerId: string;
  channelId: string;
  monthId: string;
  reservedUsd: number;
  spentUsd: number;
  byMediaKindUsd: {
    text: number;
    image: number;
    voice: number;
    music: number;
    video: number;
  };
  itemSpentUsdMap: Record<string, number>;
  updatedAt: string;
}

export interface AccountBudgetLedger {
  id: string;
  ownerId: string;
  monthId: string;
  accountMonthlyCapUsd: number;
  reservedUsd: number;
  spentUsd: number;
  updatedAt: string;
}

export interface SystemAppBudgetLedger {
  id: string;
  dateId: string;
  appDailyCapUsd: number;
  reservedUsd: number;
  spentUsd: number;
  circuitBreakerTripped: boolean;
  updatedAt: string;
}

export interface PlatformFormat {
  id: string;
  name: string;
  spec: string;
}

export interface PlatformMetric {
  id: string;
  label: string;
  hint: string;
}

export interface GroundingSource {
  title: string;
  url: string;
  domain?: string;
  verified?: boolean;
  origin?: 'google_search' | 'google_maps' | 'model_cited';
}

export interface PlatformProfile {
  id: string;
  ownerId: string;
  name: string;
  icon: string;
  isDefault?: boolean;
  channelTypes: string[];
  formats: PlatformFormat[];
  distribution: string;
  hookGuidelines: string;
  keyMetrics: PlatformMetric[];
  restrictions: string;
  ctaMechanisms: string;
  monetization: string;
  lastCheckedAt: string | null;
  sources: GroundingSource[];
  needsVerification: boolean;
  /** Bật/tắt quy ước đặt tên thư mục có tiền tố số & trạng thái ('01_', '02_', '03_') trên Google Drive */
  enableDriveMetadataPrefix?: boolean;
  schemaVersion?: number;
  updatedAt: string;
}

export interface ChannelResources {
  hoursPerWeek: number;
  adBudget: string;
  tools: string;
  showFace: boolean;
}

export interface ScaleConditions {
  minWeeks: number;
  minWinningFormats: number;
  maxHoursPerContent: number;
  signals: string[];
}

export type ContentGenreId =
  | 'short_film_drama'
  | 'tips_howto'
  | 'storytelling_doc'
  | 'product_review'
  | 'vlog_lifestyle'
  | 'auto_from_profile';

export type ScriptMode = 'dialogue_screenplay' | 'narrator_voiceover' | 'hybrid';

export interface ScriptDialogueLine {
  scene_no: number;
  speaker_code: string;
  speaker_name: string;
  emotion_tone?: string;
  stage_direction?: string;
  line_vi: string;
}

export interface ChannelProfile {
  niche: string;
  audience: string;
  tone: string;
  contentLanguage: string;
  /** Thể loại video/nội dung mặc định của kênh dùng để định hướng toàn bộ 12 Agent */
  contentGenre?: ContentGenreId;
  /** Quy tắc/ghi chú phong cách riêng bổ sung cho thể loại nội dung của kênh */
  contentGenreNotes?: string;
  goals90d: string;
  monetization: string;
  resources: ChannelResources;
  competitors: string[];
  scaleConditions: ScaleConditions;
  /** Thời lượng video mục tiêu mặc định của kênh (để trống = 'auto') */
  targetDurationPreset?: VideoDurationPreset;
  /** Mốc giây tùy chỉnh [15..300] khi targetDurationPreset === 'custom' */
  targetDurationCustomSec?: number;
  /** Bật/tắt quy ước đặt tên thư mục có tiền tố số & trạng thái ('01_', '02_', '03_') trên Google Drive (mặc định: true) */
  enableDriveMetadataPrefix?: boolean;
  /** Khóa Phong cách & Tông màu toàn tập (Master Style & Color Lock) tái sử dụng theo kênh */
  styleLock?: ChannelStyleLock;
}

export interface Channel {
  id: string;
  ownerId: string;
  name: string;
  platformId: string;
  channelType: string;
  status: ChannelStatus;
  parentChannelId?: string;
  profile: ChannelProfile;
  schemaVersion?: number;
  createdAt: string;
  updatedAt: string;
}

export interface AgentResultPayload {
  type?: 'video' | 'image' | 'text';
  core: Record<string, unknown>;
  platform: Record<string, unknown>;
  assumptions: string[];
  verify_next: string[];
  sources: GroundingSource[];
}

export interface AgentManualImportMeta {
  importedManualJson: true;
  importedAt: string;
  sourceMethod: 'paste' | 'file_upload';
  fileName?: string;
  previousVersion: number | null;
  summaryVi: string;
}

export type AgentModelTier = 'MODEL_PRO' | 'MODEL_FLASH' | 'MODEL_LITE';

export type ImageModelTier = 'MODEL_IMAGE';

export type TtsModelTier = 'MODEL_TTS';

export type MusicModelTier = 'MODEL_MUSIC';

export type DiscoveryModelTier =
  | AgentModelTier
  | ImageModelTier
  | TtsModelTier
  | MusicModelTier;

export type AgentThinkingTier = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';

export type UsageCallResultStatus =
  | 'ok'
  | 'json_error'
  | 'truncated'
  | 'api_error'
  | 'blocked'
  | 'reused';

export interface UsageCallRecord {
  id: string;
  dateId?: string;
  date?: string;
  timestamp: string;
  uid: string;
  agentId: AgentId;
  model: string;
  thinkingParamUsed: string;
  promptTokens: number;
  outputTokens: number;
  thoughtsTokens: number;
  cachedTokens: number;
  searchQueryCount: number;
  latencyMs: number;
  attempts: number;
  finishReason: string;
  resultStatus: UsageCallResultStatus;
}

export interface AgentSevenDayStats {
  agentId: AgentId;
  runs: number;
  reusedCount: number;
  avgPromptTokens: number;
  avgOutputTokens: number;
  avgThoughtsTokens: number;
  cacheHitRatePct: number;
  cacheHitLabel: string;
  medianLatencyMs: number;
  p95LatencyMs: number;
  errorRatePct: number;
  totalRetries: number;
  totalSearchQueries: number;
  estimatedCostUsd: number | null;
  estimatedCostLabel: string;
}

export type UpstreamVersionMap = Partial<Record<AgentId, number>>;

export interface PipelineStepSummaryItem {
  outputId: string;
  agentId: AgentId;
  version: number;
  status: OutputStatus;
  approvedAt: string | null;
  createdAt: string;
  inputHash?: string;
  basedOn?: UpstreamVersionMap;
  platformIdAtCreation?: string;
  notes?: string;
  result: AgentResultPayload;
}

export interface PipelineStateSummary {
  id: 'pipeline';
  ownerId: string;
  channelId: string;
  platformId: string;
  schemaVersion: number;
  steps: Partial<Record<AgentId, PipelineStepSummaryItem>>;
  calendarSummary?: CalendarItem[];
  calendarCounts: {
    idea: number;
    in_progress: number;
    ready: number;
    published: number;
    total: number;
  };
  winningCount: number;
  metricsCount: number;
  updatedAt: string;
}

export interface AgentOutput {
  id: string;
  ownerId: string;
  channelId: string;
  agentId: AgentId;
  itemId: string | null;
  version: number;
  status: OutputStatus;
  inherited: boolean;
  notes: string;
  contextSent?: string;
  inputHash?: string;
  basedOn?: UpstreamVersionMap;
  platformIdAtCreation?: string;
  schemaVersion?: number;
  result: AgentResultPayload;
  createdAt: string;
  approvedAt: string | null;
}

export interface CalendarItem {
  id: string;
  ownerId: string;
  channelId: string;
  day: number;
  topic: string;
  formatId: string;
  goal: string;
  pillar: string;
  /** Ghi đè thể loại video riêng cho bài này (để trống = kế thừa mặc định từ Hồ sơ kênh) */
  contentGenre?: ContentGenreId;
  /** Ghi đè thời lượng video mục tiêu riêng cho bài này (để trống = kế thừa mặc định từ Hồ sơ kênh) */
  targetDurationPreset?: VideoDurationPreset;
  /** Mốc giây tùy chỉnh [15..300] khi targetDurationPreset === 'custom' */
  targetDurationCustomSec?: number;
  origin: 'planner' | 'adapter' | 'manual';
  status: CalendarItemStatus;
  basedOn?: UpstreamVersionMap;
  platformIdAtCreation?: string;
  schemaVersion?: number;
  publishedAt: string | null;
  publishedUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WinningItem {
  id: string;
  ownerId: string;
  channelId: string;
  hook: string;
  summary: string;
  whyItWorked: string;
  metricsNote: string;
  sourceItemId?: string | null;
  schemaVersion?: number;
  createdAt: string;
}

export interface MetricEntry {
  id: string;
  ownerId: string;
  channelId: string;
  date: string;
  period: string;
  values: Record<string, string | number>;
  notes: string;
  schemaVersion?: number;
  createdAt: string;
}

export interface AgentConfigOverride {
  id: AgentId;
  ownerId: string;
  systemInstruction: string;
  model: AgentModelTier;
  temperature: number;
  search: boolean;
  thinkingLevel?: AgentThinkingTier;
  schemaVersion?: number;
  updatedAt: string;
}

export interface DailyUsage {
  date: string;
  ownerId: string;
  count: number;
}

export interface BackupPayload {
  schemaVersion: number;
  exportedAt: string;
  exportScope: 'channel' | 'account';
  channels: Channel[];
  outputs: AgentOutput[];
  items: CalendarItem[];
  winning: WinningItem[];
  metrics: MetricEntry[];
  platformProfiles: PlatformProfile[];
  agentConfigs: AgentConfigOverride[];
}

export interface BackupPreview {
  valid: boolean;
  error?: string;
  schemaVersion: number;
  exportedAt: string;
  exportScope: 'channel' | 'account';
  counts: {
    channels: number;
    outputs: number;
    items: number;
    winning: number;
    metrics: number;
    platformProfiles: number;
    agentConfigs: number;
  };
  duplicateChannelNames: string[];
}

export interface ServerErrorLog {
  id: string;
  timestamp: string;
  agentId: string;
  errorType: string;
  message: string;
}

export interface DailyRunHistoryItem {
  dateId: string;
  dayLabel: string;
  shortLabel: string;
  isToday: boolean;
  runs: number;
  userRuns: number;
  reusedRuns: number;
  dailyRunLimit: number;
  usagePct: number;
  remainingRuns: number;
  totalTokens: number;
}

export interface SystemStatusResponse {
  modelPro: string;
  modelFlash: string;
  modelLite?: string;
  modelImage?: string;
  modelTts?: string;
  modelMusic?: string;
  envModels?: {
    modelPro: string;
    modelFlash: string;
    modelLite: string;
    modelImage?: string;
    modelTts?: string;
    modelMusic?: string;
  };
  runtimeModelOverridesActive?: boolean;
  userDailyRuns: number;
  dailyRunLimit: number;
  globalDailyRuns?: number;
  globalDailyRunLimit: number;
  userDailyTokens?: number;
  dailyTokenLimit?: number;
  dailyTokenLimitEnabled?: boolean;
  dailyTokenWarning80Pct?: boolean;
  rateLimitPerMinute: number;
  agentTimeoutMs: number;
  maxInputChars: number;
  recentErrors: ServerErrorLog[];
  usageStorageMode: 'firestore' | 'memory';
  appVersion: string;
  schemaVersion: number;
  isAdmin: boolean;
  simulateInvalidJson: boolean;
  sevenDayAgentStats?: AgentSevenDayStats[];
  sevenDayDailyRuns?: DailyRunHistoryItem[];
  todayUsageSummary?: {
    dateId: string;
    totalRuns: number;
    totalPromptTokens: number;
    totalOutputTokens: number;
    totalThoughtsTokens: number;
    totalCachedTokens: number;
    totalSearchQueries: number;
  };
  optimizationFlags?: Record<string, boolean>;
  economyMode?: boolean;
  circuitBreakerOpenUntil?: string | null;
  activeConcurrentCalls?: number;
  queuedCalls?: number;
  maxConcurrentCalls?: number;
}

export type DiscoveredModelCategory = 'text_agent' | 'media_or_specialized' | 'other';

export interface DiscoveredGeminiModel {
  id: string;
  resourceName: string;
  displayName: string;
  description: string;
  category: DiscoveredModelCategory;
  isImageGenerationModel?: boolean;
  isTtsModel?: boolean;
  isMusicModel?: boolean;
  supportsGenerateContent: boolean;
  supportedActions: string[];
  inputTokenLimit: number | null;
  outputTokenLimit: number | null;
  thinkingMode: 'level' | 'budget' | 'none';
  supportedThinkingLevels: AgentThinkingTier[];
  omitTemperature: boolean;
  requiresPaidKey: boolean;
  deprecated: boolean;
  recommendedTierFit?: DiscoveryModelTier | null;
}

export interface TierModelRecommendation {
  tier: DiscoveryModelTier;
  recommendedModel: string | null;
  currentModel: string;
  currentAvailableOnKey: boolean;
  matchesRecommendation: boolean;
  reasonVi: string;
  agentCount: number;
  agentSummaryVi: string;
  inputTokenLimit: number | null;
  outputTokenLimit: number | null;
  requiresPaidKey: boolean;
  omitTemperature: boolean;
  supportedThinkingLevels: AgentThinkingTier[];
}

export interface GeminiModelsDiscoveryResponse {
  ok: boolean;
  fetchedAt: string;
  fromCache: boolean;
  totalModels: number;
  textAgentCount: number;
  imageGenCount?: number;
  ttsCount?: number;
  musicCount?: number;
  mediaCount: number;
  currentConfig: {
    modelPro: string;
    modelFlash: string;
    modelLite: string;
    modelImage: string;
    modelTts: string;
    modelMusic: string;
    envModels: {
      modelPro: string;
      modelFlash: string;
      modelLite: string;
      modelImage: string;
      modelTts: string;
      modelMusic: string;
    };
    runtimeOverrideActive: boolean;
  };
  recommendations: {
    MODEL_PRO: TierModelRecommendation;
    MODEL_FLASH: TierModelRecommendation;
    MODEL_LITE: TierModelRecommendation;
    MODEL_IMAGE: TierModelRecommendation;
    MODEL_TTS: TierModelRecommendation;
    MODEL_MUSIC: TierModelRecommendation;
  };
  suggestedEnvSnippet: string;
  models: DiscoveredGeminiModel[];
  error?: string;
}


