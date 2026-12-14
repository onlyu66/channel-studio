import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditChannelPipelineConsistency,
  auditItemProductionConsistency
} from './pipelineConsistencyAuditor';
import { computeOutputBasedOnVersions } from '../lib/data/schemas';
import {
  INITIAL_HYDRATION_FAILSAFE_MS,
  resolveInitialUiVisibility
} from './initialHydrationGate';
import { createDefaultChannelProfile } from './contextBuilder';
import { getPresetPlatformProfiles } from '../config/defaultPlatforms';
import type {
  AgentOutput,
  AgentResultPayload,
  CalendarItem,
  Channel
} from '../types/domain';

const TEST_PLATFORM = getPresetPlatformProfiles('u1')[0];
const VALID_FORMAT_ID = TEST_PLATFORM.formats[0].id;

const TEST_CHANNEL: Channel = {
  id: 'ch_test',
  ownerId: 'u1',
  name: 'Kênh Test',
  platformId: TEST_PLATFORM.id,
  channelType: 'education',
  status: 'active',
  profile: {
    ...createDefaultChannelProfile(),
    niche: 'AI Productivity',
    audience: 'Creators',
    tone: 'Clear'
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
};

const TEST_ITEM: CalendarItem = {
  id: 'item_day1',
  ownerId: 'u1',
  channelId: 'ch_test',
  day: 1,
  topic: '3 mẹo dùng AI tiết kiệm 2 giờ mỗi ngày',
  pillar: 'Giáo dục thực chiến',
  goal: 'tiếp cận',
  formatId: VALID_FORMAT_ID,
  status: 'in_progress',
  origin: 'planner',
  publishedAt: null,
  publishedUrl: null,
  createdAt: '2026-01-02T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z'
};

function makeResult(
  core: Record<string, unknown>,
  platform: Record<string, unknown>
): AgentResultPayload {
  return {
    core,
    platform,
    assumptions: [],
    verify_next: [],
    sources: []
  };
}

function makeOutput(
  overrides: Partial<AgentOutput> & Pick<AgentOutput, 'id' | 'agentId' | 'version'>
): AgentOutput {
  return {
    ownerId: 'u1',
    channelId: TEST_CHANNEL.id,
    itemId: null,
    status: 'approved',
    inherited: false,
    notes: '',
    contextSent: '',
    result: makeResult({}, {}),
    basedOn: {},
    platformIdAtCreation: TEST_CHANNEL.platformId,
    createdAt: '2026-01-02T01:00:00.000Z',
    approvedAt: '2026-01-02T01:05:00.000Z',
    schemaVersion: 3,
    ...overrides
  };
}

test('Y1: Re-running Strategy with notes (v2 awaiting_approval) immediately clears R1 & R3 yellow warnings', () => {
  const researchV2 = makeOutput({
    id: 'res_v2',
    agentId: 'research',
    version: 2,
    status: 'approved',
    createdAt: '2026-01-02T02:00:00.000Z',
    approvedAt: '2026-01-02T02:05:00.000Z'
  });

  const strategyV1Approved = makeOutput({
    id: 'str_v1',
    agentId: 'strategy',
    version: 1,
    status: 'approved',
    basedOn: { research: 1 },
    result: makeResult(
      { pillars: [{ name: 'Giáo dục thực chiến', ratio: 85 }] },
      { format_mix: [{ format_id: VALID_FORMAT_ID, ratio: 85 }] }
    )
  });

  // Before re-run: v1 approved triggers both R1 (85% != 100%) and R3 (research v2 > v1)
  const before = auditChannelPipelineConsistency({
    channel: TEST_CHANNEL,
    platformProfile: TEST_PLATFORM,
    outputs: [researchV2, strategyV1Approved],
    items: [TEST_ITEM]
  });
  assert.ok(before.findings.some((f) => f.id === 'R1_strategy_ratio_sum'));
  assert.ok(before.findings.some((f) => f.id === 'R3_strategy_stale_vs_upstream'));

  // After re-run with notes: v2 awaiting_approval fixes both ratios and basedOn.research = 2
  const strategyV2Draft = makeOutput({
    id: 'str_v2',
    agentId: 'strategy',
    version: 2,
    status: 'awaiting_approval',
    approvedAt: null,
    notes: 'Cân chỉnh tổng tỷ trọng = 100% và đồng bộ theo Research v2',
    basedOn: { research: 2 },
    result: makeResult(
      { pillars: [{ name: 'Giáo dục thực chiến', ratio: 100 }] },
      { format_mix: [{ format_id: VALID_FORMAT_ID, ratio: 100 }] }
    )
  });

  const after = auditChannelPipelineConsistency({
    channel: TEST_CHANNEL,
    platformProfile: TEST_PLATFORM,
    outputs: [researchV2, strategyV1Approved, strategyV2Draft],
    items: [TEST_ITEM]
  });
  assert.equal(after.warningCount, 0);
  assert.equal(after.errorCount, 0);
  assert.equal(after.findings.length, 0);
});

test('Y2: If re-run v2 still violates R1, auditor reports v2 numbers (not stale v1)', () => {
  const strategyV1Approved = makeOutput({
    id: 'str_v1',
    agentId: 'strategy',
    version: 1,
    status: 'approved',
    result: makeResult(
      { pillars: [{ name: 'Giáo dục', ratio: 85 }] },
      { format_mix: [{ format_id: VALID_FORMAT_ID, ratio: 85 }] }
    )
  });
  const strategyV2StillBad = makeOutput({
    id: 'str_v2',
    agentId: 'strategy',
    version: 2,
    status: 'awaiting_approval',
    approvedAt: null,
    result: makeResult(
      { pillars: [{ name: 'Giáo dục', ratio: 90 }] },
      { format_mix: [{ format_id: VALID_FORMAT_ID, ratio: 90 }] }
    )
  });

  const report = auditChannelPipelineConsistency({
    channel: TEST_CHANNEL,
    platformProfile: TEST_PLATFORM,
    outputs: [strategyV1Approved, strategyV2StillBad],
    items: [TEST_ITEM]
  });
  const r1 = report.findings.find((f) => f.id === 'R1_strategy_ratio_sum');
  assert.ok(r1, 'R1 should still flag genuine violation in v2');
  assert.match(r1.detailVi, /90%/);
});

test('Y3: Re-running Planner with notes (v2 awaiting_approval) immediately clears R2 pillar drift', () => {
  const strategyV1 = makeOutput({
    id: 'str_v1',
    agentId: 'strategy',
    version: 1,
    status: 'approved',
    result: makeResult(
      { pillars: [{ name: 'Giáo dục thực chiến', ratio: 100 }] },
      { format_mix: [{ format_id: VALID_FORMAT_ID, ratio: 100 }] }
    )
  });
  const plannerV1Bad = makeOutput({
    id: 'pln_v1',
    agentId: 'planner',
    version: 1,
    status: 'approved',
    basedOn: { strategy: 1 },
    result: makeResult(
      { ideas: [{ day: 1, pillar: 'Giải trí ngẫu nhiên' }] },
      { calendar: [{ day: 1, format_id: VALID_FORMAT_ID }] }
    )
  });
  const before = auditChannelPipelineConsistency({
    channel: TEST_CHANNEL,
    platformProfile: TEST_PLATFORM,
    outputs: [strategyV1, plannerV1Bad],
    items: [TEST_ITEM]
  });
  assert.ok(before.findings.some((f) => f.id === 'R2_planner_strategy_drift'));

  const plannerV2Fixed = makeOutput({
    id: 'pln_v2',
    agentId: 'planner',
    version: 2,
    status: 'awaiting_approval',
    approvedAt: null,
    basedOn: { strategy: 1 },
    result: makeResult(
      { ideas: [{ day: 1, pillar: 'Giáo dục thực chiến' }] },
      { calendar: [{ day: 1, format_id: VALID_FORMAT_ID }] }
    )
  });
  const after = auditChannelPipelineConsistency({
    channel: TEST_CHANNEL,
    platformProfile: TEST_PLATFORM,
    outputs: [strategyV1, plannerV1Bad, plannerV2Fixed],
    items: [TEST_ITEM]
  });
  assert.equal(after.findings.length, 0);
});

test('Y4: Production Drawer R4, R11 (QA->7b), and R12 clear immediately on v2 awaiting_approval', () => {
  const scriptV1 = makeOutput({
    id: 'scr_v1',
    agentId: 'script',
    itemId: TEST_ITEM.id,
    version: 1,
    status: 'approved',
    result: makeResult(
      { script_mode: 'narration' },
      { voiceover_clean: '' }
    )
  });
  const qaV1Fail = makeOutput({
    id: 'qa_v1',
    agentId: 'qa',
    itemId: TEST_ITEM.id,
    version: 1,
    status: 'approved',
    basedOn: { script: 1 },
    approvedAt: '2026-01-02T05:00:00.000Z',
    result: makeResult(
      {},
      { pass: false, required_fixes: ['Bổ sung lời đọc sạch'] }
    )
  });
  const pubV1Bad = makeOutput({
    id: 'pub_v1',
    agentId: 'post_publisher',
    itemId: TEST_ITEM.id,
    version: 1,
    status: 'approved',
    basedOn: { script: 1, qa: 1 },
    createdAt: '2026-01-02T04:00:00.000Z',
    result: makeResult(
      {},
      { final_caption: 'Caption ngắn gọn', hashtags: ['#ai'] }
    )
  });

  const before = auditItemProductionConsistency({
    channel: TEST_CHANNEL,
    platformProfile: TEST_PLATFORM,
    item: TEST_ITEM,
    outputs: [scriptV1, qaV1Fail, pubV1Bad]
  });
  assert.ok(before.findings.some((f) => f.id === 'R4_script_missing_voiceover_clean'));
  assert.ok(before.findings.some((f) => f.id === 'R11_qa_failed_before_7b'));
  assert.ok(before.findings.some((f) => f.id === 'R12_7b_hashtag_count'));

  // Re-run Script, QA, and 7b with notes -> all v2 awaiting_approval
  const scriptV2 = makeOutput({
    id: 'scr_v2',
    agentId: 'script',
    itemId: TEST_ITEM.id,
    version: 2,
    status: 'awaiting_approval',
    approvedAt: null,
    result: makeResult(
      { script_mode: 'narration' },
      { voiceover_clean: 'Đây là lời đọc sạch hoàn chỉnh cho video AI.' }
    )
  });
  const qaV2Pass = makeOutput({
    id: 'qa_v2',
    agentId: 'qa',
    itemId: TEST_ITEM.id,
    version: 2,
    status: 'awaiting_approval',
    approvedAt: null,
    basedOn: { script: 1 },
    result: makeResult(
      {},
      { pass: true, required_fixes: [] }
    )
  });
  // Even if pubV2 createdAt is earlier than qaV1Fail.approvedAt, basedOn.qa === 1 matches latestApprovedQa v1!
  const pubV2Fixed = makeOutput({
    id: 'pub_v2',
    agentId: 'post_publisher',
    itemId: TEST_ITEM.id,
    version: 2,
    status: 'awaiting_approval',
    approvedAt: null,
    basedOn: { script: 1, qa: 1 },
    createdAt: '2026-01-02T04:30:00.000Z',
    result: makeResult(
      {},
      {
        final_caption: 'Caption chuẩn chỉnh',
        hashtags: ['#ai', '#productivity', '#tiktoktips', '#automation']
      }
    )
  });

  const after = auditItemProductionConsistency({
    channel: TEST_CHANNEL,
    platformProfile: TEST_PLATFORM,
    item: TEST_ITEM,
    outputs: [scriptV1, scriptV2, qaV1Fail, qaV2Pass, pubV1Bad, pubV2Fixed]
  });
  assert.equal(after.findings.some((f) => f.id === 'R4_script_missing_voiceover_clean'), false);
  assert.equal(after.findings.some((f) => f.id === 'R11_qa_failed_before_7b'), false);
  assert.equal(after.findings.some((f) => f.id === 'R11_7b_older_than_qa'), false);
  assert.equal(after.findings.some((f) => f.id === 'R12_7b_hashtag_count'), false);
  assert.equal(after.findings.length, 0);
});

test('Y5: computeOutputBasedOnVersions preserves stale (previously approved) upstreams without picking unapproved drafts', () => {
  const researchV2Approved = makeOutput({
    id: 'res_v2',
    agentId: 'research',
    version: 2,
    status: 'approved'
  });
  const strategyV1Stale = makeOutput({
    id: 'str_v1',
    agentId: 'strategy',
    version: 1,
    status: 'stale',
    approvedAt: '2026-01-01T10:00:00.000Z'
  });
  const strategyV2Draft = makeOutput({
    id: 'str_v2',
    agentId: 'strategy',
    version: 2,
    status: 'awaiting_approval',
    approvedAt: null
  });

  const basedOn = computeOutputBasedOnVersions('planner', null, [
    researchV2Approved,
    strategyV1Stale,
    strategyV2Draft
  ]);
  assert.equal(basedOn.research, 2);
  assert.equal(basedOn.strategy, 1, 'Should preserve previously-approved stale strategy v1 instead of dropping it or picking unapproved v2');
});

test('Y6: Initial hydration gate suppresses all transient amber banners and workspace content until authReady settles', () => {
  assert.ok(INITIAL_HYDRATION_FAILSAFE_MS >= 3000 && INITIAL_HYDRATION_FAILSAFE_MS <= 15000);

  // Before authReady: suppress EVERYTHING that could flicker on first paint
  const booting = resolveInitialUiVisibility({
    authReady: false,
    hasFirebaseUser: false,
    isLocalBannerDismissed: false,
    firestoreMode: 'degraded',
    unsavedOutputsCount: 2,
    hasLoadedServerStatus: false,
    isGoogleSessionUrgent: true
  });
  assert.equal(booting.showLocalModeBanner, false);
  assert.equal(booting.showFirestoreDegradedBanner, false);
  assert.equal(booting.showWorkspaceContent, false);
  assert.equal(booting.showHeaderChannelInfo, false);
  assert.equal(booting.showHeaderQuotaBadge, false);
  assert.equal(booting.showGoogleSessionUrgentButton, false);

  // Logged-in user after authReady: never shows local-mode banner
  const signedIn = resolveInitialUiVisibility({
    authReady: true,
    hasFirebaseUser: true,
    isLocalBannerDismissed: false,
    firestoreMode: 'healthy',
    unsavedOutputsCount: 0,
    hasLoadedServerStatus: true,
    isGoogleSessionUrgent: false
  });
  assert.equal(signedIn.showLocalModeBanner, false);
  assert.equal(signedIn.showFirestoreDegradedBanner, false);
  assert.equal(signedIn.showWorkspaceContent, true);
  assert.equal(signedIn.showHeaderChannelInfo, true);
  assert.equal(signedIn.showHeaderQuotaBadge, true);

  // Confirmed logged-out user after authReady: shows local-mode banner once cleanly
  const loggedOut = resolveInitialUiVisibility({
    authReady: true,
    hasFirebaseUser: false,
    isLocalBannerDismissed: false,
    firestoreMode: 'healthy',
    unsavedOutputsCount: 0,
    hasLoadedServerStatus: false,
    isGoogleSessionUrgent: false
  });
  assert.equal(loggedOut.showLocalModeBanner, true);
  assert.equal(loggedOut.showWorkspaceContent, true);
  assert.equal(loggedOut.showHeaderQuotaBadge, true);

  // Dismissed local banner stays hidden
  const dismissed = resolveInitialUiVisibility({
    authReady: true,
    hasFirebaseUser: false,
    isLocalBannerDismissed: true,
    firestoreMode: 'healthy',
    unsavedOutputsCount: 0,
    hasLoadedServerStatus: true,
    isGoogleSessionUrgent: false
  });
  assert.equal(dismissed.showLocalModeBanner, false);
});
