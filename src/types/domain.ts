import { ProductionModeId } from '../config/productionModes.config';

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

export interface ChannelProfile {
  niche: string;
  audience: string;
  tone: string;
  contentLanguage: string;
  goals90d: string;
  monetization: string;
  resources: ChannelResources;
  competitors: string[];
  scaleConditions: ScaleConditions;
  /** Bật/tắt quy ước đặt tên thư mục có tiền tố số & trạng thái ('01_', '02_', '03_') trên Google Drive (mặc định: true) */
  enableDriveMetadataPrefix?: boolean;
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

export type AgentThinkingTier = 'minimal' | 'low' | 'medium' | 'high';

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
  model: 'MODEL_PRO' | 'MODEL_FLASH';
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


