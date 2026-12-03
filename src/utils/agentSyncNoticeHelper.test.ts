import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAgentUpstreamSyncState,
  isOutputInApprovalStaleScope,
  resolveApprovalSyncUpdate,
  resolveMediaStudioSyncBannerState
} from './agentSyncNoticeHelper';
import {
  auditChannelPipelineConsistency,
  auditItemProductionConsistency,
  computeItemScriptSyncStatus
} from './pipelineConsistencyAuditor';
import { applyReadTimeStalenessToOutputs } from '../lib/data/schemas';
import { createDefaultChannelProfile } from './contextBuilder';
import { getPresetPlatformProfiles } from '../config/defaultPlatforms';
import type {
  AgentOutput,
  CalendarItem,
  Channel,
  DriveMediaAsset,
  MetricEntry
} from '../types/domain';

const platform = getPresetPlatformProfiles('local')[0];

const mockChannel: Channel = {
  id: 'ch_sync_1',
  ownerId: 'local',
  name: 'Kênh Kiểm Thử Đồng Bộ',
  platformId: platform.id,
  channelType: 'education',
  status: 'active',
  profile: {
    ...createDefaultChannelProfile(),
    niche: 'AI cho dân văn phòng',
    audience: 'Nhân viên 22-35 tuổi',
    tone: 'Ngắn gọn'
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
};

const mockItem: CalendarItem = {
  id: 'item_d1',
  ownerId: 'local',
  channelId: mockChannel.id,
  day: 1,
  topic: '3 prompt Excel tiết kiệm 2 giờ',
  formatId: platform.formats[0].id,
  goal: 'tiếp cận',
  pillar: 'Mẹo AI',
  status: 'ready',
  origin: 'planner',
  publishedAt: null,
  publishedUrl: null,
  createdAt: '2026-01-02T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z'
};

function mkOut(overrides: Partial<AgentOutput> & { agentId: AgentOutput['agentId'] }): AgentOutput {
  return {
    id: `out_${overrides.agentId}_v${overrides.version ?? 1}`,
    ownerId: 'local',
    channelId: mockChannel.id,
    itemId: overrides.itemId !== undefined ? overrides.itemId : mockItem.id,
    version: overrides.version ?? 1,
    status: overrides.status ?? 'approved',
    inherited: false,
    notes: '',
    platformIdAtCreation: platform.id,
    result: {
      core: {},
      platform: {},
      assumptions: [],
      verify_next: [],
      sources: []
    },
    createdAt: '2026-01-05T10:00:00.000Z',
    approvedAt: '2026-01-05T10:00:00.000Z',
    ...overrides
  };
}

test('S1: Updating 6. Production v2 flags 6a/6b as needing sync with 6. Production (NOT falsely blaming 4. Script!)', () => {
  const scriptV1 = mkOut({
    agentId: 'script',
    version: 1,
    createdAt: '2026-01-05T09:00:00.000Z',
    approvedAt: '2026-01-05T09:05:00.000Z'
  });
  const prodV2 = mkOut({
    agentId: 'production',
    version: 2,
    basedOn: { script: 1 },
    createdAt: '2026-01-05T11:00:00.000Z',
    approvedAt: '2026-01-05T11:05:00.000Z'
  });
  const imageGenV1Stale = mkOut({
    agentId: 'image_gen',
    version: 1,
    status: 'stale',
    basedOn: { script: 1, production: 1 },
    createdAt: '2026-01-05T09:30:00.000Z',
    approvedAt: '2026-01-05T09:35:00.000Z'
  });

  const allOutputs = [scriptV1, prodV2, imageGenV1Stale];

  // Script sync status MUST NOT falsely blame Script v1 when only Production v2 changed
  const scriptSync = computeItemScriptSyncStatus({
    item: mockItem,
    outputs: allOutputs
  });
  assert.equal(scriptSync.needsSync, false);
  assert.deepEqual(scriptSync.outdatedSteps, []);

  // Unified upstream sync state MUST pinpoint 6. Production v2
  const sync6a = computeAgentUpstreamSyncState({
    output: imageGenV1Stale,
    channel: mockChannel,
    channelOutputs: allOutputs,
    itemId: mockItem.id
  });
  assert.equal(sync6a.needsSync, true);
  assert.equal(sync6a.includesScriptChange, false);
  assert.equal(sync6a.primarySourceAgentId, 'production');
  assert.match(sync6a.headlineVi, /6\. Production.*v2/);
  assert.match(sync6a.buttonLabelVi, /6\. Production v2/);

  // Item consistency report MUST catch this non-script upstream drift instead of reporting "Đồng bộ sạch"
  const report = auditItemProductionConsistency({
    channel: mockChannel,
    platformProfile: platform,
    item: mockItem,
    outputs: allOutputs
  });
  assert.equal(report.scriptSyncBanner, null);
  assert.ok(
    report.findings.some((f) => f.targetStep === 'image_gen' && f.sourceStep === 'production'),
    'Consistency report should include a finding for 6. Production -> 6a. Image Gen staleness'
  );
});

test('S2: When basedOn.script === latestScript.version, timestamp noise never falsely triggers script sync', () => {
  const scriptV2 = mkOut({
    agentId: 'script',
    version: 2,
    createdAt: '2026-01-05T10:00:00.000Z',
    approvedAt: '2026-01-05T10:10:00.000Z' // re-approved slightly after packaging draft
  });
  const packagingV2 = mkOut({
    agentId: 'packaging',
    version: 2,
    status: 'approved',
    basedOn: { script: 2 },
    createdAt: '2026-01-05T10:05:00.000Z',
    approvedAt: '2026-01-05T10:06:00.000Z'
  });

  const scriptSync = computeItemScriptSyncStatus({
    item: mockItem,
    outputs: [scriptV2, packagingV2]
  });
  assert.equal(scriptSync.needsSync, false);

  const syncPack = computeAgentUpstreamSyncState({
    output: packagingV2,
    channel: mockChannel,
    channelOutputs: [scriptV2, packagingV2],
    itemId: mockItem.id
  });
  assert.equal(syncPack.needsSync, false);
});

test('S3: Pipeline 1->2->3 accurately blames Research v2 on Planner v1 (not Strategy v1), and catches platform change', () => {
  const researchV2 = mkOut({
    agentId: 'research',
    itemId: null,
    version: 2,
    status: 'approved'
  });
  const strategyV1Stale = mkOut({
    agentId: 'strategy',
    itemId: null,
    version: 1,
    status: 'stale',
    basedOn: { research: 1 }
  });
  const plannerV1Stale = mkOut({
    agentId: 'planner',
    itemId: null,
    version: 1,
    status: 'stale',
    basedOn: { research: 1, strategy: 1 }
  });

  const report = auditChannelPipelineConsistency({
    channel: mockChannel,
    platformProfile: platform,
    outputs: [researchV2, strategyV1Stale, plannerV1Stale],
    items: [mockItem]
  });

  const plannerFinding = report.findings.find((f) => f.targetStep === 'planner');
  assert.ok(plannerFinding, 'Planner should have a stale sync finding');
  assert.equal(plannerFinding?.sourceStep, 'research');
  assert.match(plannerFinding?.detailVi || '', /1\. Research/);
  assert.doesNotMatch(plannerFinding?.detailVi || '', /Strategy đã lên v1/);

  // Platform change check
  const strategyOldPlat = mkOut({
    agentId: 'strategy',
    itemId: null,
    version: 1,
    status: 'stale',
    platformIdAtCreation: 'youtube',
    basedOn: { research: 2 }
  });
  const platSync = computeAgentUpstreamSyncState({
    output: strategyOldPlat,
    channel: mockChannel,
    channelOutputs: [researchV2, strategyOldPlat],
    itemId: null
  });
  assert.equal(platSync.needsSync, true);
  assert.equal(platSync.platformChanged, true);
  assert.match(platSync.headlineVi, /Nền tảng kênh đã thay đổi/);
});

test('S4: 8. Analytics detects Strategy updates and newer metricEntries; 9. Adapter clears after resync and detects MIGRATE updates', () => {
  const strategyV2 = mkOut({
    agentId: 'strategy',
    itemId: null,
    version: 2,
    status: 'approved'
  });
  const analyticsV1 = mkOut({
    agentId: 'analytics',
    itemId: null,
    version: 1,
    status: 'approved',
    basedOn: { strategy: 1 },
    createdAt: '2026-01-05T10:00:00.000Z',
    approvedAt: '2026-01-05T10:00:00.000Z'
  });
  const newerMetric: MetricEntry = {
    id: 'm_new',
    ownerId: 'local',
    channelId: mockChannel.id,
    date: '2026-01-06',
    period: '7 ngày',
    values: { views: 12000 },
    notes: '',
    createdAt: '2026-01-06T12:00:00.000Z'
  };

  const anSync = computeAgentUpstreamSyncState({
    output: analyticsV1,
    channel: mockChannel,
    channelOutputs: [strategyV2, analyticsV1],
    itemId: null,
    metricEntries: [newerMetric]
  });
  assert.equal(anSync.needsSync, true);
  assert.equal(anSync.hasNewerMetrics, true);
  assert.equal(anSync.primarySourceAgentId, 'strategy');

  // Adapter MIGRATE detects Strategy v2
  const adapterMigrateV1 = mkOut({
    agentId: 'adapter',
    itemId: null,
    version: 1,
    status: 'approved',
    basedOn: { strategy: 1 }
  });
  const migrateSync = computeAgentUpstreamSyncState({
    output: adapterMigrateV1,
    channel: mockChannel,
    channelOutputs: [strategyV2, adapterMigrateV1],
    itemId: null,
    adapterMode: 'MIGRATE'
  });
  assert.equal(migrateSync.needsSync, true);
  assert.equal(migrateSync.primarySourceAgentId, 'strategy');

  // Adapter REPURPOSE already synced with manually edited Script v2 MUST be clean (needsSync = false)
  const editedScriptV2 = mkOut({
    agentId: 'script',
    itemId: mockItem.id,
    version: 2,
    status: 'approved',
    result: {
      core: {
        manual_edit_meta: {
          isManualEdit: true,
          editedAt: '2026-01-06T09:00:00.000Z',
          previousVersion: 1,
          changedFields: ['platform.script.hook'],
          summaryVi: 'Đã sửa Hook',
          suggestedSyncNoteVi: 'Đồng bộ Hook'
        }
      },
      platform: {},
      assumptions: [],
      verify_next: [],
      sources: []
    }
  });
  const adapterRepurposeV2Synced = mkOut({
    agentId: 'adapter',
    itemId: mockItem.id,
    version: 2,
    status: 'approved',
    basedOn: { strategy: 2, script: 2 }
  });
  const repurposeSync = computeAgentUpstreamSyncState({
    output: adapterRepurposeV2Synced,
    channel: mockChannel,
    channelOutputs: [strategyV2, editedScriptV2, adapterRepurposeV2Synced],
    itemId: mockItem.id,
    adapterMode: 'REPURPOSE'
  });
  assert.equal(repurposeSync.needsSync, false);
});

test('S5: Re-approving a stale output refreshes basedOn so read-time staleness does not snap it back to stale, and channel approvals propagate across items', () => {
  const researchV2 = mkOut({
    agentId: 'research',
    itemId: null,
    version: 2,
    status: 'approved'
  });
  const strategyV1Stale = mkOut({
    agentId: 'strategy',
    itemId: null,
    version: 1,
    status: 'stale',
    platformIdAtCreation: 'youtube',
    basedOn: { research: 1 }
  });

  const { resolvedBasedOn, resolvedPlatformIdAtCreation } = resolveApprovalSyncUpdate({
    targetOutput: strategyV1Stale,
    channelApprovedBefore: [researchV2],
    activePlatformId: mockChannel.platformId
  });
  assert.equal(resolvedBasedOn.research, 2);
  assert.equal(resolvedPlatformIdAtCreation, mockChannel.platformId);

  const reApprovedStrategy: AgentOutput = {
    ...strategyV1Stale,
    status: 'approved',
    basedOn: resolvedBasedOn,
    platformIdAtCreation: resolvedPlatformIdAtCreation
  };
  const afterReadTime = applyReadTimeStalenessToOutputs(
    [researchV2, reApprovedStrategy],
    mockChannel.platformId
  );
  assert.equal(afterReadTime.find((o) => o.id === reApprovedStrategy.id)?.status, 'approved');

  // Channel-level approval scope includes item-level dependent outputs
  const itemScript = mkOut({ agentId: 'script', itemId: mockItem.id, status: 'approved' });
  assert.equal(
    isOutputInApprovalStaleScope(itemScript, { channelId: mockChannel.id, itemId: null }, ['script']),
    true
  );
  // Item-level approval scope only affects the same itemId
  const otherItemPackaging = mkOut({
    agentId: 'packaging',
    itemId: 'item_d2',
    status: 'approved'
  });
  assert.equal(
    isOutputInApprovalStaleScope(
      otherItemPackaging,
      { channelId: mockChannel.id, itemId: mockItem.id },
      ['packaging']
    ),
    false
  );
});

function mkAsset(overrides: Partial<DriveMediaAsset> = {}): DriveMediaAsset {
  return {
    id: overrides.id || 'asset_cover_1',
    ownerId: 'local',
    channelId: mockChannel.id,
    itemId: overrides.itemId !== undefined ? overrides.itemId : mockItem.id,
    outputId: overrides.outputId || 'out_image_gen_v1',
    agentId: overrides.agentId || 'image_gen',
    sceneNumber: overrides.sceneNumber ?? null,
    slotKey: overrides.slotKey || 'cover_image',
    kind: overrides.kind || 'image',
    source: 'api_generated',
    productionModeAtCreation: 'manual_all',
    fileName: overrides.fileName || 'cover_image.png',
    mimeType: overrides.mimeType || 'image/png',
    sizeBytes: 102400,
    driveFileId: null,
    driveFolderId: null,
    driveWebViewLink: null,
    driveSyncStatus: 'local_only',
    createdAt: overrides.createdAt || '2026-01-02T10:00:00.000Z',
    updatedAt: overrides.updatedAt || overrides.createdAt || '2026-01-02T10:00:00.000Z'
  };
}

test('S6: Unapproved Script v3 draft does NOT prematurely trigger v3 sync banner on 6a', () => {
  const scriptV2Approved = mkOut({
    agentId: 'script',
    version: 2,
    status: 'approved',
    createdAt: '2026-01-02T09:00:00.000Z',
    approvedAt: '2026-01-02T09:05:00.000Z'
  });
  const scriptV3Draft = mkOut({
    agentId: 'script',
    version: 3,
    status: 'awaiting_approval',
    createdAt: '2026-01-03T10:00:00.000Z',
    approvedAt: null
  });
  const imgV1 = mkOut({
    agentId: 'image_gen',
    version: 1,
    status: 'approved',
    basedOn: { script: 2 },
    createdAt: '2026-01-02T09:10:00.000Z'
  });

  const status = computeItemScriptSyncStatus({
    item: mockItem,
    outputs: [scriptV2Approved, scriptV3Draft, imgV1],
    mediaAssets: [mkAsset({ outputId: imgV1.id, createdAt: '2026-01-02T09:15:00.000Z' })]
  });

  assert.equal(status.latestScriptVersion, 2);
  assert.equal(status.needsSync, false);
  assert.deepEqual(status.outdatedSteps, []);
  assert.equal(status.outdatedMediaAssetsCount, 0);
});

test('S7: Re-running 6a to v2 (awaiting_approval) after Script v3 clears 6a step staleness and switches Media Studio to media_only without re-run button', () => {
  const scriptV3 = mkOut({
    agentId: 'script',
    version: 3,
    status: 'approved',
    createdAt: '2026-01-03T10:00:00.000Z',
    approvedAt: '2026-01-03T10:00:00.000Z'
  });
  const imgV1OldApproved = mkOut({
    id: 'out_image_gen_v1',
    agentId: 'image_gen',
    version: 1,
    status: 'approved',
    basedOn: { script: 2 },
    createdAt: '2026-01-02T09:10:00.000Z'
  });
  const imgV2SyncedDraft = mkOut({
    id: 'out_image_gen_v2',
    agentId: 'image_gen',
    version: 2,
    status: 'awaiting_approval',
    basedOn: { script: 3 },
    createdAt: '2026-01-03T10:10:00.000Z',
    approvedAt: null
  });
  const oldCoverAsset = mkAsset({
    id: 'asset_cover_old',
    outputId: imgV1OldApproved.id,
    slotKey: 'cover_image',
    createdAt: '2026-01-02T09:20:00.000Z'
  });

  const outputs = [scriptV3, imgV1OldApproved, imgV2SyncedDraft];
  const status = computeItemScriptSyncStatus({
    item: mockItem,
    outputs,
    mediaAssets: [oldCoverAsset]
  });

  // 6a đã có bản v2 bám Script v3 -> không còn nằm trong outdatedSteps!
  assert.equal(status.outdatedSteps.includes('image_gen'), false);
  assert.equal(status.outdatedMediaAssetsCount, 1);

  const banner = resolveMediaStudioSyncBannerState({
    activeAgentId: 'image_gen',
    activeOutput: imgV2SyncedDraft,
    allItemOutputs: outputs,
    scriptSyncStatus: status
  });
  assert.equal(banner.show, true);
  assert.equal(banner.mode, 'media_only');
  assert.equal(banner.showResyncAgentButton, false);
  assert.ok(banner.headlineVi.includes('đã khớp Kịch bản v3'));
  assert.ok(banner.detailVi.includes('không cần chạy lại agent 6a'));
  assert.ok(banner.detailVi.includes('Ảnh bìa (Cover)'));
});

test('S8: Re-approving Script v3 later does NOT falsely flag images created under synced 6a v2, and ignores empty-itemId channel assets', () => {
  const scriptV3ReapprovedLater = mkOut({
    agentId: 'script',
    version: 3,
    status: 'approved',
    createdAt: '2026-01-03T10:00:00.000Z',
    approvedAt: '2026-01-04T18:00:00.000Z' // Re-approved next day without changing content
  });
  const imgV2Synced = mkOut({
    id: 'out_image_gen_v2',
    agentId: 'image_gen',
    version: 2,
    status: 'approved',
    basedOn: { script: 3 },
    createdAt: '2026-01-03T10:05:00.000Z'
  });
  const syncedCover = mkAsset({
    id: 'asset_cover_v2',
    outputId: imgV2Synced.id,
    slotKey: 'cover_image',
    createdAt: '2026-01-03T10:15:00.000Z'
  });
  const unlinkedNewAsset = mkAsset({
    id: 'asset_scene_1',
    outputId: 'local_image_gen_item_d1',
    slotKey: 'scene_1',
    createdAt: '2026-01-03T10:20:00.000Z'
  });
  const channelLevelEmptyItemAsset = mkAsset({
    id: 'asset_channel_anchor',
    itemId: '',
    outputId: 'channel_anchor',
    slotKey: 'char_CHAR_01',
    createdAt: '2026-01-01T08:00:00.000Z'
  });

  const status = computeItemScriptSyncStatus({
    item: mockItem,
    outputs: [scriptV3ReapprovedLater, imgV2Synced],
    mediaAssets: [syncedCover, unlinkedNewAsset, channelLevelEmptyItemAsset]
  });

  assert.equal(status.needsSync, false);
  assert.equal(status.outdatedMediaAssetsCount, 0);
  assert.deepEqual(status.outdatedSteps, []);
});

test('S9: Media Studio banner distinguishes step_only (0 images), step_and_media (old images), and suppresses duplicates when step banner is active', () => {
  const scriptV3 = mkOut({
    agentId: 'script',
    version: 3,
    status: 'approved',
    createdAt: '2026-01-03T10:00:00.000Z'
  });
  const imgV1Old = mkOut({
    id: 'out_image_gen_v1',
    agentId: 'image_gen',
    version: 1,
    status: 'stale',
    basedOn: { script: 2 },
    createdAt: '2026-01-02T10:00:00.000Z'
  });
  const outputs = [scriptV3, imgV1Old];

  // Case A: 0 generated images -> mode step_only (does NOT falsely blame CleanFrame images)
  const statusNoMedia = computeItemScriptSyncStatus({
    item: mockItem,
    outputs,
    mediaAssets: []
  });
  const bannerStepOnly = resolveMediaStudioSyncBannerState({
    activeAgentId: 'image_gen',
    activeOutput: imgV1Old,
    allItemOutputs: outputs,
    scriptSyncStatus: statusNoMedia
  });
  assert.equal(bannerStepOnly.show, true);
  assert.equal(bannerStepOnly.mode, 'step_only');
  assert.equal(bannerStepOnly.showResyncAgentButton, true);
  assert.ok(bannerStepOnly.detailVi.includes('trước khi tạo ảnh'));

  // Case B: Old cover + scene_1 images exist -> mode step_and_media listing exact slots
  const oldAssets = [
    mkAsset({ id: 'a1', outputId: imgV1Old.id, slotKey: 'cover_image', createdAt: '2026-01-02T10:05:00.000Z' }),
    mkAsset({ id: 'a2', outputId: imgV1Old.id, slotKey: 'scene_1', createdAt: '2026-01-02T10:06:00.000Z' })
  ];
  const statusWithMedia = computeItemScriptSyncStatus({
    item: mockItem,
    outputs,
    mediaAssets: oldAssets
  });
  const bannerBoth = resolveMediaStudioSyncBannerState({
    activeAgentId: 'image_gen',
    activeOutput: imgV1Old,
    allItemOutputs: outputs,
    scriptSyncStatus: statusWithMedia
  });
  assert.equal(bannerBoth.show, true);
  assert.equal(bannerBoth.mode, 'step_and_media');
  assert.equal(bannerBoth.showResyncAgentButton, true);
  assert.ok(bannerBoth.detailVi.includes('Ảnh bìa (Cover)'));
  assert.ok(bannerBoth.detailVi.includes('Cảnh 1'));

  // Case C: suppressStepResyncBanner = true -> hides duplicate studio banner
  const bannerSuppressed = resolveMediaStudioSyncBannerState({
    activeAgentId: 'image_gen',
    activeOutput: imgV1Old,
    allItemOutputs: outputs,
    scriptSyncStatus: statusWithMedia,
    suppressStepResyncBanner: true
  });
  assert.equal(bannerSuppressed.show, false);
});

test('S10: Viewing historical v1 while v2 is already synced shows viewing_old_version without re-run button; 7b already synced shows media_only without re-run 7b button', () => {
  const scriptV3 = mkOut({
    agentId: 'script',
    version: 3,
    status: 'approved',
    createdAt: '2026-01-03T10:00:00.000Z'
  });
  const imgV1 = mkOut({
    id: 'out_image_gen_v1',
    agentId: 'image_gen',
    version: 1,
    status: 'draft',
    basedOn: { script: 2 },
    createdAt: '2026-01-02T10:00:00.000Z'
  });
  const imgV2 = mkOut({
    id: 'out_image_gen_v2',
    agentId: 'image_gen',
    version: 2,
    status: 'approved',
    basedOn: { script: 3 },
    createdAt: '2026-01-03T10:15:00.000Z'
  });
  const pubV2Synced = mkOut({
    id: 'out_pub_v2',
    agentId: 'post_publisher',
    version: 2,
    status: 'approved',
    basedOn: { script: 3 },
    createdAt: '2026-01-03T10:20:00.000Z'
  });
  const oldImgAsset = mkAsset({
    id: 'a_old',
    outputId: imgV1.id,
    slotKey: 'cover_image',
    createdAt: '2026-01-02T10:05:00.000Z'
  });

  const outputs = [scriptV3, imgV1, imgV2, pubV2Synced];
  const status = computeItemScriptSyncStatus({
    item: mockItem,
    outputs,
    mediaAssets: [oldImgAsset]
  });

  const histBanner = resolveMediaStudioSyncBannerState({
    activeAgentId: 'image_gen',
    activeOutput: imgV1,
    allItemOutputs: outputs,
    scriptSyncStatus: status
  });
  assert.equal(histBanner.show, true);
  assert.equal(histBanner.mode, 'viewing_old_version');
  assert.equal(histBanner.showResyncAgentButton, false);
  assert.ok(histBanner.headlineVi.includes('v2'));

  const pubBanner = resolveMediaStudioSyncBannerState({
    activeAgentId: 'post_publisher',
    activeOutput: pubV2Synced,
    allItemOutputs: outputs,
    scriptSyncStatus: status
  });
  assert.equal(pubBanner.show, true);
  assert.equal(pubBanner.mode, 'media_only');
  assert.equal(pubBanner.showResyncAgentButton, false);
  assert.ok(pubBanner.detailVi.includes('không cần chạy lại 7b'));
});

